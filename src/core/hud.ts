// DOM HUD for the desktop view: thin frames, corner brackets, boot sweep, live readouts.
// (In the phone and XR views the HUD is minimal; labels and cards live in the 3D scene.)
import type { ModeName } from '../types';

export type Tone = 'info' | 'warn';

const READOUTS = ['fps', 'track', 'hands', 'depth', 'explode', 'model', 'parts', 'tris'] as const;
export type ReadoutKey = (typeof READOUTS)[number];
const READOUT_LABEL: Record<ReadoutKey, string> = {
  fps: 'FPS',
  track: 'TRACK',
  hands: 'HANDS L/R',
  depth: 'DEPTH',
  explode: 'EXPLODE',
  model: 'MODEL',
  parts: 'PARTS',
  tris: 'TRIS',
};

const HELP: [string, [string, string][]][] = [
  [
    'HANDS',
    [
      ['Pinch', 'draw a tube · grab the nearest part'],
      ['Two open hands apart', 'explode the model (together: rebuild)'],
      ['Two fists apart / together', 'zoom in / out'],
      ['Fist + drag', 'turn the model'],
      ['Pinch empty space + drag', 'turn the model'],
      ['Two-hand pinch + twist', 'rotate and zoom'],
      ['Rest a hand on a top button', 'press it (or pinch on it)'],
      ['Flick a held part', 'remove it to the Removed tray'],
      ['Point and hold 1 s', 'select a part and show its info'],
      ['Open palm swipe', 'switch mode'],
      ['Two-finger swipe', 'undo (left) / redo (right)'],
      ['Double pinch on empty space', 'reset the view'],
      ['Left palm up 0.5 s', 'open the shelf'],
    ],
  ],
  [
    'KEYBOARD AND MOUSE',
    [
      ['Click / drag', 'pinch at the cursor (Space too)'],
      ['Right-drag · arrows', 'turn the model'],
      ['Scroll · + −', 'zoom in / out'],
      ['E · B · ⇧Scroll', 'explode · rebuild · explode amount'],
      ['1 2 3 · 4', 'engine · drone · watch · all models'],
      ['Tab', 'next mode'],
      ['Click a part · Delete', 'select it · remove it'],
      ['⌘Z · ⇧⌘Z', 'undo · redo'],
      ['R · T · L', 'reset view · auto-spin · labels'],
      ['I · S · M', 'shelf · slice · run the mechanism'],
      ['G · W · X', 'pen colour · eraser · clear all lines'],
      ['O · ⇧R · ⌘S', 'snapshot · record 10 s · save'],
      ['V (hold) · ⇧V', 'talk · always listening (Chrome only)'],
      ['C · K · H · N', 'camera view · depth calibration · swap hands · pick camera'],
      ['D · ? · Esc', 'stats and tracking details · this help · close'],
    ],
  ],
];

/** The three gestures worth knowing first: shown on the start screen and at the top of the help. */
const BASICS: [string, string, string][] = [
  ['✦', 'PINCH', 'Thumb and finger together to grab a part or draw in the air.'],
  ['⟷', 'TWO HANDS APART', 'Spread open hands to pull the model apart. Bring them back to rebuild.'],
  ['⟳', 'FIST AND MOVE', 'Close a hand and move it to turn the model. Two fists zoom.'],
];
const basicsHtml = (): string =>
  `<div class="basics">${BASICS.map(([icon, title, text]) => `<div class="card"><i>${icon}</i><b>${title}</b><span>${text}</span></div>`).join('')}</div>`;

/** Shown in the help panel and on the start screen. Set at build time from package.json. */
export const VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';

/** Seconds a hand must rest on a dock button to press it without pinching. */
const DWELL_S = 1.1;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html) node.innerHTML = html;
  return node;
};

