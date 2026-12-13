// App: wires one HandSource and one DisplayTarget to the shared core — gesture engine,
// modes, scene, inventory, voice — and runs the frame loop. Written once for all phases.
import * as THREE from 'three';
import { MAX_TRIANGLES, PALETTE, TUNING } from './config';
import { Assembly, type PartInstance } from './core/assembly';
import { AudioFx } from './core/audio';
import { download, Recorder, snapshot, stamp } from './core/capture';
import { useStudioLighting } from './core/environment';
import { Grabber, type GrabberHost } from './core/grabber';
import { History } from './core/history';
import type { Hud } from './core/hud';
import { Inventory, type InventoryHost } from './core/inventory';
import { World } from './core/scene';
import { Slicer } from './core/slicer';
import { Strokes } from './core/strokes';
import { TextSprite } from './core/text';
import { Voice } from './core/voice';
import { WristMenu } from './core/wristMenu';
import { MAX_WORKSPACE_BYTES, parseWorkspace, type WorkspaceFile } from './core/workspace';
import { GestureEngine } from './gestures/engine';
import { mergeFrames, PointerHandSource } from './input/pointer';
import { WebcamHandSource } from './input/webcam';
import { DrawMode } from './modes/draw';
import { ExplodeMode } from './modes/explode';
import { InspectMode } from './modes/inspect';
import type { Lab, Mode } from './modes/mode';
import { ensureModel, getModel, knowsModel, listLazyModels, listModels, registerModel } from './models';
import { modelFromGLB } from './models/library';
import type { ModelDef } from './models/types';
import { MODE_ORDER, type DisplayTarget, type HandFrame, type HandSource, type ModeName, type Side } from './types';

export interface AppOptions {
  canvas: HTMLCanvasElement;
  hud: Hud;
  source: HandSource | null;
  display: DisplayTarget;
  /** Stage scale for this display: 1 is real size (XR), the desktop shrinks it to fit the screen. */
  baseZoom: number;
  /** World radius an exploded model is shrunk to fit (0 = never shrink: XR keeps real scale). */
  fitRadius?: number;
  /** Wrist menu on the left palm (headset and phone views). */
  wristMenu?: boolean;
  /** Extra wrist-menu buttons, e.g. PLACE in XR. */
  wristButtons?: [string, () => void][];
}

/** Largest .glb/.gltf worth opening directly. Bigger files belong in the Studio first. */
const MAX_MODEL_BYTES = 200 * 1024 * 1024;
/** Failed frames tolerated before the loop gives up (see tick). */
const MAX_FRAME_FAULTS = 30;

/** Shared state mirrored to the phone (Phase 3). */
export interface AppState {
  mode: ModeName;
  model: string | null;
  explode: number;
  /** Extra zoom past a full explode, 0–1. Optional: older pages do not send it. */
  over?: number;
  quat: number[];
  zoom: number;
  running: boolean;
}

const SIDES: Side[] = ['left', 'right'];
/** Radians of model rotation per metre of hand travel while dragging the view. */
const ORBIT_GAIN = 6.5;
/** The most the view shrinks to fit an exploded model (1 = never). */
const FIT_MIN = 0.45;

/** Shrink a per-frame hand movement towards zero by the tracker's wobble. */
const deadband = (d: number, band: number): number => (Math.abs(d) <= band ? 0 : d - Math.sign(d) * band);
const v = new THREE.Vector3();
const v2 = new THREE.Vector3();
const q = new THREE.Quaternion();

export class App implements Lab, GrabberHost, InventoryHost {
  readonly world = new World();
  readonly gestures = new GestureEngine();
  readonly audio = new AudioFx();
  readonly voice = new Voice();
  readonly history = new History();
  readonly strokes = new Strokes();
  readonly slicer = new Slicer();
  readonly recorder = new Recorder();
  readonly renderer: THREE.WebGLRenderer;
  readonly pointer: PointerHandSource;
  readonly grabber: Grabber;
  readonly inventory: Inventory;
  readonly wristMenu: WristMenu | null;
  readonly hud: Hud;
  readonly canvas: HTMLCanvasElement;
  source: HandSource | null;
  display: DisplayTarget;
  assembly: Assembly | null = null;
  mode: Mode;
  selected: PartInstance | null = null;
  /** Part under the mouse cursor (desktop fallback hover). */
  hovered: PartInstance | null = null;
  frozen = false;
  /** True while the mouse is orbiting the stage. */
  orbiting = false;

  // Hooks for the relay (Phase 3) and the XR display (Phase 4).
  onExec: ((name: string, arg?: string) => void) | null = null;
  onHandFrame: ((frame: HandFrame) => void) | null = null;
  onRecenter: (() => void) | null = null;
  /** Handlers that may consume a pinch before the shelf and the modes see it (XR placement). */
  readonly pinchInterceptors: (() => boolean)[] = [];
  /** Extra per-frame callbacks (controls, relay, displays). */
  readonly tickers: ((dt: number) => void)[] = [];

  private modes: { draw: DrawMode; explode: ExplodeMode; inspect: InspectMode } & Record<ModeName, Mode>;
  private infoCard: TextSprite;
  private lastTime = 0;
  /** Bumped on every model request, so a slow download cannot replace a newer choice. */
  private loadToken = 0;
  private pendingStateModel: string | null = null;
  private faults = 0;
  private halted = false;
  private lastFrameT = -1;
  private lastTrackT = 0;
  private fps = 60;
  private hudTimer = 0;
  private wantSnapshot = false;
  private debugOn = false;
  private calibrating = false;
  private fitRadius: number;
  /** Set by the page: opens the camera again after a failure (the alert's TRY AGAIN button). */
  onRetryCamera: (() => void) | null = null;
  /** Why the hand source is off, if it failed to start. */
  private sourceError: string | null = null;
  private handsEverSeen = false;
  /** The hand currently dragging the view with a pinch on empty space. */
  private orbitHand: Side | null = null;
  /** Per hand: frames since a turning grab began, and the last few frames' turning (yaw, pitch). */
  private turn: Record<Side, { frames: number; recent: [number, number][] }> = {
    left: { frames: 0, recent: [] },
    right: { frames: 0, recent: [] },
  };
  private spreadBase = 0;
  /** How far the explode gesture has been pushed past 100 % (0–1): magnifies the exploded model. */
  private over = 0;
  /** The gesture's own position at or past 100 %, so small wheel steps add up across the slack at 100 %. */
  private driveHold = 1;
  private overShown = 0;
  private lastExplode = 0;
  private whooshed = false;
  private startedAt = 0;

