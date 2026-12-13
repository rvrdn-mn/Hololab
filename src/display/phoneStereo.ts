// Phase 3 display: an iPhone in a VR box. Side-by-side stereo (THREE.StereoCamera), a
// barrel-distortion pass for cheap lenses, and head turning from DeviceOrientation.
// Safari on iPhone has no WebXR VR sessions, so the phone renders its own stereo view.
import * as THREE from 'three';
import { EXPOSURE, TONE_MAPPING } from '../core/environment';
import { VIEW } from '../config';
import type { Hud } from '../core/hud';
import { shared } from '../core/materials';
import { store } from '../core/store';
import { TEXT_LAYER } from '../core/text';
import type { DisplayTarget, RenderCtx } from '../types';

export interface LensProfile {
  /** Interpupillary distance in millimetres. */
  ipd: number;
  /** Barrel distortion coefficients. */
  k1: number;
  k2: number;
  /** Shift each eye's image towards (+) or away from (−) the centre, as a fraction of the half-width. */
  shift: number;
}

export const DEFAULT_LENS: LensProfile = { ipd: 63, k1: 0.22, k2: 0.1, shift: 0 };
const PHONE_FOV = 82;

const DISTORT_FRAG = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float k1;
  uniform float k2;
  uniform float shift;
  uniform float aspect; // width / height of one eye
  varying vec2 vUv;
  void main() {
    // Which eye, and coordinates centred on that eye's lens.
    float eye = step(0.5, vUv.x);
    vec2 p = vec2(fract(vUv.x * 2.0), vUv.y) * 2.0 - 1.0;
    p.x += (eye < 0.5 ? -shift : shift);
    vec2 q = vec2(p.x * aspect, p.y);
    float r2 = dot(q, q);
    // Pre-distort (barrel) so the lens's pincushion cancels it; normalised to keep the edges in frame.
    float f = (1.0 + k1 * r2 + k2 * r2 * r2) / (1.0 + k1 + k2);
    vec2 src = p * f * (1.0 + (k1 + k2) * 0.5);
    if (abs(src.x) > 1.0 || abs(src.y) > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    vec2 uv = vec2((src.x * 0.5 + 0.5) * 0.5 + eye * 0.5, src.y * 0.5 + 0.5);
    gl_FragColor = texture2D(tDiffuse, uv);
  }
`;

type OrientationEventCtor = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<'granted' | 'denied'> };

export class PhoneStereoDisplay implements DisplayTarget {
  readonly kind = 'phone-stereo' as const;
  lens: LensProfile;
  profile: string;
  /** Text for the latency probe, set by the app each second. */
  probeText = '';
  /** Where the user's hands are (workspace), used to aim "recenter". */
  recenterTarget: (() => THREE.Vector3 | null) | null = null;

  private ctx: RenderCtx | null = null;
  private stereo = new THREE.StereoCamera();
  private target: THREE.WebGLRenderTarget | null = null;
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private quadScene = new THREE.Scene();
  private quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private size = new THREE.Vector2(1, 1);
  private head = new THREE.Quaternion();
  private yawOffset = 0;
  private haveOrientation = false;
  private probe: HTMLElement | null = null;
  private wakeLock: { release(): Promise<void> } | null = null;
  private ui: HTMLElement | null = null;

  constructor(private hud: Hud) {
    this.profile = store.get('lensProfile') ?? 'default';
    this.lens = { ...DEFAULT_LENS, ...(store.getJSON<LensProfile>(`lens.${this.profile}`) ?? {}) };
    this.quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        uniforms: { tDiffuse: { value: null }, k1: { value: 0 }, k2: { value: 0 }, shift: { value: 0 }, aspect: { value: 1 } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: DISTORT_FRAG,
        depthTest: false,
        depthWrite: false,
      }),
    );
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  attach(ctx: RenderCtx): void {
    this.ctx = ctx;
    // Performance mode: no full-screen bloom on a phone GPU; boost the emissive glow instead.
    shared.uBoost.value = 2.2;
    ctx.renderer.toneMapping = TONE_MAPPING; // true product colours (see core/environment.ts)
    ctx.renderer.toneMappingExposure = EXPOSURE;
    ctx.camera.fov = PHONE_FOV;
    ctx.camera.position.set(0, 0, VIEW.camZ);
    ctx.camera.layers.enable(TEXT_LAYER);
    this.stereo.cameraL.layers.enable(TEXT_LAYER);
    this.stereo.cameraR.layers.enable(TEXT_LAYER);
    this.stereo.aspect = 0.5;
    this.target = new THREE.WebGLRenderTarget(2, 2, { depthBuffer: true, samples: 2 });
    this.hud.setMinimal(true);
    this.buildUi();
    window.addEventListener('deviceorientation', this.onOrientation);
    document.addEventListener('visibilitychange', () => void this.keepAwake());
  }

  /**
   * Must run inside a tap: iOS only grants motion access (and wake lock) from a user gesture,
   * and only over HTTPS. Returns a message if head tracking could not be enabled.
   */
  async enableSensors(): Promise<string | null> {
    void this.keepAwake();
    const Ctor = window.DeviceOrientationEvent as OrientationEventCtor | undefined;
    if (!Ctor) return 'This browser has no orientation sensor API.';
    if (typeof Ctor.requestPermission === 'function') {
      try {
        if ((await Ctor.requestPermission()) !== 'granted') return 'Motion access was denied — allow it in Settings › Safari › Motion & Orientation Access.';
      } catch {
        return 'Motion access needs HTTPS and a tap (see SETUP-PHONE.md).';
      }
    }
    return null;
  }

  private async keepAwake(): Promise<void> {
    if (document.visibilityState !== 'visible') return;
    try {
      const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
      this.wakeLock = (await wl?.request('screen')) ?? null;
    } catch {
      this.wakeLock = null; // not supported or not allowed: the screen may dim
    }
  }

  private onOrientation = (e: DeviceOrientationEvent): void => {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    this.haveOrientation = true;
    const rad = Math.PI / 180;
    const orient = ((screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0) as number) * rad;
    // Device orientation → camera quaternion (the standard W3C → three.js conversion).
    const euler = new THREE.Euler(e.beta * rad, e.alpha * rad, -e.gamma * rad, 'YXZ');
    this.head.setFromEuler(euler);
    this.head.multiply(new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2)); // look out of the back of the phone
    this.head.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -orient));
  };

  /** Current head yaw (radians about +y) of the raw sensor orientation. */
  private headYaw(): number {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.head);
    return Math.atan2(-fwd.x, -fwd.z);
  }

  /** Recenter: make the direction you are facing now point at your hands (or straight ahead). */
  recenter(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    let wanted = 0;
    const target = this.recenterTarget?.();
    if (target) wanted = Math.atan2(-(target.x - ctx.camera.position.x), -(target.z - ctx.camera.position.z));
    this.yawOffset = wanted - this.headYaw();
    this.hud.toast('RECENTERED');
  }

  resize(width: number, height: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const pr = ctx.renderer.getPixelRatio();
    this.size.set(Math.floor(width * pr), Math.floor(height * pr));
    this.target?.setSize(this.size.x, this.size.y);
    ctx.camera.aspect = width / Math.max(height, 1);
    ctx.camera.updateProjectionMatrix();
  }

  frame(): void {
    const ctx = this.ctx;
    const target = this.target;
    if (!ctx || !target) return;
    const { renderer, scene, camera } = ctx;

    if (this.haveOrientation) {
      camera.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.yawOffset).multiply(this.head);
    }
    camera.updateMatrixWorld();
    this.stereo.eyeSep = this.lens.ipd / 1000;
    this.stereo.update(camera);

    // Each eye renders into its half of the target (the target carries its own viewport/scissor).
    const w = this.size.x;
    const h = this.size.y;
    target.scissorTest = true;
    target.viewport.set(0, 0, w / 2, h);
    target.scissor.set(0, 0, w / 2, h);
    renderer.setRenderTarget(target);
    renderer.render(scene, this.stereo.cameraL);
    target.viewport.set(w / 2, 0, w / 2, h);
    target.scissor.set(w / 2, 0, w / 2, h);
    renderer.setRenderTarget(target);
    renderer.render(scene, this.stereo.cameraR);

    renderer.setRenderTarget(null);
    const u = this.quad.material.uniforms;
    u.tDiffuse!.value = target.texture;
    u.k1!.value = this.lens.k1;
    u.k2!.value = this.lens.k2;
    u.shift!.value = this.lens.shift;
    u.aspect!.value = w / 2 / Math.max(h, 1);
    renderer.render(this.quadScene, this.quadCamera);

    if (this.probe && this.probe.textContent !== this.probeText) this.probe.textContent = this.probeText;
  }

  // ───────────────────────── phone UI: latency probe + lens settings ─────────────────────────

  private saveLens(): void {
    store.set('lensProfile', this.profile);
    store.setJSON(`lens.${this.profile}`, this.lens);
  }

  private buildUi(): void {
    const ui = document.createElement('div');
    ui.className = 'phone-ui';
    ui.innerHTML = '<div class="divider"></div><div class="probe"></div><button class="gear">LENS</button>';
    this.hud.root.append(ui);
    this.ui = ui;
    this.probe = ui.querySelector('.probe');
    (ui.querySelector('.gear') as HTMLButtonElement).onclick = (e) => {
      e.stopPropagation();
      this.openSettings();
    };
    // The VR box button taps the screen: that is "recenter".
    this.ctx?.canvas.addEventListener('pointerdown', () => this.recenter());
  }

  private openSettings(): void {
    const row = (key: keyof LensProfile, label: string, min: number, max: number, step: number) =>
      `<label>${label} <span class="val" data-v="${key}"></span></label><input type="range" data-k="${key}" min="${min}" max="${max}" step="${step}" value="${this.lens[key]}" />`;
    const { node, close } = this.hud.panel(
      `<h2>LENS SETUP</h2>
       <label>HEADSET PROFILE</label><input data-k="profile" value="${this.profile}" style="width:100%;background:transparent;color:inherit;border:1px solid rgba(63,224,255,.35);padding:6px;font:inherit" />
       ${row('ipd', 'IPD (MM)', 54, 74, 0.5)}
       ${row('k1', 'DISTORTION K1', 0, 0.8, 0.01)}
       ${row('k2', 'DISTORTION K2', 0, 0.6, 0.01)}
       ${row('shift', 'IMAGE SHIFT', -0.3, 0.3, 0.005)}
       <button class="primary" data-k="done">DONE</button><button data-k="reset">RESET</button><button data-k="recenter">RECENTER</button>`,
      'settings',
    );
    const show = () => {
      for (const key of ['ipd', 'k1', 'k2', 'shift'] as const) {
        (node.querySelector(`[data-v="${key}"]`) as HTMLElement).textContent = String(this.lens[key]);
        (node.querySelector(`[data-k="${key}"]`) as HTMLInputElement).value = String(this.lens[key]);
      }
    };
    show();
    node.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach((input) => {
      input.oninput = () => {
        this.lens[input.dataset.k as keyof LensProfile] = Number(input.value);
        show();
        this.saveLens();
      };
    });
    const profile = node.querySelector('[data-k="profile"]') as HTMLInputElement;
    profile.onchange = () => {
      // Sliders are saved per headset: switching the name loads (or starts) that profile.
      this.profile = profile.value.trim() || 'default';
      this.lens = { ...DEFAULT_LENS, ...(store.getJSON<LensProfile>(`lens.${this.profile}`) ?? this.lens) };
      this.saveLens();
      show();
    };
    (node.querySelector('[data-k="reset"]') as HTMLButtonElement).onclick = () => {
      this.lens = { ...DEFAULT_LENS };
      this.saveLens();
      show();
    };
    (node.querySelector('[data-k="recenter"]') as HTMLButtonElement).onclick = () => this.recenter();
    (node.querySelector('[data-k="done"]') as HTMLButtonElement).onclick = close;
  }

  dispose(): void {
    window.removeEventListener('deviceorientation', this.onOrientation);
    void this.wakeLock?.release();
    this.target?.dispose();
    this.ui?.remove();
  }
}
