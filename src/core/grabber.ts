// Grabber: holds parts with a pinching hand and decides what a release means —
// snap into a socket, float in place, or remove (flick / past the ring / trash zone).
import * as THREE from 'three';
import { TUNING } from '../config';
import type { GestureEngine } from '../gestures/engine';
import type { Side } from '../types';
import type { Assembly, PartInstance, PartSave, Slot } from './assembly';
import type { AudioFx } from './audio';
import type { History } from './history';
import type { World } from './scene';

interface Held {
  part: PartInstance;
  /** State before the grab; null when the part was just spawned from the shelf. */
  before: PartSave | null;
  /** Hold by fingertip (push-to-grab, depth only) instead of by pinch. */
  byPoke: boolean;
  /** The slot the part was last inside the snap zone of, and when (ms). */
  near: Slot | null;
  nearAt: number;
}

/** A part let go within this long of being in a snap zone still snaps there. */
const SNAP_MEMORY_MS = 350;

export interface GrabberHost {
  readonly world: World;
  readonly gestures: GestureEngine;
  readonly audio: AudioFx;
  readonly history: History;
  readonly assembly: Assembly | null;
  zWeight(side: Side): number;
  /** True when a world point projects onto the HUD trash zone. */
  overTrash(world: THREE.Vector3): boolean;
  setTrash(visible: boolean, hot: boolean): void;
  toast(text: string, tone?: 'info' | 'warn'): void;
  onPartsChanged(): void;
}

const v = new THREE.Vector3();
const c = new THREE.Vector3();

export class Grabber {
  private held = new Map<Side, Held>();

  constructor(private host: GrabberHost) {}

  isHolding(side: Side): boolean {
    return this.held.has(side);
  }

  get any(): boolean {
    return this.held.size > 0;
  }

  /** The first held part (drives the ghost preview). */
  get heldPart(): PartInstance | null {
    for (const h of this.held.values()) return h.part;
    return null;
  }

  private grabPoint(side: Side, byPoke: boolean): THREE.Vector3 {
    const f = this.host.gestures.hands[side].f;
    return byPoke ? f.indexTip : f.pinchPoint;
  }

  /** Grab the nearest part to this hand's pinch point. Returns true if something was grabbed. */
  tryGrab(side: Side, byPoke = false): boolean {
    const a = this.host.assembly;
    if (!a || this.held.has(side)) return false;
    const point = this.grabPoint(side, byPoke);
    const part = a.nearest(point, TUNING.grabRadius, this.host.zWeight(side));
    if (!part) return false;
    this.begin(side, part, a.savePart(part), byPoke);
    return true;
  }

  /** Start holding a specific part (also used by the inventory shelf). */
  begin(side: Side, part: PartInstance, before: PartSave | null, byPoke = false): void {
    const a = this.host.assembly;
    if (!a) return;
    a.root.updateWorldMatrix(true, false);
    part.zWeight = this.host.zWeight(side);
    a.hold(part, this.grabPoint(side, byPoke));
    if (!before) {
      // Fresh from the shelf: start at the hand.
      part.holder.position.copy(a.root.worldToLocal(v.copy(this.grabPoint(side, byPoke))));
      part.grabOffset.set(0, 0, 0);
    }
    this.held.set(side, { part, before, byPoke, near: null, nearAt: 0 });
    this.host.audio.tick();
  }

  /** Per tracking frame: spin held parts with the hand's rotation. */
  track(): void {
    const a = this.host.assembly;
    if (!a) return;
    for (const [side, h] of this.held) {
      const hand = this.host.gestures.hands[side];
      if (hand.present && !this.host.gestures.twist.active) a.spinHeld(h.part, hand.deltaQuat);
    }
  }