  constructor(opts: AppOptions) {
    this.canvas = opts.canvas;
    this.hud = opts.hud;
    this.source = opts.source;
    this.display = opts.display;
    this.fitRadius = opts.fitRadius ?? 0;

    this.renderer = new THREE.WebGLRenderer({
      canvas: opts.canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(PALETTE.bg, 1);
    // Product-photo studio lighting and reflections, and soft shadows between parts.
    void useStudioLighting(this.renderer, this.world.scene);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // The graphics driver can drop the 3D context (GPU reset, laptop sleep, too many tabs).
    // Without preventDefault the browser never gives it back and the view stays black.
    opts.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.hud.setAlert('3D graphics paused by the browser. Waiting for it to come back…');
    });
    opts.canvas.addEventListener('webglcontextrestored', () => {
      this.hud.setAlert(null);
      this.inventory.refresh();
      this.toast('3D GRAPHICS RESTORED');
    });

    const { world } = this;
    world.stage.baseZoom = opts.baseZoom;
    this.pointer = new PointerHandSource(world.camera);
    this.grabber = new Grabber(this);
    this.inventory = new Inventory(this);

    const inspect = new InspectMode(this);
    this.modes = { draw: new DrawMode(this), explode: new ExplodeMode(this), inspect };
    this.mode = this.modes.draw;
    world.stage.group.add(this.strokes.group, inspect.group);
    world.content.add(this.inventory.group, this.slicer.visual);
    this.wristMenu = opts.wristMenu ? new WristMenu(this, opts.wristButtons) : null;
    if (this.wristMenu) world.content.add(this.wristMenu.group);

    this.infoCard = new TextSprite([''], 0.1, {
      fontPx: 26,
      padding: 20,
      frame: true,
      accent: '#FFB547',
      background: 'rgba(5,8,13,0.82)',
      maxWidthPx: 640,
      metresPerPx: 0.00042,
    });
    this.infoCard.center.set(0, 0.5);
    this.infoCard.opacity = 0;
    world.content.add(this.infoCard);

    this.bindGestures();
    this.bindVoice();
    this.hud.onButton = (cmd, arg) => {
      this.audio.unlock();
      this.audio.click();
      this.exec(cmd, arg);
    };

    this.display.attach({ renderer: this.renderer, scene: world.scene, camera: world.camera, canvas: opts.canvas });
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.hud.setMode(this.mode.name);
  }

  // ───────────────────────── lifecycle ─────────────────────────

  /** Start rendering, then the hand source. Returns an error message if the source failed. */
  async start(): Promise<string | null> {
    this.lastTime = this.startedAt = performance.now();
    this.renderer.setAnimationLoop(this.tick);
    if (!this.source) return null;
    try {
      await this.source.start();
      this.startedAt = performance.now();
      return null;
    } catch (err) {
      console.warn('[hololab] hand source failed to start', err);
      this.source = null;
      this.sourceError = err instanceof Error ? err.message : String(err);
      return this.sourceError;
    }
  }

  /** Swap the hand source at runtime (camera picker, stereo on/off). */
  async setSource(source: HandSource | null): Promise<string | null> {
    this.source?.stop();
    this.source = source;
    this.sourceError = null;
    if (!source) return null;
    try {
      await source.start();
      this.startedAt = performance.now();
      return null;
    } catch (err) {
      this.source = null;
      this.sourceError = err instanceof Error ? err.message : String(err);
      return this.sourceError;
    }
  }

  /** Change the stage scale for the current display (flat page ↔ real-scale headset view). */
  setScale(baseZoom: number, fitRadius: number): void {
    this.world.stage.baseZoom = baseZoom;
    this.fitRadius = fitRadius;
    if (!fitRadius) this.world.stage.fit = 1;
  }

  resize(): void {
    if (this.renderer.xr.isPresenting) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.world.camera.aspect = w / Math.max(h, 1);
    this.world.camera.updateProjectionMatrix();
    this.display.resize?.(w, h);
  }

  // ───────────────────────── Lab / host interface ─────────────────────────

  zWeight(side: Side): number {
    return this.gestures.hands[side].depth === 'mono' ? 0.35 : 1;
  }

  toStage(world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    this.world.stage.group.updateWorldMatrix(true, false);
    return this.world.stage.group.worldToLocal(out.copy(world));
  }

  toast(text: string, tone: 'info' | 'warn' = 'info', ms?: number): void {
    this.hud.toast(text, tone, ms);
  }

  overTrash(world: THREE.Vector3): boolean {
    const rect = this.hud.trashRect();
    if (!rect || this.display.kind !== 'desktop') return false;
    v.copy(world).project(this.world.camera);
    const x = ((v.x + 1) / 2) * window.innerWidth;
    const y = ((1 - v.y) / 2) * window.innerHeight;
    return x >= rect.left && x <= rect.right && y >= rect.top - 12 && y <= rect.bottom + 40;
  }

  setTrash(visible: boolean, hot: boolean): void {
    this.hud.setTrash(visible, hot);
  }

  onPartsChanged(): void {
    this.inventory.refresh();
    if (this.selected?.state === 'removed') this.selectPart(null);
    if (this.slicer.on && this.assembly) this.slicer.set(true, this.assembly.materials);
  }

  selectPart(part: PartInstance | null): void {
    if (part === this.selected) part = null; // selecting again closes the card
    this.selected = part;
    if (!part) return;
    this.audio.select();
    const info = part.def.info;
    this.infoCard.setText([
      { text: part.labelText().toUpperCase(), color: '#FFB547', bold: true, scale: 1.15 },
      { text: ' ', scale: 0.3 },
      { text: 'DOES', color: 'rgba(63,224,255,0.75)', scale: 0.72 },
      info.does,
      { text: 'MATERIAL', color: 'rgba(63,224,255,0.75)', scale: 0.72 },
      info.material,
      { text: 'CONNECTS', color: 'rgba(63,224,255,0.75)', scale: 0.72 },
      info.connects,
    ]);
  }

