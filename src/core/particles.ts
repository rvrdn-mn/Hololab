// One pooled additive particle system: dissolve bursts and motion shedding.
import * as THREE from 'three';
import { PALETTE } from '../config';

const MAX = 4000;

export class Particles {
  readonly points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private life = new Float32Array(MAX);
  private ttl = new Float32Array(MAX);
  private base = new Float32Array(MAX * 3);
  private next = 0;
  private alive = 0;

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e3);
    const mat = new THREE.PointsMaterial({
      size: 0.006,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.pos.fill(1e6);
  }

  spawn(p: THREE.Vector3, v: THREE.Vector3, ttl: number, color: number = PALETTE.cyan): void {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.pos[i * 3] = p.x;
    this.pos[i * 3 + 1] = p.y;
    this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = v.x;
    this.vel[i * 3 + 1] = v.y;
    this.vel[i * 3 + 2] = v.z;
    this.base[i * 3] = ((color >> 16) & 255) / 255;
    this.base[i * 3 + 1] = ((color >> 8) & 255) / 255;
    this.base[i * 3 + 2] = (color & 255) / 255;
    this.life[i] = ttl;
    this.ttl[i] = ttl;
    this.alive = Math.max(this.alive, 1);
  }

  /** Dissolve an object: emit particles from its vertices (world space), drifting outwards. */
  burst(object: THREE.Object3D, color: number = PALETTE.amber, count = 420, kick?: THREE.Vector3): void {
    const p = new THREE.Vector3();
    const v = new THREE.Vector3();
    const centre = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
    const meshes: THREE.Mesh[] = [];
    object.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    if (!meshes.length) return;
    for (let n = 0; n < count; n++) {
      const mesh = meshes[n % meshes.length] as THREE.Mesh;
      const attr = mesh.geometry.getAttribute('position');
      if (!attr) continue;
      p.fromBufferAttribute(attr, Math.floor(Math.random() * attr.count)).applyMatrix4(mesh.matrixWorld);
      v.copy(p).sub(centre).normalize().multiplyScalar(0.08 + Math.random() * 0.25);
      v.x += (Math.random() - 0.5) * 0.1;
      v.y += (Math.random() - 0.5) * 0.1 + 0.05;
      v.z += (Math.random() - 0.5) * 0.1;
      if (kick) v.addScaledVector(kick, 0.35 + Math.random() * 0.3);
      this.spawn(p, v, 0.5 + Math.random() * 0.7, color);
    }
  }

  update(dt: number): void {
    if (!this.alive) return;
    let any = 0;
    for (let i = 0; i < MAX; i++) {
      const life = this.life[i] as number;
      if (life <= 0) continue;
      const l = life - dt;
      this.life[i] = l;
      if (l <= 0) {
        this.pos[i * 3] = 1e6;
        this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0;
        continue;
      }
      any++;
      const k = l / (this.ttl[i] as number);
      for (let a = 0; a < 3; a++) {
        const idx = i * 3 + a;
        (this.vel[idx] as number) *= 1 - 1.6 * dt;
        this.pos[idx] = (this.pos[idx] as number) + (this.vel[idx] as number) * dt;
        this.col[idx] = (this.base[idx] as number) * k;
      }
    }
    this.alive = any;
    (this.points.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }
}
