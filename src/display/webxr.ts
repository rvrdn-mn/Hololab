// Phase 4 display: a standalone headset through WebXR. Passthrough (immersive-ar) when the
// headset supports it, otherwise immersive-vr. Real scale, the model anchored on your desk.
// Until a session starts it shows the normal desktop view with an "enter" button.
import * as THREE from 'three';
import { EXPOSURE, TONE_MAPPING } from '../core/environment';
import { PALETTE } from '../config';
import { glowLine, shared } from '../core/materials';
import { TEXT_LAYER } from '../core/text';
import type { DisplayTarget, RenderCtx } from '../types';
import { DesktopDisplay } from './desktop';

type XRMode = 'immersive-ar' | 'immersive-vr';

export interface XRPlacementTarget {
  /** Stand the model (and its table) on this world point. A yaw also turns its front to face that way. */
  place(position: THREE.Vector3, yaw: number | null): void;
}

async function pickMode(): Promise<XRMode | null> {
  const xr = navigator.xr;
  if (!xr) return null;
  const supported = async (m: XRMode) => xr.isSessionSupported(m).catch(() => false);
  // ?xr=vr forces VR on headsets that also do passthrough.
  const force = new URLSearchParams(location.search).get('xr');
  if (force !== 'vr' && (await supported('immersive-ar'))) return 'immersive-ar';
  if (await supported('immersive-vr')) return 'immersive-vr';
  return null;
}

export class WebXRDisplay implements DisplayTarget {
  readonly kind = 'webxr' as const;
  mode: XRMode | null = null;
  /** True between "session started" and the user dropping the model somewhere. */
  placing = false;
  onSessionChange: ((active: boolean, mode: XRMode | null) => void) | null = null;
  target: XRPlacementTarget | null = null;

  private ctx: RenderCtx | null = null;
  private flat = new DesktopDisplay();
  private button: HTMLButtonElement | null = null;
  private session: XRSession | null = null;
  private hitSource: XRHitTestSource | null = null;
  private lastHit: XRHitTestResult | null = null;
  private anchor: XRAnchor | null = null;
  private anchorYaw = 0;
  private reticle: THREE.LineLoop;
  private pos = new THREE.Vector3();
  private dir = new THREE.Vector3();

