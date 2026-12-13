// Entry point: pick the input source and display from URL flags (or automatically),
// then boot the shared app.
//   ?input=webcam|stereo|remote|xr|none     ?view=desktop|phone|xr
// Without flags: an XR session if one is available, then phone on a touch device,
// then desktop with the webcam.
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
import './style.css';
import * as THREE from 'three';
import { App } from './app';
import { VIEW } from './config';
import { buildCameraSource, openCameraPicker } from './core/cameraPicker';
import { Controls } from './core/controls';
import { Hud } from './core/hud';
import { refuseForeignFrame } from './core/framing';
import { RelayLink } from './core/relayLink';
import { store } from './core/store';
import { DesktopDisplay } from './display/desktop';
import { PhoneStereoDisplay } from './display/phoneStereo';
import { WebXRDisplay } from './display/webxr';
import { makeHand } from './input/handPose';
import { RemoteHandSource } from './input/remote';
import { WebcamHandSource } from './input/webcam';
import { WebXRHandSource } from './input/webxr';
import { loadLibrary } from './models/library';
import type { HandSource } from './types';

type InputFlag = 'webcam' | 'stereo' | 'remote' | 'xr' | 'none';
type ViewFlag = 'desktop' | 'phone' | 'xr';

// Flags normally come from the URL; a test harness can inject them instead.
const params = new URLSearchParams((window as unknown as { __HOLOLAB_PARAMS?: string }).__HOLOLAB_PARAMS ?? location.search);
const flag = <T extends string>(name: string, allowed: readonly T[]): T | null => {
  const v = params.get(name);
  return v && (allowed as readonly string[]).includes(v) ? (v as T) : null;
};
const DESKTOP_ZOOM = 0.68;
const DESKTOP_FIT = 0.27;
/** Commands worth mirroring to the phone (voice, keys). Gesture-driven ones replay there by themselves. */
const MIRRORED = new Set([
  'load', 'mode', 'nextMode', 'prevMode', 'explode', 'rebuild', 'clear', 'undo', 'redo', 'rotate',
  'zoomIn', 'zoomOut', 'resetView', 'turn', 'toggleExplode', 'eraser', 'inventory', 'models', 'inventoryTab', 'slice', 'run', 'color', 'labels', 'recenter',
]);

async function xrAvailable(): Promise<boolean> {
  const xr = navigator.xr;
  if (!xr) return false;
  const ok = (mode: XRSessionMode) => xr.isSessionSupported(mode).catch(() => false);
  return (await ok('immersive-ar')) || (await ok('immersive-vr'));
}

async function choose(): Promise<{ input: InputFlag; view: ViewFlag }> {
  // The phone (VR box) view needs Holo Lab running on a computer on the same network, so it is
  // only used when asked for with ?view=phone; a phone that just opens the site gets a notice.
  // A phone that was set up for the VR box once (?view=phone) keeps that view when Holo Lab is
  // opened from its home-screen icon, which starts at the plain address.
  const asked = flag<ViewFlag>('view', ['desktop', 'phone', 'xr']);
  if (asked) store.set('view', asked);
  const phoneBefore = store.get('view') === 'phone' && matchMedia('(pointer: coarse)').matches;
  const view = asked ?? (phoneBefore ? 'phone' : (await xrAvailable()) ? 'xr' : 'desktop');
  const saved = store.get('input') === 'stereo' ? 'stereo' : 'webcam';
  const input =
    flag<InputFlag>('input', ['webcam', 'stereo', 'remote', 'xr', 'none']) ?? (view === 'xr' ? 'xr' : view === 'phone' ? 'remote' : saved);
  return { input, view };
}

// The relay to the phone lives on the development server (npm run dev / dev:lan). A plain website
// has none, so it is only tried there, or when asked for with ?relay=on.
const relayAllowed = (): boolean =>
  /^https?:$/.test(location.protocol) && params.get('relay') !== 'off' && (import.meta.env.DEV || params.get('relay') === 'on');

/** Something worth knowing before starting: a phone, or a browser without voice commands. */
function startWarning(view: ViewFlag): string | null {
  if (view !== 'desktop') return null;
  const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 700;
  if (phone) return 'Holo Lab is made for a laptop or desktop computer with a camera. You can look around here, but it works best on a computer.';
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  if (!w.SpeechRecognition && !w.webkitSpeechRecognition) {
    return 'Best in Google Chrome: voice commands do not work in this browser. Everything else does.';
  }
  return null;
}

/** Keyboard/mouse fallbacks plus the desktop-only keys (camera view, hand swap, camera picker). */
function addControls(app: App, hud: Hud): void {
  const controls = new Controls(app);
  controls.onKey = (key) => {
    if (key === 'c') {
      hud.togglePip(app.source?.previews?.() ?? []);
      return true;
    }
    const cam = app.source;
    if (key === 'h' && cam instanceof WebcamHandSource) {
      cam.swapHands = !cam.swapHands;
      store.set('swapHands', cam.swapHands ? '1' : '0');
      app.toast(cam.swapHands ? 'HANDS SWAPPED' : 'HANDS NORMAL');
      return true;
    }
    if (key === 'n') {
      void openCameraPicker(app);
      return true;
    }
    return false;
  };
}

