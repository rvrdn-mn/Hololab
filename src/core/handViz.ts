// Holographic hands: a 21-joint skeleton with thin bones, fingertip reticles and a
// main reticle that reflects the current gesture (pinch, fist, point-and-hold timer).
import * as THREE from 'three';
import { PALETTE } from '../config';
import type { HandState } from '../gestures/engine';
import { BONES, FINGERTIPS, type Side } from '../types';
import { damp } from './filters';

const RETICLE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uPinch;   // 0 open → 1 pinched
  uniform float uProgress; // radial timer 0–1
  uniform float uFist;
  uniform float uOpacity;
  varying vec2 vUv;
  float ring(float r, float radius, float w) { return smoothstep(w, 0.0, abs(r - radius)); }
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    float ang = atan(p.x, p.y); // 0 at top, clockwise
    float t = (ang < 0.0 ? ang + 6.2831853 : ang) / 6.2831853;
    float radius = mix(0.62, 0.3, uPinch);
    float a = ring(r, radius, 0.05);
    // Four tick marks that close in on a pinch.
    float ticks = step(0.92, abs(cos(ang * 2.0))) * ring(r, radius + 0.2, 0.09) * (1.0 - uFist);
    a += ticks * 0.8;
    a += smoothstep(0.12, 0.0, r) * (0.4 + uPinch); // centre dot
    a += uFist * ring(max(abs(p.x), abs(p.y)), 0.55, 0.06); // square for a fist
    float arc = ring(r, 0.9, 0.07) * step(t, uProgress) * step(0.001, uProgress);
    a += arc * 1.6;
    gl_FragColor = vec4(uColor, clamp(a, 0.0, 1.6) * uOpacity);
  }