  // ───────────────────────── gestures ─────────────────────────

  private bindGestures(): void {
    const g = this.gestures;
    g.on('pinchstart', (e) => {
      this.audio.tick();
      if (this.pinchInterceptors.some((fn) => fn())) return;
      if (this.pressDock(e.side)) return;
      if (this.inventory.onPinchStart(e)) return;
      const used = this.mode.onPinchStart?.(e) ?? false;
      // A pinch that grabbed nothing drags the view: the most dependable way to turn the model.
      if (!used && !g.twist.active) this.orbitHand = e.side;
    });
    g.on('pinchend', (e) => {
      if (this.orbitHand === e.side) this.orbitHand = null;
      if (this.grabber.isHolding(e.side)) this.grabber.end(e.side, e.velocity, e.flick);
      this.mode.onPinchEnd?.(e);
    });
    g.on('doublepinch', (e) => this.mode.onDoublePinch?.(e));
    g.on('fiststart', () => this.audio.tick());
    g.on('pointhold', (e) => {
      if (this.inventory.onPointHold(e)) return;
      this.mode.onPointHold?.(e);
    });
    g.on('swipe', (e) => {
      if (this.grabber.any || this.inventory.isOpen) return;
      this.exec(e.dir > 0 ? 'nextMode' : 'prevMode', undefined, false);
    });
    g.on('twoswipe', (e) => this.exec(e.dir < 0 ? 'undo' : 'redo', undefined, false));
    g.on('palmup', (e) => {
      if (e.side === 'left' && !this.wristMenu?.isOpen) this.inventory.open('hand');
    });
    g.on('palmdown', (e) => {
      if (e.side === 'left') this.inventory.closeIfHand();
    });
    g.on('spreadstart', () => {
      // Two open hands always mean "explode", whatever the mode.
      const a = this.assembly;
      if (!a) return;
      if (this.mode.name === 'draw') this.setMode('explode', true);
      this.spreadBase = this.explodeDrive;
      this.mode.onSpreadStart?.();
    });
    g.on('spreadend', () => {
      // Hands brought nearly together often lose one hand to the tracker before the gap closes:
      // a model left almost shut by the gesture snaps fully shut.
      const a = this.assembly;
      if (a && a.explodeTarget > 0 && a.explodeTarget < 0.25 && this.spreadBase > a.explodeTarget) this.driveExplode(0);
      this.mode.onSpreadEnd?.();
    });
    g.on('twiststart', () => {
      this.orbitHand = null;
      this.mode.onTwistStart?.();
    });
  }

  /** Where a hand's cursor (its reticle) is on screen, in CSS pixels. */
  private cursorOnScreen(side: Side, out: { x: number; y: number }): boolean {
    const hand = this.gestures.hands[side];
    if (!hand.present) return false;
    v.copy(hand.fist ? hand.f.palm : hand.pointing ? hand.f.indexTip : hand.f.pinchPoint).project(this.world.camera);
    out.x = ((v.x + 1) / 2) * window.innerWidth;
    out.y = ((1 - v.y) / 2) * window.innerHeight;
    return true;
  }

  /** A pinch over a dock button presses it. */
  private pressDock(side: Side): boolean {
    if (this.display.kind !== 'desktop' || (side === 'right' && this.pointer.active)) return false;
    const p = { x: 0, y: 0 };
    return this.cursorOnScreen(side, p) && this.hud.pressAt(p.x, p.y);
  }

  /** Feed hand cursors to the dock so buttons highlight, and press when a hand rests on one. */
  private updateDock(dt: number): void {
    if (this.display.kind !== 'desktop') return;
    const cursors: { id: string; x: number; y: number }[] = [];
    for (const side of SIDES) {
      const hand = this.gestures.hands[side];
      // The mouse clicks buttons directly; a hand that is busy does not press buttons.
      // Nor do hands busy with a two-hand gesture: spreading open hands near the top of the
      // picture must not press the buttons they pass over.
      const g = this.gestures;
      if (g.spread.active || g.stretch.active || g.twist.active) continue;
      if ((side === 'right' && this.pointer.active) || hand.pinching || hand.fist || this.grabber.isHolding(side)) continue;
      const p = { id: side, x: 0, y: 0 };
      if (this.cursorOnScreen(side, p)) cursors.push(p);
    }
    this.hud.updateCursors(cursors, dt);
  }

  /** Runs once per new tracking frame: view gestures that integrate per-frame deltas. */
  private onTrack(dt: number): void {
    const { stage } = this.world;
    const g = this.gestures;
    if (g.twist.active && !this.grabber.any) {
      stage.rotate(g.twist.rotation, dt);
      stage.zoomBy(g.twist.scale);
    }
    // Two fists pulled apart / pushed together: zoom only. The explode amount stays as it is.
    if (g.stretch.active && !this.grabber.any) stage.zoomBy(g.stretch.scale);
    for (const side of SIDES) {
      const hand = g.hands[side];
      if (!hand.present || g.stretch.active) {
        this.turn[side].frames = 0;
        this.turn[side].recent.length = 0;
        continue;
      }
      const dragging = this.orbitHand === side && hand.pinching;
      const turn = this.turn[side];
      if ((hand.fist || dragging) && !g.twist.active) {
        // Grab the air and drag: the model follows your hand like a ball under your palm.
        // (Turning by wrist angle alone proved unusable with one camera.)
        // The first frames after the hand closes are skipped: the palm jumps as the fingers curl.
        if (turn.frames++ < TUNING.orbitSettleFrames) continue;
        const band = hand.depth === 'mono' ? TUNING.orbitDeadband : TUNING.orbitDeadband * 0.5;
        const yaw = deadband(hand.delta.x, band) * ORBIT_GAIN;
        const pitch = -deadband(hand.delta.y, band) * ORBIT_GAIN;
        stage.orbit(yaw, pitch, dt);
        turn.recent.push([yaw, pitch]);
        if (turn.recent.length > TUNING.orbitReleaseUndo) turn.recent.shift();
        if (hand.fist && turn.frames > 10 && Math.abs(hand.deltaRoll) > 0.015) {
          // Rolling the fist (like a door knob) rolls the model about the view axis. Only a
          // clear twist of a fist held for a moment counts; small roll wobble used to rock it.
          v.set(0, 0, 1).applyQuaternion(this.world.camera.quaternion);
          stage.rotate(q.setFromAxisAngle(v, deadband(hand.deltaRoll, 0.015) * 1.2), dt);
        }
      } else if (turn.frames) {
        // The fist or pinch just opened. Opening the hand moves the palm, which turned the model
        // with a jolt (and then set it spinning): take back the last few frames' turning.
        for (const [yaw, pitch] of turn.recent.reverse()) stage.orbit(-yaw, -pitch, 1e9);
        stage.calmSpin();
        turn.frames = 0;
        turn.recent.length = 0;
      } else if (
        hand.depth !== 'mono' &&
        hand.open &&
        !g.spread.active &&
        !hand.palmUp &&
        hand.f.normal.z < -0.55 &&
        Math.abs(hand.velocity.z) > 0.25 &&
        Math.abs(hand.velocity.z) > 1.6 * Math.hypot(hand.velocity.x, hand.velocity.y)
      ) {
        // Zoom by reaching (needs measured depth): push the open hand in = dolly in.
        stage.zoomBy(Math.exp(-hand.delta.z * 2.5));
      }
    }
    this.grabber.track();
  }

