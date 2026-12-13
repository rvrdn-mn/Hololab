// GestureEngine: turns HandFrames into confirmed gesture states and events.
// Works identically for every HandSource (webcam, stereo, remote, WebXR).
import * as THREE from 'three';
import { TUNING } from '../config';
import { Emitter } from '../core/emitter';
import type { DepthSource, Hand, HandFrame, Joint, Side } from '../types';
import {
  createFeatures,
  extractFeatures,
  isFist,
  isOpen,
  isPalmUp,
  isPinch,
  isPoint,
  isTwoFinger,
  type HandFeatures,
} from './rules';

/** A boolean that only flips after N consecutive frames agree. */
/** Every joint is a real number (21 of them). */
function usable(h: Hand): boolean {
  if (!h.joints || h.joints.length < 21) return false;
  for (const j of h.joints) if (!j || !Number.isFinite(j.x) || !Number.isFinite(j.y) || !Number.isFinite(j.z) || !Number.isFinite(j.c ?? 1)) return false;
  return true;
}

class Confirmed {
  value = false;
  private run = 0;
  update(raw: boolean, frames: number = TUNING.confirmFrames): boolean {
    if (raw === this.value) {
      this.run = 0;
      return false;
    }
    if (++this.run >= frames) {
      this.value = raw;
      this.run = 0;
      return true;
    }
    return false;
  }
  force(v: boolean): void {
    this.value = v;
    this.run = 0;
  }
}

export interface HandState {
  side: Side;
  present: boolean;
  depth: DepthSource;
  joints: Joint[] | null;
  f: HandFeatures;
  /** Palm velocity (m/s, smoothed) and this frame's palm displacement. */
  velocity: THREE.Vector3;
  delta: THREE.Vector3;
  speed: number;
  /** Rotation of the hand since the previous tracking frame. */
  deltaQuat: THREE.Quaternion;
  /** Change this frame of the hand's roll in the image plane (radians, + = anticlockwise for the user). */
  deltaRoll: number;
  pinching: boolean;
  fist: boolean;
  open: boolean;
  pointing: boolean;
  twoFinger: boolean;
  palmUp: boolean;
  /** 0–1 progress of the point-and-hold timer. */
  pointProgress: number;
}

export type GestureEvents = {
  pinchstart: { side: Side; hand: HandState };
  pinchend: { side: Side; hand: HandState; velocity: THREE.Vector3; flick: boolean };
  flick: { side: Side; hand: HandState; velocity: THREE.Vector3 };
  doublepinch: { side: Side; hand: HandState };
  fiststart: { side: Side; hand: HandState };
  fistend: { side: Side; hand: HandState };
  swipe: { side: Side; dir: 1 | -1 };
  twoswipe: { side: Side; dir: 1 | -1 };
  pointhold: { side: Side; hand: HandState };
  palmup: { side: Side };
  palmdown: { side: Side };
  spreadstart: Record<string, never>;
  spreadend: Record<string, never>;
  twiststart: Record<string, never>;
  twistend: Record<string, never>;
  stretchstart: Record<string, never>;
  stretchend: Record<string, never>;
};

interface Tracker {
  state: HandState;
  pinch: Confirmed;
  fist: Confirmed;
  open: Confirmed;
  point: Confirmed;
  two: Confirmed;
  palmUpC: Confirmed;
  prevPalm: THREE.Vector3;
  prevQuat: THREE.Quaternion;
  prevRoll: number;
  hasPrev: boolean;
  missing: number;
  /** Recent velocities for flick detection (release is confirmed 3 frames late). */
  velHistory: THREE.Vector3[];
  velIndex: number;
  pointTime: number;
  pointAnchor: THREE.Vector3;
  pointFired: boolean;
  palmUpTime: number;
  palmUpFired: boolean;
  swipeRun: number;
  swipeCooldown: number;
  pinchStartT: number;
  lastPinchEndT: number;
  lastPinchHold: number;
}

const VEL_HISTORY = 6;
const q = new THREE.Quaternion();
const v = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();