export class Hud {
  private values = new Map<ReadoutKey, HTMLElement>();
  private chips = new Map<ModeName, HTMLElement>();
  private buttons: HTMLElement[] = [];
  private toggles = new Map<string, HTMLElement>();
  private explodeButton: HTMLElement | null = null;
  private rects: DOMRect[] = [];
  private rectsAt = 0;
  private dwell = new Map<string, { el: HTMLElement | null; time: number; fired: boolean }>();
  /** Called when a dock button is pressed (by hand or by click). */
  onButton: ((cmd: string, arg?: string) => void) | null = null;
  private gesture = el('div', 'gesture');
  private hint = el('div', 'hint');
  private mic = el('div', 'mic', 'MIC OFF · HOLD V');
  private heardEl = el('div', 'heard');
  private toastEl = el('div', 'toast');
  private alertEl = el('div', 'alert');
  private alertText = el('span');
  private alertAction = el('button');
  private alertRun: (() => void) | null = null;
  private statusPill = el('div', 'pill');
  private readouts = el('div', 'readouts box');
  private trash = el('div', 'trash', 'DROP TO REMOVE');
  private pip = el('div', 'pip box');
  private rec = el('div', 'rec', '● REC');
  private help = el('div', 'panel');
  private prompt = el('div', 'panel');
  private debug = el('div', 'debug box');
  private toastTimer = 0;
  private heardTimer = 0;
  private last = new Map<string, string>();

  constructor(readonly root: HTMLElement) {
    for (const c of ['tl', 'tr', 'bl', 'br']) root.append(el('div', `corner ${c}`));

    const brand = el('div', 'brand');
    brand.append(el('h1', '', 'HOLO LAB'), this.statusPill);

    // The dock: big buttons you press with your hand (hover and pinch, or just hold still on one),
    // or click. This is how you switch mode and load models without voice or keyboard. Buttons
    // sit in captioned groups so the bar reads as a few clear sections.
    const dock = el('div', 'dock');
    let group: HTMLElement = dock;
    const section = (caption: string, size: number): void => {
      group = el('div', 'grp');
      group.dataset.caption = caption;
      group.style.flexGrow = String(size);
      dock.append(group);
    };
    const add = (label: string, cmd: string, arg?: string, cls = '', tip = ''): HTMLElement => {
      const b = el('div', `hb ${cls}`, `<span>${label}</span>`);
      b.dataset.cmd = cmd;
      if (arg) b.dataset.arg = arg;
      if (tip) b.title = tip;
      b.addEventListener('click', () => this.onButton?.(cmd, arg));
      this.buttons.push(b);
      group.append(b);
      return b;
    };
    section('MODE', 3);
    add('DRAW', 'mode', 'draw', 'mode', 'Draw glowing lines in the air (pinch and move)');
    add('EXPLODE', 'mode', 'explode', 'mode', 'Pull models apart with two open hands');
    add('INSPECT', 'mode', 'inspect', 'mode', 'Point at parts to read about them');
    for (const b of this.buttons) this.chips.set(b.dataset.arg as ModeName, b);
    section('PEN', 2);
    this.toggles.set('eraser', add('ERASE', 'eraser', undefined, '', 'Then pinch a line to rub it out'));
    add('CLEAR', 'clear', undefined, '', 'Remove every drawn line');
    section('MODEL', 3);
    this.explodeButton = add('SPLIT', 'toggleExplode', undefined, '', 'Pull the model apart / put it back together');
    this.toggles.set('rotate', add('SPIN', 'rotate', undefined, '', 'Turn the model slowly by itself'));
    this.toggles.set('run', add('RUN', 'run', undefined, '', 'Run the mechanism'));
    section('LOAD', 4);
    add('ENGINE', 'load', 'engine');
    add('DRONE', 'load', 'drone');
    add('WATCH', 'load', 'watch');
    this.toggles.set('models', add('MODELS', 'models', undefined, '', 'Every model, including the library'));
    section('VIEW', 4);
    this.toggles.set('inventory', add('SHELF', 'inventory', undefined, '', 'Models, parts and removed parts'));
    add('−', 'zoomOut', undefined, 'zoom', 'Zoom out');
    add('+', 'zoomIn', undefined, 'zoom', 'Zoom in');
    add('UNDO', 'undo');
    add('RESET', 'resetView', undefined, '', 'Reset the view');
    add('?', 'help', undefined, 'zoom', 'Help: every gesture and key');

    // Live numbers for troubleshooting; hidden until D is pressed.
    for (const key of READOUTS) {
      const row = el('div', 'row');
      const v = el('span', 'v', '—');
      row.append(el('span', 'k', READOUT_LABEL[key]), v);
      this.values.set(key, v);
      this.readouts.append(row);
    }

    this.alertAction.addEventListener('click', () => this.alertRun?.());
    this.alertEl.append(this.alertText, this.alertAction);

    const status = el('div', 'status');
    status.append(this.gesture, this.hint);
    const voice = el('div', 'voice');
    voice.append(this.mic, this.heardEl);

    const cols = HELP.map(
      ([title, rows]) =>
        `<div><h2>${title}</h2><table>${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table></div>`,
    ).join('');
    this.help.classList.add('help');
    this.help.innerHTML =
      `<button class="close" title="Close (Esc)">×</button><h2>START HERE</h2>${basicsHtml()}<div class="cols">${cols}</div>` +
      `<p class="more">Every model, including the library, is under <b>MODELS</b> (key 4). To add your own, open the <a href="./studio.html">Model Studio</a>.</p>` +
      `<div class="about"><h2>ABOUT</h2><p>Holo Lab ${VERSION}. Your camera picture is processed on this computer and never leaves it, ` +
      `and the camera switches off whenever you leave this tab. Voice commands (Chrome only) use Google's speech service, ` +
      `only while you hold V or have always-listening on.</p>` +
      `<p>Built with three.js (MIT), MediaPipe Hands (Apache 2.0) and JetBrains Mono (OFL). Studio lighting from Poly Haven (CC0). ` +
      `Library models are made in code for Holo Lab.</p>` +
      `<p>Holo Lab is free software under the GNU GPL 3.0: anyone may use, change and share it, and shared copies must stay free too.</p></div>`;
    this.help.querySelector('.close')?.addEventListener('click', () => this.toggleHelp(false));

    root.append(brand, dock, this.readouts, status, voice, this.toastEl, this.alertEl, this.trash, this.pip, this.rec, this.help, this.prompt, this.debug);
  }

