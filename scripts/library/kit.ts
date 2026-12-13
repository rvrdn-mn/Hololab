// A small kit for building library models in code: boxes, cylinders, tubes, revolved
// profiles, gears, blade rows and springs. Everything is in metres, Y is up, and every
// function returns plain geometry (position + normal) already placed in model space.
import * as THREE from 'three';
import { mergeGeometry, plain } from '../../src/studio/split';
import type { Vec3 } from '../../src/studio/types';

export type Axis = 'x' | 'y' | 'z';
export type G = THREE.BufferGeometry;

export interface PartSpec {
  name: string;
  kind?: string;
  material: string;
  does: string;
  connects: string;
  /** Explode direction. Leave out for centre-outward. */
  axis?: Vec3;
  anchor?: boolean;
  group?: string;
  geometry: G;
}

export interface ModelSpec {
  id: string;
  name: string;
  parts: PartSpec[];
}

export const TAU = Math.PI * 2;

/** Turn something built along +Y so it lies along the given axis, then move it. */
export function place(g: G, axis: Axis, at: Vec3 = [0, 0, 0]): G {
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(at[0], at[1], at[2]);
  return outward(plain(g));
}

/** Make sure a closed shape's faces point outward (some generators wind them inward). */
export function outward(g: G): G {
  const p = (g.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  let vol = 0;
  for (let t = 0; t < p.length; t += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.subarray(t, t + 9) as unknown as number[];
    vol += (ax as number) * ((by as number) * (cz as number) - (bz as number) * (cy as number)) -
      (ay as number) * ((bx as number) * (cz as number) - (bz as number) * (cx as number)) +
      (az as number) * ((bx as number) * (cy as number) - (by as number) * (cx as number));
  }
  if (vol >= 0) return g;
  const n = (g.getAttribute('normal') as THREE.BufferAttribute).array as Float32Array;
  for (const a of [p, n]) {
    for (let t = 0; t < a.length; t += 9) {
      for (let k = 0; k < 3; k++) {
        const tmp = a[t + 3 + k] as number;
        a[t + 3 + k] = a[t + 6 + k] as number;
        a[t + 6 + k] = tmp;
      }
    }
  }
  for (let i = 0; i < n.length; i++) n[i] = -(n[i] as number);
  return g;
}

export const merge = (list: G[]): G => mergeGeometry(list);

export const box = (w: number, h: number, d: number, at: Vec3 = [0, 0, 0]): G => plain(new THREE.BoxGeometry(w, h, d).translate(at[0], at[1], at[2]));

export const cyl = (r: number, len: number, axis: Axis = 'y', at: Vec3 = [0, 0, 0], seg = 32): G =>
  place(new THREE.CylinderGeometry(r, r, len, seg), axis, at);

export const cone = (r0: number, r1: number, len: number, axis: Axis = 'y', at: Vec3 = [0, 0, 0], seg = 32): G =>
  place(new THREE.CylinderGeometry(r1, r0, len, seg), axis, at);

export const sphere = (r: number, at: Vec3 = [0, 0, 0], seg = 20): G => plain(new THREE.SphereGeometry(r, seg, Math.round(seg * 0.7)).translate(at[0], at[1], at[2]));

export const torus = (R: number, r: number, axis: Axis = 'y', at: Vec3 = [0, 0, 0], seg = 40): G =>
  place(new THREE.TorusGeometry(R, r, 12, seg).rotateX(Math.PI / 2), axis, at);

/** Revolve a closed profile of [radius, height] points around the axis. */
export function lathe(profile: [number, number][], axis: Axis = 'y', at: Vec3 = [0, 0, 0], seg = 48, smooth = false): G {
  const pts = profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0), y));
  const first = pts[0] as THREE.Vector2;
  const last = pts[pts.length - 1] as THREE.Vector2;
  if (first.distanceTo(last) > 1e-9) pts.push(first.clone());
  const g = new THREE.LatheGeometry(pts, seg);
  // Smooth is for glass and domes, where the profile is one continuous curve.
  if (smooth) return place(g, axis, at);
  // Flat-shade the profile corners: lathe normals are smoothed along the profile, which blurs sharp rims.
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return place(flat, axis, at);
}

/** A hollow cylinder. */
export const tube = (rOuter: number, rInner: number, len: number, axis: Axis = 'y', at: Vec3 = [0, 0, 0], seg = 48): G =>
  lathe(
    [
      [rInner, -len / 2],
      [rOuter, -len / 2],
      [rOuter, len / 2],
      [rInner, len / 2],
    ],
    axis,
    at,
    seg,
  );

/** Extrude a flat outline (drawn in X/Y) to a thickness centred on the axis. */
export function extrude(outline: [number, number][], depth: number, axis: Axis = 'z', at: Vec3 = [0, 0, 0], holes: [number, number][][] = []): G {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 8 });
  g.translate(0, 0, -depth / 2); // centred, lying along Z
  g.rotateX(-Math.PI / 2); // now along Y, so place() can aim it
  return place(g, axis, at);
}