  constructor() {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * 0.12, 0, Math.sin(a) * 0.12));
    }
    this.reticle = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), glowLine(PALETTE.amber, 0.9));
    this.reticle.visible = false;
  }

  attach(ctx: RenderCtx): void {
    this.ctx = ctx;
    this.flat.attach(ctx);
    ctx.renderer.xr.enabled = true;
    ctx.scene.add(this.reticle);
    void this.addButton();
  }

  private async addButton(): Promise<void> {
    this.mode = await pickMode();
    const button = document.createElement('button');
    button.className = 'xr-button';
    button.textContent = this.mode === 'immersive-ar' ? 'ENTER PASSTHROUGH' : this.mode ? 'ENTER VR' : 'WEBXR NOT AVAILABLE';
    button.disabled = !this.mode;
    button.onclick = () => void (this.session ? this.session.end() : this.enter());
    document.body.append(button);
    this.button = button;
  }

  /** Start the immersive session. Must be called from a user gesture. */
  async enter(): Promise<string | null> {
    const ctx = this.ctx;
    if (!ctx || !navigator.xr || !this.mode || this.session) return this.mode ? null : 'WebXR is not available here.';
    try {
      const session = await navigator.xr.requestSession(this.mode, {
        requiredFeatures: ['local-floor'],
        optionalFeatures: ['hand-tracking', 'hit-test', 'plane-detection', 'anchors'],
      });
      const { renderer, scene, camera } = ctx;
      renderer.xr.setReferenceSpaceType('local-floor');
      await renderer.xr.setSession(session);
      renderer.xr.setFoveation(2 / 3); // fixed foveation level 2 of 3
      this.session = session;

      // XR performance mode: no full-screen bloom on a mobile GPU. Glow comes from brighter
      // emissive materials, additive sprites and the Fresnel rims.
      shared.uBoost.value = 2.2;
      renderer.toneMapping = TONE_MAPPING; // true product colours (see core/environment.ts)
      renderer.toneMappingExposure = EXPOSURE;
      camera.layers.enable(TEXT_LAYER);
      scene.background = this.mode === 'immersive-ar' ? null : new THREE.Color(PALETTE.bg);
      if (this.mode === 'immersive-ar') renderer.setClearColor(0x000000, 0);

      // Hit testing along the gaze ray, where the headset offers it (Quest 3 / 3S).
      this.hitSource = null;
      try {
        const viewer = await session.requestReferenceSpace('viewer');
        this.hitSource = (await session.requestHitTestSource?.({ space: viewer })) ?? null;
      } catch {
        this.hitSource = null; // no hit-test: the model is placed in front of you instead
      }
      this.placing = true;
      this.anchor = null;
      this.placeInFront(); // a sensible spot straight away; pinch re-places it on the desk
      if (this.button) this.button.textContent = 'EXIT';
      session.addEventListener('end', () => this.onEnd());
      this.onSessionChange?.(true, this.mode);
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }

  private onEnd(): void {
    const ctx = this.ctx;
    this.session = null;
    this.hitSource = null;
    this.anchor = null;
    this.placing = false;
    this.reticle.visible = false;
    if (ctx) {
      ctx.scene.background = new THREE.Color(PALETTE.bg);
      ctx.renderer.setClearColor(PALETTE.bg, 1);
      this.flat.attach(ctx); // back to the flat view with bloom
      this.flat.resize(window.innerWidth, window.innerHeight);
    }
    if (this.button) this.button.textContent = this.mode === 'immersive-ar' ? 'ENTER PASSTHROUGH' : 'ENTER VR';
    this.onSessionChange?.(false, this.mode);
  }

  xrRefSpace(): XRReferenceSpace | null {
    return this.session ? (this.ctx?.renderer.xr.getReferenceSpace() ?? null) : null;
  }

  get presenting(): boolean {
    return !!this.session;
  }

  /** Begin choosing a new spot for the model (wrist menu → PLACE). */
  startPlacing(): void {
    if (this.session) this.placing = true;
  }

  /** Without hit-test: half a metre ahead of the head, at desk-ish height. */
  private placeInFront(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const cam = ctx.renderer.xr.isPresenting ? ctx.renderer.xr.getCamera() : ctx.camera;
    cam.getWorldPosition(this.pos);
    cam.getWorldDirection(this.dir);
    this.dir.y = 0;
    if (this.dir.lengthSq() < 1e-4) this.dir.set(0, 0, -1);
    this.dir.normalize();
    const yaw = Math.atan2(-this.dir.x, -this.dir.z);
    this.pos.addScaledVector(this.dir, 0.6);
    this.pos.y = Math.max(this.pos.y - 0.55, 0.6);
    this.target?.place(this.pos, yaw);
    this.anchorYaw = yaw;
  }

  /**
   * Pinch while placing: drop the model on the surface you are looking at and anchor it there.
   * Returns true if the pinch was consumed.
   */
  confirmPlacement(): boolean {
    if (!this.session || !this.placing) return false;
    const ctx = this.ctx;
    const space = this.xrRefSpace();
    const hit = this.lastHit;
    if (ctx && space && hit && this.reticle.visible) {
      this.target?.place(this.reticle.position, this.anchorYaw);
      // Anchor it so it stays put as tracking refines and you walk around.
      void hit
        .createAnchor?.()
        ?.then((anchor) => {
          this.anchor = anchor;
        })
        .catch(() => {});
    } else {
      this.placeInFront();
    }
    this.placing = false;
    this.reticle.visible = false;
    return true;
  }

  resize(width: number, height: number): void {
    if (!this.session) this.flat.resize(width, height);
  }

  frame(dt: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { renderer, scene, camera } = ctx;
    if (!renderer.xr.isPresenting) {
      this.flat.frame();
      return;
    }
    const frame = renderer.xr.getFrame() as XRFrame | null;
    const space = renderer.xr.getReferenceSpace();
    if (frame && space) {
      // Gaze reticle on real surfaces while placing.
      if (this.placing && this.hitSource) {
        const hits = frame.getHitTestResults(this.hitSource);
        const pose = hits[0]?.getPose(space);
        this.lastHit = hits[0] ?? null;
        this.reticle.visible = !!pose;
        if (pose) {
          const p = pose.transform.position;
          this.reticle.position.set(p.x, p.y, p.z);
          renderer.xr.getCamera().getWorldPosition(this.pos);
          this.anchorYaw = Math.atan2(this.pos.x - p.x, this.pos.z - p.z); // the model's front faces you
        }
      }
      // Follow the anchor: this is what keeps the model on the desk as you walk around it.
      if (this.anchor && !this.placing) {
        const pose = frame.getPose(this.anchor.anchorSpace, space);
        if (pose) {
          const p = pose.transform.position;
          this.target?.place(this.pos.set(p.x, p.y, p.z), null);
        }
      }
    }
    void dt;
    renderer.render(scene, camera);
  }

  dispose(): void {
    void this.session?.end();
    this.button?.remove();
    this.flat.dispose();
  }
}
