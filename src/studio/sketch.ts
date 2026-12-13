// 2D → 3D without any AI: give a flat outline a thickness.
//   SVG    every path becomes one part, extruded.
//   image  dark shapes on a light background (or the reverse, or shapes on transparency)
//          are traced, and every separate blob becomes one part.
// With "stack" on, the parts are laid on top of each other like a sandwich, so they explode
// along the stacking direction.
import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import type { RawPart } from './importers';
import { plain } from './split';

export interface SketchOptions {
  /** Thickness as a share of the drawing's longest side. */
  thickness: number;
  /** Stack the shapes as layers instead of leaving them side by side. */
  stack: boolean;
  /** Swap what counts as shape and what counts as background (images only). */
  invert: boolean;
}

export const defaultSketch = (): SketchOptions => ({ thickness: 0.08, stack: false, invert: false });

const MAX_SHAPES = 80;

function extrude(shapes: THREE.Shape[], depth: number, layer: number, stack: boolean): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false, curveSegments: 10 });
  // Image and SVG coordinates run downwards; turning about X puts the drawing upright.
  g.rotateX(Math.PI);
  g.translate(0, 0, stack ? layer * depth + depth : depth);
  return plain(g);
}

function extentOf(shapes: THREE.Shape[]): number {
  const box = new THREE.Box2();
  for (const s of shapes) for (const p of s.getPoints(8)) box.expandByPoint(p);
  if (box.isEmpty()) return 0;
  const size = box.getSize(new THREE.Vector2());
  return Math.max(size.x, size.y);
}

export function sketchFromSVG(text: string, opts: SketchOptions, notes: string[]): RawPart[] {
  const data = new SVGLoader().parse(text);
  const items: { shapes: THREE.Shape[]; name: string; color: number | null }[] = [];
  for (const path of data.paths) {
    const shapes = SVGLoader.createShapes(path);
    if (!shapes.length) continue;
    const node = (path.userData as { node?: Element } | undefined)?.node;
    const label = node?.getAttribute('inkscape:label') || node?.id || '';
    items.push({ shapes, name: label.replace(/[_-]+/g, ' ').trim(), color: path.color ? path.color.getHex() : null });
    if (items.length >= MAX_SHAPES) break;
  }
  if (!items.length) throw new Error('No closed shapes were found in that SVG.');
  const extent = Math.max(...items.map((i) => extentOf(i.shapes)), 1e-6);
  const depth = extent * opts.thickness;
  notes.push(`Turned ${items.length} SVG shape${items.length === 1 ? '' : 's'} into 3D by adding thickness. Curved surfaces cannot come from a flat drawing.`);
  return items.map((it, i) => ({
    name: it.name || `Shape ${i + 1}`,
    geometry: extrude(it.shapes, depth, i, opts.stack),
    color: it.color === 0 ? null : it.color,
    group: '',
  }));
}

// ───────────────────────── raster images ─────────────────────────

const TRACE_SIZE = 360;