  private get viewGestureActive(): boolean {
    const g = this.gestures;
    return (
      this.orbiting ||
      this.orbitHand !== null ||
      g.twist.active ||
      (g.hands.left.present && g.hands.left.fist) ||
      (g.hands.right.present && g.hands.right.fist)
    );
  }

  // ───────────────────────── voice ─────────────────────────

  private bindVoice(): void {
    const { voice, hud } = this;
    voice.models = () => [...listModels(), ...listLazyModels()];
    voice.onCommand = (cmd) => this.exec(cmd.name, cmd.arg);
    voice.onHeard = (text, final, known) => hud.heard(text, final, known);
    voice.onState = () => this.refreshMic();
    this.refreshMic();
  }

  private refreshMic(): void {
    const s = this.voice.state;
    const text =
      s === 'unsupported'
        ? 'VOICE UNAVAILABLE IN THIS BROWSER · USE KEYS'
        : s === 'blocked'
          ? 'MIC BLOCKED · ALLOW IT IN THE ADDRESS BAR'
          : s === 'listening'
            ? this.voice.alwaysOn
              ? '● LISTENING (ALWAYS ON · ⇧V)'
              : '● LISTENING'
            : 'MIC OFF · HOLD V TO TALK';
    this.hud.setMic(text, s === 'listening');
  }

  // ───────────────────────── commands ─────────────────────────

  setMode(name: ModeName, quiet = false): void {
    if (this.mode.name === name) return;
    this.mode.exit();
    this.mode = this.modes[name];
    this.mode.enter();
    this.hud.setMode(name);
    if (!quiet) {
      this.audio.mode();
      this.toast(`${name.toUpperCase()} MODE`);
    }
  }

  /**
   * Run a named command. Voice, keys, the wrist menu and the relay all come through here.
   * `forward` mirrors it to the phone; gesture-driven commands pass false because the phone
   * sees the same hands and triggers them itself.
   */
  exec(name: string, arg?: string, forward = true): void {
    const a = this.assembly;
    const { stage } = this.world;
    switch (name) {
      case 'load':
        if (arg) this.loadModel(arg);
        break;
      case 'mode':
        if (arg && (MODE_ORDER as string[]).includes(arg)) this.setMode(arg as ModeName);
        break;
      case 'nextMode':
      case 'prevMode': {
        const i = MODE_ORDER.indexOf(this.mode.name) + (name === 'nextMode' ? 1 : MODE_ORDER.length - 1);
        this.setMode(MODE_ORDER[i % MODE_ORDER.length]!);
        break;
      }
      case 'explode':
        if (!a) return this.noModel();
        if (this.mode.name === 'draw') this.setMode('explode', true);
        a.setExplode(1, true);
        this.audio.whoosh();
        break;
      case 'rebuild':
        if (!a) return this.noModel();
        this.rebuild(a);
        break;
      case 'toggleExplode':
        this.exec(a && a.explodeTarget > 0.5 ? 'rebuild' : 'explode', undefined, forward);
        return;
      case 'setExplode':
        a?.setExplode(Number(arg) || 0);
        break;
      case 'clear':
        if (this.mode.clear?.() || this.modes.draw.clear?.() || this.modes.inspect.clear?.()) this.toast('CLEARED');
        else this.audio.deny();
        break;
      case 'undo':
      case 'redo': {
        const label = name === 'undo' ? this.history.undo() : this.history.redo();
        if (label) this.toast(`${name.toUpperCase()} · ${label}`);
        else this.audio.deny();
        break;
      }
      case 'save':
        this.saveWorkspace();
        break;
      case 'rotate':
        stage.autoRotate = !stage.autoRotate;
        this.toast(stage.autoRotate ? 'AUTO-ROTATE ON' : 'AUTO-ROTATE OFF');
        break;
      case 'turn': {
        // Voice / key steps: a quarter turn at a time, no inertia.
        const step = Math.PI / 4;
        const yaw = arg === 'left' ? -step : arg === 'right' ? step : 0;
        const pitch = arg === 'up' ? -step : arg === 'down' ? step : 0;
        stage.orbit(yaw, pitch, 1e9);
        break;
      }
      case 'zoomIn':
        stage.zoomBy(1.3);
        break;
      case 'zoomOut':
        stage.zoomBy(1 / 1.3);
        break;
      case 'resetView':
        stage.reset();
        this.audio.select();
        this.toast('VIEW RESET');
        break;
      case 'inventory':
        this.inventory.toggle();
        break;
      case 'models':
        this.inventory.toggleModels();
        break;
      case 'inventoryTab':
        this.inventory.nextTab();
        break;
      case 'freeze':
        this.frozen = !this.frozen;
        this.toast(this.frozen ? 'TRACKING FROZEN' : 'TRACKING LIVE', this.frozen ? 'warn' : 'info');
        break;
      case 'slice':
        if (!a) return this.noModel();
        this.slicer.set(!this.slicer.on, a.materials);
        this.toast(this.slicer.on ? 'X-RAY SLICE ON' : 'SLICE OFF');
        break;
      case 'run':
        if (!a) return this.noModel();
        a.running = !a.running;
        this.toast(a.running ? 'MECHANISM RUNNING' : 'MECHANISM STOPPED');
        break;
      case 'snapshot':
        this.wantSnapshot = true;
        break;
      case 'record':
        if (this.recorder.recording) this.recorder.stop();
        else if (this.recorder.start(this.canvas, 10_000, () => this.hud.setRecording(false))) {
          this.hud.setRecording(true);
          this.toast('RECORDING 10 S');
        } else this.toast('Recording is not supported in this browser', 'warn');
        break;
      case 'calibrate':
        void this.calibrate();
        break;
      case 'eraser': {
        // The eraser lives in draw mode: pressing ERASE from another mode goes there with it on.
        const draw = this.modes.draw;
        const on = this.mode.name !== 'draw' ? true : !draw.eraser;
        if (this.mode.name !== 'draw') this.setMode('draw', true);
        draw.eraser = on;
        this.toast(on ? 'ERASER ON · PINCH A LINE TO RUB IT OUT' : 'ERASER OFF · PINCH TO DRAW');
        break;
      }
      case 'color':
        this.strokes.cycleColor();
        this.toast('STROKE COLOUR');
        break;
      case 'export':
        void this.exportStrokes();
        break;
      case 'labels':
        if (a) a.labelsOn = !a.labelsOn;
        break;
      case 'remove': {
        const part = this.selected ?? this.hovered;
        if (part) this.grabber.removePart(part);
        else this.audio.deny();
        break;
      }
      case 'recenter':
        this.onRecenter?.();
        break;
      case 'help':
        this.hud.toggleHelp();
        break;
      default:
        return;
    }
    if (forward) this.onExec?.(name, arg);
  }