`;

const RETICLE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

function ringTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.strokeStyle = '#fff';
  g.lineWidth = 3;
  g.beginPath();
  g.arc(32, 32, 22, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(32, 32, 5, 0, Math.PI * 2);
  g.fill();
  return new THREE.CanvasTexture(c);
}

class HandMesh {
  readonly group = new THREE.Group();
  private bones: THREE.LineSegments;
  private joints: THREE.Points;
  private tips: THREE.Sprite[] = [];
  private reticle: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private bonePos = new Float32Array(BONES.length * 6);
  private jointPos = new Float32Array(21 * 3);
  private opacity = 0;
  private pinch = 0;
  private conf = 1;
  // The camera delivers hands 30 times a second; the screen redraws 60 or 120 times. Between
  // camera frames the drawn hand keeps moving at the speed it was last seen moving, so it
  // glides instead of stepping, and does not trail behind the real hand.
  private raw = new Float32Array(21 * 3);
  private vel = new Float32Array(21 * 3);
  private shown = new Float32Array(21 * 3);
  private sinceRaw = 0;
  private rawGap = 1 / 30;
  private live = false;
  private reticleTarget = new THREE.Vector3();

  constructor(tipTexture: THREE.Texture) {
    const boneGeo = new THREE.BufferGeometry();
    boneGeo.setAttribute('position', new THREE.BufferAttribute(this.bonePos, 3));
    this.bones = new THREE.LineSegments(
      boneGeo,
      new THREE.LineBasicMaterial({
        color: PALETTE.cyan,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const jointGeo = new THREE.BufferGeometry();
    jointGeo.setAttribute('position', new THREE.BufferAttribute(this.jointPos, 3));
    this.joints = new THREE.Points(
      jointGeo,
      new THREE.PointsMaterial({
        color: PALETTE.cyan,
        size: 0.0075,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    for (let i = 0; i < FINGERTIPS.length; i++) {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: tipTexture,
          color: PALETTE.cyan,
          transparent: true,
          depthWrite: false,
          depthTest: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      s.scale.setScalar(0.022);
      this.tips.push(s);
      this.group.add(s);
    }
    this.reticle = new THREE.Mesh(
      new THREE.PlaneGeometry(0.07, 0.07),
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(PALETTE.cyan) },
          uPinch: { value: 0 },
          uProgress: { value: 0 },
          uFist: { value: 0 },
          uOpacity: { value: 1 },
        },
        vertexShader: RETICLE_VERT,
        fragmentShader: RETICLE_FRAG,
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.reticle.renderOrder = 20;
    this.group.add(this.bones, this.joints, this.reticle);
    this.group.frustumCulled = false;
    this.bones.frustumCulled = this.joints.frustumCulled = this.reticle.frustumCulled = false;
    this.group.visible = false;
  }

  update(hand: HandState, camera: THREE.Camera, dt: number, frozen: boolean): void {
    const target = hand.present && hand.joints ? 1 : 0;
    this.opacity = damp(this.opacity, target, 14, dt);
    this.group.visible = this.opacity > 0.02;
    if (!this.group.visible) {
      this.live = false;
      return;
    }

    if (hand.joints) {
      const j = hand.joints;
      const { raw, vel, shown } = this;
      // A new camera frame? (The joints only change when one arrives.)
      let changed = false;
      for (const i of [0, 8, 20]) {
        const p = j[i]!;
        if (p.x !== raw[i * 3] || p.y !== raw[i * 3 + 1] || p.z !== raw[i * 3 + 2]) changed = true;
      }
      this.sinceRaw += dt;
      const fresh = !this.live || this.sinceRaw > 0.3; // just appeared, or back after a gap: no gliding in from the old place
      if (changed || fresh) {
        const gap = THREE.MathUtils.clamp(this.sinceRaw, 1 / 120, 0.1);
        for (let i = 0; i < 21; i++) {
          const p = j[i]!;
          for (let k = 0; k < 3; k++) {
            const n = i * 3 + k;
            const value = k === 0 ? p.x : k === 1 ? p.y : p.z;
            vel[n] = fresh ? 0 : vel[n]! * 0.5 + ((value - raw[n]!) / gap) * 0.5;
            raw[n] = value;
            if (fresh) shown[n] = value;
          }
        }
        this.rawGap = gap;
        this.sinceRaw = 0;
        this.live = true;
      }
      // Lead by at most one camera frame, and ease towards it so tracking noise is not amplified.
      const lead = Math.min(this.sinceRaw, this.rawGap, 0.045);
      const k = 1 - Math.exp(-38 * dt);
      for (let n = 0; n < 63; n++) shown[n] = shown[n]! + (raw[n]! + vel[n]! * lead - shown[n]!) * k;
      this.jointPos.set(shown);
      BONES.forEach(([a, b], i) => {
        this.bonePos.set([shown[a * 3]!, shown[a * 3 + 1]!, shown[a * 3 + 2]!, shown[b * 3]!, shown[b * 3 + 1]!, shown[b * 3 + 2]!], i * 6);
      });
      this.bones.geometry.getAttribute('position').needsUpdate = true;
      this.joints.geometry.getAttribute('position').needsUpdate = true;
      FINGERTIPS.forEach((idx, i) => {
        this.tips[i]!.position.set(shown[idx * 3]!, shown[idx * 3 + 1]!, shown[idx * 3 + 2]!);
      });
    } else {
      this.live = false;
    }

    const active = hand.pinching || hand.fist;
    const color = frozen ? PALETTE.red : active ? PALETTE.amber : PALETTE.cyan;
    // Tracking confidence changes on every frame; shown raw it makes the hand flicker.
    this.conf = damp(this.conf, 0.55 + 0.45 * hand.f.confidence, 3, dt);
    const conf = this.conf;
    (this.bones.material as THREE.LineBasicMaterial).color.setHex(color);
    (this.bones.material as THREE.LineBasicMaterial).opacity = 0.75 * this.opacity * conf;
    (this.joints.material as THREE.PointsMaterial).color.setHex(color);
    (this.joints.material as THREE.PointsMaterial).opacity = this.opacity * conf;
    for (const t of this.tips) {
      t.material.color.setHex(color);
      t.material.opacity = 0.8 * this.opacity;
    }

    // Pinch closeness drives the reticle before the pinch even confirms: instant feedback.
    const closeness = THREE.MathUtils.clamp(1 - (hand.f.pinchRatio - 0.2) / 0.6, 0, 1);
    this.pinch = damp(this.pinch, hand.pinching ? 1 : closeness * 0.7, 22, dt);
    const u = this.reticle.material.uniforms;
    u.uPinch!.value = this.pinch;
    u.uFist!.value = hand.fist ? 1 : 0;
    u.uProgress!.value = hand.pointProgress;
    u.uOpacity!.value = this.opacity;
    (u.uColor!.value as THREE.Color).setHex(color);
    this.reticleTarget.copy(hand.fist ? hand.f.palm : hand.pointing ? hand.f.indexTip : hand.f.pinchPoint);
    if (this.opacity < 0.1) this.reticle.position.copy(this.reticleTarget);
    else this.reticle.position.lerp(this.reticleTarget, 1 - Math.exp(-30 * dt));
    this.reticle.quaternion.copy(camera.quaternion);
  }
}

export class HandViz {
  readonly group = new THREE.Group();
  private meshes: Record<Side, HandMesh>;

  constructor() {
    const tex = ringTexture();
    this.meshes = { left: new HandMesh(tex), right: new HandMesh(tex) };
    this.group.add(this.meshes.left.group, this.meshes.right.group);
    this.group.renderOrder = 15;
  }

  update(hands: Record<Side, HandState>, camera: THREE.Camera, dt: number, frozen = false): void {
    this.meshes.left.update(hands.left, camera, dt, frozen);
    this.meshes.right.update(hands.right, camera, dt, frozen);
  }
}