  /** Per render frame: follow the hand, light up the ring and the trash zone. */
  update(dt: number): void {
    const a = this.host.assembly;
    const { world } = this.host;
    if (!a || !this.held.size) {
      world.setRemovalRing(false, undefined, 1, 0, dt);
      this.host.setTrash(false, false);
      return;
    }
    let near = 0;
    let hot = false;
    for (const [side, h] of this.held) {
      const hand = this.host.gestures.hands[side];
      if (hand.present) a.moveHeld(h.part, this.grabPoint(side, h.byPoke), dt);
      const slot = a.snapSlot(h.part);
      if (slot) [h.near, h.nearAt] = [slot, performance.now()];
      h.part.glowTarget = 1;
      near = Math.max(near, this.ringFraction(a, h.part));
      hot ||= this.host.overTrash(h.part.worldCentre(v));
    }
    a.root.localToWorld(a.ringCentre(c));
    world.setRemovalRing(true, c, a.ringRadius * a.worldScale, THREE.MathUtils.smoothstep(near, 0.6, 1), dt);
    this.host.setTrash(true, hot);
  }

  /** How far the part is towards the removal ring (1 = on the ring). */
  private ringFraction(a: Assembly, part: PartInstance): number {
    v.copy(part.centre).applyQuaternion(part.holder.quaternion).add(part.holder.position);
    return v.distanceTo(a.ringCentre(c)) / a.ringRadius;
  }

  /** The hand let go. `velocity` (world m/s) and `flick` come from the gesture engine. */
  end(side: Side, velocity: THREE.Vector3, flick: boolean): void {
    const h = this.held.get(side);
    const a = this.host.assembly;
    if (!h || !a) return;
    this.held.delete(side);
    const { part, before } = h;
    const { audio } = this.host;
    part.glowTarget = 0;
    const recent = performance.now() - h.nearAt < SNAP_MEMORY_MS ? h.near : null;

    const pastRing = this.ringFraction(a, part) > 1;
    const trashed = this.host.overTrash(part.worldCentre(v));
    const discard = (flick && !a.canSnap(part) && !recent) || pastRing || trashed;
    if (discard && !before) {
      // A spare that never reached the model just goes back on the shelf.
      a.unspawn(part);
      audio.untick();
      this.host.toast(`${part.name} back on the shelf`);
      this.host.onPartsChanged();
      return;
    }
    if (discard) {
      a.remove(part, flick ? velocity : undefined);
      audio.dissolve();
      this.host.toast(`${part.name} removed → tray`, 'warn');
    } else {
      const slot = a.release(part, recent);
      if (slot) audio.click();
      else audio.untick();
    }
    this.record(a, part, before);
    this.host.onPartsChanged();
  }

  /** Remove a part directly (Delete key, wrist menu). */
  removePart(part: PartInstance): void {
    const a = this.host.assembly;
    if (!a || part.state === 'removed') return;
    for (const [side, h] of this.held) if (h.part === part) this.held.delete(side);
    const before = a.savePart(part);
    a.remove(part);
    this.host.audio.dissolve();
    this.host.toast(`${part.name} removed → tray`, 'warn');
    this.record(a, part, before);
    this.host.onPartsChanged();
  }

  /** Push a part change onto the history. Parts are referenced by uid so redo survives re-spawns. */
  private record(a: Assembly, part: PartInstance, before: PartSave | null): void {
    const after = a.savePart(part);
    // Picked up and put straight back: nothing to undo.
    if (before && before.state === 'attached' && after.state === 'attached' && before.slot === after.slot) return;
    const uid = part.uid;
    const spareId = part.def.id;
    const host = this.host;
    host.history.push({
      label: after.state === 'removed' ? `remove ${part.name}` : before ? `move ${part.name}` : `add ${part.name}`,
      undo: () => {
        const p = a.findPart(uid);
        if (!p) return;
        if (before) a.restorePart(p, before);
        else a.unspawn(p);
        host.onPartsChanged();
      },
      redo: () => {
        const p = a.findPart(uid) ?? a.spawnSpare(spareId, uid);
        if (p) a.restorePart(p, after);
        host.onPartsChanged();
      },
    });
  }

  /** Drop everything without recording (model switch). */
  cancel(): void {
    const a = this.host.assembly;
    for (const h of this.held.values()) a?.release(h.part);
    this.held.clear();
  }
}