function makeTracker(side: Side): Tracker {
  return {
    state: {
      side,
      present: false,
      depth: 'mono',
      joints: null,
      f: createFeatures(),
      velocity: new THREE.Vector3(),
      delta: new THREE.Vector3(),
      speed: 0,
      deltaQuat: new THREE.Quaternion(),
      deltaRoll: 0,
      pinching: false,
      fist: false,
      open: false,
      pointing: false,
      twoFinger: false,
      palmUp: false,
      pointProgress: 0,
    },
    pinch: new Confirmed(),
    fist: new Confirmed(),
    open: new Confirmed(),
    point: new Confirmed(),
    two: new Confirmed(),
    palmUpC: new Confirmed(),
    prevPalm: new THREE.Vector3(),
    prevQuat: new THREE.Quaternion(),
    prevRoll: 0,
    hasPrev: false,
    missing: 0,
    velHistory: Array.from({ length: VEL_HISTORY }, () => new THREE.Vector3()),
    velIndex: 0,
    pointTime: 0,
    pointAnchor: new THREE.Vector3(),
    pointFired: false,
    palmUpTime: 0,
    palmUpFired: false,
    swipeRun: 0,
    swipeCooldown: 0,
    pinchStartT: -10,
    lastPinchEndT: -10,
    lastPinchHold: 10,
  };
}

export class GestureEngine extends Emitter<GestureEvents> {
  readonly hands: Record<Side, HandState>;
  /** Two open hands: `delta` is the change in palm distance (m) since the gesture began. */
  /** Two open hands: `delta` is how far the gap has grown (m, with backlash), `start` the gap when it began. */
  readonly spread = { active: false, delta: 0, distance: 0, start: 0 };
  /** Two pinching hands: per-frame rotation and scale of the line between them. */
  readonly twist = {
    active: false,
    rotation: new THREE.Quaternion(),
    scale: 1,
    mid: new THREE.Vector3(),
  };

  private trackers: Record<Side, Tracker> = { left: makeTracker('left'), right: makeTracker('right') };
  private lastT = 0;
  private time = 0;
  /**
   * Two fists: pull them apart to zoom in, push them together to zoom out. `scale` is this
   * frame's change in hand distance. It only zooms, so the explode amount stays as it is.
   */
  readonly stretch = { active: false, scale: 1 };

  private spreadC = new Confirmed();
  private twistC = new Confirmed();
  private stretchC = new Confirmed();
  private stretchPrev = 0;
  private spreadStart = 0;
  private spreadAnchor = 0;
  private twistPrev = new THREE.Vector3();

  constructor() {
    super();
    this.hands = { left: this.trackers.left.state, right: this.trackers.right.state };
  }

  get anyPresent(): boolean {
    return this.hands.left.present || this.hands.right.present;
  }

  /** Feed one new tracking frame. Call only when the frame is new (frame.t changed). */
  update(frame: HandFrame): void {
    const dt = this.lastT ? Math.min(Math.max((frame.t - this.lastT) / 1000, 1e-3), 0.1) : 1 / 30;
    this.lastT = frame.t;
    this.time += dt;

    let left: Hand | undefined;
    let right: Hand | undefined;
    for (const h of frame.hands) {
      // A hand with a broken number in it (a tracker glitch, a divide by a zero-size palm) is
      // treated as not seen this frame. One NaN let through would spread into the model's
      // rotation and zoom and make it vanish for good.
      if (!usable(h)) continue;
      if (h.side === 'left' && !left) left = h;
      else if (h.side === 'right' && !right) right = h;
    }
    this.updateHand(this.trackers.left, left, dt);
    this.updateHand(this.trackers.right, right, dt);
    this.updateTwoHand();
  }