  private noModel(): void {
    this.audio.deny();
    this.toast('No model loaded · say “load engine” or press 1', 'warn');
  }

  private rebuild(a: Assembly): void {
    const explodeBefore = a.explodeTarget;
    const changed = a.rebuild();
    this.audio.thunk();
    this.onPartsChanged();
    if (!changed.length && explodeBefore < 0.01) return;
    this.history.push({
      label: 'rebuild',
      undo: () => {
        for (const c of changed) a.restorePart(c.part, c.from);
        a.setExplode(explodeBefore, true);
        this.onPartsChanged();
      },
      redo: () => {
        a.rebuild();
        this.onPartsChanged();
      },
    });
  }

  /**
   * Show a model. Built-in and already-used models appear at once and this returns true.
   * A library model that has not been used yet is fetched first: this returns true straight
   * away and the model appears when it arrives (see loadModelAsync to wait for it).
   */
  loadModel(id: string): boolean {
    const def = getModel(id);
    if (def) {
      this.loadToken++; // a model shown now beats any download still on its way
      this.show(def);
      return true;
    }
    if (!knowsModel(id)) {
      this.toast(`Unknown model “${id}”`, 'warn');
      return false;
    }
    void this.loadModelAsync(id);
    return true;
  }

  /** Show a model, fetching it first if needed. Resolves false if it could not be shown. */
  async loadModelAsync(id: string): Promise<boolean> {
    const ready = getModel(id);
    if (ready) return this.loadModel(id);
    if (!knowsModel(id)) {
      this.toast(`Unknown model “${id}”`, 'warn');
      return false;
    }
    const token = ++this.loadToken;
    this.toast('LOADING MODEL…');
    const def = await ensureModel(id);
    this.inventory.refresh(); // the shelf can now draw it properly
    if (token !== this.loadToken) return false; // something else was asked for meanwhile
    if (!def) {
      this.toast('That model could not be loaded. Check the connection and try again.', 'warn');
      return false;
    }
    this.show(def);
    return true;
  }

  private show(def: ModelDef): void {
    this.grabber.cancel();
    this.selected = this.hovered = null;
    if (this.assembly) {
      this.slicer.set(false, this.assembly.materials);
      this.assembly.dispose();
    }
    this.history.clear();
    const a = new Assembly(def, this.world.particles);
    this.assembly = a;
    this.world.stage.group.add(a.root);
    if (this.mode.name === 'draw') this.setMode('explode', true);
    this.inventory.refresh();
    this.audio.boot();
    this.toast(`${def.name.toUpperCase()} · ${def.parts.length} PARTS`);
    if (a.triangles > MAX_TRIANGLES) this.toast(`Heavy model: ${Math.round(a.triangles / 1000)}k triangles (budget ${MAX_TRIANGLES / 1000}k)`, 'warn');
  }

  // ───────────────────────── save / load / export ─────────────────────────