export async function sketchFromImage(file: Blob, opts: SketchOptions, notes: string[]): Promise<RawPart[]> {
  const bitmap = await createImageBitmap(file);
  const k = Math.min(1, TRACE_SIZE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(2, Math.round(bitmap.width * k));
  const h = Math.max(2, Math.round(bitmap.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not read that image.');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const parts = traceBitmap(rgba, w, h, opts);
  if (!parts.length) throw new Error('No clear shapes were found. Use a dark shape on a plain light background.');
  notes.push(
    `Traced ${parts.length} shape${parts.length === 1 ? '' : 's'} from the picture and added thickness. This gives flat parts with the picture's outline, not a full 3D reconstruction.`,
  );
  return parts;
}

/** Trace the blobs of an RGBA bitmap into extruded parts. Exported for tests. */
export function traceBitmap(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, opts: SketchOptions): RawPart[] {
  const n = w * h;
  // 1. Classify pixels. Transparent images: opaque = shape. Otherwise: whatever differs from the border.
  let transparent = 0;
  for (let i = 0; i < n; i++) if ((rgba[i * 4 + 3] as number) < 128) transparent++;
  const useAlpha = transparent > n * 0.02;
  const lum = new Float32Array(n);
  let lo = 255;
  let hi = 0;
  for (let i = 0; i < n; i++) {
    const l = 0.299 * (rgba[i * 4] as number) + 0.587 * (rgba[i * 4 + 1] as number) + 0.114 * (rgba[i * 4 + 2] as number);
    lum[i] = l;
    if (l < lo) lo = l;
    if (l > hi) hi = l;
  }
  const mid = (lo + hi) / 2;
  const solid = new Uint8Array(n);
  if (useAlpha) {
    for (let i = 0; i < n; i++) solid[i] = (rgba[i * 4 + 3] as number) >= 128 ? 1 : 0;
  } else {
    let darkBorder = 0;
    let border = 0;
    for (let x = 0; x < w; x++) {
      for (const y of [0, h - 1]) {
        border++;
        if ((lum[y * w + x] as number) < mid) darkBorder++;
      }
    }
    for (let y = 0; y < h; y++) {
      for (const x of [0, w - 1]) {
        border++;
        if ((lum[y * w + x] as number) < mid) darkBorder++;
      }
    }
    const bgDark = darkBorder > border / 2;
    for (let i = 0; i < n; i++) solid[i] = (lum[i] as number) < mid !== bgDark ? 1 : 0;
  }
  if (opts.invert) for (let i = 0; i < n; i++) solid[i] = solid[i] ? 0 : 1;

  // 2. Label blobs (4-connected).
  const label = new Int32Array(n);
  const blobs: { id: number; area: number; r: number; g: number; b: number }[] = [];
  const stack: number[] = [];
  for (let start = 0; start < n; start++) {
    if (!solid[start] || label[start]) continue;
    const id = blobs.length + 1;
    const blob = { id, area: 0, r: 0, g: 0, b: 0 };
    label[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop() as number;
      blob.area++;
      blob.r += rgba[i * 4] as number;
      blob.g += rgba[i * 4 + 1] as number;
      blob.b += rgba[i * 4 + 2] as number;
      const x = i % w;
      const y = (i - x) / w;
      if (x > 0 && solid[i - 1] && !label[i - 1]) (label[i - 1] = id), stack.push(i - 1);
      if (x < w - 1 && solid[i + 1] && !label[i + 1]) (label[i + 1] = id), stack.push(i + 1);
      if (y > 0 && solid[i - w] && !label[i - w]) (label[i - w] = id), stack.push(i - w);
      if (y < h - 1 && solid[i + w] && !label[i + w]) (label[i + w] = id), stack.push(i + w);
    }
    blobs.push(blob);
  }
  const minArea = Math.max(12, n * 0.0004);
  const kept = blobs
    .filter((b) => b.area >= minArea)
    .sort((a, b) => b.area - a.area)
    .slice(0, MAX_SHAPES);
  if (!kept.length) return [];

  // 3. Trace each blob's boundary loops and extrude.
  const depth = Math.max(w, h) * opts.thickness;
  const out: RawPart[] = [];
  kept.forEach((blob, layer) => {
    const loops = traceLoops(label, w, h, blob.id);
    const outers = loops.filter((l) => l.area > 0);
    const holes = loops.filter((l) => l.area < 0);
    if (!outers.length) return;
    const shapes = outers.map((o) => ({ shape: new THREE.Shape(o.points.map((p) => new THREE.Vector2(p.x, p.y))), loop: o }));
    for (const hole of holes) {
      const probe = hole.points[0] as THREE.Vector2;
      const home = shapes.find((s) => inside(probe, s.loop.points)) ?? shapes[0];
      home?.shape.holes.push(new THREE.Path(hole.points.map((p) => new THREE.Vector2(p.x, p.y))));
    }
    const color = (Math.round(blob.r / blob.area) << 16) | (Math.round(blob.g / blob.area) << 8) | Math.round(blob.b / blob.area);
    out.push({
      name: `Shape ${out.length + 1}`,
      geometry: extrude(shapes.map((s) => s.shape), depth, layer, opts.stack),
      color: useAlpha ? color : null,
      group: '',
    });
  });
  return out;
}

interface Loop {
  points: THREE.Vector2[];
  /** Signed area in image coordinates: positive for an outline, negative for a hole. */
  area: number;
}

function traceLoops(label: Int32Array, w: number, h: number, id: number): Loop[] {
  const W = w + 1;
  const is = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && label[y * w + x] === id;
  // Directed boundary edges, walking clockwise on screen around solid pixels.
  const next = new Map<number, number[]>();
  const add = (x0: number, y0: number, x1: number, y1: number): void => {
    const a = y0 * W + x0;
    const list = next.get(a);
    if (list) list.push(y1 * W + x1);
    else next.set(a, [y1 * W + x1]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (label[y * w + x] !== id) continue;
      if (!is(x, y - 1)) add(x, y, x + 1, y);
      if (!is(x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!is(x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!is(x - 1, y)) add(x, y + 1, x, y);
    }
  }
  const loops: Loop[] = [];
  for (const [startKey, startList] of next) {
    while (startList.length) {
      const pts: THREE.Vector2[] = [];
      let from = startKey;
      let to = startList.pop() as number;
      pts.push(new THREE.Vector2(from % W, Math.floor(from / W)));
      let guard = 0;
      while (to !== startKey && guard++ < 4_000_000) {
        const fx = from % W;
        const fy = Math.floor(from / W);
        const tx = to % W;
        const ty = Math.floor(to / W);
        pts.push(new THREE.Vector2(tx, ty));
        const options = next.get(to);
        if (!options?.length) break;
        let choice = 0;
        if (options.length > 1) {
          // Two pixels touch at this corner: turn right to stay on the same pixel.
          const dx = tx - fx;
          const dy = ty - fy;
          const rx = -dy;
          const ry = dx;
          const k = options.findIndex((o) => (o % W) - tx === rx && Math.floor(o / W) - ty === ry);
          if (k >= 0) choice = k;
        }
        from = to;
        to = options.splice(choice, 1)[0] as number;
      }
      const simple = simplify(pts);
      if (simple.length >= 3) loops.push({ points: simple, area: signedArea(simple) });
    }
  }
  return loops;
}

function signedArea(p: THREE.Vector2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const u = p[i] as THREE.Vector2;
    const v = p[(i + 1) % p.length] as THREE.Vector2;
    a += u.x * v.y - v.x * u.y;
  }
  return a / 2;
}

function inside(pt: THREE.Vector2, poly: THREE.Vector2[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i] as THREE.Vector2;
    const b = poly[j] as THREE.Vector2;
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** Turn a pixel staircase into a clean outline: Douglas-Peucker, then one round of corner cutting. */
function simplify(points: THREE.Vector2[]): THREE.Vector2[] {
  if (points.length < 8) return points;
  // Split the closed loop at its two most distant points so each half can be simplified as a line.
  let far = 0;
  let best = -1;
  const first = points[0] as THREE.Vector2;
  points.forEach((p, i) => {
    const d = p.distanceToSquared(first);
    if (d > best) {
      best = d;
      far = i;
    }
  });
  const a = rdp(points.slice(0, far + 1), 0.9);
  const b = rdp([...points.slice(far), first], 0.9);
  const ring = [...a.slice(0, -1), ...b.slice(0, -1)];
  if (ring.length < 12) return ring;
  // Chaikin corner cutting softens what is left of the pixel grid.
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i] as THREE.Vector2;
    const q = ring[(i + 1) % ring.length] as THREE.Vector2;
    if (p.distanceTo(q) > 6) {
      // Keep long straight edges straight: cut only close to the corners.
      const t = 1.5 / p.distanceTo(q);
      out.push(p.clone().lerp(q, t), p.clone().lerp(q, 1 - t));
    } else out.push(p.clone().lerp(q, 0.25), p.clone().lerp(q, 0.75));
  }
  return out;
}

function rdp(points: THREE.Vector2[], eps: number): THREE.Vector2[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const todo: [number, number][] = [[0, points.length - 1]];
  while (todo.length) {
    const [s, e] = todo.pop() as [number, number];
    const a = points[s] as THREE.Vector2;
    const b = points[e] as THREE.Vector2;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    let worst = -1;
    let at = -1;
    for (let i = s + 1; i < e; i++) {
      const p = points[i] as THREE.Vector2;
      const d = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (worst > eps && at > 0) {
      keep[at] = 1;
      todo.push([s, at], [at, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
