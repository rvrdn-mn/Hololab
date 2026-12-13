// The model library: models prepared in the Studio (or by scripts/build-library) and stored as
//   public/library/index.json
//   public/library/<id>/model.glb + model.json
// A library model is an ordinary .glb with one named mesh per part, plus a manifest that
// carries what a .glb cannot: explode direction and order, the anchor part, and the text
// for the part cards. The manifest is also embedded in the .glb, so a single dropped file works.
//
// Nothing read from a file is trusted: manifests and the index go through the sanitisers in
// studio/manifest.ts, and geometry is checked for NaN, so a damaged or hand-edited file gives
// a clear message instead of a broken scene.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MAX_TRIANGLES } from '../config';
import { isPlaceholder, parseColor } from '../core/looks';
import { sanitiseIndex, sanitiseManifest, type LibraryIndexEntry, type LibraryManifest, type ManifestPart } from '../studio/manifest';
import { registerLazyModel } from './index';
import type { ModelDef, PartDef } from './types';

const TARGET_SIZE = 0.4; // metres across, like the built-in models
const MAX_PARTS = 300;

export interface LibraryModel {
  def: ModelDef;
  triangles: number;
  /** True when the file carried a manifest (names, explode directions, part info). */
  described: boolean;
  overBudget: boolean;
  /** Meshes left out because the file had more than the part limit. */
  skipped: number;
}

/**
 * Build a ModelDef from a .glb. With a manifest (passed in, or embedded in the file) the
 * parts get their names, kinds, explode axes, anchor and info; without one every mesh is a
 * part and the explode is centre-outward.
 */
export async function modelFromGLB(buffer: ArrayBuffer, fallbackName: string, manifest?: LibraryManifest | null): Promise<LibraryModel> {
  let gltf: Awaited<ReturnType<GLTFLoader['parseAsync']>>;
  try {
    gltf = await new GLTFLoader().parseAsync(buffer, '');
  } catch {
    throw new Error('That file could not be read as a 3D model. It may be damaged, or need its .bin file beside it.');
  }
  gltf.scene.updateMatrixWorld(true);
  const sheet = manifest ?? sanitiseManifest((gltf.scene.userData as { hololab?: unknown }).hololab);
  const byMesh = new Map<string, ManifestPart>((sheet?.parts ?? []).map((p) => [p.mesh, p]));

  const meshes: THREE.Mesh[] = [];
  let skipped = 0;
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry?.getAttribute('position')) return;
    if (meshes.length < MAX_PARTS) meshes.push(m);
    else skipped++;
  });
  if (!meshes.length) throw new Error('No meshes found in that file.');

  // Bake world transforms, then normalise the whole model to a comfortable size around the origin.
  const baked: { g: THREE.BufferGeometry; mesh: THREE.Mesh }[] = [];
  for (const mesh of meshes) {
    const g = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    // Keep what the surface needs to look like the original: texture coordinates and vertex colours.
    const look = surfaceOf(mesh);
    for (const name of Object.keys(g.attributes)) {
      if (name === 'position' || name === 'normal') continue;
      if (look && ((name === 'uv' && hasTexture(look)) || (name === 'uv1' && hasTexture(look)) || (name === 'color' && look.vertexColors))) continue;
      g.deleteAttribute(name);
    }
    g.morphAttributes = {};
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    g.computeBoundingBox();
    const box = g.boundingBox as THREE.Box3;
    // A mesh with NaN or infinite coordinates would poison the bounds of the whole model.
    if (box.isEmpty() || ![box.min.x, box.min.y, box.min.z, box.max.x, box.max.y, box.max.z].every(Number.isFinite)) {
      g.dispose();
      skipped++;
      continue;
    }
    baked.push({ g, mesh });
  }
  if (!baked.length) throw new Error('The meshes in that file hold no usable geometry.');
  const box = new THREE.Box3();
  for (const b of baked) box.union(b.g.boundingBox as THREE.Box3);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const scale = TARGET_SIZE / Math.max(size.x, size.y, size.z, 1e-6);

  let triangles = 0;
  const usedIds = new Set<string>();
  const rows = baked.map(({ g, mesh }, i) => {
    g.translate(-centre.x, -centre.y, -centre.z).scale(scale, scale, scale);
    g.computeBoundingBox();
    const c = (g.boundingBox as THREE.Box3).getCenter(new THREE.Vector3());
    g.translate(-c.x, -c.y, -c.z); // pivot at the part's own centre
    g.computeBoundingSphere();
    triangles += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    const m = byMesh.get(mesh.name);
    let id = m?.id ?? `part-${i + 1}`;
    while (usedIds.has(id)) id = `${id}-x`;
    usedIds.add(id);
    const part: PartDef = {
      id,
      name: m?.name ?? (mesh.name?.replace(/[_-]+/g, ' ').trim() || `Part ${i + 1}`),
      geometry: () => g.clone(),
      position: [c.x, c.y, c.z],
      info: {
        does: m?.does ?? 'Imported part.',
        material: m?.material ?? 'Unknown (imported mesh)',
        connects: m?.connects ?? 'Position taken from the imported file.',
      },
    };
    if (m?.kind) part.kind = m.kind;
    if (m?.axis) part.axis = m.axis;
    if (m?.anchor) part.anchor = true;
    // Colour: the manifest's, else whatever colour the file's own material has.
    const color = parseColor(m?.color);
    if (color !== undefined && !isPlaceholder(color)) part.color = color;
    if (m?.metalness !== undefined) part.metalness = m.metalness;
    if (m?.roughness !== undefined) part.roughness = m.roughness;
    // Without a colour in the manifest, a file with its own surfaces (a downloaded model) keeps them.
    const surface = surfaceOf(mesh);
    if (surface && color === undefined) {
      part.appearance = surface;
      const c = (surface as THREE.MeshStandardMaterial).color;
      if (c) part.fileColor = c.getHex();
    }
    return { part, order: m?.order ?? 0, i };
  });
  // Removal order doubles as the stagger order when the model flies apart.
  rows.sort((a, b) => (a.order || 1e9) - (b.order || 1e9) || a.i - b.i);

  return {
    def: {
      id: sheet ? `lib:${sheet.id}` : `import:${fallbackName}`,
      name: sheet?.name ?? fallbackName,
      parts: rows.map((r) => r.part),
      spares: [],
      sockets: [],
    },
    triangles,
    described: !!sheet,
    overBudget: triangles > MAX_TRIANGLES,
    skipped,
  };
}