  /** Hide the desktop chrome (phone / XR views keep only toasts and panels). */
  setMinimal(on: boolean): void {
    this.root.classList.toggle('minimal', on);
  }

  /** Start screen. Resolves on the first click or key: the user gesture audio and sensors need. */
  gate(note: string, warning: string | null = null, basics = true): Promise<void> {
    const gate = el(
      'div',
      'gate',
      `<h1>HOLO LAB</h1><p>HOLOGRAPHIC WORKSHOP</p>` +
        (basics ? basicsHtml() : '') +
        (warning ? `<div class="warn">${warning}</div>` : '') +
        `<button class="go">START</button><div class="hintline">or press any key</div>` +
        `<div class="note">${note}</div>` +
        `<div class="links"><a href="./studio.html">Model Studio</a><span>·</span><span>${VERSION}</span></div>`,
    );
    this.root.append(gate);
    this.root.classList.add('on');
    return new Promise((resolve) => {
      const go = (e: Event) => {
        if ((e.target as HTMLElement | null)?.closest?.('a')) return; // the Studio link just navigates
        e.preventDefault();
        window.removeEventListener('keydown', go, true);
        gate.removeEventListener('pointerdown', go);
        gate.remove();
        resolve();
      };
      window.addEventListener('keydown', go, true);
      gate.addEventListener('pointerdown', go);
    });
  }

  /** Boot sequence: about 1.2 s, scan-line sweep with status lines. */
  boot(lines: string[]): Promise<void> {
    const boot = el('div', 'boot');
    boot.append(el('div', 'sweep'));
    lines.forEach((text, i) => {
      const line = el('div', 'line', text);
      line.style.animationDelay = `${(i * 1000) / Math.max(lines.length, 1)}ms`;
      boot.append(line);
    });
    this.root.append(boot);
    this.root.classList.add('on');
    return new Promise((resolve) => {
      setTimeout(() => {
        boot.classList.add('out');
        setTimeout(() => boot.remove(), 400);
        resolve();
      }, 1200);
    });
  }

