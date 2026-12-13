// Wrist menu (Phase 4): look at your left palm and a small panel opens above it.
// Press buttons with the right index fingertip. This is the fallback when voice is not
// available in the headset browser.
import * as THREE from 'three';
import { PALETTE } from '../config';
import type { GestureEngine } from '../gestures/engine';
import type { ModeName } from '../types';
import type { AudioFx } from './audio';
import { textPlane } from './text';

export interface WristMenuHost {
  readonly gestures: GestureEngine;
  readonly audio: AudioFx;
  readonly mode: { name: ModeName };
  exec(name: string, arg?: string): void;
}

interface Button {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  action: () => void;
  active?: () => boolean;
  armed: boolean;
  width: number;
}

const OPEN_AFTER = 0.35; // s of looking at the palm
const CLOSE_AFTER = 0.3;
const ROW = 0.03;
const BUTTON_H = 0.022;
const PRESS_DEPTH = 0.012;
const REARM_DEPTH = 0.035;

const v = new THREE.Vector3();
const head = new THREE.Vector3();
const fwd = new THREE.Vector3();
const local = new THREE.Vector3();

export class WristMenu {
  readonly group = new THREE.Group();
  isOpen = false;
  enabled = true;
  private buttons: Button[] = [];
  private lookTime = 0;
  private awayTime = 0;
  private openness = 0;
  private cooldown = 0;

  constructor(private host: WristMenuHost, extra: [string, () => void][] = []) {
    const mode = (m: ModeName): [string, () => void, () => boolean] => [m.toUpperCase(), () => host.exec('mode', m), () => host.mode.name === m];
    const rows: [string, () => void, (() => boolean)?][][] = [
      [mode('draw'), mode('explode'), mode('inspect')],
      [['EXPLODE', () => host.exec('explode')], ['REBUILD', () => host.exec('rebuild')], ['RUN', () => host.exec('run')]],
      [['ENGINE', () => host.exec('load', 'engine')], ['DRONE', () => host.exec('load', 'drone')], ['WATCH', () => host.exec('load', 'watch')], ['MODELS', () => host.exec('models')]],
      [['CLEAR', () => host.exec('clear')], ['UNDO', () => host.exec('undo')], ['SLICE', () => host.exec('slice')]],
      [['SHELF', () => host.exec('inventory')], ['RESET', () => host.exec('resetView')], ...extra.map(([l, a]) => [l, a] as [string, () => void])],
    ];
    rows.forEach((row, r) => {
      let x = 0;
      const made: Button[] = [];
      for (const [label, action, active] of row) {
        const mesh = textPlane([{ text: label, bold: true }], BUTTON_H, {
          fontPx: 30,
          padding: 12,
          frame: true,
          background: 'rgba(5,8,13,0.78)',
        });
        const width = mesh.geometry.parameters.width;
        mesh.position.set(x + width / 2, -r * ROW, 0);
        x += width + 0.006;
        made.push({ mesh, action, active, armed: true, width });
        this.group.add(mesh);
      }
      // Centre each row.
      for (const b of made) b.mesh.position.x -= (x - 0.006) / 2;
      this.buttons.push(...made);
    });
    this.group.visible = false;
  }

  update(dt: number, camera: THREE.Camera): void {
    const left = this.host.gestures.hands.left;
    const right = this.host.gestures.hands.right;
    camera.getWorldPosition(head);
    camera.getWorldDirection(fwd);

    // Open only when the palm faces the eyes AND the eyes are aimed at the palm, for a moment.
    let looking = false;
    if (this.enabled && left.present && !left.fist && !left.pinching) {
      v.copy(head).sub(left.f.palm);
      const dist = v.length();
      v.divideScalar(dist || 1);
      const palmToHead = left.f.normal.dot(v);
      const gaze = -fwd.dot(v);
      const enter = palmToHead > 0.72 && gaze > 0.86 && dist < 0.75;
      const stay = palmToHead > 0.45 && gaze > 0.7 && dist < 0.9;
      looking = this.isOpen ? stay : enter;
    }
    if (looking) {
      this.lookTime += dt;
      this.awayTime = 0;
      if (!this.isOpen && this.lookTime > OPEN_AFTER) {
        this.isOpen = true;
        this.host.audio.select();
      }
    } else {
      this.awayTime += dt;
      this.lookTime = 0;
      if (this.isOpen && this.awayTime > CLOSE_AFTER) this.isOpen = false;
    }

    this.openness += ((this.isOpen ? 1 : 0) - this.openness) * (1 - Math.exp(-14 * dt));
    this.group.visible = this.openness > 0.03;
    if (!this.group.visible) return;

    if (left.present) {
      // Float above the palm, towards the eyes, and face them.
      v.copy(left.f.palm).addScaledVector(left.f.normal, 0.07);
      v.y += 0.075;
      this.group.position.lerp(v, 1 - Math.exp(-16 * dt));
    }
    this.group.lookAt(head);
    this.group.scale.setScalar(Math.max(this.openness, 0.001));
    this.group.updateWorldMatrix(true, true);

    // Press with the right index fingertip.
    this.cooldown = Math.max(0, this.cooldown - dt);
    const tip = right.present ? right.f.indexTip : null;
    for (const b of this.buttons) {
      const isActive = b.active?.() ?? false;
      let hover = false;
      if (tip && this.isOpen) {
        b.mesh.worldToLocal(local.copy(tip));
        const inside = Math.abs(local.x) < b.width / 2 + 0.003 && Math.abs(local.y) < BUTTON_H / 2 + 0.003;
        const depth = Math.abs(local.z);
        hover = inside && depth < REARM_DEPTH;
        if (inside && depth < PRESS_DEPTH && b.armed && this.cooldown === 0) {
          b.armed = false;
          this.cooldown = 0.35;
          this.host.audio.click();
          b.action();
        } else if (!inside || depth > REARM_DEPTH) {
          b.armed = true;
        }
      }
      b.mesh.material.color.setHex(isActive || hover ? PALETTE.amber : PALETTE.white);
      b.mesh.material.opacity = this.openness;
    }
  }
}
