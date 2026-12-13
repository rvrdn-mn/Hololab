// Assembly: a live instance of a ModelDef. Owns the part meshes, slots and sockets,
// the sprung explode layout, labels, the ghost preview and part add/remove.
import * as THREE from 'three';
import { PALETTE, SPRING, TUNING } from '../config';
import type { ModelDef, PartDef, SpareDef, Vec3 } from '../models/types';
import { damp } from './filters';
import { lookFor } from './looks';
import { edgeMaterial, glowLine, setGlow, solidFromFile, solidMaterial } from './materials';
import type { Particles } from './particles';
import { TextSprite } from './text';

export type PartState = 'attached' | 'held' | 'free' | 'removed';

export interface Slot {
  id: string;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  accepts: string[];
  axis: THREE.Vector3 | null;
  anchor: boolean;
  occupant: PartInstance | null;
  /** Explode direction (model space) and travel in metres at 100 %. */
  dir: THREE.Vector3;
  travel: number;
}

export interface PartSave {
  uid: string;
  def: string;
  spare: boolean;
  state: PartState;
  slot: string | null;
  pos: Vec3;
  quat: [number, number, number, number];
}

export interface AssemblySave {
  model: string;
  explode: number;
  running: boolean;
  parts: PartSave[];
}

// Label height as seen from 1 m (labels keep a constant apparent size at any distance).
const LABEL_HEIGHT = 0.0255;
/** Explode travel at 100 %, in model radii. */
const EXPLODE_TRAVEL = 2.4;
/** Extra share of the travel between parts that leave along the same line. */
const CLUSTER_STEP = 0.28;
type LabelTag = { p: PartInstance; alpha: number; from: THREE.Vector3; to: THREE.Vector3 };

const vA = new THREE.Vector3();
const vB = new THREE.Vector3();
const vC = new THREE.Vector3();
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();

export class PartInstance {
  readonly holder = new THREE.Group();
  /** Animation node (mechanism motion) between the holder and the mesh. */
  readonly inner = new THREE.Group();
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  readonly edges: THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
  readonly kind: string;
  readonly centre = new THREE.Vector3(); // geometry bbox centre, part-local
  readonly half = new THREE.Vector3();
  readonly radius: number;
  state: PartState = 'attached';
  slot: Slot | null = null;
  /** The slot this part last sat in — where undo and "rebuild" put it back. */
  lastSlot: Slot | null = null;
  vel = new THREE.Vector3();
  freePos = new THREE.Vector3();
  freeQuat = new THREE.Quaternion();
  /** Per-part explode amount: follows the assembly target after `delay` seconds (stagger). */
  e = 0;
  delay = 0;
  fade = 0;
  fadeDelay = 0;
  glow = 0;
  glowTarget = 0;
  label: TextSprite;
  /** Slide-out constraint while a part is pulled from the assembled model. */
  slide: { origin: THREE.Vector3; axis: THREE.Vector3 } | null = null;
  grabOffset = new THREE.Vector3();
  /** Extra label height (world m) so tags of look-alike parts (bolts…) fan out instead of stacking. */
  labelLift = 0;
  /** Depth weighting of the hand currently holding this part (1 = measured depth). */
  zWeight = 1;

  constructor(
    readonly uid: string,
    readonly def: PartDef | SpareDef,
    readonly isSpare: boolean,
    public index: number,
  ) {
    this.kind = def.kind ?? def.id;
    const geo = def.geometry();
    geo.computeBoundingBox();
    const bb = geo.boundingBox as THREE.Box3;
    bb.getCenter(this.centre);
    bb.getSize(this.half).multiplyScalar(0.5);
    this.radius = this.half.length();
    const look = lookFor({ ...def, material: def.info.material }, index - 1);
    this.mesh = new THREE.Mesh(geo, def.appearance ? solidFromFile(def.appearance, look) : solidMaterial(look));
    // Fine dark seams along sharp edges, in a deep shade of the part's own colour.
    this.edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geo, 24),
      edgeMaterial(new THREE.Color(look.color).multiplyScalar(0.3).getHex(), 0, false),
    );
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.userData.part = this;
    this.inner.add(this.mesh, this.edges);
    this.holder.add(this.inner);
    this.label = new TextSprite([{ text: this.labelText() }], 0.017, {
      fontPx: 30,
      padding: 10,
      frame: true,
      background: 'rgba(5,8,13,0.55)',
    });
    this.label.center.set(0, 0.5);
    this.label.material.sizeAttenuation = false;
    this.label.opacity = 0;
  }

  get name(): string {
    return this.def.name;
  }

  labelText(): string {
    return `${String(this.index).padStart(2, '0')} · ${this.def.name}`;
  }

  get triangles(): number {
    const g = this.mesh.geometry;
    return (g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3;
  }

  /** Centre of the part in world space. */
  worldCentre(out: THREE.Vector3): THREE.Vector3 {
    return this.holder.localToWorld(out.copy(this.centre));
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.edges.geometry.dispose();
    this.edges.material.dispose();
    this.label.dispose();
  }
}

