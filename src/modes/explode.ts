// Explode mode: two open hands spread = explode amount; pinch grabs the nearest part;
// flick throws it away; with measured depth you can also reach into a part to grab it.
import * as THREE from 'three';
import { TUNING } from '../config';
import type { GestureEvents } from '../gestures/engine';
import type { Side } from '../types';
import type { Lab, Mode } from './mode';

const POKE_DWELL = 0.3; // s the fingertip must stay inside a part (push-to-grab)
const POKE_COOLDOWN = 0.6;

export class ExplodeMode implements Mode {
  readonly name = 'explode' as const;
  readonly hint = 'Two open hands apart = explode · two fists apart / together = zoom in / out · pinch a part to grab it, flick to remove · one fist and drag to turn';
  private poke: Record<Side, { uid: string | null; time: number; cooldown: number; holding: boolean }> = {
    left: { uid: null, time: 0, cooldown: 0, holding: false },
    right: { uid: null, time: 0, cooldown: 0, holding: false },
  };

  constructor(private lab: Lab) {}

  enter(): void {}

  exit(): void {
    for (const side of ['left', 'right'] as const) this.endPoke(side, false);
  }

  onPinchStart(e: GestureEvents['pinchstart']): boolean {
    if (this.lab.gestures.twist.active) return true;
    return this.lab.grabber.tryGrab(e.side);
  }

  onDoublePinch(e: GestureEvents['doublepinch']): void {
    const a = this.lab.assembly;
    // Double-pinch on empty space resets the view.
    if (!a || !a.nearest(e.hand.f.pinchPoint, TUNING.grabRadius, this.lab.zWeight(e.side))) this.lab.exec('resetView');
  }

  onPointHold(e: GestureEvents['pointhold']): void {
    const a = this.lab.assembly;
    if (!a) return;
    this.lab.selectPart(a.nearest(e.hand.f.indexTip, TUNING.grabRadius, this.lab.zWeight(e.side)));
  }

  update(dt: number): void {
    const { assembly: a, gestures, grabber } = this.lab;
    if (!a) return;

    for (const side of ['left', 'right'] as const) {
      const hand = gestures.hands[side];
      const poke = this.poke[side];
      poke.cooldown = Math.max(0, poke.cooldown - dt);
      if (!hand.present) {
        this.endPoke(side, false);
        continue;
      }
      if (poke.holding) {
        // Push-to-grab releases when the hand opens flat.
        if (hand.open || hand.fist) this.endPoke(side, true);
        continue;
      }
      if (grabber.isHolding(side) || hand.pinching || hand.fist || gestures.spread.active) continue;

      // Hover highlight under the pinch point.
      const hover = a.nearest(hand.f.pinchPoint, TUNING.grabRadius * 0.8, this.lab.zWeight(side));
      if (hover) hover.glowTarget = Math.max(hover.glowTarget, 0.45);

      // Push-to-grab needs real depth (stereo / XR): reach "into" a part and it sticks to the fingertip.
      if (hand.depth === 'mono' || hand.open || poke.cooldown > 0) {
        poke.uid = null;
        poke.time = 0;
        continue;
      }
      const inside = a.nearest(hand.f.indexTip, 0, 1);
      if (inside && inside.uid === poke.uid) {
        poke.time += dt;
        inside.glowTarget = Math.max(inside.glowTarget, 0.4 + 0.6 * (poke.time / POKE_DWELL));
        if (poke.time >= POKE_DWELL && grabber.tryGrab(side, true)) {
          poke.holding = true;
          poke.time = 0;
        }
      } else {
        poke.uid = inside?.uid ?? null;
        poke.time = 0;
      }
    }
  }

  private endPoke(side: Side, release: boolean): void {
    const poke = this.poke[side];
    if (poke.holding && release) {
      const hand = this.lab.gestures.hands[side];
      this.lab.grabber.end(side, hand.velocity.clone(), hand.speed > TUNING.flickSpeed);
    } else if (poke.holding) {
      this.lab.grabber.end(side, new THREE.Vector3(), false);
    }
    poke.holding = false;
    poke.uid = null;
    poke.time = 0;
    poke.cooldown = POKE_COOLDOWN;
  }
}
