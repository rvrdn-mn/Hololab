// Importers: any supported file → a StudioModel (flat list of parts, normalised like
// Holo Lab does it: longest side 0.4 m, centred on the origin, positions and normals only).
//
//   meshes   .glb .gltf .obj .fbx .stl .ply .3mf .dae   three.js loaders
//   CAD      .step .stp .iges .igs .brep                 occt-import-js (WebAssembly, loaded on demand)
//   2D       .svg .png .jpg .webp                        outlines given thickness (see sketch.ts)
import * as THREE from 'three';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { parseColor } from '../core/looks';
import { sanitiseManifest, type LibraryManifest } from './manifest';
import { sketchFromImage, sketchFromSVG, type SketchOptions } from './sketch';
import { plain } from './split';
import { blankSource, makePart, slug, TARGET_SIZE, triangleCount, type StudioModel, type StudioPart } from './types';

export interface RawPart {
  name: string;
  geometry: THREE.BufferGeometry;
  color: number | null;
  group: string;
  /** Node name in the source file, used to match an embedded manifest. */
  key?: string;
}

export interface ImportOptions {
  sketch: SketchOptions;
  /** Where the Draco decoder files are served from. */
  dracoPath: string;
}

export const MESH_TYPES = ['glb', 'gltf', 'obj', 'fbx', 'stl', 'ply', '3mf', 'dae'];
export const CAD_TYPES = ['step', 'stp', 'iges', 'igs', 'brep'];
export const IMAGE_TYPES = ['svg', 'png', 'jpg', 'jpeg', 'webp'];
export const ACCEPT = [...MESH_TYPES, ...CAD_TYPES, ...IMAGE_TYPES].map((e) => `.${e}`).join(',');

/** Larger files exhaust the browser tab's memory while they are being read. */
export const MAX_FILE_BYTES = 400 * 1048576;

const ext = (name: string): string => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
/** PLATE, L_BRACKET_ASSEMBLY_ASM → Plate, L bracket assembly. */
function cadName(raw: string): string {
  let s = pretty(raw).replace(/\s+asm$/i, '');
  if (s && s === s.toUpperCase()) s = s.charAt(0) + s.slice(1).toLowerCase();
  return s;
}

const pretty = (s: string): string => s.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Import the first recognised file; the rest are treated as its companions (.bin, textures). */
export async function importFiles(files: File[], opts: ImportOptions): Promise<StudioModel> {
  const known = [...MESH_TYPES, ...CAD_TYPES, ...IMAGE_TYPES];
  const main = files.find((f) => known.includes(ext(f.name)));
  if (!main) throw new Error('That file type is not supported. Use GLB, OBJ, FBX, STL, STEP, SVG or an image.');
  const type = ext(main.name);
  if (main.size > MAX_FILE_BYTES)
    throw new Error(`That file is ${Math.round(main.size / 1048576)} MB. The Studio handles files up to ${MAX_FILE_BYTES / 1048576} MB; export a lighter version of the model.`);
  if (main.size === 0) throw new Error('That file is empty.');
  const notes: string[] = [];
  let raw: RawPart[];
  let manifest: LibraryManifest | undefined;

  if (type === 'glb' || type === 'gltf') ({ raw, manifest } = await readGLTF(main, files, opts, notes));
  else if (CAD_TYPES.includes(type)) raw = await readCAD(main, type, notes);
  else if (type === 'svg') raw = sketchFromSVG(await main.text(), opts.sketch, notes);
  else if (IMAGE_TYPES.includes(type)) raw = await sketchFromImage(main, opts.sketch, notes);
  else raw = await readMesh(main, type, notes);

  raw = raw.filter((r) => triangleCount(r.geometry) >= 1);
  if (!raw.length) throw new Error('No 3D shapes were found in that file.');

  const base = main.name.replace(/\.[a-z0-9]+$/i, '');
  const model = normalise(raw, manifest?.name ?? pretty(base), notes);
  if (manifest) applyManifest(model, raw, manifest);
  else model.id = slug(base) || 'model';
  if (model.parts.length === 1) notes.push('The file is one fused mesh. Use "Split loose pieces" to separate its parts.');
  return model;
}

/** Scale to Holo Lab's size, centre on the origin and wrap the parts. */
export function normalise(raw: RawPart[], name: string, notes: string[] = []): StudioModel {
  const box = new THREE.Box3();
  for (const r of raw) {
    r.geometry.computeBoundingBox();
    box.union(r.geometry.boundingBox as THREE.Box3);
  }
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const extent = Math.max(size.x, size.y, size.z, 1e-9);
  const k = TARGET_SIZE / extent;
  const names = uniqueNames(raw.map((r, i) => r.name || `Part ${i + 1}`));
  const parts: StudioPart[] = raw.map((r, i) => {
    r.geometry.translate(-centre.x, -centre.y, -centre.z).scale(k, k, k);
    r.geometry.computeBoundingBox();
    return makePart(r.geometry, names[i] as string, { color: r.color, group: r.group });
  });
  return { id: slug(name) || 'model', name, source: blankSource(), parts, sourceExtent: extent, notes };
}