/** The Mac publishes hand frames, voice/key commands and a light state snapshot to the phone. */
function publish(app: App): void {
  if (!relayAllowed()) return;
  const link = new RelayLink('mac');
  link.connect();
  app.onHandFrame = (frame) => link.sendFrame(frame);
  app.onExec = (name, arg) => {
    if (MIRRORED.has(name)) link.send({ type: 'cmd', name, arg });
  };
  setInterval(() => link.connected && link.send({ type: 'state', state: app.getState() }), 200);
}

async function bootDesktop(canvas: HTMLCanvasElement, hud: Hud, input: InputFlag): Promise<{ app: App; note: string | null }> {
  let source: HandSource | null = null;
  let note: string | null = null;
  if (input === 'webcam' || input === 'stereo') ({ source, note } = await buildCameraSource(input === 'stereo'));
  const app = new App({ canvas, hud, source, display: new DesktopDisplay(), baseZoom: DESKTOP_ZOOM, fitRadius: DESKTOP_FIT });
  addControls(app, hud);
  publish(app);
  return { app, note };
}

function bootPhone(canvas: HTMLCanvasElement, hud: Hud, input: InputFlag): { app: App; display: PhoneStereoDisplay } {
  const link = new RelayLink('phone');
  const display = new PhoneStereoDisplay(hud);
  const remote = input === 'remote' ? new RemoteHandSource(link) : null;
  const app = new App({ canvas, hud, source: remote, display, baseZoom: 0.9, fitRadius: 0.36, wristMenu: true });

  // Voice and keys stay on the Mac; the phone just mirrors them.
  let lastLoad = { id: '', at: 0 };
  link.onMessage = (msg) => {
    if (msg.type === 'cmd') {
      if (msg.name === 'load') {
        // The phone may have loaded the same model itself a moment ago (shelf pinch seen on both sides).
        if (msg.arg === lastLoad.id && performance.now() - lastLoad.at < 1500) return;
        lastLoad = { id: msg.arg ?? '', at: performance.now() };
      }
      app.exec(msg.name, msg.arg, false);
    } else if (msg.type === 'state') {
      app.applyState(msg.state);
    }
  };
  app.onRecenter = () => display.recenter();
  display.recenterTarget = () => {
    const { left, right } = app.gestures.hands;
    return left.present && right.present ? left.f.palm.clone().add(right.f.palm).multiplyScalar(0.5) : null;
  };
  // On-screen latency probe.
  let timer = 0;
  app.tickers.push((dt) => {
    if ((timer -= dt) > 0) return;
    timer = 0.5;
    display.probeText = !link.connected
      ? 'NO LINK · OPEN HOLO LAB ON THE MAC'
      : remote && remote.info().fps > 1
        ? `LAT ${remote.latencyMs.toFixed(0)} MS · ${remote.info().fps.toFixed(0)} HZ · RTT ${link.rttMs.toFixed(0)} MS`
        : 'LINKED · WAITING FOR HANDS';
  });
  return { app, display };
}

function bootXR(canvas: HTMLCanvasElement, hud: Hud, input: InputFlag): { app: App; display: WebXRDisplay } {
  const display = new WebXRDisplay();
  const source = input === 'xr' ? new WebXRHandSource() : null;
  const app = new App({
    canvas,
    hud,
    source,
    display,
    baseZoom: DESKTOP_ZOOM,
    fitRadius: DESKTOP_FIT,
    wristMenu: true,
    wristButtons: [['PLACE', () => display.startPlacing()]],
  });
  addControls(app, hud); // the flat preview (and the Immersive Web Emulator) still take keys and mouse
  display.target = app;
  app.pinchInterceptors.push(() => display.confirmPlacement());
  if (app.wristMenu) app.wristMenu.enabled = false;
  display.onSessionChange = (active) => {
    // In the headset everything is real scale; back on the flat page it fits the screen again.
    hud.setMinimal(active);
    app.setScale(active ? 1 : DESKTOP_ZOOM, active ? 0 : DESKTOP_FIT);
    if (app.wristMenu) app.wristMenu.enabled = active;
    if (!active) {
      const { camera, stage, table } = app.world;
      stage.group.position.set(0, 0, 0);
      stage.reset();
      table.position.set(0, -0.3, 0);
      camera.position.set(0, 0, VIEW.camZ);
      camera.quaternion.identity();
      camera.fov = VIEW.fov;
      app.resize();
    } else {
      app.toast('Look at your desk and pinch to place the model');
    }
  };
  return { app, display };
}

const isUncalibratedWebcam = (s: HandSource | null): boolean => s instanceof WebcamHandSource && !s.calibration.calibrated;