  private setText(node: HTMLElement, key: string, text: string): void {
    if (this.last.get(key) === text) return;
    this.last.set(key, text);
    node.textContent = text;
  }

  setReadout(key: ReadoutKey, text: string, tone: '' | 'warn' | 'bad' = ''): void {
    const v = this.values.get(key);
    if (!v) return;
    this.setText(v, key, text);
    const cls = `v ${tone}`.trim();
    if (v.className !== cls) v.className = cls;
  }

  setMode(mode: ModeName): void {
    for (const [name, chip] of this.chips) chip.classList.toggle('on', name === mode);
  }

  /** Reflect toggle state on the dock (spin, run, shelf) and the explode/rebuild label. */
  setDockState(state: { rotate: boolean; run: boolean; inventory: boolean; models: boolean; exploded: boolean; eraser: boolean }): void {
    for (const [key, node] of this.toggles) node.classList.toggle('on', state[key as 'rotate' | 'run' | 'inventory' | 'models' | 'eraser']);
    if (this.explodeButton) this.setText(this.explodeButton.firstElementChild as HTMLElement, 'explodeBtn', state.exploded ? 'REBUILD' : 'SPLIT');
  }

  private buttonAt(x: number, y: number): HTMLElement | null {
    const now = performance.now();
    if (now - this.rectsAt > 500 || this.rects.length !== this.buttons.length) {
      this.rects = this.buttons.map((b) => b.getBoundingClientRect());
      this.rectsAt = now;
    }
    const pad = 6; // forgiving edges: hands are not mice
    for (let i = 0; i < this.rects.length; i++) {
      const r = this.rects[i]!;
      if (r.width && x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad) return this.buttons[i]!;
    }
    return null;
  }

  /** A pinch at this screen point: presses the dock button under it. Returns true if one was pressed. */
  pressAt(x: number, y: number): boolean {
    const b = this.buttonAt(x, y);
    if (!b) return false;
    this.fire(b);
    for (const d of this.dwell.values()) if (d.el === b) d.fired = true;
    return true;
  }

  private fire(b: HTMLElement): void {
    b.classList.add('pressed');
    setTimeout(() => b.classList.remove('pressed'), 220);
    this.onButton?.(b.dataset.cmd as string, b.dataset.arg);
  }

  /**
   * Hand cursors in screen pixels, once per frame. Hovering highlights a dock button;
   * holding still on it for `DWELL_S` presses it (no hand pose needed).
   */
  updateCursors(cursors: { id: string; x: number; y: number }[], dt: number): void {
    const hot = new Map<HTMLElement, number>();
    for (const c of cursors) {
      let d = this.dwell.get(c.id);
      if (!d) this.dwell.set(c.id, (d = { el: null, time: 0, fired: false }));
      const b = this.buttonAt(c.x, c.y);
      if (b !== d.el) {
        d.el = b;
        d.time = 0;
        d.fired = false;
      }
      if (!b) continue;
      d.time += dt;
      if (!d.fired && d.time >= DWELL_S) {
        d.fired = true;
        this.fire(b);
      }
      hot.set(b, Math.max(hot.get(b) ?? 0, d.fired ? 0 : Math.min(d.time / DWELL_S, 1)));
    }
    for (const [id, d] of this.dwell) if (!cursors.some((c) => c.id === id)) d.el = null;
    for (const b of this.buttons) {
      const p = hot.get(b);
      b.classList.toggle('hover', p !== undefined);
      b.style.setProperty('--fill', `${Math.round((p ?? 0) * 100)}%`);
    }
  }

  setGesture(text: string): void {
    this.setText(this.gesture, 'gesture', text);
  }

  setHint(text: string): void {
    this.setText(this.hint, 'hint', text);
  }

