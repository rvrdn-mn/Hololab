// Splitting and merging part geometry.
//  - splitLoose: one fused mesh → its connected pieces (shells that share no vertices).
//  - absorbSmall: fold tiny fragments (screws' threads, stray triangles) into their nearest neighbour.
//  - mergeGeometry: several parts → one.
import * as THREE from 'three';

/** Position + normal, non-indexed: the one shape every Studio geometry is kept in. */
export function plain(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g.clone();
  for (const name of Object.keys(src.attributes)) if (name !== 'position' && name !== 'normal') src.deleteAttribute(name);
  src.morphAttributes = {};
  src.clearGroups();
  if (!src.getAttribute('normal')) src.computeVertexNormals();
  src.computeBoundingBox();
  return src;
}

/** Split a geometry into pieces that share no vertices. Returns [g] when it is already one piece. */
export function splitLoose(g: THREE.BufferGeometry): THREE.BufferGeometry[] {
  const src = plain(g);
  const pos = src.getAttribute('position') as THREE.BufferAttribute;
  const nor = src.getAttribute('normal') as THREE.BufferAttribute;
  const count = pos.count;
  const tris = count / 3;
  if (tris < 2) return [src];

  const box = src.boundingBox as THREE.Box3;
  const tol = Math.max(box.getSize(new THREE.Vector3()).length() * 1e-5, 1e-9);
  const inv = 1 / tol;

  // Weld coincident vertices, then union the three corners of every triangle.
  // Each coordinate is snapped to a grid of at most 100 000 steps along the model's diagonal,
  // so it fits in 17 bits and the three together make one exact number: a far faster map key
  // than a string, which matters on meshes with hundreds of thousands of vertices.
  const P0 = pos.array as Float32Array;
  const { min } = box;
  const STEP = 131072; // 2^17
  const weld = new Map<number, number>();
  const welded = new Int32Array(count);
  let n = 0;
  for (let i = 0; i < count; i++) {
    const x = Math.round(((P0[i * 3] as number) - min.x) * inv);
    const y = Math.round(((P0[i * 3 + 1] as number) - min.y) * inv);
    const z = Math.round(((P0[i * 3 + 2] as number) - min.z) * inv);
    const key = (x * STEP + y) * STEP + z;
    let id = weld.get(key);
    if (id === undefined) {
      id = n++;
      weld.set(key, id);
    }
    welded[i] = id;
  }
  // Two triangles belong together when they share an edge. Sharing a single point is not
  // enough: a shaft and a knob that touch at one vertex are still two parts.
  const parent = new Int32Array(tris);
  for (let i = 0; i < tris; i++) parent[i] = i;
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r] as number;
    while (parent[x] !== r) {
      const next = parent[x] as number;
      parent[x] = r;
      x = next;
    }
    return r;
  };
  const edgeOwner = new Map<number, number>();
  for (let t = 0; t < tris; t++) {
    for (let e = 0; e < 3; e++) {
      const a = welded[t * 3 + e] as number;
      const b = welded[t * 3 + ((e + 1) % 3)] as number;
      if (a === b) continue;
      const key = a < b ? a * n + b : b * n + a;
      const other = edgeOwner.get(key);
      if (other === undefined) edgeOwner.set(key, t);
      else {
        const ra = find(t);
        const rb = find(other);
        if (ra !== rb) parent[ra] = rb;
      }
    }
  }

  const groups = new Map<number, number[]>();
  for (let t = 0; t < tris; t++) {
    const root = find(t);
    const list = groups.get(root);
    if (list) list.push(t);
    else groups.set(root, [t]);
  }
  if (groups.size < 2) return [src];

  const out: THREE.BufferGeometry[] = [];
  const P = pos.array as Float32Array;
  const N = nor.array as Float32Array;
  for (const list of groups.values()) {
    const p = new Float32Array(list.length * 9);
    const q = new Float32Array(list.length * 9);
    list.forEach((t, k) => {
      p.set(P.subarray(t * 9, t * 9 + 9), k * 9);
      q.set(N.subarray(t * 9, t * 9 + 9), k * 9);
    });
    const piece = new THREE.BufferGeometry();
    piece.setAttribute('position', new THREE.BufferAttribute(p, 3));
    piece.setAttribute('normal', new THREE.BufferAttribute(q, 3));
    piece.computeBoundingBox();
    out.push(piece);
  }
  // Biggest first, so "Piece 1" is the body.
  out.sort((a, b) => volume(b) - volume(a));
  return out;
}

const volume = (g: THREE.BufferGeometry): number => {
  const s = (g.boundingBox as THREE.Box3).getSize(new THREE.Vector3());
  return s.x * s.y * s.z + s.lengthSq() * 1e-6;
};

export function mergeGeometry(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const plainList = list.map(plain);
  let total = 0;
  for (const g of plainList) total += (g.getAttribute('position') as THREE.BufferAttribute).count;
  const p = new Float32Array(total * 3);
  const n = new Float32Array(total * 3);
  let at = 0;
  for (const g of plainList) {
    const gp = (g.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
    const gn = (g.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
    p.set(gp, at);
    n.set(gn, at);
    at += gp.length;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(p, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  out.computeBoundingBox();
  return out;
}

/**
 * Fold pieces smaller than `minShare` of the largest piece's diagonal into the nearest
 * bigger piece, and cap the result at `maxPieces` by folding the smallest ones.
 */
export function absorbSmall(pieces: THREE.BufferGeometry[], minShare = 0.02, maxPieces = 300): THREE.BufferGeometry[] {
  if (pieces.length < 2) return pieces;
  const info = pieces.map((g) => {
    const box = g.boundingBox as THREE.Box3;
    return { g, centre: box.getCenter(new THREE.Vector3()), diag: box.getSize(new THREE.Vector3()).length() };
  });
  // (No Math.max(...list): a mesh that shatters into a very large number of pieces would overflow the call stack.)
  let biggest = 0;
  for (const i of info) if (i.diag > biggest) biggest = i.diag;
  info.sort((a, b) => b.diag - a.diag);
  const keep: { centre: THREE.Vector3; diag: number; list: THREE.BufferGeometry[] }[] = [];
  for (const it of info) {
    const small = it.diag < biggest * minShare || keep.length >= maxPieces;
    if (!small || !keep.length) {
      keep.push({ centre: it.centre, diag: it.diag, list: [it.g] });
      continue;
    }
    let best = keep[0] as (typeof keep)[number];
    let bestD = Infinity;
    for (const k of keep) {
      // Distance to the neighbour's surface, roughly: centre distance minus its half-diagonal.
      const d = k.centre.distanceTo(it.centre) - k.diag / 2;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    best.list.push(it.g);
  }
  return keep.map((k) => (k.list.length === 1 ? (k.list[0] as THREE.BufferGeometry) : mergeGeometry(k.list)));
}