  private updateHand(t: Tracker, hand: Hand | undefined, dt: number): void {
    const s = t.state;
    if (!hand) {
      if (!s.present) return;
      t.missing += dt;
      s.delta.set(0, 0, 0);
      s.deltaQuat.identity();
      s.deltaRoll = 0;
      if (t.missing > TUNING.handLostGrace) this.dropHand(t);
      return;
    }
    t.missing = 0;
    s.present = true;
    s.depth = hand.depth;
    s.joints = hand.joints;
    const f = extractFeatures(hand, s.f);

    // Kinematics. Roll uses only image-plane positions (wrist → middle knuckle), which are steady.
    const jw = hand.joints[0] as Joint;
    const jm = hand.joints[9] as Joint;
    const roll = Math.atan2(jm.y - jw.y, jm.x - jw.x);
    if (t.hasPrev) {
      let dr = roll - t.prevRoll;
      if (dr > Math.PI) dr -= Math.PI * 2;
      else if (dr < -Math.PI) dr += Math.PI * 2;
      s.deltaRoll = Math.abs(dr) < 0.5 ? dr : 0;
    } else {
      s.deltaRoll = 0;
    }
    t.prevRoll = roll;
    if (t.hasPrev) {
      s.delta.copy(f.palm).sub(t.prevPalm);
      v.copy(s.delta).divideScalar(dt);
      s.velocity.lerp(v, 0.55);
      s.deltaQuat.copy(f.quat).multiply(q.copy(t.prevQuat).invert());
    } else {
      s.delta.set(0, 0, 0);
      s.velocity.set(0, 0, 0);
      s.deltaQuat.identity();
    }
    t.hasPrev = true;
    t.prevPalm.copy(f.palm);
    t.prevQuat.copy(f.quat);
    s.speed = s.velocity.length();
    (t.velHistory[t.velIndex] as THREE.Vector3).copy(s.velocity);
    t.velIndex = (t.velIndex + 1) % VEL_HISTORY;

    // Fist first: it outranks pinch (thumb and index often touch inside a fist).
    if (t.fist.update(isFist(f))) {
      s.fist = t.fist.value;
      this.emit(s.fist ? 'fiststart' : 'fistend', { side: s.side, hand: s });
    }

    if (t.pinch.update(isPinch(f, t.pinch.value) && !s.fist)) {
      s.pinching = t.pinch.value;
      if (s.pinching) this.onPinchStart(t);
      else this.onPinchEnd(t);
    }

    t.open.update(isOpen(f));
    s.open = t.open.value;
    t.two.update(isTwoFinger(f));
    s.twoFinger = t.two.value;
    t.point.update(isPoint(f) && !s.pinching);
    s.pointing = t.point.value;

    this.updatePointHold(t, dt);
    this.updatePalmUp(t, dt);
    this.updateSwipe(t, dt);
  }

  private dropHand(t: Tracker): void {
    const s = t.state;
    if (s.pinching) {
      t.pinch.force(false);
      s.pinching = false;
      this.emit('pinchend', { side: s.side, hand: s, velocity: v.set(0, 0, 0).clone(), flick: false });
    }
    if (s.fist) {
      t.fist.force(false);
      s.fist = false;
      this.emit('fistend', { side: s.side, hand: s });
    }
    if (t.palmUpFired) {
      t.palmUpFired = false;
      this.emit('palmdown', { side: s.side });
    }
    for (const c of [t.open, t.point, t.two, t.palmUpC]) c.force(false);
    s.open = s.pointing = s.twoFinger = s.palmUp = false;
    s.present = false;
    s.joints = null;
    s.pointProgress = 0;
    s.velocity.set(0, 0, 0);
    t.hasPrev = false;
    t.pointTime = 0;
    t.palmUpTime = 0;
  }

  private onPinchStart(t: Tracker): void {
    const s = t.state;
    const sinceLast = this.time - t.lastPinchEndT;
    const isDouble = sinceLast < TUNING.doublePinchGap && t.lastPinchHold < TUNING.doublePinchMaxHold;
    t.pinchStartT = this.time;
    this.emit('pinchstart', { side: s.side, hand: s });
    if (isDouble) {
      t.lastPinchEndT = -10; // a third pinch must not re-trigger
      this.emit('doublepinch', { side: s.side, hand: s });
    }
  }