async function main(): Promise<void> {
  const canvas = document.getElementById('stage') as HTMLCanvasElement;
  const hud = new Hud(document.getElementById('hud') as HTMLElement);
  const { input, view } = await choose();
  // Labels are drawn to canvas textures, so the font has to be ready first.
  await Promise.race([
    Promise.all([document.fonts.load('400 30px "JetBrains Mono"'), document.fonts.load('600 30px "JetBrains Mono"')]),
    new Promise((r) => setTimeout(r, 1500)),
  ]).catch(() => {});

  let app: App;
  let note: string | null = null;
  let phone: PhoneStereoDisplay | null = null;
  if (view === 'phone') ({ app, display: phone } = bootPhone(canvas, hud, input));
  else if (view === 'xr') ({ app } = bootXR(canvas, hud, input));
  else ({ app, note } = await bootDesktop(canvas, hud, input));
  // The library index is small and is read in the background: the shelf gains its models when it
  // arrives, and a missing or broken library just leaves the three built-in models.
  const library = loadLibrary()
    .then((count) => {
      if (count) app.inventory.refresh();
      return count;
    })
    .catch(() => 0);
  (window as unknown as { hololab: App; THREE: typeof THREE }).hololab = app; // handy in the console
  (window as unknown as { THREE: typeof THREE }).THREE = THREE;
  (window as unknown as { makeHand: typeof makeHand }).makeHand = makeHand; // synthetic hands for console tests
  (window as unknown as { WebcamHandSource: typeof WebcamHandSource }).WebcamHandSource = WebcamHandSource;

  if (!params.has('autostart')) {
    await hud.gate(
      view === 'phone'
        ? 'Tap to start. Then put the phone in the VR box. Tap the screen (or the box button) to recenter; LENS opens the lens settings.'
        : view === 'xr'
          ? 'Start, then press the ENTER button to go into the headset view. Look at your left palm for the menu.'
          : 'Uses your camera to follow your hands. The picture never leaves this computer. Press ? at any time for every gesture and key.',
      startWarning(view),
      view === 'desktop',
    );
  }
  // Still inside the tap: iOS only grants motion sensors and fullscreen from a user gesture.
  let sensorNote: string | null = null;
  if (phone) {
    const pending = phone.enableSensors();
    void document.documentElement.requestFullscreen?.().catch(() => {});
    sensorNote = await pending;
  }
  app.audio.unlock();
  app.audio.boot();
  const starting = app.start();
  await hud.boot([
    'HOLO LAB · HOLOGRAPHIC WORKSHOP',
    `DISPLAY · ${view === 'phone' ? 'PHONE STEREO' : view.toUpperCase()} <b>OK</b>`,
    `INPUT · ${input.toUpperCase()}${input === 'webcam' ? ' · MONO DEPTH' : input === 'stereo' ? ' · MEASURED DEPTH' : ''}`,
    'GESTURE ENGINE · 8 GESTURES <b>READY</b>',
    view === 'phone' ? 'HOLD YOUR HANDS IN FRONT OF THE MAC' : 'RAISE BOTH HANDS',
  ]);
  // Start with a model on the table so there is something to try straight away
  // (?model=none starts with an empty lab).
  const model = params.get('model') ?? (view === 'desktop' ? 'engine' : null);
  if (model && model !== 'none') {
    await library; // ?model= may name a library model
    app.loadModel(model);
  }

  // TRY AGAIN on the camera alert: open the camera afresh (after allowing it, or closing Zoom).
  if (view === 'desktop' && (input === 'webcam' || input === 'stereo')) {
    let retrying = false;
    app.onRetryCamera = () => {
      if (retrying) return;
      retrying = true;
      void (async () => {
        try {
          app.toast('Opening the camera…');
          const { source } = await buildCameraSource(input === 'stereo');
          const err = await app.setSource(source);
          if (err) app.toast('Still no camera. Check the message above.', 'warn');
          else {
            app.toast('CAMERA ON');
            if (!hud.pipShown) hud.togglePip(app.source?.previews?.() ?? []);
          }
        } finally {
          retrying = false;
        }
      })();
    };
  }

  // Privacy: the camera is off whenever Holo Lab is not on screen (another tab, minimised).
  if (view === 'desktop') {
    document.addEventListener('visibilitychange', () => {
      const cam = app.source;
      if (!(cam instanceof WebcamHandSource)) return;
      if (document.hidden) cam.pause();
      else
        void cam.resume().then(() => {
          if (hud.pipShown && app.source === cam) {
            hud.togglePip([]);
            hud.togglePip(cam.previews());
          }
        });
    });
  }

  const error = await starting;
  // The corner camera view is on by default so you can see what the tracker sees (C hides it).
  if (!error && view === 'desktop') hud.togglePip(app.source?.previews?.() ?? []);
  if (error) {
    /* the alert at the top explains it and offers TRY AGAIN */
  } else if (sensorNote) app.toast(sensorNote, 'warn');
  else if (note) app.toast(note, 'warn');
  else if (isUncalibratedWebcam(app.source)) {
    app.toast('Tip: press K once and follow the prompt so Holo Lab judges hand distance better', 'info', 4500);
  }
}

// Never start (or ask for the camera) inside another website's frame.
if (!refuseForeignFrame()) void main();