/**
 * The mesh's own material when it says something real about the look: a texture, vertex
 * colours or a colour. glTF's default (plain white, no name) and the Studio's grey-blue
 * placeholder say nothing, so the part gets its colour from its material text instead.
 */
function surfaceOf(mesh: THREE.Mesh): THREE.Material | null {
  const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial | undefined;
  if (!m) return null;
  if (hasTexture(m) || m.vertexColors) return m;
  if (!m.color) return null;
  const hex = m.color.getHex();
  if (!m.name && hex === 0xffffff) return null;
  if (isPlaceholder(hex)) return null;
  return m;
}

function hasTexture(m: THREE.Material): boolean {
  const s = m as Partial<THREE.MeshStandardMaterial>;
  return !!(s.map || s.normalMap || s.roughnessMap || s.metalnessMap || s.emissiveMap || s.aoMap);
}

/** Where the library is served from: next to the app, whatever its base path. */
export const libraryBase = (): string => `${import.meta.env.BASE_URL}library/`;

/** The id a library model is registered under. */
export const libraryModelId = (entryId: string): string => `lib:${entryId}`;

async function fetchOK(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
}

/** Download and build one library model. */
export async function loadLibraryModel(entry: Pick<LibraryIndexEntry, 'id' | 'name'>, base = libraryBase()): Promise<ModelDef> {
  const [glb, sheet] = await Promise.all([
    fetchOK(`${base}${entry.id}/model.glb`).then((r) => r.arrayBuffer()),
    // model.json is the copy people edit by hand, so it wins over the one inside the .glb.
    fetch(`${base}${entry.id}/model.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : undefined))
      .catch(() => undefined),
  ]);
  const { def } = await modelFromGLB(glb, entry.name, sanitiseManifest(sheet));
  return { ...def, id: libraryModelId(entry.id) };
}

/**
 * Read the library index and list its models on the Models shelf. Only the index is fetched
 * here; each model downloads when it is first picked. A missing library is not an error: the
 * lab simply has its built-in models. Returns how many models were listed.
 */
export async function loadLibrary(base = libraryBase()): Promise<number> {
  let entries: LibraryIndexEntry[];
  try {
    const res = await fetch(`${base}index.json`, { cache: 'no-cache' });
    // A dev server answers a missing file with the app's own HTML page: check the type.
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return 0;
    entries = sanitiseIndex(await res.json()).models;
  } catch {
    return 0;
  }
  for (const entry of entries) {
    registerLazyModel({
      id: libraryModelId(entry.id),
      name: entry.name,
      parts: entry.parts,
      triangles: entry.triangles,
      ...(entry.thumb ? { thumb: `${base}${entry.thumb}` } : {}),
      load: () => loadLibraryModel(entry, base),
    });
  }
  return entries.length;
}