  private onPinchEnd(t: Tracker): void {
    const s = t.state;
    t.lastPinchHold = this.time - t.pinchStartT;
    t.lastPinchEndT = this.time;
    // Release is confirmed a few frames late, so use the fastest recent sample.
    let best = t.velHistory[0] as THREE.Vector3;
    for (const h of t.velHistory) if (h.lengthSq() > best.lengthSq()) best = h;
    const velocity = best.clone();
    const flick = velocity.length() > TUNING.flickSpeed;
    this.emit('pinchend', { side: s.side, hand: s, velocity, flick });
    if (flick) this.emit('flick', { side: s.side, hand: s, velocity });
  }

  private updatePointHold(t: Tracker, dt: number): void {
    const s = t.state;
    const still =
      s.pointing &&
      s.speed < TUNING.pointStillSpeed &&
      (t.pointTime === 0 || s.f.indexTip.distanceTo(t.pointAnchor) < TUNING.pointStillRadius);
    if (!still) {
      t.pointTime = 0;
      t.pointFired = false;
      s.pointProgress = 0;
      return;
    }
    if (t.pointTime === 0) t.pointAnchor.copy(s.f.indexTip);
    t.pointTime += dt;
    s.pointProgress = t.pointFired ? 1 : Math.min(t.pointTime / TUNING.pointHoldTime, 1);
    if (!t.pointFired && t.pointTime >= TUNING.pointHoldTime) {
      t.pointFired = true;
      this.emit('pointhold', { side: s.side, hand: s });
    }
  }

  private updatePalmUp(t: Tracker, dt: number): void {
    const s = t.state;
    t.palmUpC.update(isPalmUp(s.f) && !s.fist && !s.pinching);
    s.palmUp = t.palmUpC.value;
    if (s.palmUp) {
      t.palmUpTime += dt;
      if (!t.palmUpFired && t.palmUpTime >= TUNING.palmUpTime) {
        t.palmUpFired = true;
        this.emit('palmup', { side: s.side });
      }
    } else {
      t.palmUpTime = 0;
      if (t.palmUpFired) {
        t.palmUpFired = false;
        this.emit('palmdown', { side: s.side });
      }
    }
  }

  private updateSwipe(t: Tracker, dt: number): void {
    const s = t.state;
    t.swipeCooldown = Math.max(0, t.swipeCooldown - dt);
    const other = this.trackers[s.side === 'left' ? 'right' : 'left'].state;
    // Two open hands are a spread, never a swipe.
    const twoHandBusy = this.spread.active || this.twist.active || (other.present && other.open && s.open);
    const vx = s.velocity.x;
    const fast = Math.abs(vx) > TUNING.swipeSpeed && Math.abs(vx) > 1.8 * Math.abs(s.velocity.y);
    const posed = (s.open || s.twoFinger) && !s.palmUp;
    if (!fast || !posed || twoHandBusy || t.swipeCooldown > 0) {
      t.swipeRun = 0;
      return;
    }
    if (++t.swipeRun >= 2) {
      t.swipeRun = 0;
      t.swipeCooldown = TUNING.swipeCooldown;
      const dir: 1 | -1 = vx > 0 ? 1 : -1;
      this.emit(s.twoFinger ? 'twoswipe' : 'swipe', { side: s.side, dir });
    }
  }

  /**
   * How far apart the hands are. With a single webcam the depth of each hand is an estimate
   * that wobbles, so only the side-to-side and up-down distance counts there; otherwise the
   * explode amount would shiver with the depth noise.
   */
  private handGap(L: HandState, R: HandState): number {
    if (L.depth === 'mono' || R.depth === 'mono') return Math.hypot(L.f.palm.x - R.f.palm.x, L.f.palm.y - R.f.palm.y);
    return L.f.palm.distanceTo(R.f.palm);
  }

