// Keyboard and mouse fallbacks: every gesture has one, so a demo never stalls.
// Pinch fallbacks (Space, left-drag) drive a synthetic hand through the real gesture engine.
import * as THREE from 'three';
import type { App } from '../app';

const ORBIT_SPEED = 0.008; // rad per pixel
const KEY_ROTATE = 1.6; // rad per second

export class Controls {
  private raycaster = new THREE.Raycaster();
  private drag: { kind: 'pinch' | 'orbit'; button: number; x: number; y: number; moved: number } | null = null;
  private held = new Set<string>();
  private spacePinch = false;
  private v = new THREE.Vector3();
  /** Called for keys this class does not own (camera picker, etc.). */
  onKey: ((key: string, e: KeyboardEvent) => boolean) | null = null;

  constructor(private app: App) {
    const c = app.canvas;
    c.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    c.addEventListener('wheel', this.onWheel, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => {
      this.held.clear();
      this.endSpace();
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      for (const file of e.dataTransfer?.files ?? []) void app.openFile(file);
    });
    app.tickers.push((dt) => this.update(dt));
  }

  private setCursor(e: PointerEvent | WheelEvent): void {
    this.app.pointer.setCursor(e.clientX, e.clientY, this.app.canvas.getBoundingClientRect());
  }

  private ray(): THREE.Raycaster {
    this.raycaster.setFromCamera(this.app.pointer.ndc, this.app.world.camera);
    return this.raycaster;
  }

  /** Depth for a synthetic pinch at the cursor: a shelf item, a part, or the centre plane. */
  private pinchDepth(): { depth: number; target: 'shelf' | 'part' | 'none' } {
    const ray = this.ray();
    const shelf = this.app.inventory.pickDepth(ray.ray);
    if (shelf !== null) return { depth: shelf, target: 'shelf' };
    const part = this.app.assembly?.pick(ray);
    if (part) return { depth: part.worldCentre(this.v).z, target: 'part' };
    return { depth: 0, target: 'none' };
  }

  private onDown = (e: PointerEvent): void => {
    this.app.audio.unlock();
    this.setCursor(e);
    const { app } = this;
    if (e.button === 2 || e.button === 1) {
      this.drag = { kind: 'orbit', button: e.button, x: e.clientX, y: e.clientY, moved: 0 };
      app.orbiting = true;
      return;
    }
    if (e.button !== 0) return;
    const { depth, target } = this.pinchDepth();
    const mode = app.mode.name;
    // Left-drag is a pinch-drag where a pinch means something; on empty space it orbits.
    const pinch = target === 'shelf' || mode === 'draw' || (mode === 'explode' && target === 'part');
    this.drag = { kind: pinch ? 'pinch' : 'orbit', button: 0, x: e.clientX, y: e.clientY, moved: 0 };
    if (pinch) app.pointer.setPinch(true, depth);
    else app.orbiting = true;
    try {
      this.app.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointer */
    }
  };

  private onMove = (e: PointerEvent): void => {
    this.setCursor(e);
    const { app } = this;
    const d = this.drag;
    if (d) {
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      d.moved += Math.abs(dx) + Math.abs(dy);
      if (d.kind === 'orbit') app.world.stage.orbit(dx * ORBIT_SPEED, dy * ORBIT_SPEED);
      return;
    }
    // Hover highlight for click-to-select.
    app.hovered = app.pointer.active ? null : (app.assembly?.pick(this.ray()) ?? null);
  };

