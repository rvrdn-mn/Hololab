// The scene graph shared by every display: a stage (rotated/zoomed by the user) that
// holds the model and the drawing, a holographic table, particles and the hands.
import * as THREE from 'three';
import { PALETTE, VIEW } from '../config';
import { damp } from './filters';
import { HandViz } from './handViz';
import { glowLine, shared } from './materials';
import { Particles } from './particles';

const finiteQuat = (q: THREE.Quaternion): boolean =>
  Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z) && Number.isFinite(q.w);

export class Stage {
  /** Rotated and scaled by the view gestures. The model and the strokes live in here. */
  readonly group = new THREE.Group();
  readonly targetQuat = new THREE.Quaternion();
  zoom = 1;
  targetZoom = 1;
  baseZoom = 1;
  /** Extra scale (0–1] that shrinks the stage so an exploded model still fits the view. */
  fit = 1;
  /** Extra enlargement (1 or more) when the explode gesture is pushed past 100 %. */
  magnify = 1;
  autoRotate = false;
  /** Angular velocity (axis * rad/s) left over when a rotate gesture ends: inertia. */
  private spin = new THREE.Vector3();
  private axis = new THREE.Vector3();
  private q = new THREE.Quaternion();

  /** Apply a world-space rotation delta (from a gesture frame). `dt` feeds the inertia estimate. */
  rotate(delta: THREE.Quaternion, dt = 1 / 30): void {
    if (!finiteQuat(delta)) return;
    this.targetQuat.premultiply(delta).normalize();
    const angle = 2 * Math.acos(Math.min(Math.abs(delta.w), 1));
    if (angle > 1e-5 && dt > 0) {
      const s = Math.sqrt(Math.max(1 - delta.w * delta.w, 1e-12)) * Math.sign(delta.w || 1);
      this.axis.set(delta.x / s, delta.y / s, delta.z / s).multiplyScalar(angle / dt);
      this.spin.lerp(this.axis, 0.4);
    }
  }

  /** Rotate by yaw/pitch in radians about the world axes (keyboard, mouse). */
  orbit(yaw: number, pitch: number, dt = 1 / 60): void {
    this.q.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    this.rotate(this.q, dt);
  }

  zoomBy(factor: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    this.targetZoom = THREE.MathUtils.clamp(this.targetZoom * factor, 0.2, 6);
  }

  /** Keep only a deliberate flick's spin when a turning gesture ends; a slow drag just stops. */
  calmSpin(): void {
    if (this.spin.length() < 1.2) this.spin.set(0, 0, 0);
  }

  /** Stop feeding inertia (called while a rotate gesture is held still). */
  holdStill(): void {
    this.spin.multiplyScalar(0.6);
  }

  reset(): void {
    this.targetQuat.identity();
    this.targetZoom = 1;
    this.spin.set(0, 0, 0);
    this.autoRotate = false;
  }

  update(dt: number, gestureActive: boolean): void {
    // Last line of defence: a broken number must never stick (the model would vanish for good).
    if (!finiteQuat(this.targetQuat) || !Number.isFinite(this.spin.lengthSq())) {
      this.targetQuat.identity();
      this.spin.set(0, 0, 0);
    }
    if (!finiteQuat(this.group.quaternion)) this.group.quaternion.copy(this.targetQuat);
    if (!Number.isFinite(this.targetZoom)) this.targetZoom = 1;
    if (!Number.isFinite(this.zoom)) this.zoom = this.targetZoom;
    if (!Number.isFinite(this.fit) || this.fit <= 0) this.fit = 1;
    if (!Number.isFinite(this.magnify) || this.magnify <= 0) this.magnify = 1;
    if (!gestureActive) {
      // Spin down with inertia after release.
      const speed = this.spin.length();
      if (speed > 0.02) {
        this.q.setFromAxisAngle(this.axis.copy(this.spin).divideScalar(speed), speed * dt);
        this.targetQuat.premultiply(this.q).normalize();
        this.spin.multiplyScalar(Math.exp(-1.8 * dt));
      }
      if (this.autoRotate) {
        this.q.setFromAxisAngle(this.axis.set(0, 1, 0), 0.5 * dt);
        this.targetQuat.premultiply(this.q).normalize();
      }
    }
    // Eased, not instant: webcam hands wobble, and a slightly softer follow hides it.
    this.group.quaternion.slerp(this.targetQuat, 1 - Math.exp(-11 * dt));
    this.zoom = damp(this.zoom, this.targetZoom, 12, dt);
    this.group.scale.setScalar(this.zoom * this.baseZoom * this.fit * this.magnify);
  }
}

