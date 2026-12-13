// Inspect mode: point and hold at a part for its info card; pinch two points to measure.
import * as THREE from 'three';
import { PALETTE, TUNING } from '../config';
import { glowLine } from '../core/materials';
import { TextSprite } from '../core/text';
import type { GestureEvents } from '../gestures/engine';
import type { Side } from '../types';
import type { Lab, Mode } from './mode';

interface Measure {
  a: THREE.Vector3;
  b: THREE.Vector3;
  line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  label: TextSprite;
}

const MAX_MEASURES = 8;

export class InspectMode implements Mode {
  readonly name = 'inspect' as const;
  readonly hint = 'Point and hold at a part (or click it) for its card · pinch on the model and drag to measure · pinch empty space and drag to turn';
  /** Dimension lines live in the stage so they turn with the model. */
  readonly group = new THREE.Group();
  private measures: Measure[] = [];
  private active: { side: Side; m: Measure } | null = null;
  private p = new THREE.Vector3();

  constructor(private lab: Lab) {}

  enter(): void {}

  exit(): void {
    this.endMeasure();
  }

  private makeMeasure(start: THREE.Vector3): Measure {
    const geo = new THREE.BufferGeometry().setFromPoints([start, start]);
    const line = new THREE.Line(geo, glowLine(PALETTE.amber, 0.95));
    line.frustumCulled = false;
    const label = new TextSprite([{ text: '0.0 cm', color: '#FFB547' }], 0.02, {
      fontPx: 34,
      padding: 10,
      frame: true,
      accent: '#FFB547',
      background: 'rgba(5,8,13,0.6)',
    });
    this.group.add(line, label);
    return { a: start.clone(), b: start.clone(), line, label };
  }

  private refresh(m: Measure): void {
    const pos = m.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    pos.setXYZ(0, m.a.x, m.a.y, m.a.z);
    pos.setXYZ(1, m.b.x, m.b.y, m.b.z);
    pos.needsUpdate = true;
    // Stage-local units are real model metres, whatever the zoom.
    m.label.setText([{ text: `${(m.a.distanceTo(m.b) * 100).toFixed(1)} cm`, color: '#FFB547' }]);
    m.label.position.copy(m.a).add(m.b).multiplyScalar(0.5);
    m.label.position.y += 0.018 / (this.lab.world.stage.group.scale.x || 1);
  }

  private dropMeasure(m: Measure): void {
    this.group.remove(m.line, m.label);
    m.line.geometry.dispose();
    m.label.dispose();
  }

  onPinchStart(e: GestureEvents['pinchstart']): boolean {
    if (this.active || this.lab.gestures.twist.active || this.lab.grabber.isHolding(e.side)) return true;
    // Measuring starts on (or near) the model; a pinch out in empty space turns the view instead.
    const a = this.lab.assembly;
    if (a && !a.nearest(e.hand.f.pinchPoint, TUNING.grabRadius, this.lab.zWeight(e.side))) return false;
    const start = this.lab.toStage(e.hand.f.pinchPoint, new THREE.Vector3());
    this.active = { side: e.side, m: this.makeMeasure(start) };
    return true;
  }

  onPinchEnd(e: GestureEvents['pinchend']): void {
    if (this.active?.side === e.side) this.endMeasure();
  }

  onTwistStart(): void {
    if (this.active) {
      this.dropMeasure(this.active.m);
      this.active = null;
    }
  }

  private endMeasure(): void {
    const act = this.active;
    if (!act) return;
    this.active = null;
    const scale = this.lab.world.stage.group.scale.x || 1;
    if (act.m.a.distanceTo(act.m.b) * scale < 0.01) {
      this.dropMeasure(act.m);
      return;
    }
    this.measures.push(act.m);
    while (this.measures.length > MAX_MEASURES) this.dropMeasure(this.measures.shift()!);
    this.lab.audio.select();
  }

  onPointHold(e: GestureEvents['pointhold']): void {
    const a = this.lab.assembly;
    if (!a) return;
    this.lab.selectPart(a.nearest(e.hand.f.indexTip, TUNING.grabRadius, this.lab.zWeight(e.side)));
  }

  onDoublePinch(): void {
    this.lab.exec('resetView');
  }

  update(): void {
    const { assembly: a, gestures } = this.lab;
    if (this.active) {
      const hand = gestures.hands[this.active.side];
      if (hand.present) {
        this.lab.toStage(hand.f.pinchPoint, this.p);
        this.active.m.b.copy(this.p);
        this.refresh(this.active.m);
      }
    }
    if (!a) return;
    for (const side of ['left', 'right'] as const) {
      const hand = gestures.hands[side];
      if (!hand.present || hand.pinching || hand.fist) continue;
      const hover = a.nearest(hand.pointing ? hand.f.indexTip : hand.f.pinchPoint, TUNING.grabRadius * 0.8, this.lab.zWeight(side));
      if (hover) hover.glowTarget = Math.max(hover.glowTarget, hand.pointing ? 0.35 + 0.65 * hand.pointProgress : 0.3);
    }
  }

  clear(): boolean {
    if (!this.measures.length) return false;
    for (const m of this.measures) this.dropMeasure(m);
    this.measures.length = 0;
    return true;
  }
}
