// Draw mode: pinch to draw a glowing tube in 3D; rotate the drawing with the other hand.
import * as THREE from 'three';
import type { Stroke } from '../core/strokes';
import type { GestureEvents } from '../gestures/engine';
import type { Side } from '../types';
import type { Lab, Mode } from './mode';

const SAMPLE_MS = 8;
const PREVIEW_MS = 33;
const TUBE_RADIUS = 0.0035; // world metres on screen
const MIN_STEP = 0.0015; // world metres between samples
/** The eraser rubs out any line that passes within this many screen pixels of the pinch. */
const ERASE_PX = 26;

const a2 = new THREE.Vector3();
const b2 = new THREE.Vector3();
const p2 = new THREE.Vector3();

/** Distance in pixels from p to the segment a–b (all already in screen pixels; z ignored). */
function segmentDistance(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? THREE.MathUtils.clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / len2, 0, 1) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

export class DrawMode implements Mode {
  readonly name = 'draw' as const;
  get hint(): string {
    return this.eraser
      ? 'ERASER ON · pinch on a line and rub to erase it · press ERASE again to draw · CLEAR removes all'
      : 'Pinch and move to draw · ERASE rubs out lines, CLEAR removes all · make a fist and drag to turn the drawing · G colour';
  }
  /** Pinch rubs out lines instead of drawing them (the ERASE button, E in draw mode, voice "eraser"). */
  eraser = false;
  private active: { side: Side; stroke: Stroke; lastSample: number; lastBuild: number; dirty: boolean } | null = null;
  private erasing: { side: Side; removed: Stroke[] } | null = null;
  private p = new THREE.Vector3();

  constructor(private lab: Lab) {}

  enter(): void {}

  exit(): void {
    this.finish();
    this.finishErase();
    this.eraser = false;
  }

  onPinchStart(e: GestureEvents['pinchstart']): boolean {
    if (this.active || this.erasing || this.lab.gestures.twist.active || this.lab.grabber.isHolding(e.side)) return true;
    if (this.eraser) {
      this.erasing = { side: e.side, removed: [] };
      this.eraseAt(e.hand.f.pinchPoint);
      return true;
    }
    const scale = this.lab.world.stage.group.scale.x || 1;
    const stroke = this.lab.strokes.create(TUBE_RADIUS / scale);
    stroke.points.push(this.lab.toStage(e.hand.f.pinchPoint, new THREE.Vector3()));
    stroke.rebuild();
    this.active = { side: e.side, stroke, lastSample: performance.now(), lastBuild: 0, dirty: false };
    return true;
  }

  onPinchEnd(e: GestureEvents['pinchend']): void {
    if (this.active?.side === e.side) this.finish();
    if (this.erasing?.side === e.side) this.finishErase();
  }

  onDoublePinch(): void {
    this.lab.exec('resetView');
  }

  onTwistStart(): void {
    // The second hand pinched: this is now a rotate/zoom, not a stroke.
    this.finish();
    this.finishErase();
  }

  update(): void {
    if (this.erasing) {
      const hand = this.lab.gestures.hands[this.erasing.side];
      if (hand.present && hand.pinching) this.eraseAt(hand.f.pinchPoint);
      return;
    }
    const a = this.active;
    if (!a) return;
    const hand = this.lab.gestures.hands[a.side];
    if (!hand.present || !hand.pinching) return; // pinchend will finish it
    const now = performance.now();
    if (now - a.lastSample >= SAMPLE_MS) {
      a.lastSample = now;
      const scale = this.lab.world.stage.group.scale.x || 1;
      this.lab.toStage(hand.f.pinchPoint, this.p);
      const last = a.stroke.points[a.stroke.points.length - 1]!;
      if (this.p.distanceTo(last) * scale > MIN_STEP) {
        a.stroke.points.push(this.p.clone());
        a.dirty = true;
      }
    }
    if (a.dirty && now - a.lastBuild >= PREVIEW_MS) {
      a.lastBuild = now;
      a.dirty = false;
      a.stroke.rebuild();
    }
    this.lab.audio.drawHum(hand.speed);
  }

  private finish(): void {
    const a = this.active;
    if (!a) return;
    this.active = null;
    this.lab.audio.drawHum(null);
    const { strokes, history } = this.lab;
    const stroke = a.stroke;
    if (!stroke.finish()) {
      strokes.remove(stroke);
      stroke.dispose();
      return;
    }
    strokes.add(stroke);
    history.push({
      label: 'stroke',
      undo: () => strokes.remove(stroke),
      redo: () => strokes.add(stroke),
    });
  }

  /** Rub out every line that passes near this world point, as seen on screen. */
  private eraseAt(world: THREE.Vector3): void {
    const e = this.erasing;
    if (!e) return;
    const { camera } = this.lab.world;
    const w = window.innerWidth / 2;
    const h = window.innerHeight / 2;
    const toPx = (v: THREE.Vector3) => v.project(camera).set(v.x * w, -v.y * h, 0);
    toPx(p2.copy(world));
    for (const stroke of [...this.lab.strokes.list]) {
      stroke.mesh.updateWorldMatrix(true, false);
      const m = stroke.mesh.matrixWorld;
      const pts = stroke.points;
      let hit = false;
      toPx(a2.copy(pts[0]!).applyMatrix4(m));
      if (pts.length === 1) hit = a2.distanceTo(p2) < ERASE_PX;
      for (let i = 1; i < pts.length && !hit; i++) {
        toPx(b2.copy(pts[i]!).applyMatrix4(m));
        if (segmentDistance(p2, a2, b2) < ERASE_PX) hit = true;
        a2.copy(b2);
      }
      if (hit) {
        this.lab.strokes.remove(stroke);
        e.removed.push(stroke);
        this.lab.audio.dissolve();
      }
    }
  }

  private finishErase(): void {
    const e = this.erasing;
    this.erasing = null;
    if (!e?.removed.length) return;
    const { strokes, history } = this.lab;
    const removed = e.removed;
    history.push({
      label: removed.length === 1 ? 'erase line' : `erase ${removed.length} lines`,
      undo: () => removed.forEach((s) => strokes.add(s)),
      redo: () => removed.forEach((s) => strokes.remove(s)),
    });
  }

  clear(): boolean {
    this.finish();
    this.finishErase();
    const { strokes, history } = this.lab;
    const removed = strokes.clear();
    if (!removed.length) return false;
    history.push({
      label: 'clear drawing',
      undo: () => removed.forEach((s) => strokes.add(s)),
      redo: () => removed.forEach((s) => strokes.remove(s)),
    });
    return true;
  }
}