export class Assembly {
  readonly root = new THREE.Group();
  readonly parts: PartInstance[] = [];
  readonly slots: Slot[] = [];
  /** Removed parts, oldest first — the inventory's Removed tray. */
  readonly removed: PartInstance[] = [];
  readonly spareLeft = new Map<string, number>();
  readonly centre = new THREE.Vector3();
  radius = 0.2;
  /** Bounding radius of the fully exploded layout (model units), for fit-to-view. */
  explodedRadius = 0.3;
  explodeTarget = 0;
  /** Smoothed explode amount, for the HUD and labels. */
  explodeShown = 0;
  /** Middle of the fully exploded layout (model space); the model shifts towards it as it opens. */
  readonly explodedCentre = new THREE.Vector3();
  running = false;
  mechTime = 0;
  labelsOn = true;

  private partGroup = new THREE.Group();
  private labelGroup = new THREE.Group();
  private leaders: THREE.LineSegments;
  private leaderPos: Float32Array;
  private ghost: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private uidCounter = 0;
  private time = 0;

  constructor(
    readonly def: ModelDef,
    private particles: Particles,
  ) {
    this.root.name = `assembly:${def.id}`;
    this.leaderPos = new Float32Array(512 * 6);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(this.leaderPos, 3));
    this.leaders = new THREE.LineSegments(lg, glowLine(PALETTE.cyan, 0.45));
    this.leaders.frustumCulled = false;
    this.ghost = new THREE.LineSegments(new THREE.BufferGeometry(), glowLine(PALETTE.amber, 0.6));
    this.ghost.visible = false;
    this.root.add(this.partGroup, this.leaders, this.labelGroup, this.ghost);