  private updateTwoHand(): void {
    const L = this.hands.left;
    const R = this.hands.right;
    const both = L.present && R.present;

    // Open hands apart = explode. Pinching hands = rotate/zoom. That one rule keeps them apart.
    // To start, both open hands must be held fairly still for a moment: two open hands that
    // just wave about in view must not explode the model.
    const open = both && L.open && R.open && !L.palmUp && !R.palmUp;
    // With one camera the depth (from palm size) jitters far more than the side-to-side position,
    // so only the movement across the picture counts as "not steady"; otherwise depth noise alone
    // kept the explode from ever starting.
    const moving = (h: HandState) => (h.depth === 'mono' ? Math.hypot(h.velocity.x, h.velocity.y) : h.speed);
    const steady = moving(L) < TUNING.spreadStartSpeed && moving(R) < TUNING.spreadStartSpeed;
    const wantSpread = this.spread.active ? open : open && steady;
    if (this.spreadC.update(wantSpread, wantSpread ? TUNING.spreadStartFrames : 3)) {
      this.spread.active = this.spreadC.value;
      if (this.spread.active) {
        this.spreadAnchor = this.spreadStart = this.handGap(L, R);
        this.spread.start = this.spreadStart;
        this.spread.delta = 0;
        this.emit('spreadstart', {});
      } else {
        this.emit('spreadend', {});
      }
    }
    if (this.spread.active && both) {
      const gap = this.handGap(L, R);
      this.spread.distance = gap;
      // Backlash: the explode only follows once the hands have moved more than a few
      // centimetres the same way, so wobble and small movements leave it alone, and turning
      // back takes a deliberate move too.
      const slack = TUNING.spreadSlack;
      if (gap > this.spreadAnchor + slack) this.spreadAnchor = gap - slack;
      else if (gap < this.spreadAnchor - slack) this.spreadAnchor = gap + slack;
      this.spread.delta = this.spreadAnchor - this.spreadStart;
    }

    const wantTwist = both && L.pinching && R.pinching;
    if (this.twistC.update(wantTwist, 1)) {
      this.twist.active = this.twistC.value;
      if (this.twist.active) {
        this.lineBetween(this.twistPrev);
        this.emit('twiststart', {});
      } else {
        this.emit('twistend', {});
      }
    }
    this.twist.rotation.identity();
    this.twist.scale = 1;
    if (this.twist.active && both) {
      const cur = this.lineBetween(v2);
      const prevLen = this.twistPrev.length();
      const curLen = cur.length();
      if (prevLen > 1e-4 && curLen > 1e-4) {
        this.twist.scale = curLen / prevLen;
        this.twist.rotation.setFromUnitVectors(
          v.copy(this.twistPrev).divideScalar(prevLen),
          v3.copy(cur).divideScalar(curLen),
        );
      }
      this.twist.mid.copy(L.f.pinchPoint).add(R.f.pinchPoint).multiplyScalar(0.5);
      this.twistPrev.copy(cur);
    }

    const wantStretch = both && L.fist && R.fist && !this.twist.active;
    if (this.stretchC.update(wantStretch, 2)) {
      this.stretch.active = this.stretchC.value;
      if (this.stretch.active) {
        this.stretchPrev = this.handGap(L, R);
        this.emit('stretchstart', {});
      } else {
        this.emit('stretchend', {});
      }
    }
    this.stretch.scale = 1;
    if (this.stretch.active && both) {
      const gap = this.handGap(L, R);
      // A small dead band so two still fists do not creep.
      if (this.stretchPrev > 0.02 && gap > 0.02 && Math.abs(gap - this.stretchPrev) > 0.002) {
        this.stretch.scale = THREE.MathUtils.clamp((gap / this.stretchPrev) ** 1.6, 0.85, 1.18);
        this.stretchPrev = gap;
      }
    }
  }

  /** Vector from the left pinch point to the right one; mono depth is damped (it is noisy). */
  private lineBetween(out: THREE.Vector3): THREE.Vector3 {
    const L = this.hands.left;
    const R = this.hands.right;
    out.copy(R.f.pinchPoint).sub(L.f.pinchPoint);
    if (L.depth === 'mono' || R.depth === 'mono') out.z *= 0.2;
    return out;
  }
}