  private onUp = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.button !== d.button) return;
    this.drag = null;
    const { app } = this;
    if (d.kind === 'pinch') app.pointer.setPinch(false);
    else app.orbiting = false;
    // A click (no drag) selects the part under the cursor: the fallback for point-and-hold.
    if (d.button === 0 && d.moved < 5 && app.inventory.pickDepth(this.ray().ray) === null && app.mode.name !== 'draw') {
      app.selectPart(app.assembly?.pick(this.ray()) ?? null);
    }
  };

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const { app } = this;
    // Shift turns a vertical wheel sideways on a Mac, so read whichever axis moved.
    const delta = e.deltaY || e.deltaX;
    if (app.pointer.isPinching) {
      // While holding something: push it away / pull it closer.
      app.pointer.depth = THREE.MathUtils.clamp(app.pointer.depth + delta * 0.0006, -0.5, 0.6);
    } else if (e.shiftKey && app.assembly) {
      // Shift+scroll: explode amount (0–100 %). It never zooms.
      if (app.mode.name === 'draw') app.setMode('explode', true);
      app.driveExplode(app.explodeDrive - delta * 0.0016);
    } else {
      // Scroll, or trackpad pinch (which arrives as ctrl+wheel): zoom in and out at any explode amount.
      app.world.stage.zoomBy(Math.exp(-delta * (e.ctrlKey ? 0.01 : 0.0018)));
    }
  };

  private endSpace(): void {
    if (!this.spacePinch) return;
    this.spacePinch = false;
    if (!this.drag || this.drag.kind !== 'pinch') this.app.pointer.setPinch(false);
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const { app } = this;
    const target = e.target as HTMLElement | null;
    if (target && /^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(target.tagName)) return;
    app.audio.unlock();
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const mod = e.metaKey || e.ctrlKey;
    this.held.add(key);

    if (mod) {
      if (key === 'z') {
        e.preventDefault();
        app.exec(e.shiftKey ? 'redo' : 'undo');
      } else if (key === 's') {
        e.preventDefault();
        app.exec('save');
      }
      return;
    }
    if (e.repeat && key !== '+' && key !== '=' && key !== '-') {
      if (key === ' ' || key === 'Tab') e.preventDefault();
      return;
    }
    if (this.onKey?.(key, e)) return;

    switch (key) {
      case ' ':
        e.preventDefault();
        if (!this.spacePinch) {
          this.spacePinch = true;
          app.pointer.setPinch(true, this.pinchDepth().depth);
        }
        break;
      case 'Tab':
        e.preventDefault();
        app.exec(e.shiftKey ? 'prevMode' : 'nextMode');
        break;
      case 'Delete':
      case 'Backspace':
        app.exec('remove');
        break;
      case 'Escape':
        app.selectPart(null);
        app.hud.toggleHelp(false);
        break;
      case '1':
        app.exec('load', 'engine');
        break;
      case '2':
        app.exec('load', 'drone');
        break;
      case '3':
        app.exec('load', 'watch');
        break;
      case '4':
        app.exec('models');
        break;
      case 'e':
        app.exec(e.shiftKey ? 'export' : 'toggleExplode');
        break;
      case 'b':
        app.exec('rebuild');
        break;
      case 'r':
        app.exec(e.shiftKey ? 'record' : 'resetView');
        break;
      case 't':
        app.exec('rotate');
        break;
      case 'l':
        app.exec('labels');
        break;
      case 'i':
        app.exec(e.shiftKey ? 'inventoryTab' : 'inventory');
        break;
      case 's':
        app.exec('slice');
        break;
      case 'm':
        app.exec('run');
        break;
      case 'g':
        app.exec('color');
        break;
      case 'x':
        app.exec('clear');
        break;
      case 'w':
        app.exec('eraser');
        break;
      case 'p':
        app.exec('freeze');
        break;
      case 'k':
        app.exec('calibrate');
        break;
      case 'o':
        app.exec('snapshot');
        break;
      case 'u':
        app.exec('undo');
        break;
      case 'y':
        app.exec('redo');
        break;
      case 'd':
        app.toggleDebug();
        break;
      case '+':
      case '=':
        app.world.stage.zoomBy(1.12);
        break;
      case '-':
        app.world.stage.zoomBy(1 / 1.12);
        break;
      case '?':
      case '/':
      case 'F1':
        e.preventDefault();
        app.exec('help');
        break;
      case 'v':
        if (e.shiftKey) {
          app.voice.toggleAlwaysOn();
        } else if (!app.voice.alwaysOn) {
          app.voice.listen(true); // push-to-talk
        }
        break;
      case 'f':
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen?.();
        break;
      default:
        break;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    this.held.delete(key);
    if (key === ' ') this.endSpace();
    if (key === 'v' && !this.app.voice.alwaysOn) {
      // Give the recogniser a moment to finish the last word.
      setTimeout(() => !this.app.voice.alwaysOn && !this.held.has('v') && this.app.voice.listen(false), 600);
    }
  };

  private update(dt: number): void {
    const yaw = (this.held.has('ArrowRight') ? 1 : 0) - (this.held.has('ArrowLeft') ? 1 : 0);
    const pitch = (this.held.has('ArrowDown') ? 1 : 0) - (this.held.has('ArrowUp') ? 1 : 0);
    if (yaw || pitch) this.app.world.stage.orbit(yaw * KEY_ROTATE * dt, pitch * KEY_ROTATE * dt, dt);

    // A mouse has no depth: while it carries a part, glide the cursor plane to where the part fits.
    const { pointer, grabber, assembly } = this.app;
    const part = pointer.isPinching ? grabber.heldPart : null;
    if (part && assembly) {
      const cand = assembly.candidateSlot(part);
      if (cand) {
        const z = assembly.root.localToWorld(assembly.slotPosition(cand.slot, this.v)).z;
        pointer.depth += (z - pointer.depth) * (1 - Math.exp(-5 * dt));
      }
    }
  }
}
