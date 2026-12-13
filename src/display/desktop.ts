// Phase 1 display: the MacBook screen, with full-screen bloom.
import * as THREE from 'three';
import { EXPOSURE, TONE_MAPPING } from '../core/environment';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BLOOM } from '../config';
import { shared } from '../core/materials';
import { TEXT_LAYER } from '../core/text';
import type { DisplayTarget, RenderCtx } from '../types';

/** Draws the text layer over the bloomed image, so labels stay sharp. */
class OverlayPass extends Pass {
  constructor(
    private scene: THREE.Scene,
    private camera: THREE.Camera,
  ) {
    super();
    this.needsSwap = false;
  }

  override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
    const autoClear = renderer.autoClear;
    const background = this.scene.background;
    renderer.autoClear = false;
    this.scene.background = null;
    this.camera.layers.set(TEXT_LAYER);
    renderer.setRenderTarget(this.renderToScreen ? null : read);
    renderer.render(this.scene, this.camera);
    this.camera.layers.set(0);
    this.scene.background = background;
    renderer.autoClear = autoClear;
  }
}

/** Sharpness steps the display may fall back through when frames take too long. */
const RATIOS = [1.5, 1.25, 1] as const;

export class DesktopDisplay implements DisplayTarget {
  readonly kind = 'desktop' as const;
  private ctx: RenderCtx | null = null;
  private composer: EffectComposer | null = null;
  private level = 0;
  private window = 0;
  private frames = 0;
  private slowWindows = 0;
  private width = 1;
  private height = 1;

  /** The pixel ratio in use: the screen's own, capped by the current quality level. */
  private ratio(): number {
    return Math.min(window.devicePixelRatio || 1, RATIOS[this.level] as number);
  }

  attach(ctx: RenderCtx): void {
    this.ctx = ctx;
    shared.uBoost.value = 1;
    ctx.camera.layers.set(0);
    ctx.renderer.toneMapping = TONE_MAPPING; // true product colours (see core/environment.ts)
    ctx.renderer.toneMappingExposure = EXPOSURE;
    const size = ctx.renderer.getSize(new THREE.Vector2());
    this.width = size.x;
    this.height = size.y;
    const ratio = this.ratio();
    ctx.renderer.setPixelRatio(ratio);
    // The scene is drawn into this buffer, not straight to the screen, so the canvas's own
    // anti-aliasing never applies. Without samples here every thin hologram line is a jagged
    // one-pixel staircase that crawls and sparkles as the model moves, and bloom makes it worse.
    const target = new THREE.WebGLRenderTarget(Math.round(size.x * ratio), Math.round(size.y * ratio), {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    const composer = new EffectComposer(ctx.renderer, target);
    composer.setPixelRatio(ratio);
    composer.setSize(size.x, size.y);
    composer.addPass(new RenderPass(ctx.scene, ctx.camera));
    composer.addPass(new UnrealBloomPass(size, BLOOM.strength, BLOOM.radius, BLOOM.threshold));
    composer.addPass(new OverlayPass(ctx.scene, ctx.camera));
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  frame(dt = 1 / 60): void {
    this.composer?.render();
    this.govern(dt);
  }

  /**
   * Keep the frame rate up. Hand tracking shares the graphics chip with this picture, so a
   * picture that is too heavy slows the hands down as well. If frames stay slow for a few
   * seconds, draw slightly fewer pixels (4x anti-aliasing hides most of the difference).
   * It only ever steps down, so the sharpness never pumps up and down.
   */
  private govern(dt: number): void {
    this.window += dt;
    this.frames++;
    if (this.window < 2) return;
    const fps = this.frames / this.window;
    this.window = 0;
    this.frames = 0;
    if (document.hidden) return; // a background tab is throttled by the browser, not by us
    this.slowWindows = fps < 48 ? this.slowWindows + 1 : 0;
    if (this.slowWindows >= 2 && this.level < RATIOS.length - 1) {
      this.level++;
      this.slowWindows = 0;
      this.applyRatio();
    }
  }

  private applyRatio(): void {
    if (!this.ctx || !this.composer) return;
    const ratio = this.ratio();
    this.ctx.renderer.setPixelRatio(ratio);
    this.ctx.renderer.setSize(this.width, this.height, false);
    this.composer.setPixelRatio(ratio);
    this.composer.setSize(this.width, this.height);
  }

  /** For the debug overlay. */
  get quality(): string {
    return `${this.ratio().toFixed(2)}x`;
  }

  resize(width: number, height: number): void {
    if (!this.ctx) return;
    this.width = width;
    this.height = height;
    this.ctx.camera.aspect = width / Math.max(height, 1);
    this.ctx.camera.updateProjectionMatrix();
    this.composer?.setSize(width, height);
  }

  dispose(): void {
    this.composer?.dispose();
    this.composer = null;
  }
}
