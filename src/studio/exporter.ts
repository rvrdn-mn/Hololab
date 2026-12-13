// Packing a Studio model into library files, and writing them.
//   <library>/index.json
//   <library>/<id>/model.glb   one named mesh per part, manifest embedded
//   <library>/<id>/model.json  the manifest on its own, easy to read and edit
//   <library>/<id>/thumb.jpg
// In Chrome the Studio writes straight into the folder you pick (File System Access API),
// so no server is involved. Elsewhere it falls back to downloading the files.
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { writeGLB } from './glb';
import { buildManifest, exportOrder, meshKey, sanitiseIndex, type LibraryIndex, type LibraryIndexEntry, type LibraryManifest } from './manifest';
import { triangleCount, type StudioModel } from './types';

export interface Packed {
  glb: Uint8Array;
  manifest: LibraryManifest;
  triangles: number;
}

export function packModel(model: StudioModel, edit?: (manifest: LibraryManifest) => void): Packed {
  const manifest = buildManifest(model);
  edit?.(manifest);
  const ordered = exportOrder(model.parts);
  let triangles = 0;
  const parts = ordered.map((p, i) => {
    const g = mergeVertices(p.geometry, 1e-6);
    triangles += triangleCount(g);
    return { key: meshKey(i), label: manifest.parts[i]?.name ?? p.name, geometry: g, color: p.color };
  });
  const glb = writeGLB(parts, model.name, { hololab: manifest });
  for (const p of parts) p.geometry.dispose();
  return { glb, manifest, triangles };
}

export function download(data: Uint8Array | string, filename: string, mime: string): void {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ───────────────────────── writing into the library folder ─────────────────────────

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'readwrite' }): Promise<PermissionState>;
};
type Picker = (o: { mode: 'readwrite'; id?: string }) => Promise<DirHandle>;

export const canPickFolder = (): boolean => typeof (window as unknown as { showDirectoryPicker?: Picker }).showDirectoryPicker === 'function';

const DB = 'hololab-studio';
const STORE = 'handles';

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function remember(handle: DirHandle): Promise<void> {
  try {
    const db = await idb();
    db.transaction(STORE, 'readwrite').objectStore(STORE).put(handle, 'library');
  } catch {
    /* private window: just ask again next time */
  }
}

async function recall(): Promise<DirHandle | null> {
  try {
    const db = await idb();
    return await new Promise((resolve) => {
      const req = db.transaction(STORE).objectStore(STORE).get('library');
      req.onsuccess = () => resolve((req.result as DirHandle | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/** The library folder: the remembered one if Chrome still lets us write to it, else ask. */
export async function libraryFolder(forceAsk = false): Promise<DirHandle> {
  if (!forceAsk) {
    const saved = await recall();
    if (saved) {
      const state = (await saved.queryPermission?.({ mode: 'readwrite' })) ?? 'prompt';
      if (state === 'granted' || (await saved.requestPermission?.({ mode: 'readwrite' })) === 'granted') return saved;
    }
  }
  const pick = (window as unknown as { showDirectoryPicker: Picker }).showDirectoryPicker;
  const handle = await pick({ mode: 'readwrite', id: 'hololab-library' });
  await remember(handle);
  return handle;
}

async function writeFile(dir: FileSystemDirectoryHandle, name: string, data: Uint8Array | string | Blob): Promise<void> {
  const file = await dir.getFileHandle(name, { create: true });
  const stream = await file.createWritable();
  await stream.write(data as FileSystemWriteChunkType);
  await stream.close();
}

async function readIndex(dir: FileSystemDirectoryHandle): Promise<LibraryIndex> {
  try {
    const file = await (await dir.getFileHandle('index.json')).getFile();
    return sanitiseIndex(JSON.parse(await file.text()));
  } catch {
    /* no index yet, or one that cannot be read: start a fresh one */
  }
  return { format: 'hololab-library/1', models: [] };
}

/** Does the library folder already hold a model with this id? */
export async function libraryHas(dir: FileSystemDirectoryHandle, id: string): Promise<boolean> {
  try {
    await (await dir.getDirectoryHandle(id)).getFileHandle('model.glb');
    return true;
  } catch {
    return false;
  }
}

export function indexEntry(packed: Packed, hasThumb: boolean): LibraryIndexEntry {
  const m = packed.manifest;
  const entry: LibraryIndexEntry = {
    id: m.id,
    name: m.name,
    parts: m.parts.length,
    triangles: Math.round(packed.triangles),
    licence: m.source.licence,
    publishable: m.source.publishable,
    updated: new Date().toISOString().slice(0, 10),
  };
  if (hasThumb) entry.thumb = `${m.id}/thumb.jpg`;
  return entry;
}

export async function saveToLibrary(dir: FileSystemDirectoryHandle, packed: Packed, thumb: Blob | null): Promise<void> {
  const id = packed.manifest.id;
  const folder = await dir.getDirectoryHandle(id, { create: true });
  await writeFile(folder, 'model.glb', packed.glb);
  await writeFile(folder, 'model.json', `${JSON.stringify(packed.manifest, null, 2)}\n`);
  if (thumb) await writeFile(folder, 'thumb.jpg', thumb);
  const index = await readIndex(dir);
  const entry = indexEntry(packed, !!thumb);
  const at = index.models.findIndex((e) => e.id === id);
  if (at >= 0) index.models[at] = entry;
  else index.models.push(entry);
  index.models.sort((a, b) => a.name.localeCompare(b.name));
  await writeFile(dir, 'index.json', `${JSON.stringify(index, null, 2)}\n`);
}
