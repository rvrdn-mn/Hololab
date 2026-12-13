// Keyboard/mouse fallback as a HandSource: holding Space (or dragging) produces a
// synthetic pinching hand at the cursor, so fallbacks exercise the real gesture engine.
import * as THREE from 'three';
import type { HandFrame, HandSource, SourceInfo } from '../types';
import { makeHand, poseJoints } from './handPose';

// Offset from the palm centre to the pinch point of the synthetic pinch pose.
const PINCH_OFFSET = (() => {
  const j = poseJoints('pinch');
  const thumb = j[4]!;
  const index = j[8]!;
  return new THREE.Vector3(
    (thumb[0]! + index[0]!) / 2 - 0.0012,
    (thumb[1]! + index[1]!) / 2 - 0.017,
    (thumb[2]! + index[2]!) / 2,
  );
})();

const RELEASE_FRAMES = 7;
/** A pinch lasts at least this many frames so a quick click still confirms (3-frame rule). */
const MIN_PINCH_FRAMES = 5;

export class PointerHandSource implements HandSource {
  /** World depth (z) of the plane the cursor is projected onto. */
  depth = 0;
  /** Cursor position in normalised device coordinates. */
  readonly ndc = new THREE.Vector2();
  private pinching = false;
  private releasing = 0;
  private pinchFrames = 0;
  private wantRelease = false;
  /** Where the pinch began: the hand stays there until the pinch has confirmed. */
  private anchor = new THREE.Vector2();
  private cursor = new THREE.Vector2();
  private point = new THREE.Vector3();
  private ray = new THREE.Raycaster();
  private frame: HandFrame | null = null;

  constructor(private camera: THREE.PerspectiveCamera) {}

  async start(): Promise<void> {}
  stop(): void {
    this.pinching = false;
    this.releasing = 0;
  }

  setCursor(clientX: number, clientY: number, rect: DOMRect): void {
    this.ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  }

  get active(): boolean {
    return this.pinching || this.releasing > 0;
  }

  get isPinching(): boolean {
    return this.pinching && !this.wantRelease;
  }

  /** Begin or end the synthetic pinch. `depth` sets the cursor plane for this pinch. */
  setPinch(on: boolean, depth?: number): void {
    if (on) {
      this.wantRelease = false;
      if (this.pinching) return;
      this.pinching = true;
      this.pinchFrames = 0;
      this.anchor.copy(this.ndc);
      this.releasing = 0;
      if (depth !== undefined) this.depth = depth;
    } else if (this.pinching) {
      this.wantRelease = true;
    }
  }

  /** World point under the cursor on the plane z = depth. */
  cursorWorld(out: THREE.Vector3, depth = this.depth): THREE.Vector3 {
    this.ray.setFromCamera(this.ndc, this.camera);
    const { origin, direction } = this.ray.ray;
    const t = Math.abs(direction.z) > 1e-6 ? (depth - origin.z) / direction.z : 1;
    return out.copy(origin).addScaledVector(direction, t);
  }

  /** Call once per render tick; returns a frame only while the synthetic hand exists. */
  tick(now: number): HandFrame | null {
    if (!this.active) {
      this.frame = null;
      return null;
    }
    if (this.pinching && this.wantRelease && this.pinchFrames >= MIN_PINCH_FRAMES) {
      this.pinching = false;
      this.wantRelease = false;
      this.releasing = RELEASE_FRAMES;
    }
    // A press-and-drag moves before the 3-frame confirmation: grab where the press happened.
    const confirming = this.pinching && this.pinchFrames < 4;
    this.cursor.copy(this.ndc);
    if (confirming) this.ndc.copy(this.anchor);
    this.cursorWorld(this.point);
    this.ndc.copy(this.cursor);
    const pose = this.pinching ? 'pinch' : 'relaxed';
    if (this.pinching) this.pinchFrames++;
    else this.releasing--;
    const palm = this.point.clone().sub(PINCH_OFFSET);
    this.frame = { t: now, hands: [makeHand('right', pose, palm)] };
    return this.frame;
  }

  latest(): HandFrame | null {
    return this.frame;
  }

  info(): SourceInfo {
    return { label: 'POINTER', fps: 60 };
  }
}

/** Merge a pointer frame over a tracked frame: the synthetic hand replaces the right hand. */
export function mergeFrames(tracked: HandFrame | null, pointer: HandFrame | null): HandFrame | null {
  if (!pointer) return tracked;
  if (!tracked) return pointer;
  return {
    t: Math.max(tracked.t, pointer.t),
    hands: [...tracked.hands.filter((h) => h.side !== 'right'), ...pointer.hands],
  };
}