/** Repeated names are numbered: three meshes called "Nut" become Nut 1, Nut 2, Nut 3. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  for (const n of names) seen.set(n, (seen.get(n) ?? 0) + 1);
  if ([...seen.values()].every((c) => c === 1)) return names;
  const base = (n: string): string => n.replace(/\s+\d+$/, '');
  const groups = new Map<string, number>();
  const clash = new Set(names.filter((n) => (seen.get(n) as number) > 1).map(base));
  return names.map((n) => {
    const b = base(n);
    if (!clash.has(b)) return n;
    const k = (groups.get(b) ?? 0) + 1;
    groups.set(b, k);
    return `${b} ${k}`;
  });
}

function applyManifest(model: StudioModel, raw: RawPart[], manifest: LibraryManifest): void {
  model.id = manifest.id;
  model.savedId = manifest.id;
  model.name = manifest.name;
  model.source = { ...blankSource(), ...manifest.source };
  const byKey = new Map(manifest.parts.map((p) => [p.mesh, p]));
  model.parts.forEach((part, i) => {
    const m = byKey.get(raw[i]?.key ?? '');
    if (!m) return;
    part.name = m.name;
    part.kind = m.kind;
    part.material = m.material ?? '';
    part.does = m.does ?? '';
    part.connects = m.connects ?? '';
    part.group = m.group ?? '';
    part.anchor = !!m.anchor;
    part.order = m.order ?? 0;
    const color = parseColor(m.color);
    if (color !== undefined) part.color = color;
    if (m.metalness !== undefined) part.metalness = m.metalness;
    if (m.roughness !== undefined) part.roughness = m.roughness;
    if (m.axis) {
      part.axis = m.axis;
      part.axisSource = 'manual';
    }
  });
  model.notes.push('This file was saved from the Studio: names, explode directions and part info were restored.');
}

// ───────────────────────── meshes ─────────────────────────

/** Every mesh under an object becomes one raw part, with world transforms baked in. */
export function collectMeshes(root: THREE.Object3D): RawPart[] {
  root.updateMatrixWorld(true);
  const out: RawPart[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry?.getAttribute('position')) return;
    const g = plain(m.geometry.clone().applyMatrix4(m.matrixWorld));
    // A mirrored transform flips the winding; recompute normals so the part is not inside out.
    if (m.matrixWorld.determinant() < 0) flip(g);
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    const color = (mat as THREE.MeshStandardMaterial | undefined)?.color;
    const parent = m.parent && m.parent !== root && m.parent.name ? pretty(m.parent.name) : '';
    out.push({
      name: pretty(m.name || m.parent?.name || ''),
      geometry: g,
      color: color ? color.getHex() : null,
      group: parent,
      key: m.name,
    });
  });
  return out;
}

function flip(g: THREE.BufferGeometry): void {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  const a = p.array as Float32Array;
  for (let t = 0; t < a.length; t += 9) {
    for (let k = 0; k < 3; k++) {
      const tmp = a[t + 3 + k] as number;
      a[t + 3 + k] = a[t + 6 + k] as number;
      a[t + 6 + k] = tmp;
    }
  }
  p.needsUpdate = true;
  g.computeVertexNormals();
}

async function readGLTF(
  main: File,
  all: File[],
  opts: ImportOptions,
  notes: string[],
): Promise<{ raw: RawPart[]; manifest?: LibraryManifest }> {
  // Companion files (.bin, textures) are served from memory by name.
  const urls = new Map<string, string>();
  for (const f of all) if (f !== main) urls.set(f.name.toLowerCase(), URL.createObjectURL(f));
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((url) => {
    const file = decodeURIComponent(url.split(/[\\/]/).pop() ?? '').toLowerCase();
    return urls.get(file) ?? url;
  });
  const loader = new GLTFLoader(manager);
  loader.setMeshoptDecoder(MeshoptDecoder);
  const draco = new DRACOLoader(manager).setDecoderPath(opts.dracoPath);
  loader.setDRACOLoader(draco);
  try {
    const gltf = await loader.parseAsync(await main.arrayBuffer(), '');
    const raw = collectMeshes(gltf.scene);
    const embedded = (gltf.scene.userData as { hololab?: unknown }).hololab;
    if (raw.length && raw.every((r) => !r.name)) notes.push('The meshes in this file have no names, so parts are numbered.');
    const manifest = sanitiseManifest(embedded);
    return manifest ? { raw, manifest } : { raw };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Failed to load buffer|ERR_FILE_NOT_FOUND|404/i.test(msg))
      throw new Error('This .gltf needs its .bin file. Select the .gltf and its .bin (and textures) together.');
    throw err;
  } finally {
    draco.dispose();
    for (const u of urls.values()) URL.revokeObjectURL(u);
  }
}

