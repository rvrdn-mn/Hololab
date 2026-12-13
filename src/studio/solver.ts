// Explode solver: suggests a direction and a removal order for every part.
//
// The idea is the blocking analysis of Li, Agrawala, Curless and Salesin (SIGGRAPH 2008),
// kept simple. For each part and each candidate direction we cast rays from the part's
// leading faces and see which other parts they hit: those parts block that move. We then
// peel the model like a mechanic would: repeatedly take a part that nothing still in place
// blocks, give it that direction, and remove it. The largest part is the anchor and stays.
//
// The result is a suggestion. People correct it in the editor.
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { StudioPart, Vec3 } from './types';

const FREE = 0.06; // up to 6 % of rays may hit and the direction still counts as free
const RAYS = 48;

export interface SolveResult {
  /** Parts that could only be given a partly blocked direction. */
  interlocked: number;
  anchor: StudioPart | null;
}

interface Sample {
  p: THREE.Vector3;
  n: THREE.Vector3;
}

interface Info {
  part: StudioPart;
  box: THREE.Box3;
  centre: THREE.Vector3;
  bvh: MeshBVH;
  samples: Sample[];
  dirs: THREE.Vector3[];
  /** blocked[d] maps a blocker's index to the fraction of rays it stopped. */
  blocked: Map<number, number>[];
  /** How strongly each direction pulls the part off the surface it sits on (0 to 1). */
  mate: number[];
  /** The axis a part of this shape usually slides along: a rod's length, a plate's thickness. */
  natural: THREE.Vector3 | null;
}

const WORLD: Vec3[] = [
  [0, 1, 0],
  [0, -1, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/** Principal axes of a point cloud (Jacobi eigen-decomposition of the covariance). */
function principalAxes(samples: Sample[]): { axis: THREE.Vector3; spread: number }[] {
  if (samples.length < 4) return [];
  const mean = new THREE.Vector3();
  for (const s of samples) mean.add(s.p);
  mean.divideScalar(samples.length);
  const a = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ] as number[][];
  for (const s of samples) {
    const d = [s.p.x - mean.x, s.p.y - mean.y, s.p.z - mean.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) (a[i] as number[])[j]! += (d[i] as number) * (d[j] as number);
  }
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ] as number[][];
  const at = (m: number[][], i: number, j: number): number => (m[i] as number[])[j] as number;
  const set = (m: number[][], i: number, j: number, x: number): void => void ((m[i] as number[])[j] = x);
  for (let sweep = 0; sweep < 12; sweep++) {
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const) {
      const apq = at(a, p, q);
      if (Math.abs(apq) < 1e-14) continue;
      const theta = (at(a, q, q) - at(a, p, p)) / (2 * apq);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = at(a, k, p);
        const akq = at(a, k, q);
        set(a, k, p, c * akp - s * akq);
        set(a, k, q, s * akp + c * akq);
      }
      for (let k = 0; k < 3; k++) {
        const apk = at(a, p, k);
        const aqk = at(a, q, k);
        set(a, p, k, c * apk - s * aqk);
        set(a, q, k, s * apk + c * aqk);
      }
      for (let k = 0; k < 3; k++) {
        const vkp = at(v, k, p);
        const vkq = at(v, k, q);
        set(v, k, p, c * vkp - s * vkq);
        set(v, k, q, s * vkp + c * vkq);
      }
    }
  }
  return [0, 1, 2]
    .map((j) => ({ axis: new THREE.Vector3(at(v, 0, j), at(v, 1, j), at(v, 2, j)).normalize(), spread: Math.max(at(a, j, j), 0) }))
    .sort((x, y) => y.spread - x.spread);
}

/** Points spread evenly over the surface (by area), each with its face normal. */
function sampleFaces(g: THREE.BufferGeometry, want: number): Sample[] {
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const idx = g.index;
  const tris = (idx ? idx.count : pos.count) / 3;
  const step = Math.max(1, Math.floor(tris / 20000));
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const faces: { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; n: THREE.Vector3; upTo: number }[] = [];
  let total = 0;
  for (let t = 0; t < tris; t += step) {
    a.fromBufferAttribute(pos, idx ? idx.getX(t * 3) : t * 3);
    b.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + 1) : t * 3 + 1);
    c.fromBufferAttribute(pos, idx ? idx.getX(t * 3 + 2) : t * 3 + 2);
    const n = b.clone().sub(a).cross(c.clone().sub(a));
    const area = n.length() / 2;
    if (area < 1e-14) continue;
    total += area;
    faces.push({ a: a.clone(), b: b.clone(), c: c.clone(), n: n.normalize(), upTo: total });
  }
  const out: Sample[] = [];
  if (!faces.length) return out;
  let f = 0;
  for (let i = 0; i < want; i++) {
    // Stratified over area, with a fixed low-discrepancy pattern inside each triangle.
    const target = ((i + 0.5) / want) * total;
    while (f < faces.length - 1 && (faces[f] as (typeof faces)[number]).upTo < target) f++;
    const face = faces[f] as (typeof faces)[number];
    let u = (i * 0.754877666) % 1;
    let v = (i * 0.569840291) % 1;
    if (u + v > 1) {
      u = 1 - u;
      v = 1 - v;
    }
    const p = face.a.clone().multiplyScalar(1 - u - v).addScaledVector(face.b, u).addScaledVector(face.c, v);
    out.push({ p, n: face.n });
  }
  return out;
}