  toast(text: string, tone: Tone = 'info', ms = 2200): void {
    this.toastEl.textContent = text;
    this.toastEl.className = `toast show ${tone === 'warn' ? 'warn' : ''}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  /** A message that stays until cleared (tracking problems). Pass null to hide it. */
  setAlert(text: string | null, action?: { label: string; run: () => void }): void {
    this.alertEl.classList.toggle('show', !!text);
    if (text) this.setText(this.alertText, 'alert', text);
    this.alertRun = text && action ? action.run : null;
    this.alertEl.classList.toggle('act', !!this.alertRun);
    this.setText(this.alertAction, 'alertAction', action?.label ?? '');
  }

  /** The small status line under the logo: is the camera on, are hands in view. */
  setStatus(text: string, tone: '' | 'ok' | 'warn' | 'bad' = ''): void {
    this.setText(this.statusPill, 'pill', text);
    const cls = `pill ${tone}`.trim();
    if (this.statusPill.className !== cls) this.statusPill.className = cls;
  }

  /** Live numbers (frame rate, tracking, parts): for troubleshooting, shown with D. */
  showStats(on: boolean): void {
    this.readouts.classList.toggle('show', on);
  }

  setMic(text: string, live: boolean): void {
    this.setText(this.mic, 'mic', text);
    this.mic.classList.toggle('live', live);
  }

  /** Show what the recogniser heard. Unknown phrases are shown dimmed and do nothing. */
  heard(text: string, final: boolean, known: boolean): void {
    this.heardEl.textContent = final ? `“${text}”${known ? '' : '  ?'}` : text;
    this.heardEl.className = `heard ${final ? (known ? 'known' : 'unknown') : ''}`;
    clearTimeout(this.heardTimer);
    this.heardTimer = window.setTimeout(() => this.heardEl.classList.add('fade'), 2500);
  }

  setTrash(visible: boolean, hot: boolean): void {
    this.trash.classList.toggle('show', visible);
    this.trash.classList.toggle('hot', visible && hot);
  }

  trashRect(): DOMRect | null {
    return this.trash.classList.contains('show') ? this.trash.getBoundingClientRect() : null;
  }

  get pipShown(): boolean {
    return this.pip.classList.contains('show');
  }

  /** Picture-in-picture camera view (toggled with C). Returns the new visibility. */
  togglePip(videos: HTMLVideoElement[], mirrored = true): boolean {
    const show = !this.pip.classList.contains('show') && videos.length > 0;
    this.pip.replaceChildren();
    if (show) {
      for (const v of videos) {
        const copy = document.createElement('video');
        copy.muted = true;
        copy.playsInline = true;
        copy.srcObject = v.srcObject;
        void copy.play().catch(() => {});
        this.pip.append(copy);
      }
    }
    this.pip.classList.toggle('raw', !mirrored);
    this.pip.classList.toggle('show', show);
    return show;
  }

  setRecording(on: boolean): void {
    this.rec.classList.toggle('show', on);
  }

  toggleHelp(force?: boolean): void {
    this.help.classList.toggle('show', force);
  }

  /** Centre prompt with an optional progress bar (calibration). */
  showPrompt(text: string, progress?: number): void {
    const bar = progress === undefined ? '' : `<div class="bar"><i style="width:${Math.round(progress * 100)}%"></i></div>`;
    this.prompt.innerHTML = `<div class="big">${text}</div>${bar}`;
    this.prompt.classList.add('show');
  }

  hidePrompt(): void {
    this.prompt.classList.remove('show');
  }

  /** A free-form panel (camera picker, phone settings). Returns the element; call close() to dismiss. */
  panel(html: string, cls = ''): { node: HTMLElement; close: () => void } {
    const node = el('div', `panel show ${cls}`, html);
    this.root.append(node);
    return { node, close: () => node.remove() };
  }

  setDebug(text: string | null): void {
    this.debug.classList.toggle('show', text !== null);
    if (text !== null) this.debug.textContent = text;
  }
}