/** Concentric rings and ticks under the model: the "workshop table". */
function makeTable(): THREE.Group {
  const g = new THREE.Group();
  const pts: number[] = [];
  const circle = (r: number, seg = 96) => {
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const b = ((i + 1) / seg) * Math.PI * 2;
      pts.push(Math.cos(a) * r, 0, Math.sin(a) * r, Math.cos(b) * r, 0, Math.sin(b) * r);
    }
  };
  [0.12, 0.24, 0.36, 0.5].forEach((r) => circle(r));
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const r0 = i % 6 === 0 ? 0.5 : 0.52;
    pts.push(Math.cos(a) * r0, 0, Math.sin(a) * r0, Math.cos(a) * 0.545, 0, Math.sin(a) * 0.545);
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    pts.push(Math.cos(a) * 0.04, 0, Math.sin(a) * 0.04, Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  g.add(new THREE.LineSegments(geo, glowLine(PALETTE.cyan, 0.16)));
  return g;
}

export class World {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(VIEW.fov, 1, VIEW.near, VIEW.far);
  /** Everything except the camera rig sits in `content`, so XR/phone can re-anchor it. */
  readonly content = new THREE.Group();
  readonly stage = new Stage();
  readonly table = makeTable();
  readonly particles = new Particles();
  readonly hands = new HandViz();
  /** Camera-facing circle marking the removal boundary while a part is held. */
  readonly removalRing: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  time = 0;

  constructor() {
    this.scene.background = new THREE.Color(PALETTE.bg);
    this.camera.position.set(0, 0, VIEW.camZ);
    this.table.position.y = -0.3;

    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i < 128; i++) {
      const a = (i / 128) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0));
    }
    this.removalRing = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints(ringPts),
      glowLine(PALETTE.red, 0),
    );
    this.removalRing.visible = false;

    this.content.add(this.stage.group, this.table, this.removalRing, this.particles.points, this.hands.group);
    this.scene.add(this.content, this.camera);
    this.addLights();
  }

  /**
   * Direct lights for the solid models (the studio image set by the app does the rest).
   */
  private addLights(): void {
    // A key light for shape and the soft shadows parts cast on each other; it moves with the
    // viewer so the side you look at is lit. Most light and every reflection comes from the
    // studio image (core/environment.ts).
    const key = new THREE.DirectionalLight(0xfff6ea, 1.2);
    key.position.set(1.1, 1.4, 0.45);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const c = key.shadow.camera;
    c.left = c.bottom = -0.6;
    c.right = c.top = 0.6;
    c.near = 0.5;
    c.far = 4;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.003;
    key.shadow.radius = 4;
    this.camera.add(key);
    // A cool rim light from behind lifts dark parts off the dark background.
    const rim = new THREE.DirectionalLight(0xdcefff, 1.0);
    rim.position.set(-0.4, 0.7, -1);
    this.scene.add(rim);
  }

  /** Show the removal ring at a world position with a world radius; `near` 0–1 brightens it. */
  setRemovalRing(visible: boolean, centre?: THREE.Vector3, radius = 1, near = 0, dt = 1 / 60): void {
    const mat = this.removalRing.material;
    mat.opacity = damp(mat.opacity, visible ? 0.25 + near * 0.75 : 0, 10, dt);
    this.removalRing.visible = mat.opacity > 0.01;
    if (visible && centre) {
      this.removalRing.position.copy(centre);
      this.removalRing.scale.setScalar(radius);
    }
    this.removalRing.quaternion.copy(this.camera.quaternion);
  }

  update(dt: number): void {
    this.time += dt;
    shared.uTime.value = this.time;
    this.table.rotation.y += dt * 0.05;
    this.particles.update(dt);
  }
}