const yieldToBrowser = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/**
 * Fill in `axis`, `axisSource` and `order` for every part that a person has not set by hand.
 * Parts whose axis is 'manual' keep it, and an anchor chosen by hand is respected.
 */
export async function solveExplode(parts: StudioPart[], onProgress?: (done: number, total: number) => void): Promise<SolveResult> {
  if (parts.length < 2) return { interlocked: 0, anchor: parts[0] ?? null };

  const all = new THREE.Box3();
  const infos: Info[] = parts.map((part) => {
    part.geometry.computeBoundingBox();
    const box = (part.geometry.boundingBox as THREE.Box3).clone();
    all.union(box);
    return {
      part,
      box,
      centre: box.getCenter(new THREE.Vector3()),
      bvh: new MeshBVH(part.geometry, { indirect: true }),
      samples: sampleFaces(part.geometry, 360),
      dirs: [],
      blocked: [],
      mate: [],
      natural: null,
    };
  });
  const modelCentre = all.getCenter(new THREE.Vector3());
  const radius = Math.max(all.getSize(new THREE.Vector3()).length() / 2, 1e-6);
  const eps = radius * 2e-4;

  // The anchor: whatever a person marked, otherwise the bulkiest part.
  let anchors = infos.filter((i) => i.part.anchor);
  if (!anchors.length) {
    const size = (i: Info): number => {
      const s = i.box.getSize(new THREE.Vector3());
      return s.x * s.y * s.z;
    };
    const best = infos.reduce((a, b) => (size(b) > size(a) ? b : a));
    best.part.anchor = true;
    anchors = [best];
  }

  // Candidate directions per part: the six world axes, the part's own principal axes and radial.
  const ray = new THREE.Ray();
  const swept = new THREE.Box3();
  const hitsAlong = (from: Info, to: Info, d: THREE.Vector3, facing: 1 | -1, max: number): number => {
    // Share of `from`'s faces looking along `facing * d` whose ray in that direction reaches `to`.
    let pool = from.samples.filter((s) => s.n.dot(d) * facing > 0.25);
    if (pool.length < 4) pool = from.samples;
    const step = Math.max(1, Math.floor(pool.length / max));
    let cast = 0;
    let hit = 0;
    ray.direction.copy(d).multiplyScalar(facing);
    for (let s = 0; s < pool.length; s += step) {
      cast++;
      ray.origin.copy((pool[s] as Sample).p).addScaledVector(ray.direction, eps);
      if (ray.intersectsBox(to.box) && to.bvh.raycastFirst(ray, THREE.DoubleSide)) hit++;
    }
    return cast ? hit / cast : 0;
  };

  for (let pi = 0; pi < infos.length; pi++) {
    const info = infos[pi] as Info;
    if (info.part.anchor) continue;
    const cand = WORLD.map((w) => new THREE.Vector3(...w));
    const add = (d: THREE.Vector3): void => {
      if (d.lengthSq() < 1e-8) return;
      d.normalize();
      if (!cand.some((c) => c.dot(d) > 0.97)) cand.push(d);
    };
    const pca = principalAxes(info.samples);
    for (const ax of pca) {
      add(ax.axis.clone());
      add(ax.axis.clone().negate());
    }
    if (pca.length === 3) {
      const [l1, l2, l3] = pca.map((x) => x.spread) as [number, number, number];
      if (l3 < l2 / 3) info.natural = (pca[2] as (typeof pca)[number]).axis; // plate or disc: lifts off along its thickness
      else if (l1 > l2 * 3) info.natural = (pca[0] as (typeof pca)[number]).axis; // rod or bolt: slides along its length
    }
    const radialDir = info.centre.clone().sub(modelCentre);
    add(radialDir.clone());
    add(radialDir.clone().negate());
    if (info.part.axisSource === 'manual' && info.part.axis) {
      // A person chose this direction: analyse it (and its opposite), so ordering still works.
      const d = new THREE.Vector3(...info.part.axis).normalize();
      cand.length = 0;
      cand.push(d, d.clone().negate());
    }
    info.dirs = cand;

    for (const d of cand) {
      const hits = new Map<number, number>();
      // Everything whose box overlaps this part's box swept far along d.
      swept.copy(info.box).expandByPoint(info.box.min.clone().addScaledVector(d, radius * 4));
      swept.expandByPoint(info.box.max.clone().addScaledVector(d, radius * 4));
      for (let qi = 0; qi < infos.length; qi++) {
        if (qi === pi) continue;
        const q = infos[qi] as Info;
        if (!swept.intersectsBox(q.box)) continue;
        // Blocked if this part's leading faces run into q, or q's facing surfaces look straight at this part
        // (the second test catches a small bolt head sitting on a large plate).
        const f = Math.max(hitsAlong(info, q, d, 1, RAYS), hitsAlong(q, info, d, -1, RAYS / 2));
        if (f > 0) hits.set(qi, f);
      }
      info.blocked.push(hits);
    }
    // A direction "lifts the part off its seat" when the opposite direction is blocked.
    info.mate = cand.map((d) => {
      const opposite = cand.findIndex((c) => c.dot(d) < -0.97);
      if (opposite < 0) return 0;
      let sum = 0;
      for (const f of (info.blocked[opposite] as Map<number, number>).values()) sum += f;
      return Math.min(sum, 1);
    });
    onProgress?.(pi + 1, infos.length);
    if (pi % 6 === 5) await yieldToBrowser();
  }

  // Peel: take the outermost part that nothing still in place blocks.
  const present = new Set<number>(infos.map((_, i) => i));
  const todo = new Set<number>(infos.map((_, i) => i).filter((i) => !(infos[i] as Info).part.anchor));
  let order = 1;
  let interlocked = 0;
  while (todo.size) {
    let pick = -1;
    let pickDir = 0;
    let pickRank = -Infinity;
    let pickFree = false;
    for (const pi of todo) {
      const info = infos[pi] as Info;
      const manual = info.part.axisSource === 'manual';
      const rel = info.centre.clone().sub(modelCentre);
      const r = rel.length();
      const radial = r > radius * 0.06 ? rel.clone().divideScalar(r) : new THREE.Vector3(0, 1, 0);
      // Best direction for this part right now.
      let best = -1;
      let bestScore = -Infinity;
      let bestBlock = 0;
      for (let di = 0; di < (manual ? 1 : info.dirs.length); di++) {
        const d = info.dirs[di] as THREE.Vector3;
        let block = 0;
        for (const [qi, f] of info.blocked[di] as Map<number, number>) if (present.has(qi)) block += f;
        const free = block <= FREE;
        const score =
          (free ? 10 : -block * 6) +
          (info.mate[di] as number) * 2 +
          (info.natural && Math.abs(info.natural.dot(d)) > 0.95 ? 1 : 0) +
          d.dot(radial) * 0.8 +
          (di < 6 ? 0.3 : 0) +
          d.y * 0.05;
        if (score > bestScore) {
          bestScore = score;
          best = di;
          bestBlock = block;
        }
      }
      if (best < 0) continue;
      const free = bestBlock <= FREE;
      // Which part goes first: free ones, and of those the one sitting furthest out along its move.
      const d = info.dirs[best] as THREE.Vector3;
      const rank = (free ? 100 : -bestBlock * 10) + rel.dot(d) / radius + bestScore * 0.01;
      if (rank > pickRank) {
        pickRank = rank;
        pick = pi;
        pickDir = best;
        pickFree = free;
      }
    }
    if (pick < 0) break;
    const info = infos[pick] as Info;
    const d = info.dirs[pickDir] as THREE.Vector3;
    if (!pickFree) interlocked++;
    if (info.part.axisSource !== 'manual') {
      info.part.axis = [snap(d.x), snap(d.y), snap(d.z)];
      info.part.axisSource = 'solver';
    }
    info.part.order = order++;
    todo.delete(pick);
    present.delete(pick);
  }
  for (const a of anchors) {
    a.part.order = 0;
    if (a.part.axisSource !== 'manual') {
      a.part.axis = null;
      a.part.axisSource = 'radial';
    }
  }
  return { interlocked, anchor: anchors[0]?.part ?? null };
}

const snap = (x: number): number => {
  const r = Math.round(x * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};