async function readMesh(file: File, type: string, notes: string[]): Promise<RawPart[]> {
  const wrap = (g: THREE.BufferGeometry): RawPart[] => [{ name: '', geometry: plain(g), color: null, group: '' }];
  switch (type) {
    case 'obj': {
      const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
      return collectMeshes(new OBJLoader().parse(await file.text()));
    }
    case 'fbx': {
      const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
      return collectMeshes(new FBXLoader().parse(await file.arrayBuffer(), ''));
    }
    case 'stl': {
      const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
      notes.push('STL files hold one mesh with no part names.');
      return wrap(new STLLoader().parse(await file.arrayBuffer()));
    }
    case 'ply': {
      const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js');
      return wrap(new PLYLoader().parse(await file.arrayBuffer()));
    }
    case '3mf': {
      const { ThreeMFLoader } = await import('three/addons/loaders/3MFLoader.js');
      return collectMeshes(new ThreeMFLoader().parse(await file.arrayBuffer()));
    }
    case 'dae': {
      const { ColladaLoader } = await import('three/addons/loaders/ColladaLoader.js');
      const scene = new ColladaLoader().parse(await file.text(), '')?.scene;
      if (!scene) throw new Error('That Collada file has no scene.');
      return collectMeshes(scene);
    }
    default:
      throw new Error(`.${type} files are not supported.`);
  }
}

// ───────────────────────── CAD ─────────────────────────

interface OcctMesh {
  name?: string;
  color?: [number, number, number];
  attributes: { position: { array: number[] }; normal?: { array: number[] } };
  index: { array: number[] };
}
interface OcctNode {
  name?: string;
  meshes: number[];
  children: OcctNode[];
}
interface OcctResult {
  success: boolean;
  root: OcctNode;
  meshes: OcctMesh[];
}
interface Occt {
  ReadStepFile(content: Uint8Array, params: object | null): OcctResult;
  ReadIgesFile(content: Uint8Array, params: object | null): OcctResult;
  ReadBrepFile(content: Uint8Array, params: object | null): OcctResult;
}

let occtReady: Promise<Occt> | null = null;
async function occt(): Promise<Occt> {
  occtReady ??= (async () => {
    const [{ default: init }, { default: wasmUrl }] = await Promise.all([
      import('occt-import-js') as Promise<{ default: (o: object) => Promise<Occt> }>,
      import('occt-import-js/dist/occt-import-js.wasm?url') as Promise<{ default: string }>,
    ]);
    return init({ locateFile: () => wasmUrl });
  })();
  return occtReady;
}

async function readCAD(file: File, type: string, notes: string[]): Promise<RawPart[]> {
  const lib = await occt();
  const bytes = new Uint8Array(await file.arrayBuffer());
  // A coarser mesh than the default keeps CAD assemblies inside Holo Lab's triangle budget.
  const params = { linearUnit: 'meter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.002, angularDeflection: 0.5 };
  const result =
    type === 'step' || type === 'stp'
      ? lib.ReadStepFile(bytes, params)
      : type === 'brep'
        ? lib.ReadBrepFile(bytes, params)
        : lib.ReadIgesFile(bytes, params);
  if (!result?.success) throw new Error('That CAD file could not be read.');

  const out: RawPart[] = [];
  const seen = new Set<number>();
  const zUp = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  const add = (index: number, name: string, group: string): void => {
    const m = result.meshes[index];
    if (!m || seen.has(index)) return;
    seen.add(index);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
    if (m.attributes.normal) g.setAttribute('normal', new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
    g.setIndex(m.index.array);
    g.applyMatrix4(zUp);
    const c = m.color;
    out.push({ name, geometry: plain(g), color: c ? new THREE.Color(c[0], c[1], c[2]).getHex() : null, group });
  };
  // CAD kernels label bodies with words like SOLID; those are not names.
  const generic = (s: string): boolean => !s || /^(solid|shell|compound|compsolid|face|body|open cascade.*|unnamed|part)\s*\d*$/i.test(s);
  const walk = (node: OcctNode, parentName: string): void => {
    const nodeName = cadName(node.name ?? '');
    const list = node.meshes ?? [];
    list.forEach((i, k) => {
      const own = cadName(result.meshes[i]?.name ?? '');
      if (!generic(own)) add(i, own, nodeName || parentName);
      else if (list.length === 1) add(i, nodeName || `Part ${out.length + 1}`, parentName);
      else add(i, `${nodeName || 'Part'} ${k + 1}`, nodeName || parentName);
    });
    for (const child of node.children ?? []) walk(child, nodeName || parentName);
  };
  walk(result.root, '');
  result.meshes.forEach((m, i) => add(i, generic(cadName(m.name ?? '')) ? `Part ${i + 1}` : cadName(m.name ?? ''), ''));
  if (out.some((p) => /\s\d+$/.test(p.name) && p.group))
    notes.push('Some sub-assemblies arrived without names for their parts. Select a part, press "Select identical" and type a name to label all its copies at once.');
  notes.push('CAD files are usually drawn with Z pointing up, so the model was turned to stand upright. Use "Turn" if it is lying down.');
  return out;
}