  saveWorkspace(): void {
    const { stage } = this.world;
    const file: WorkspaceFile = {
      app: 'hololab',
      version: 1,
      mode: this.mode.name,
      view: { quat: stage.targetQuat.toArray(), zoom: stage.targetZoom },
      assembly: this.assembly?.save() ?? null,
      strokes: this.strokes.save(),
    };
    download(new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }), `hololab-workspace-${stamp()}.json`);
    this.toast('WORKSPACE SAVED');
  }

  /** Restore a saved workspace. The file is checked first, so a damaged one changes nothing. */
  async loadWorkspace(raw: unknown): Promise<void> {
    const file = parseWorkspace(raw);
    if (file.assembly) {
      if (await this.loadModelAsync(file.assembly.model)) this.assembly?.load(file.assembly);
      else this.toast('Model not available — drop its .glb first', 'warn');
    }
    this.strokes.load(file.strokes);
    this.world.stage.targetQuat.fromArray(file.view.quat);
    this.world.stage.targetZoom = file.view.zoom;
    this.setMode(file.mode, true);
    this.onPartsChanged();
    this.toast('WORKSPACE LOADED');
  }

  /** Handle a dropped file: a workspace .json or a .glb/.gltf model. */
  async openFile(file: File): Promise<void> {
    try {
      if (/\.json$/i.test(file.name)) {
        if (file.size > MAX_WORKSPACE_BYTES) throw new Error('That workspace file is too large to be a Holo Lab save.');
        let json: unknown;
        try {
          json = JSON.parse(await file.text());
        } catch {
          throw new Error('That .json file is damaged and could not be read.');
        }
        await this.loadWorkspace(json);
      } else if (/\.(glb|gltf)$/i.test(file.name)) {
        if (file.size > MAX_MODEL_BYTES) throw new Error('That model file is too large to open here. Prepare it in the Studio first.');
        const result = await modelFromGLB(await file.arrayBuffer(), file.name.replace(/\.[^.]+$/, ''));
        registerModel(result.def);
        this.loadModel(result.def.id);
        if (result.skipped) this.toast(`${result.skipped} extra pieces were left out (part limit reached)`, 'warn');
      } else {
        this.toast('Drop a .glb, .gltf or a saved workspace .json', 'warn');
      }
    } catch (err) {
      this.toast(err instanceof Error ? err.message : 'Could not open that file', 'warn');
    }
  }

  private async exportStrokes(): Promise<void> {
    const blob = await this.strokes.exportGLB();
    if (!blob) return this.toast('Nothing drawn yet', 'warn');
    download(blob, `hololab-strokes-${stamp()}.glb`);
    this.toast('STROKES EXPORTED (.GLB)');
  }

  // ───────────────────────── depth calibration ─────────────────────────

  /** The 5-second mono depth calibration: far pose, then near pose. */
  private async calibrate(): Promise<void> {
    const src = this.source;
    if (this.calibrating) return;
    if (!(src instanceof WebcamHandSource)) return this.toast('Depth calibration is for the single-webcam source', 'warn');
    this.calibrating = true;
    const step = async (text: string): Promise<number | null> => {
      const t0 = performance.now();
      const timer = setInterval(() => this.hud.showPrompt(text, Math.min((performance.now() - t0) / 2500, 1)), 50);
      const scale = await src.samplePalm(2500);
      clearInterval(timer);
      return scale;
    };
    const far = await step('Hold your open hand at arm’s length from the screen…');
    const near = far ? await step('…now move it close to the screen') : null;
    this.hud.hidePrompt();
    this.calibrating = false;
    if (far && near && src.setCalibration(far, near)) {
      this.audio.select();
      this.toast('DEPTH CALIBRATED');
    } else {
      this.audio.deny();
      this.toast('Calibration failed: keep one hand in view and move it clearly closer', 'warn');
    }
  }

  /**
   * Stand the model on a real-world point (XR placement). The stage floats just above the
   * surface, the table rings lie on it; a yaw turns the model's front to face that way.
   */
  place(position: THREE.Vector3, yaw: number | null): void {
    const { stage, table } = this.world;
    const lift = (this.assembly?.radius ?? 0.2) * 0.9 + 0.06;
    stage.group.position.set(position.x, position.y + lift, position.z);
    table.position.set(position.x, position.y + 0.004, position.z);
    if (yaw !== null) {
      stage.reset();
      stage.targetQuat.setFromAxisAngle(v.set(0, 1, 0), yaw);
      this.inventory.dockPosition.set(Math.sin(yaw) * 0.32, lift - 0.12, Math.cos(yaw) * 0.32).add(position);
    }
  }

  // ───────────────────────── state mirroring (relay) ─────────────────────────

  getState(): AppState {
    const { stage } = this.world;
    return {
      mode: this.mode.name,
      model: this.assembly?.def.id ?? null,
      explode: this.assembly?.explodeTarget ?? 0,
      over: this.over,
      quat: stage.targetQuat.toArray(),
      zoom: stage.targetZoom,
      running: this.assembly?.running ?? false,
    };
  }

  /**
   * One number for the whole explode gesture: 0–1 is the explode amount, and from 1 up to
   * about 2 the model stays fully exploded and is magnified instead.
   */
  get explodeDrive(): number {
    const a = this.assembly;
    if (!a) return 0;
    return a.explodeTarget < 0.999 ? a.explodeTarget : Math.max(1, this.driveHold);
  }

  /**
   * Explode amount from the two-hand gap. Apart: grows by the gap over `spreadRange`. Together:
   * shrinks in proportion to the room left before the hands meet, so bringing the hands together
   * always rebuilds the model, however close they were when the gesture began.
   */
  private spreadDrive(): number {
    const { delta, start } = this.gestures.spread;
    const linear = this.spreadBase + delta / TUNING.spreadRange;
    if (delta >= 0) return linear;
    // The backlash keeps the measured gap a little behind the hands; allow for it.
    const room = Math.max(start - TUNING.spreadClosedGap - TUNING.spreadSlack, 0.04);
    return Math.min(linear, this.spreadBase * THREE.MathUtils.clamp(1 + delta / room, 0, 1));
  }

  driveExplode(drive: number): void {
    const a = this.assembly;
    if (!a) return;
    // Explode only explodes. Zoom is its own control (scroll, two fists, + −, ZOOM buttons),
    // so the model can be zoomed in and out at any explode amount. (Until Dec 2026 spreading
    // past 100 % also magnified the model, and there was no way back out without closing it.)
    a.setExplode(THREE.MathUtils.clamp(drive, 0, 1));
    this.over = 0;
    this.driveHold = 1;
  }

  /** Current extra magnification (1 = none), for the read-outs. */
  get zoomBoost(): number {
    return 1 + this.over * (TUNING.overZoom - 1);
  }

  /** Adopt state from the tracking page. Continuous values only move while no local gesture owns them. */
  applyState(s: AppState): void {
    if (s.model && s.model !== this.assembly?.def.id && s.model !== this.pendingStateModel && knowsModel(s.model)) {
      this.pendingStateModel = s.model;
      void this.loadModelAsync(s.model).finally(() => (this.pendingStateModel = null));
    }
    if (s.mode !== this.mode.name) this.setMode(s.mode, true);
    const a = this.assembly;
    if (a) {
      a.running = s.running;
      if (!this.gestures.spread.active && Math.abs(a.explodeTarget - s.explode) > 0.02) a.setExplode(s.explode);
      if (!this.gestures.spread.active && typeof s.over === 'number' && Number.isFinite(s.over)) {
        this.over = THREE.MathUtils.clamp(s.over, 0, 1);
        this.driveHold = this.over > 0 ? 1 + TUNING.overDetent + this.over : 1;
      }
    }
    if (!this.viewGestureActive) {
      this.world.stage.targetQuat.fromArray(s.quat);
      this.world.stage.targetZoom = s.zoom;
    }
  }

  // ───────────────────────── frame loop ─────────────────────────

  /**
   * The renderer calls this every frame. If a frame throws, three.js would stop calling it
   * and the whole app would freeze on the last picture, so a failed frame is caught, reported
   * once, and the next frame is tried as usual. Only a fault that keeps repeating stops it.
   */
  private tick = (time: number, xrFrame?: XRFrame): void => {
    if (this.halted) return;
    try {
      this.frame(time, xrFrame);
      this.faults = Math.max(0, this.faults - 0.01); // a clean stretch forgives old faults
    } catch (err) {
      this.faults++;
      console.error('[hololab] frame failed', err);
      if (this.faults === 1) this.toast('Something went wrong for a moment. Carrying on.', 'warn');
      if (this.faults > MAX_FRAME_FAULTS) {
        this.halted = true;
        this.hud.setAlert('Holo Lab hit a problem it cannot recover from. Reload the page to continue.');
      }
    }
  };

  private frame(_time: number, xrFrame?: XRFrame): void {
    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;
    if (dt > 0) this.fps += (1 / dt - this.fps) * 0.05;
    const { world, gestures } = this;

    // 1. Input → gestures (only on new tracking frames).
    if (xrFrame && this.source?.onXRFrame) {
      const space = this.display.xrRefSpace?.();
      if (space) this.source.onXRFrame(xrFrame, space);
    }
    const frame = mergeFrames(this.source?.latest() ?? null, this.pointer.tick(now));
    if (frame && frame.t !== this.lastFrameT) {
      const trackDt = this.lastTrackT ? Math.min((now - this.lastTrackT) / 1000, 0.1) : 1 / 30;
      this.lastFrameT = frame.t;
      this.lastTrackT = now;
      if (!this.frozen) {
        gestures.update(frame);
        this.onTrack(trackDt);
      }
      this.onHandFrame?.(frame);
    } else if (!frame && gestures.anyPresent && !this.frozen) {
      gestures.update({ t: now, hands: [] }); // the source went away: let the hands drop
    }

    // 2. Simulation.
    const a = this.assembly;
    if (a) {
      for (const p of a.parts) p.glowTarget = p === this.selected ? 0.85 : p === this.hovered ? 0.4 : 0;
    }
    if (a && this.fitRadius > 0) {
      // The view backs off a little as the model explodes, but only a little: shrinking it to
      // fit made the parts look as if they hardly moved apart. Zoom out to see everything.
      const full = THREE.MathUtils.clamp(this.fitRadius / (a.explodedRadius * world.stage.baseZoom), FIT_MIN, 1);
      world.stage.fit = 1 - a.explodeShown * (1 - full);
    }
    // Anything that closes the model (rebuild, wheel, voice, a new model) also ends the extra zoom.
    if (!a || a.explodeTarget < 0.999) {
      this.over = 0;
      this.driveHold = 1;
    }
    this.overShown += (this.over - this.overShown) * (1 - Math.exp(-9 * dt));
    world.stage.magnify = 1 + this.overShown * (TUNING.overZoom - 1);
    if (a) {
      if (gestures.spread.active && !this.grabber.any) {
        this.driveExplode(this.spreadDrive());
        if (!this.whooshed && a.explodeTarget > 0.2) {
          this.whooshed = true;
          this.audio.whoosh();
        }
      }
      // Snap-back thunk whenever the model closes, whatever closed it (hands, wheel, voice).
      if (this.lastExplode >= 0.04 && a.explodeTarget < 0.04) {
        this.audio.thunk();
        this.whooshed = false;
      }
      this.lastExplode = a.explodeTarget;
    }
    this.updateDock(dt);
    world.stage.update(dt, this.viewGestureActive);
    world.stage.group.updateWorldMatrix(true, true);
    this.mode.update(dt);
    this.grabber.update(dt);
    this.inventory.update(dt, world.camera);
    this.wristMenu?.update(dt, world.camera);
    world.camera.getWorldDirection(v);
    this.slicer.update(dt, gestures.hands.right, this.pointer.cursorWorld(v2, 0).setZ(this.pointer.ndc.x * 0.2), v);
    a?.update(dt, this.grabber.heldPart, this.display.kind === 'desktop' ? { camera: world.camera } : undefined);
    this.updateInfoCard(dt);
    world.update(dt);
    world.hands.update(gestures.hands, world.camera, dt, this.frozen);
    for (const t of this.tickers) t(dt);

    // 3. HUD (5 Hz is plenty for numbers) and render.
    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.2;
      this.updateHud();
    }
    this.display.frame(dt);
    if (this.wantSnapshot) {
      this.wantSnapshot = false;
      snapshot(this.canvas);
      this.toast('SNAPSHOT SAVED');
    }
  }

  private updateInfoCard(dt: number): void {
    const part = this.selected;
    const card = this.infoCard;
    const target = part && part.state !== 'removed' ? 1 : 0;
    card.opacity = card.material.opacity + (target - card.material.opacity) * (1 - Math.exp(-12 * dt));
    if (!part || !target) return;
    const scale = this.assembly?.worldScale ?? 1;
    part.worldCentre(v);
    // Open towards the middle of the view so the card never hangs off the edge.
    const side = v2.copy(v).project(this.world.camera).x > 0.1 ? -1 : 1;
    card.center.set(side > 0 ? 0 : 1, 0.5);
    v2.set(side, 0, 0).applyQuaternion(this.world.camera.quaternion);
    card.position.copy(v).addScaledVector(v2, part.radius * scale + 0.03);
    card.position.y += 0.02;
  }

  private gestureText(): string {
    const g = this.gestures;
    if (this.frozen) return 'FROZEN';
    if (g.twist.active) return 'TWO-HAND PINCH · ROTATE / ZOOM';
    if (g.stretch.active) return `TWO FISTS · ZOOM ${this.world.stage.targetZoom.toFixed(1)}×`;
    if (this.orbitHand && g.hands[this.orbitHand].pinching) return 'PINCH-DRAG · TURNING';
    if (g.spread.active) {
      const zoom = this.over > 0.01 ? ` · ZOOM ${this.zoomBoost.toFixed(1)}×` : '';
      return `SPREAD · EXPLODE ${Math.round((this.assembly?.explodeTarget ?? 0) * 100)}%${zoom}`;
    }
    const parts: string[] = [];
    for (const side of SIDES) {
      const h = g.hands[side];
      if (!h.present) continue;
      const what = this.grabber.isHolding(side)
        ? 'HOLDING'
        : h.fist
          ? 'FIST · DRAG TO TURN'
          : h.pinching
            ? 'PINCH'
            : h.pointing
              ? h.pointProgress > 0.05
                ? `POINT ${Math.round(h.pointProgress * 100)}%`
                : 'POINT'
              : h.palmUp
                ? 'PALM UP'
                : h.open
                  ? 'OPEN'
                  : '';
      if (what) parts.push(`${side === 'left' ? 'L' : 'R'} ${what}`);
    }
    return parts.join('  ·  ');
  }

  private updateHud(): void {
    const { hud, gestures: g } = this;
    const a = this.assembly;
    const info = this.source?.info?.();
    hud.setReadout('fps', this.fps.toFixed(0), this.fps < 45 ? 'warn' : '');
    const pointerOnly = this.pointer.active;
    if (g.anyPresent && !pointerOnly) this.handsEverSeen = true;
    hud.setReadout(
      'track',
      info ? (info.status ?? `${info.fps.toFixed(0)} · ${info.label}`) : this.source ? '…' : this.sourceError ? 'OFF' : 'NO CAMERA',
      info?.problem || this.sourceError ? 'bad' : info && !info.status && info.fps < 24 ? 'warn' : '',
    );
    // Tracking problems stay on screen until they are fixed: a toast is too easy to miss.
    const retry = this.onRetryCamera ? { label: 'TRY AGAIN', run: () => this.onRetryCamera?.() } : undefined;
    hud.setAlert(
      this.sourceError
        ? `Hand tracking is off: ${this.sourceError}. The mouse and keyboard still work.`
        : info?.problem
          ? info.status === 'TRACKER ERROR'
            ? `The hand tracker is having trouble with the camera picture. Reload the page to restart it (D shows details).`
            : `The camera opened but sends no picture. Close other apps that use the camera (Zoom, FaceTime, Photo Booth), then try again.`
          : null,
      this.sourceError || (info?.problem && info.status !== 'TRACKER ERROR') ? retry : undefined,
    );
    // The friendly one-line status under the logo.
    const hands = (['left', 'right'] as Side[]).filter((s) => g.hands[s].present && !pointerOnly).length;
    if (this.sourceError || info?.problem) hud.setStatus('NO HAND TRACKING', 'bad');
    else if (!this.source) hud.setStatus('MOUSE MODE', '');
    else if (!info || info.status) hud.setStatus(info?.status ? info.status : 'STARTING…', 'warn');
    else hud.setStatus(hands ? (hands === 2 ? 'BOTH HANDS' : 'ONE HAND') : 'RAISE YOUR HANDS', hands ? 'ok' : '');
    const conf = (s: Side) => (g.hands[s].present ? `${Math.round(g.hands[s].f.confidence * 100)}` : '--');
    hud.setReadout('hands', `${conf('left')} / ${conf('right')}`);
    const depth = (s: Side) => {
      const h = g.hands[s];
      if (!h.present) return '--';
      const err = info?.depthError?.[s];
      return h.depth.toUpperCase() + (err !== undefined ? ` ${err.toFixed(1)}mm` : '');
    };
    hud.setReadout('depth', `${depth('left')} / ${depth('right')}`);
    const zoom = this.world.stage.targetZoom;
    hud.setReadout('explode', a ? `${Math.round(a.explodeShown * 100)}%${Math.abs(zoom - 1) > 0.04 ? ` · ZOOM ${zoom.toFixed(1)}×` : ''}` : '--');
    hud.setReadout('model', a ? a.def.name.toUpperCase() + (a.running ? ' ▶' : '') : 'NONE');
    hud.setReadout('parts', a ? `${a.parts.filter((p) => p.state !== 'removed').length} · ${a.removed.length} OUT` : '--');
    const tris = (a?.triangles ?? 0) + this.strokes.triangles;
    hud.setReadout('tris', `${(tris / 1000).toFixed(1)}k`, tris > MAX_TRIANGLES ? 'bad' : '');
    hud.setGesture(this.gestureText());
    hud.setDockState({
      rotate: this.world.stage.autoRotate,
      run: a?.running ?? false,
      inventory: this.inventory.isOpen && this.inventory.tab !== 'models',
      models: this.inventory.isOpen && this.inventory.tab === 'models',
      exploded: (a?.explodeTarget ?? 0) > 0.5,
      eraser: this.mode.name === 'draw' && this.modes.draw.eraser,
    });
    const live = !!info && !info.status && info.fps > 5;
    const waitingForHands = live && !this.handsEverSeen && performance.now() - this.startedAt > 5000;
    hud.setHint(
      waitingForHands
        ? 'Camera is live but sees no hands yet: hold a hand up 40–70 cm from the camera, palm towards it, in good light. Press C to see what the camera sees.'
        : a
          ? this.mode.hint
          : `Say “load engine” or press 1 / 2 / 3 · ${this.mode.hint} · ? for help`,
    );
    if (this.debugOn) {
      const line = (s: Side) => {
        const h = g.hands[s];
        if (!h.present) return `${s.padEnd(5)} —`;
        return `${s.padEnd(5)} pinch ${h.f.pinchRatio.toFixed(2)}  reach ${h.f.indexReach.toFixed(2)}  curl ${h.f.curl.map((c) => c.toFixed(2)).join(' ')}  tip ${h.f.tipDist.map((c) => c.toFixed(2)).join(' ')}  z ${h.f.palm.z.toFixed(2)}  v ${h.speed.toFixed(2)}`;
      };
      hud.setDebug(`${info?.detail ?? (this.sourceError ? `source failed: ${this.sourceError}` : 'no hand source')}\n${line('left')}\n${line('right')}`);
    }
  }

  toggleDebug(): void {
    this.debugOn = !this.debugOn;
    this.hud.showStats(this.debugOn);
    if (!this.debugOn) this.hud.setDebug(null);
  }
}
