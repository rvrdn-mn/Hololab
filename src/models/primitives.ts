// Small geometry helpers for the procedural models. Everything returns plain
// non-indexed position+normal geometry so parts can be merged into one mesh each.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type Axis = 'x' | 'y' | 'z';

function clean(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(out.attributes)) {
    if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  }
  return out;
}

function orient(g: THREE.BufferGeometry, axis: Axis): THREE.BufferGeometry {
  if (axis === 'x') g.rotateZ(-Math.PI / 2);
  else if (axis === 'z') g.rotateX(Math.PI / 2);
  return g;
}

export function box(w: number, h: number, d: number, x = 0, y = 0, z = 0): THREE.BufferGeometry {
  return clean(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
}

/** Cylinder whose axis runs along `axis`. `rTop` makes a cone frustum; `open` leaves the ends off. */
export function cyl(
  r: number,
  h: number,
  axis: Axis = 'y',
  x = 0,
  y = 0,
  z = 0,
  opts: { seg?: number; rTop?: number; open?: boolean } = {},
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(opts.rTop ?? r, r, h, opts.seg ?? 28, 1, opts.open ?? false);
  return clean(orient(g, axis).translate(x, y, z));
}

export function torus(
  r: number,
  tube: number,
  axis: Axis = 'z',
  x = 0,
  y = 0,
  z = 0,
  seg = 40,
): THREE.BufferGeometry {
  const g = new THREE.TorusGeometry(r, tube, 8, seg); // lies in the xy plane (axis z)
  if (axis === 'x') g.rotateY(Math.PI / 2);
  else if (axis === 'y') g.rotateX(Math.PI / 2);
  return clean(g.translate(x, y, z));
}

/** A flat ring (washer) with thickness, axis along `axis`. */
export function ring(
  rOuter: number,
  rInner: number,
  h: number,
  axis: Axis = 'z',
  x = 0,
  y = 0,
  z = 0,
  seg = 40,
): THREE.BufferGeometry {
  const shape = new THREE.Shape().absarc(0, 0, rOuter, 0, Math.PI * 2, false);
  shape.holes.push(new THREE.Path().absarc(0, 0, rInner, 0, Math.PI * 2, true));
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: seg });
  g.translate(0, 0, -h / 2); // extruded along z
  if (axis === 'x') g.rotateY(Math.PI / 2);
  else if (axis === 'y') g.rotateX(Math.PI / 2);
  return clean(g.translate(x, y, z));
}

/** Spur gear lying in the xy plane (axis z), centred on the origin. */
export function gear(radius: number, teeth: number, thickness: number, hole = 0): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const depth = Math.min(radius * 0.22, 0.008);
  const steps = teeth * 4;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    const phase = i % 4;
    const r = phase === 1 || phase === 2 ? radius : radius - depth;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }
  if (hole > 0) shape.holes.push(new THREE.Path().absarc(0, 0, hole, 0, Math.PI * 2, true));
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 12 });
  return clean(g.translate(0, 0, -thickness / 2));
}

export function sphere(r: number, x = 0, y = 0, z = 0): THREE.BufferGeometry {
  return clean(new THREE.SphereGeometry(r, 20, 12).translate(x, y, z));
}

/** Merge several helper geometries into one part geometry. */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts.map(clean), false);
  if (!merged) throw new Error('could not merge part geometry');
  for (const p of parts) p.dispose();
  return merged;
}

/** Rotate a geometry about the origin (Euler XYZ, radians) — chainable. */
export function rot(g: THREE.BufferGeometry, rx: number, ry: number, rz: number): THREE.BufferGeometry {
  return g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
}

export function move(g: THREE.BufferGeometry, x: number, y: number, z: number): THREE.BufferGeometry {
  return g.translate(x, y, z);
}
