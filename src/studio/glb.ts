// A small .glb writer: one node and one mesh per part, positions and normals only,
// nothing compressed and nothing external, which is exactly what Holo Lab's importer reads.
// Pure data in, bytes out: no DOM, so it also runs in Node for the starter-library script.
import type * as THREE from 'three';

export interface GlbPart {
  /** Node and mesh name. */
  key: string;
  /** Display name, stored in the node's extras. */
  label: string;
  geometry: THREE.BufferGeometry;
  /** sRGB hex, or null for the default grey. */
  color: number | null;
}

const pad4 = (n: number): number => (n + 3) & ~3;
const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

export function writeGLB(parts: GlbPart[], sceneName: string, sceneExtras?: unknown): Uint8Array {
  const chunks: { bytes: Uint8Array; offset: number }[] = [];
  let length = 0;
  const push = (arr: Float32Array | Uint32Array | Uint16Array): { offset: number; byteLength: number } => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const at = { offset: length, byteLength: bytes.byteLength };
    chunks.push({ bytes, offset: length });
    length = pad4(length + bytes.byteLength);
    return at;
  };

  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const meshes: object[] = [];
  const nodes: object[] = [];
  const materials: object[] = [];
  const materialOf = new Map<number, number>();

  const material = (color: number | null): number => {
    const key = color ?? -1;
    const found = materialOf.get(key);
    if (found !== undefined) return found;
    const hex = color ?? 0x9aa7b4;
    const rgb = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => srgbToLinear(v / 255));
    materials.push({
      pbrMetallicRoughness: { baseColorFactor: [rgb[0], rgb[1], rgb[2], 1], metallicFactor: 0.2, roughnessFactor: 0.7 },
      doubleSided: true,
    });
    materialOf.set(key, materials.length - 1);
    return materials.length - 1;
  };

  for (const part of parts) {
    const g = part.geometry;
    const posAttr = g.getAttribute('position');
    const norAttr = g.getAttribute('normal');
    if (!posAttr || posAttr.count < 3) continue;
    const count = posAttr.count;
    const pos = new Float32Array(count * 3);
    const nor = new Float32Array(count * 3);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
      const p = [posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i)] as const;
      for (let k = 0; k < 3; k++) {
        const v = p[k] as number;
        pos[i * 3 + k] = v;
        if (v < (min[k] as number)) min[k] = v;
        if (v > (max[k] as number)) max[k] = v;
      }
      if (norAttr) {
        const n = [norAttr.getX(i), norAttr.getY(i), norAttr.getZ(i)] as const;
        const len = Math.hypot(n[0], n[1], n[2]) || 1;
        nor[i * 3] = n[0] / len;
        nor[i * 3 + 1] = n[1] / len;
        nor[i * 3 + 2] = n[2] / len;
      } else nor[i * 3 + 1] = 1;
    }
    // Sixteen-bit indices when the part is small enough: half the size on disk and in memory.
    const small = count <= 65535;
    const idx = small ? new Uint16Array(g.index ? g.index.count : count) : new Uint32Array(g.index ? g.index.count : count);
    if (g.index) for (let i = 0; i < idx.length; i++) idx[i] = g.index.getX(i);
    else for (let i = 0; i < idx.length; i++) idx[i] = i;

    const pv = push(pos);
    const nv = push(nor);
    const iv = push(idx);
    const base = bufferViews.length;
    bufferViews.push(
      { buffer: 0, byteOffset: pv.offset, byteLength: pv.byteLength, target: 34962 },
      { buffer: 0, byteOffset: nv.offset, byteLength: nv.byteLength, target: 34962 },
      { buffer: 0, byteOffset: iv.offset, byteLength: iv.byteLength, target: 34963 },
    );
    const acc = accessors.length;
    accessors.push(
      { bufferView: base, componentType: 5126, count, type: 'VEC3', min, max },
      { bufferView: base + 1, componentType: 5126, count, type: 'VEC3' },
      { bufferView: base + 2, componentType: small ? 5123 : 5125, count: idx.length, type: 'SCALAR' },
    );
    meshes.push({
      name: part.key,
      primitives: [{ attributes: { POSITION: acc, NORMAL: acc + 1 }, indices: acc + 2, material: material(part.color), mode: 4 }],
    });
    nodes.push({ name: part.key, mesh: meshes.length - 1, extras: { label: part.label } });
  }

  const scene: Record<string, unknown> = { name: sceneName, nodes: nodes.map((_, i) => i) };
  if (sceneExtras !== undefined) scene.extras = sceneExtras;
  const json = {
    asset: { version: '2.0', generator: 'Holo Lab Studio' },
    scene: 0,
    scenes: [scene],
    nodes,
    meshes,
    materials,
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = pad4(jsonBytes.byteLength);
  const total = 12 + 8 + jsonLen + 8 + length;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLen, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.fill(0x20, 20, 20 + jsonLen);
  out.set(jsonBytes, 20);
  const binAt = 20 + jsonLen;
  view.setUint32(binAt, length, true);
  view.setUint32(binAt + 4, 0x004e4942, true); // "BIN\0"
  for (const c of chunks) out.set(c.bytes, binAt + 8 + c.offset);
  return out;
}
