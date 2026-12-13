// 3D strokes: sampled points → Ramer–Douglas–Peucker → CatmullRom curve → glowing tube.
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { PALETTE } from '../config';
import type { Vec3 } from '../models/types';

export interface StrokeData {
  points: Vec3[];
  color: number;
  radius: number;
}

export const STROKE_COLORS = [PALETTE.cyan, PALETTE.amber, 0xff5fd2, 0x7dff9b, PALETTE.white] as const;

/** Ramer–Douglas–Peucker in 3D (iterative). Keeps the end points. */
export function simplify(points: THREE.Vector3[], epsilon: number): THREE.Vector3[] {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  const ab = new THREE.Vector3();
  const ap = new THREE.Vector3();
  while (stack.length) {
    const [a, b] = stack.pop() as [number, number];
    let worst = -1;
    let worstD = epsilon;
    ab.copy(points[b]!).sub(points[a]!);
    const len2 = ab.lengthSq();
    for (let i = a + 1; i < b; i++) {
      ap.copy(points[i]!).sub(points[a]!);
      const t = len2 > 0 ? THREE.MathUtils.clamp(ap.dot(ab) / len2, 0, 1) : 0;
      const d = ap.addScaledVector(ab, -t).length();
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst > 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

function tubeGeometry(points: THREE.Vector3[], radius: number): THREE.BufferGeometry {
  if (points.length < 2) return new THREE.SphereGeometry(radius * 1.4, 10, 8).translate(points[0]!.x, points[0]!.y, points[0]!.z);
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  let length = 0;
  for (let i = 1; i < points.length; i++) length += points[i]!.distanceTo(points[i - 1]!);
  const segments = THREE.MathUtils.clamp(Math.round(length / (radius * 1.2)), 4, 700);
  return new THREE.TubeGeometry(curve, segments, radius, 6, false);
}

export class Stroke {
  readonly points: THREE.Vector3[] = [];
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;

  constructor(
    readonly color: number,
    readonly radius: number,
  ) {
    this.mesh = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    );
    this.mesh.frustumCulled = false;
  }

  rebuild(points: THREE.Vector3[] = this.points): void {
    this.mesh.geometry.dispose();
    this.mesh.geometry = points.length ? tubeGeometry(points, this.radius) : new THREE.BufferGeometry();
  }

  /** Simplify and build the final tube. Returns false if the stroke is too small to keep. */
  finish(): boolean {
    const simple = simplify(this.points, this.radius * 0.45);
    let length = 0;
    for (let i = 1; i < simple.length; i++) length += simple[i]!.distanceTo(simple[i - 1]!);
    if (simple.length < 2 || length < this.radius * 3) return false;
    this.points.length = 0;
    this.points.push(...simple);
    this.rebuild();
    return true;
  }

  get length(): number {
    let l = 0;
    for (let i = 1; i < this.points.length; i++) l += this.points[i]!.distanceTo(this.points[i - 1]!);
    return l;
  }

  data(): StrokeData {
    return { points: this.points.map((p) => p.toArray() as Vec3), color: this.color, radius: this.radius };
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

export class Strokes {
  /** Lives inside the stage, so strokes rotate and zoom with the model. */
  readonly group = new THREE.Group();
  readonly list: Stroke[] = [];
  colorIndex = 0;

  get color(): number {
    return STROKE_COLORS[this.colorIndex % STROKE_COLORS.length]!;
  }

  cycleColor(): number {
    this.colorIndex = (this.colorIndex + 1) % STROKE_COLORS.length;
    return this.color;
  }

  create(radius: number): Stroke {
    const s = new Stroke(this.color, radius);
    this.group.add(s.mesh);
    return s;
  }

  add(stroke: Stroke): void {
    if (!this.list.includes(stroke)) this.list.push(stroke);
    this.group.add(stroke.mesh);
  }

  remove(stroke: Stroke): void {
    const i = this.list.indexOf(stroke);
    if (i >= 0) this.list.splice(i, 1);
    this.group.remove(stroke.mesh);
  }

  /** Remove everything; returns the removed strokes so the action can be undone. */
  clear(): Stroke[] {
    const all = [...this.list];
    for (const s of all) this.remove(s);
    return all;
  }

  get triangles(): number {
    return this.list.reduce((n, s) => n + (s.mesh.geometry.index?.count ?? 0) / 3, 0);
  }

  save(): StrokeData[] {
    return this.list.map((s) => s.data());
  }

  load(data: StrokeData[]): void {
    for (const s of this.clear()) s.dispose();
    for (const d of data) {
      const stroke = new Stroke(d.color, d.radius);
      stroke.points.push(...d.points.map((p) => new THREE.Vector3(...p)));
      stroke.rebuild();
      this.add(stroke);
    }
  }

  /** Export all strokes as a binary glTF. */
  async exportGLB(): Promise<Blob | null> {
    if (!this.list.length) return null;
    const scene = new THREE.Scene();
    this.list.forEach((s, i) => {
      const mesh = new THREE.Mesh(
        s.mesh.geometry,
        new THREE.MeshStandardMaterial({ color: s.color, emissive: s.color, emissiveIntensity: 1 }),
      );
      mesh.name = `stroke-${i + 1}`;
      scene.add(mesh);
    });
    const buffer = (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
    return new Blob([buffer], { type: 'model/gltf-binary' });
  }
}