    for (const s of def.sockets) {
      this.slots.push(this.makeSlot(s.id, s.position, s.rotation, s.accepts, s.axis, false));
    }
    def.parts.forEach((p, i) => {
      const slot = this.makeSlot(p.id, p.position, p.rotation, [p.kind ?? p.id], p.axis, !!p.anchor);
      this.slots.push(slot);
      const part = this.createPart(p, false, i + 1);
      this.seat(part, slot);
    });
    for (const s of def.spares) this.spareLeft.set(s.id, s.count ?? 1);
    const seen = new Map<string, number>();
    for (const p of this.parts) {
      const key = `${p.kind}:${(p.slot?.position.x ?? 0) < 0 ? 'l' : 'r'}`;
      const rank = seen.get(key) ?? 0;
      seen.set(key, rank + 1);
      p.labelLift = rank * LABEL_HEIGHT * 1.2;
    }
    this.layout();
    this.playAssemble();
    this.def.animate?.(0, this.slotNode);
  }

  // ───────────────────────── construction ─────────────────────────

  private makeSlot(
    id: string,
    position: Vec3,
    rotation: Vec3 | undefined,
    accepts: string[],
    axis: Vec3 | undefined,
    anchor: boolean,
  ): Slot {
    return {
      id,
      position: new THREE.Vector3(...position),
      quaternion: new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rotation ?? [0, 0, 0]))),
      accepts,
      axis: axis ? new THREE.Vector3(...axis).normalize() : null,
      anchor,
      occupant: null,
      dir: new THREE.Vector3(0, 1, 0),
      travel: 0,
    };
  }

  private createPart(def: PartDef | SpareDef, isSpare: boolean, index: number, uid?: string): PartInstance {
    const part = new PartInstance(uid ?? `${def.id}#${++this.uidCounter}`, def, isSpare, index);
    this.parts.push(part);
    this.partGroup.add(part.holder);
    this.labelGroup.add(part.label);
    return part;
  }

  private seat(part: PartInstance, slot: Slot): void {
    if (part.slot) part.slot.occupant = null;
    slot.occupant = part;
    part.slot = slot;
    part.lastSlot = slot;
    part.state = 'attached';
    part.slide = null;
  }

  private slotNode = (id: string): THREE.Object3D | undefined => {
    const s = this.slots.find((x) => x.id === id);
    return s?.occupant && s.occupant.state === 'attached' ? s.occupant.inner : undefined;
  };

  /** Fly the parts in from an over-exploded cloud, staggered: the "assembles part by part" intro. */
  private playAssemble(): void {
    this.parts.forEach((p, i) => {
      if (!p.slot) return;
      const s = p.slot;
      p.holder.position
        .copy(s.position)
        .addScaledVector(s.dir, Math.max(s.travel, this.radius) * 1.7)
        .add(vA.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(this.radius * 0.5));
      p.fade = 0;
      p.fadeDelay = i * 0.05;
      p.delay = i * 0.05;
      p.e = 1.7;
    });
  }

  // ───────────────────────── explode layout ─────────────────────────

  /** Recompute explode directions and stepped travel distances for every slot. */
  layout(): void {
    const box = new THREE.Box3();
    const occupied = this.slots.filter((s) => s.occupant);
    for (const s of occupied) {
      const p = s.occupant as PartInstance;
      vA.copy(p.centre).applyQuaternion(s.quaternion).add(s.position);
      box.expandByPoint(vB.copy(vA).sub(p.half));
      box.expandByPoint(vB.copy(vA).add(p.half));
    }
    if (box.isEmpty()) return;
    box.getCenter(this.centre);
    this.radius = Math.max(box.getSize(vA).length() / 2, 0.02);
    // How far parts fly at 100 %. (It was 1.5 radii; with the view shrinking to fit as well,
    // the parts hardly seemed to move apart.)
    const T = this.radius * EXPLODE_TRAVEL;

    interface Item {
      slot: Slot;
      c: THREE.Vector3;
      f: number;
      proj: number;
      ext: number;
      lat: number;
    }
    const items: Item[] = [];
    for (const s of this.slots) {
      const p = s.occupant;
      const c = p ? p.centre.clone().applyQuaternion(s.quaternion).add(s.position) : s.position.clone();
      const rel = c.clone().sub(this.centre);
      const r = rel.length();
      if (s.anchor) {
        s.travel = 0;
        s.dir.copy(r > 1e-4 ? rel.normalize() : vA.set(0, -1, 0));
        continue;
      }
      if (s.axis) s.dir.copy(s.axis);
      else if (r > this.radius * 0.06) s.dir.copy(rel).normalize();
      else s.dir.set(0, 1, 0); // coincident centres and no per-part axis
      const half = p ? p.half : vA.set(0.01, 0.01, 0.01);
      const ext = Math.abs(half.x * s.dir.x) + Math.abs(half.y * s.dir.y) + Math.abs(half.z * s.dir.z);
      const lat = Math.sqrt(Math.max(half.lengthSq() - ext * ext, 0));
      items.push({
        slot: s,
        c,
        f: 0.5 + 0.5 * Math.min(r / this.radius, 1),
        proj: c.clone().sub(this.centre).dot(s.dir),
        ext,
        lat,
      });
    }

    // Parts that leave along (nearly) the same axis get stepped distances so they clear each other.
    const clusters: Item[][] = [];
    for (const it of items) {
      const home = clusters.find((cl) => (cl[0] as Item).slot.dir.dot(it.slot.dir) > 0.93);
      if (home) home.push(it);
      else clusters.push([it]);
    }
    // Clear air between parts that leave along the same line (a fan's stages, a stack of
    // discs), so each one can be seen and grabbed on its own.
    const GAP = Math.max(0.012, this.radius * 0.28);
    for (const cl of clusters) {
      cl.sort((a, b) => a.proj - b.proj);
      for (let i = 1; i < cl.length; i++) {
        const b = cl[i] as Item;
        for (let k = 0; k < i; k++) {
          const a = cl[k] as Item;
          vA.copy(b.c).sub(a.c);
          const along = vA.dot(b.slot.dir);
          const lateral = Math.sqrt(Math.max(vA.lengthSq() - along * along, 0));
          if (lateral > a.lat + b.lat) continue; // side by side: no collision possible
          const need = a.ext + b.ext + GAP - (b.proj - a.proj);
          // At least a fixed step apart too, so a stack of thin parts fans out evenly instead
          // of moving off as one clump.
          b.f = Math.max(b.f, a.f + Math.max(need / T, CLUSTER_STEP));
        }
      }
    }
    const spread = new THREE.Box3();
    for (const it of items) {
      it.slot.travel = T * it.f;
      if (it.slot.occupant) {
        vA.copy(it.c).addScaledVector(it.slot.dir, it.slot.travel);
        const r = it.slot.occupant.radius;
        spread.expandByPoint(vB.copy(vA).addScalar(r)).expandByPoint(vB.copy(vA).addScalar(-r));
      }
    }
    // The anchor and anything that does not move count too.
    spread.union(box);
    // Many models fly apart mostly one way (an engine's head and bolts go up). The model is
    // moved so the middle of the exploded layout, not of the closed model, is in the middle
    // of the view.
    spread.getCenter(this.explodedCentre);
    let reach = this.radius;
    spread.getSize(vA);
    reach = Math.max(reach, vA.length() / 2);
    this.explodedRadius = reach;
  }

  /** Radius (model units) of the removal ring: always outside the current exploded layout. */
  get ringRadius(): number {
    const closed = this.radius * 1.5;
    const open = Math.max(closed, this.explodedRadius * 1.2);
    return closed + (open - closed) * this.explodeShown;
  }

  /** Centre (model units) of the removal ring: moves with the layout as the model explodes. */
  ringCentre(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.centre).lerp(this.explodedCentre, this.explodeShown);
  }

  get triangles(): number {
    return this.parts.reduce((n, p) => n + (p.state === 'removed' ? 0 : p.triangles), 0);
  }

  get materials(): THREE.Material[] {
    return this.parts.flatMap((p) => [p.mesh.material, p.edges.material]);
  }

  // ───────────────────────── explode ─────────────────────────

  /** Set the explode amount (0–1). With `stagger`, parts follow 30 ms apart. */
  setExplode(value: number, stagger = false): void {
    this.explodeTarget = THREE.MathUtils.clamp(value, 0, 1);
    let i = 0;
    for (const p of this.parts) {
      if (p.state !== 'attached') continue;
      p.delay = stagger ? (i++ * SPRING.staggerMs) / 1000 : 0;
    }
  }

  // ───────────────────────── queries ─────────────────────────

  get worldScale(): number {
    return this.root.getWorldScale(vC).x;
  }

  /** The grabbable part nearest to a world point, or null. Depth can be down-weighted for mono input. */
  nearest(point: THREE.Vector3, maxDist: number = TUNING.grabRadius, zWeight = 1): PartInstance | null {
    const scale = this.worldScale;
    let best: PartInstance | null = null;
    let bestScore = Infinity;
    for (const p of this.parts) {
      if (p.state === 'removed' || p.state === 'held' || p.fade < 0.5) continue;
      p.worldCentre(vA).sub(point);
      vA.z *= zWeight;
      const d = vA.length();
      const r = p.radius * scale;
      if (d - r * 0.9 > maxDist) continue;
      const score = d - r * 0.5 + (p.slot?.anchor ? 0.06 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  /** Mouse picking. */
  pick(raycaster: THREE.Raycaster): PartInstance | null {
    const meshes = this.parts.filter((p) => p.state !== 'removed' && p.fade > 0.5).map((p) => p.mesh);
    const hits = raycaster.intersectObjects(meshes, false);
    // Prefer non-anchor parts among the first few hits so inner parts can be reached behind the body.
    let first: PartInstance | null = null;
    for (const h of hits.slice(0, 4)) {
      const part = h.object.userData.part as PartInstance;
      first ??= part;
      if (!part.slot?.anchor) return part;
    }
    return first;
  }

  /** Current position of a slot (model space), including the explode offset. */
  slotPosition(slot: Slot, out: THREE.Vector3, e = this.explodeTarget): THREE.Vector3 {
    return out.copy(slot.position).addScaledVector(slot.dir, slot.travel * e);
  }

  /**
   * The vacant slot that accepts this part and is nearest to it, with its world distance.
   * Depth error is down-weighted by the holding hand's zWeight (estimated depth is vague).
   * With the model exploded a slot can be reached in two places: where the part sits in the
   * exploded view, and where it goes in the closed model (people naturally put a part back
   * into the body). `e` says which of the two was nearer.
   */
  candidateSlot(part: PartInstance): { slot: Slot; distance: number; e: number } | null {
    let best: { slot: Slot; distance: number; e: number } | null = null;
    this.root.localToWorld(vB.copy(part.holder.position));
    const spots = this.explodeTarget > 0.05 ? [this.explodeTarget, 0] : [this.explodeTarget];
    for (const s of this.slots) {
      if (s.occupant || !s.accepts.includes(part.kind)) continue;
      for (const e of spots) {
        this.root.localToWorld(this.slotPosition(s, vA, e)).sub(vB);
        vA.z *= part.zWeight;
        const d = vA.length();
        if (!best || d < best.distance) best = { slot: s, distance: d, e };
      }
    }
    return best;
  }

  findPart(uid: string): PartInstance | undefined {
    return this.parts.find((p) => p.uid === uid);
  }

  // ───────────────────────── holding parts ─────────────────────────

  /** Start holding a part at a world-space grab point. */
  hold(part: PartInstance, grabWorld: THREE.Vector3): void {
    const wasSeated = part.state === 'attached' && part.slot;
    const local = this.root.worldToLocal(vA.copy(grabWorld));
    part.grabOffset.copy(part.holder.position).sub(local);
    part.slide = null;
    if (wasSeated && part.slot && this.explodeShown < 0.3 && part.slot.travel > 0) {
      // Assembled view: the part first slides out along its explode axis.
      part.slide = { origin: part.holder.position.clone(), axis: part.slot.dir.clone() };
    }
    if (part.slot) {
      part.slot.occupant = null;
      part.slot = null;
    }
    const tray = this.removed.indexOf(part);
    if (tray >= 0) this.removed.splice(tray, 1);
    part.state = 'held';
    part.holder.visible = true;
    part.fade = Math.max(part.fade, 0.6);
    part.fadeDelay = 0;
    part.inner.position.set(0, 0, 0);
  }

  /** Move a held part so its grab point follows `grabWorld` (world space). */
  moveHeld(part: PartInstance, grabWorld: THREE.Vector3, dt: number): void {
    const target = this.root.worldToLocal(vA.copy(grabWorld)).add(part.grabOffset);
    if (part.slide) {
      const scale = this.worldScale;
      vB.copy(target).sub(part.slide.origin);
      const along = Math.max(vB.dot(part.slide.axis), 0);
      const off = Math.sqrt(Math.max(vB.lengthSq() - along * along, 0));
      if (along * scale > 0.06 || off * scale > 0.13) part.slide = null;
      else target.copy(part.slide.origin).addScaledVector(part.slide.axis, along);
    }
    vB.copy(part.holder.position);
    part.holder.position.lerp(target, 1 - Math.exp(-28 * dt));
    part.vel.copy(part.holder.position).sub(vB).divideScalar(Math.max(dt, 1e-3));
  }

  /** Spin a held part by a world-space rotation delta (the hand turning). */
  spinHeld(part: PartInstance, spin: THREE.Quaternion): void {
    if (part.slide) return; // still sliding out of the model
    this.root.getWorldQuaternion(qA);
    qB.copy(qA).invert().multiply(spin).multiply(qA);
    part.holder.quaternion.premultiply(qB).normalize();
  }

  /**
   * Let go of a held part. It snaps into a matching vacant slot within the snap radius,
   * otherwise it floats where it was left. Returns the slot it snapped into, if any.
   */
  release(part: PartInstance, recent: Slot | null = null): Slot | null {
    const cand = this.candidateSlot(part);
    if (cand && cand.distance < TUNING.snapRadius) {
      this.attach(part, cand.slot);
      return cand.slot;
    }
    // Opening the fingers to let go moves the pinch point, so a part that was in the snap zone
    // a moment ago (the ghost was white) still snaps there.
    if (recent && !recent.occupant && recent.accepts.includes(part.kind)) {
      this.attach(part, recent);
      return recent;
    }
    part.state = 'free';
    part.slide = null;
    part.freePos.copy(part.holder.position);
    part.freeQuat.copy(part.holder.quaternion);
    return null;
  }

  /** Seat a part in a slot (it springs into place) and refresh the layout. */
  attach(part: PartInstance, slot: Slot): void {
    const i = this.removed.indexOf(part);
    if (i >= 0) this.removed.splice(i, 1);
    this.seat(part, slot);
    part.holder.visible = true;
    part.e = this.explodeTarget;
    part.delay = 0;
    if (part.fade < 0.2) part.fadeDelay = 0;
    this.layout();
  }

  /** Leave a part floating at a model-space position. */
  float(part: PartInstance, pos: THREE.Vector3, quat: THREE.Quaternion): void {
    const i = this.removed.indexOf(part);
    if (i >= 0) this.removed.splice(i, 1);
    if (part.slot) {
      part.slot.occupant = null;
      part.slot = null;
      this.layout();
    }
    part.state = 'free';
    part.holder.visible = true;
    part.freePos.copy(pos);
    part.freeQuat.copy(quat);
  }

  /** Take a part off the model: it dissolves into particles and goes to the Removed tray. */
  remove(part: PartInstance, kick?: THREE.Vector3): void {
    if (part.state === 'removed') return;
    this.root.updateWorldMatrix(true, true);
    this.particles.burst(part.holder, PALETTE.amber, 420, kick);
    if (part.slot) {
      part.slot.occupant = null;
      part.slot = null;
    }
    part.state = 'removed';
    part.holder.visible = false;
    part.label.opacity = 0;
    part.slide = null;
    part.glowTarget = 0;
    if (!this.removed.includes(part)) this.removed.push(part);
    this.layout();
  }

  /** Create a spare part from the inventory (already held). Returns null when none are left. */
  spawnSpare(spareId: string, uid?: string): PartInstance | null {
    const def = this.def.spares.find((s) => s.id === spareId);
    const left = this.spareLeft.get(spareId) ?? 0;
    if (!def || left <= 0) return null;
    this.spareLeft.set(spareId, left - 1);
    const part = this.createPart(def, true, this.parts.length + 1, uid);
    part.state = 'held';
    part.fade = 1;
    return part;
  }

  /** Undo of spawnSpare: delete the instance and return it to the shelf. */
  unspawn(part: PartInstance): void {
    if (part.slot) part.slot.occupant = null;
    const i = this.parts.indexOf(part);
    if (i >= 0) this.parts.splice(i, 1);
    const r = this.removed.indexOf(part);
    if (r >= 0) this.removed.splice(r, 1);
    this.partGroup.remove(part.holder);
    this.labelGroup.remove(part.label);
    this.spareLeft.set(part.def.id, (this.spareLeft.get(part.def.id) ?? 0) + 1);
    part.dispose();
    this.layout();
  }

  /** "Rebuild": every part goes home — floating and removed ones included. Returns what changed. */
  rebuild(): { part: PartInstance; from: PartSave }[] {
    const changed: { part: PartInstance; from: PartSave }[] = [];
    for (const p of [...this.parts]) {
      if (p.state === 'attached' || p.state === 'held') continue;
      const home = p.lastSlot && !p.lastSlot.occupant ? p.lastSlot : this.slots.find((s) => !s.occupant && s.accepts.includes(p.kind));
      if (!home || (p.isSpare && !p.lastSlot)) continue;
      changed.push({ part: p, from: this.savePart(p) });
      if (p.state === 'removed') {
        this.slotPosition(home, p.holder.position).addScaledVector(home.dir, this.radius);
        p.fade = 0;
      }
      this.attach(p, home);
    }
    this.setExplode(0, true);
    return changed;
  }

  // ───────────────────────── save / load ─────────────────────────

  savePart(p: PartInstance): PartSave {
    return {
      uid: p.uid,
      def: p.def.id,
      spare: p.isSpare,
      state: p.state === 'held' ? 'free' : p.state,
      slot: p.slot?.id ?? null,
      pos: p.holder.position.toArray() as Vec3,
      quat: p.holder.quaternion.toArray() as [number, number, number, number],
    };
  }

  /** Put one part back into a saved state (used by undo/redo and workspace load). */
  restorePart(p: PartInstance, s: PartSave): void {
    const slot = s.slot ? this.slots.find((x) => x.id === s.slot) : undefined;
    if (s.state === 'removed') {
      this.remove(p);
    } else if (s.state === 'attached' && slot && (!slot.occupant || slot.occupant === p)) {
      if (p.state === 'removed') {
        this.slotPosition(slot, p.holder.position).addScaledVector(slot.dir, this.radius * 0.8);
        p.fade = 0;
      }
      this.attach(p, slot);
    } else {
      this.float(p, vA.fromArray(s.pos), qA.fromArray(s.quat));
      if (p.fade < 0.2) p.holder.position.copy(p.freePos);
    }
  }

  save(): AssemblySave {
    return {
      model: this.def.id,
      explode: this.explodeTarget,
      running: this.running,
      parts: this.parts.map((p) => this.savePart(p)),
    };
  }

  load(data: AssemblySave): void {
    for (const s of data.parts) {
      let part = this.findPart(s.uid);
      if (!part && s.spare) part = this.spawnSpare(s.def, s.uid) ?? undefined;
      if (part) this.restorePart(part, s);
    }
    this.running = data.running;
    this.setExplode(data.explode, true);
  }

  // ───────────────────────── per-frame ─────────────────────────

  /**
   * @param view When given (the flat desktop view), labels that would cover a bigger part's label
   * on screen are faded out, so a model with many small look-alike parts (bolts…) stays readable.
   */
  update(dt: number, heldPart: PartInstance | null, view?: { camera: THREE.Camera }): void {
    this.time += dt;
    this.explodeShown = damp(this.explodeShown, this.explodeTarget, 10, dt);
    this.root.position.copy(this.centre).sub(this.explodedCentre).multiplyScalar(this.explodeShown);
    if (this.running) {
      this.mechTime += dt;
      this.def.animate?.(this.mechTime, this.slotNode);
    }
    const scale = this.worldScale;
    const steps = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / steps;
    let leader = 0;
    const tags: LabelTag[] = [];

    for (const p of this.parts) {
      if (p.state === 'removed') continue;

      // Target position for this frame.
      if (p.state === 'attached' && p.slot) {
        if (p.delay > 0) p.delay -= dt;
        else p.e = this.explodeTarget;
        this.slotPosition(p.slot, vA, p.e);
        p.holder.quaternion.slerp(p.slot.quaternion, 1 - Math.exp(-10 * dt));
      } else if (p.state === 'free') {
        vA.copy(p.freePos);
        p.holder.quaternion.slerp(p.freeQuat, 1 - Math.exp(-10 * dt));
      }
      if (p.state !== 'held') {
        // Spring (stiffness 120, damping 14), sub-stepped for stability.
        for (let i = 0; i < steps; i++) {
          vB.copy(vA).sub(p.holder.position).multiplyScalar(SPRING.stiffness).addScaledVector(p.vel, -SPRING.damping);
          p.vel.addScaledVector(vB, h);
          p.holder.position.addScaledVector(p.vel, h);
        }
      }

      // Fade-in (outline first, then the solid part), highlight glow.
      if (p.fadeDelay > 0) p.fadeDelay -= dt;
      else p.fade = Math.min(1, p.fade + dt * 2.2);
      p.glow = damp(p.glow, p.glowTarget, 16, dt);
      // Solid and fully opaque once faded in; see-through only for the moment it appears.
      const solid = THREE.MathUtils.smoothstep(p.fade, 0.35, 1);
      const mat = p.mesh.material;
      mat.opacity = solid;
      mat.transparent = solid < 0.999;
      p.mesh.visible = solid > 0.001;
      setGlow(mat, p.glow);
      const outline = Math.min(p.fade * 2.5, 1);
      // While appearing the outline glows amber; once solid it settles into a faint dark seam.
      p.edges.material.uniforms.uOpacity!.value = 0.35 * outline;
      p.edges.material.uniforms.uGlow!.value = Math.max(p.glow, 1 - solid);

      // Fast parts shed particles.
      const speed = p.vel.length() * scale;
      if (speed > 0.55 && Math.random() < Math.min(speed * dt * 9, 1)) {
        p.holder.localToWorld(
          vB.copy(p.centre).add(vC.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(p.radius)),
        );
        this.particles.spawn(vB, vC.set(0, 0, 0), 0.35 + Math.random() * 0.3, p.glow > 0.3 ? PALETTE.amber : PALETTE.cyan);
      }

      // Label and leader line (placed here, drawn after the overlap check below).
      let alpha = 0;
      if (this.labelsOn && p.fade > 0.9) {
        if (p.state === 'attached') alpha = THREE.MathUtils.smoothstep(this.explodeShown, 0.18, 0.5);
        else alpha = 1;
      }
      if (alpha > 0 || p.label.visible) {
        const dir = p.state === 'attached' && p.slot ? p.slot.dir : vC.copy(p.holder.position).sub(this.centre).normalize();
        vA.copy(p.centre).applyQuaternion(p.holder.quaternion).add(p.holder.position);
        vB.copy(vA).addScaledVector(dir, p.radius * 0.85 + 0.022 / scale);
        vB.y += (0.012 + p.labelLift * 0.95) / scale;
        p.label.position.copy(vB);
        // Constant on-screen size whatever the zoom; the tag extends away from the model.
        const k = LABEL_HEIGHT / scale / p.label.scale.y;
        p.label.scale.multiplyScalar(k);
        p.label.center.x = vC.copy(dir).transformDirection(this.root.matrixWorld).x < -0.15 ? 1 : 0;
        tags.push({ p, alpha, from: vA.clone(), to: vB.clone() });
      } else {
        p.label.opacity = 0;
      }
    }
    if (view) this.declutter(tags, view, heldPart);
    for (const t of tags) {
      t.p.label.opacity = damp(t.p.label.material.opacity, t.alpha, 10, dt);
      if (t.p.label.visible && t.p.label.material.opacity > 0.15 && leader < 512) {
        this.leaderPos.set([t.from.x, t.from.y, t.from.z, t.to.x, t.to.y, t.to.z], leader * 6);
        leader++;
      }
    }
    this.leaders.geometry.setDrawRange(0, leader * 2);
    this.leaders.geometry.getAttribute('position').needsUpdate = true;
    this.leaders.visible = leader > 0;
    (this.leaders.material as THREE.LineBasicMaterial).opacity = 0.45;

    this.updateGhost(heldPart);
  }

  /**
   * Hide labels that would sit on top of another label on screen. Bigger parts win; a label
   * already showing gets a head start so tags do not flicker as the model turns, and the part in
   * the hand or the selected part always keeps its label.
   */
  private declutter(tags: LabelTag[], view: { camera: THREE.Camera }, held: PartInstance | null): void {
    const px = view.camera.projectionMatrix.elements[0] ?? 1;
    const py = view.camera.projectionMatrix.elements[5] ?? 1;
    const kept: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const ranked = tags
      .filter((t) => t.alpha > 0)
      .map((t) => {
        const shown = t.p.label.material.opacity > 0.5;
        const must = t.p === held || t.p.glowTarget > 0.5;
        return { t, rank: must ? 1e9 : t.p.radius * (shown ? 1.35 : 1) };
      })
      .sort((a, b) => b.rank - a.rank);
    for (const { t } of ranked) {
      const label = t.p.label;
      label.updateWorldMatrix(true, false);
      vC.setFromMatrixPosition(label.matrixWorld).project(view.camera);
      if (vC.z > 1) continue;
      vB.setFromMatrixScale(label.matrixWorld);
      // Sprite size in screen units (NDC height 2): fixed-size sprites scale with depth, which
      // the projection then divides out, leaving scale × the projection's vertical factor.
      const h = vB.y * py;
      const w = vB.x * px;
      const x0 = vC.x - label.center.x * w;
      const r = { x0: x0 - 0.004, x1: x0 + w + 0.004, y0: vC.y - h / 2 - 0.004, y1: vC.y + h / 2 + 0.004 };
      const hit = kept.some((k) => r.x0 < k.x1 && r.x1 > k.x0 && r.y0 < k.y1 && r.y1 > k.y0);
      if (hit) t.alpha = 0;
      else kept.push(r);
    }
  }

  /** Ghost outline where the held part fits; it brightens inside the snap radius. */
  private updateGhost(held: PartInstance | null): void {
    const cand = held ? this.candidateSlot(held) : null;
    if (!held || !cand) {
      this.ghost.visible = false;
      return;
    }
    if (this.ghost.geometry !== held.edges.geometry) this.ghost.geometry = held.edges.geometry;
    this.slotPosition(cand.slot, this.ghost.position, cand.e);
    this.ghost.quaternion.copy(cand.slot.quaternion);
    const near = cand.distance < TUNING.snapRadius;
    this.ghost.material.opacity = near ? 1 : 0.3 + 0.2 * Math.sin(this.time * 6);
    this.ghost.material.color.setHex(near ? PALETTE.white : PALETTE.amber);
    this.ghost.visible = true;
    held.glowTarget = 1;
  }

  /** True when the held part is close enough to snap on release. */
  canSnap(part: PartInstance): boolean {
    return this.snapSlot(part) !== null;
  }

  /** The slot the held part would snap into if let go now, or null. */
  snapSlot(part: PartInstance): Slot | null {
    const cand = this.candidateSlot(part);
    return cand && cand.distance < TUNING.snapRadius ? cand.slot : null;
  }

  dispose(): void {
    for (const p of this.parts) p.dispose();
    this.leaders.geometry.dispose();
    this.root.removeFromParent();
  }
}