export const circle = (r: number, n = 32, cx = 0, cy = 0): [number, number][] =>
  Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * TAU), cy + r * Math.sin((i / n) * TAU)] as [number, number]);

/** A spur gear: `teeth` trapezoid teeth between root and tip radius, with a bore. */
export function gear(teeth: number, tipR: number, rootR: number, thickness: number, bore: number, axis: Axis = 'z', at: Vec3 = [0, 0, 0], phase = 0): G {
  const pts: [number, number][] = [];
  const step = TAU / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = phase + i * step;
    for (const [f, r] of [
      [-0.25, rootR],
      [-0.12, tipR],
      [0.12, tipR],
      [0.25, rootR],
    ] as const) {
      pts.push([r * Math.cos(a + f * step), r * Math.sin(a + f * step)]);
    }
  }
  return extrude(pts, thickness, axis, at, bore > 0 ? [circle(bore, 24).reverse()] : []);
}

/** An internal (ring) gear: teeth point inward. */
export function ringGear(teeth: number, tipR: number, rootR: number, outerR: number, thickness: number, axis: Axis = 'z', at: Vec3 = [0, 0, 0]): G {
  const inner: [number, number][] = [];
  const step = TAU / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step;
    for (const [f, r] of [
      [-0.25, rootR],
      [-0.12, tipR],
      [0.12, tipR],
      [0.25, rootR],
    ] as const) {
      inner.push([r * Math.cos(a + f * step), r * Math.sin(a + f * step)]);
    }
  }
  return extrude(circle(outerR, 64), thickness, axis, at, [inner.reverse()]);
}

/** A slice of a ring (a curved magnet, a brake pad): from angle a0 to a1, in the X/Y plane, extruded along the axis. */
export function arcBlock(rInner: number, rOuter: number, a0: number, a1: number, depth: number, axis: Axis = 'z', at: Vec3 = [0, 0, 0]): G {
  const n = Math.max(4, Math.round(((a1 - a0) / TAU) * 48));
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push([rOuter * Math.cos(a), rOuter * Math.sin(a)]);
  }
  for (let i = n; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push([rInner * Math.cos(a), rInner * Math.sin(a)]);
  }
  return extrude(pts, depth, axis, at);
}

/**
 * A row of blades around a hub, as one geometry: `count` flat blades from hubR to tipR,
 * each `chord` wide and twisted by `pitch` radians. The row spins about `axis`.
 */
export function bladeRow(count: number, hubR: number, tipR: number, chord: number, thick: number, pitch: number, axis: Axis = 'x', at: Vec3 = [0, 0, 0]): G {
  const blades: G[] = [];
  const span = tipR - hubR;
  for (let i = 0; i < count; i++) {
    // Built for a row spinning about Y: the blade stands along +X, its chord along Y, twisted about X.
    const b = new THREE.BoxGeometry(span, chord, thick, 3, 1, 1);
    const pos = b.getAttribute('position') as THREE.BufferAttribute;
    for (let v = 0; v < pos.count; v++) {
      // More twist at the root than at the tip, like a real blade.
      const t = (pos.getX(v) + span / 2) / span;
      const a = pitch * (1.25 - 0.5 * t);
      const y = pos.getY(v);
      const z = pos.getZ(v);
      pos.setY(v, y * Math.cos(a) - z * Math.sin(a));
      pos.setZ(v, y * Math.sin(a) + z * Math.cos(a));
    }
    b.computeVertexNormals();
    b.translate(hubR + span / 2, 0, 0);
    b.rotateY((i / count) * TAU);
    blades.push(plain(b));
  }
  return place(merge(blades), axis, at);
}

/** A coil spring along the axis. */
export function spring(radius: number, wire: number, length: number, turns: number, axis: Axis = 'y', at: Vec3 = [0, 0, 0]): G {
  const pts: THREE.Vector3[] = [];
  const n = Math.round(turns * 24);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push(new THREE.Vector3(radius * Math.cos(t * turns * TAU), (t - 0.5) * length, radius * Math.sin(t * turns * TAU)));
  }
  return place(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, wire, 8, false), axis, at);
}

/** Copies of a geometry spaced evenly around an axis through the origin. */
export function around(count: number, axis: Axis, make: (angle: number, i: number) => G): G[] {
  const out: G[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU;
    const g = make(a, i);
    if (axis === 'x') g.rotateX(a);
    else if (axis === 'y') g.rotateY(a);
    else g.rotateZ(a);
    out.push(plain(g));
  }
  return out;
}

/** A hex-head bolt along the axis: `at` is the underside of the head, the shank runs in the negative direction. */
export function bolt(headR: number, headH: number, shankR: number, shankLen: number, axis: Axis = 'y', at: Vec3 = [0, 0, 0], flip = false): G {
  const head = new THREE.CylinderGeometry(headR, headR, headH, 6).translate(0, headH / 2, 0);
  const shank = new THREE.CylinderGeometry(shankR, shankR, shankLen, 12).translate(0, -shankLen / 2, 0);
  const g = merge([plain(head), plain(shank)]);
  if (flip) g.rotateX(Math.PI);
  return place(g, axis, at);
}
