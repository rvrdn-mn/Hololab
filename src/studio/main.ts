// Holo Lab Studio: prepare a model for the lab with mouse and keyboard.
// Import a 3D file or a 2D outline, split it into parts, set how it explodes,
// describe the parts, and save it to the library that Holo Lab loads.
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import './studio.css';
import * as THREE from 'three';
import { canPickFolder, download, libraryFolder, libraryHas, packModel, saveToLibrary } from './exporter';
import { hosted, hostSave, zip } from './host';
import { ACCEPT, importFiles } from './importers';
import { inventory, inventoryCSV, sanitiseIndex, type LibraryIndex } from './manifest';
import { defaultSketch } from './sketch';
import { solveExplode } from './solver';
import { absorbSmall, mergeGeometry, splitLoose } from './split';
import { kindOf, makePart, MAX_PARTS, MAX_TRIANGLES, slug, triangleCount, type StudioModel, type StudioPart, type Vec3 } from './types';
import { Viewer } from './viewer';
import { refuseForeignFrame } from '../core/framing';

const LICENCES = ['Self-made', 'CC0 (public domain)', 'CC BY', 'CC BY-SA', 'CC BY-NC', 'Free to use (see source)', 'Private use only', 'Unknown'];
const PRIVATE = new Set(['Private use only', 'Unknown']);
const AXES: { label: string; v: Vec3 }[] = [
  { label: '+X', v: [1, 0, 0] },
  { label: '−X', v: [-1, 0, 0] },
  { label: '+Y', v: [0, 1, 0] },
  { label: '−Y', v: [0, -1, 0] },
  { label: '+Z', v: [0, 0, 1] },
  { label: '−Z', v: [0, 0, -1] },
];

// Inside another website's frame the Studio does not start (the claude.ai host is the one exception).
if (!hosted && refuseForeignFrame()) throw new Error('Holo Lab Studio does not run inside another website');

const app = document.getElementById('studio') as HTMLElement;
app.innerHTML = `
<header class="bar">
  <div class="brand">HOLO LAB <b>STUDIO</b></div>
  <input id="model-name" class="title" placeholder="Model name" aria-label="Model name" disabled />
  <span class="grow"></span>
  <button id="lib" title="Models already in the library">Library</button>
  <button id="open">Open file</button>
  <button id="save" class="primary" disabled>${hosted ? 'Download model' : 'Save to library'}</button>
  <button id="dl" ${hosted ? 'hidden' : ''} disabled title="Download the model as one .glb file">Download .glb</button>
  <a class="link" href="./" ${hosted ? 'hidden' : ''}>Open Holo Lab</a>
</header>
<aside class="left">
  <section>
    <h2><i>1</i> Import</h2>
    <div id="drop" class="drop">Drop a file here<small>GLB, GLTF, OBJ, FBX, STL, 3MF, STEP, IGES<br>or a 2D outline: SVG, PNG, JPG</small></div>
    <input id="file" type="file" multiple accept="${ACCEPT}" hidden />
    <details>
      <summary>Options for 2D outlines</summary>
      <label>Thickness <input id="sk-thick" type="range" min="2" max="40" value="8" /><output id="sk-thick-out">8%</output></label>
      <label class="check"><input id="sk-stack" type="checkbox" /> Stack shapes as layers</label>
      <label class="check"><input id="sk-invert" type="checkbox" /> Swap shape and background</label>
    </details>
  </section>
  <section id="sec-model" class="off">
    <h2><i>2</i> Model</h2>
    <div id="stats" class="stats"></div>
    <ul id="notes" class="notes"></ul>
    <label>Licence <select id="licence">${LICENCES.map((l) => `<option>${l}</option>`).join('')}</select></label>
    <label>Made by <input id="author" placeholder="Author or designer" /></label>
    <label>Source <input id="origin" placeholder="Web address it came from" /></label>
    <div id="publish" class="hint"></div>
    <div class="row"><span>Turn</span><button data-turn="x">X</button><button data-turn="y">Y</button><button data-turn="z">Z</button></div>
  </section>
  <section id="sec-parts" class="off">
    <h2><i>3</i> Parts</h2>
    <button id="split" title="Separate pieces of the mesh that do not touch">Split loose pieces</button>
    <button id="merge" disabled>Merge selected</button>
    <button id="identical" disabled title="Select every part with the same shape as the selected one">Select identical</button>
    <button id="remove" class="danger" disabled>Delete selected</button>
    <button id="undo" disabled>Undo</button>
  </section>
  <section id="sec-explode" class="off">
    <h2><i>4</i> Explode</h2>
    <button id="solve" class="primary" title="Work out a direction and order for each part">Suggest directions</button>
    <button id="radial" title="Every part moves straight out from the centre">Reset to centre-outward</button>
    <label>Preview <input id="explode" type="range" min="0" max="100" value="0" /></label>
  </section>
</aside>
<main class="stage">
  <canvas id="view" aria-label="3D view of the model. Drag to turn it, scroll to zoom, click a part to select it."></canvas>
  <div id="empty" class="empty"><b>Bring in a model to begin.</b><span>Drop a file anywhere, or use Open file.</span></div>
  <div id="shelf" class="shelf off">
    <div class="shelf-head"><b>Library</b><span id="shelf-count"></span><span class="grow"></span><button id="shelf-close">Close</button></div>
    <div id="shelf-grid" class="shelf-grid"></div>
  </div>
  <div id="toast" class="toast" role="status" aria-live="polite"></div>
  <dialog id="ask" class="ask" aria-labelledby="ask-text">
    <p id="ask-text"></p>
    <div class="row"><span class="grow"></span><button id="ask-no" type="button">Cancel</button><button id="ask-yes" type="button" class="primary"></button></div>
  </dialog>
</main>
<aside class="right off" id="right">
  <nav class="tabs"><button data-tab="parts" class="on">Parts</button><button data-tab="inventory">Inventory</button></nav>
  <div id="tab-parts">
    <input id="filter" placeholder="Find a part" aria-label="Find a part" />
    <ul id="list" class="list" role="listbox" aria-multiselectable="true" aria-label="Parts. Arrow keys move, Shift extends the selection." tabindex="0"></ul>
    <form id="editor" class="editor off" autocomplete="off">
      <h3 id="ed-title"></h3>
      <label>Name <input id="ed-name" /></label>
      <label>Kind <input id="ed-kind" placeholder="Same kind = interchangeable" /></label>
      <label>Material <input id="ed-material" placeholder="e.g. Forged steel" /></label>
      <label>What it does <textarea id="ed-does" rows="2"></textarea></label>
      <label>Connects to <textarea id="ed-connects" rows="2"></textarea></label>
      <div class="row wrap"><span>Moves</span><button type="button" data-axis="auto">Auto</button>${AXES.map((a, i) => `<button type="button" data-axis="${i}">${a.label}</button>`).join('')}</div>
      <div id="ed-axis" class="hint"></div>
      <label class="check"><input id="ed-anchor" type="checkbox" /> Stays put (the main body)</label>
      <label>Order <input id="ed-order" type="number" min="0" max="999" /></label>
    </form>
  </div>
  <div id="tab-inventory" class="off">
    <button id="csv">Download as CSV</button>
    <table class="inv"><thead><tr><th>Part</th><th>Qty</th><th>Material</th></tr></thead><tbody id="inv"></tbody></table>
  </div>
</aside>`;

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

function startViewer(): Viewer {
  try {
    return new Viewer($<HTMLCanvasElement>('view'));
  } catch (err) {
    // No WebGL: say so in plain words instead of leaving an empty page.
    $('empty').innerHTML =
      '<b>This browser could not start 3D graphics.</b><span>Open the Studio in Chrome on a computer, and check that hardware acceleration is switched on in the browser settings.</span>';
    for (const id of ['open', 'lib', 'drop']) $(id).setAttribute('aria-disabled', 'true');
    document.body.classList.add('no3d');
    throw err;
  }
}
const viewer = startViewer();
const sketch = defaultSketch();
let model: StudioModel | null = null;
const selection = new Set<number>();
let lastFiles: File[] = [];
const undoStack: StudioPart[][] = [];
/** True when the model has changes that are not saved or downloaded yet. */
let unsaved = false;
const touch = (): void => void (unsaved = true);

// ───────────────────────── feedback ─────────────────────────

let toastTimer = 0;
function toast(text: string, tone: 'info' | 'warn' = 'info', hold = 4200): void {
  const el = $('toast');
  el.textContent = text;
  el.className = `toast show ${tone}`;
  clearTimeout(toastTimer);
  if (hold) toastTimer = window.setTimeout(() => (el.className = 'toast'), hold);
}

let working = false;
/** Run one long job at a time. A second request while one is running is ignored, not queued. */
async function busy<T>(label: string, work: () => Promise<T>): Promise<T | undefined> {
  if (working) return undefined;
  working = true;
  toast(label, 'info', 0);
  document.body.classList.add('busy');
  await new Promise((r) => setTimeout(r, 30));
  try {
    return await work();
  } catch (err) {
    console.error(err);
    toast(plainError(err), 'warn', 8000);
    return undefined;
  } finally {
    working = false;
    document.body.classList.remove('busy');
  }
}

/** An error as a sentence a person can act on. Raw library messages are kept short. */
function plainError(err: unknown): string {
  const msg = err instanceof Error ? err.message : '';
  if (err instanceof RangeError || /out of memory|allocation failed|Array buffer allocation/i.test(msg))
    return 'That model is too large for the browser to handle. Export a lighter version and try again.';
  if (err instanceof DOMException && err.name === 'NotAllowedError') return 'The browser refused access to that folder. Choose the library folder again when asked.';
  if (err instanceof DOMException && err.name === 'QuotaExceededError') return 'There is no room left on the disk for that file.';
  if (!msg) return 'Something went wrong.';
  return msg.length > 220 ? `${msg.slice(0, 220)}…` : msg;
}

/** A yes/no question in the page (no browser pop-up). Escape or Cancel answers no. */
function ask(question: string, yes: string): Promise<boolean> {
  const box = $<HTMLDialogElement>('ask');
  $('ask-text').textContent = question;
  $('ask-yes').textContent = yes;
  return new Promise((resolve) => {
    const done = (answer: boolean): void => {
      $('ask-yes').onclick = $('ask-no').onclick = box.oncancel = null;
      if (box.open) box.close();
      resolve(answer);
    };
    $('ask-yes').onclick = () => done(true);
    $('ask-no').onclick = () => done(false);
    box.oncancel = () => done(false);
    box.showModal();
    $('ask-no').focus();
  });
}

// Faults outside a button press (a failed download of a helper file, a bug) still reach the person.
window.addEventListener('error', (e) => {
  if (e.error) toast(plainError(e.error), 'warn', 8000);
});
window.addEventListener('unhandledrejection', (e) => toast(plainError(e.reason), 'warn', 8000));
window.addEventListener('beforeunload', (e) => {
  if (unsaved && model) e.preventDefault(); // the browser asks before throwing the work away
});
viewer.onContext = (alive) =>
  alive ? toast('The 3D view is back.') : toast('The browser paused the 3D view. It returns by itself in a moment; your model is safe.', 'warn', 0);

// ───────────────────────── model state ─────────────────────────

const selectedParts = (): StudioPart[] => (model ? model.parts.filter((p) => selection.has(p.uid)) : []);

function checkpoint(): void {
  if (!model) return;
  touch();
  undoStack.push(model.parts.map((p) => ({ ...p })));
  if (undoStack.length > 30) undoStack.shift();
  $<HTMLButtonElement>('undo').disabled = false;
}

function setModel(next: StudioModel): void {
  model = next;
  unsaved = false;
  selection.clear();
  undoStack.length = 0;
  $<HTMLButtonElement>('undo').disabled = true;
  $<HTMLInputElement>('model-name').value = next.name;
  $<HTMLInputElement>('model-name').disabled = false;
  $<HTMLSelectElement>('licence').value = LICENCES.includes(next.source.licence) ? next.source.licence : 'Unknown';
  $<HTMLInputElement>('author').value = next.source.author;
  $<HTMLInputElement>('origin').value = next.source.origin;
  for (const id of ['sec-model', 'sec-parts', 'sec-explode', 'right']) $(id).classList.remove('off');
  $('empty').classList.add('off');
  $<HTMLButtonElement>('save').disabled = false;
  $<HTMLButtonElement>('dl').disabled = false;
  $<HTMLInputElement>('explode').value = '0';
  viewer.setExplode(0);
  viewer.setParts(next.parts);
  refresh();
}

/** Parts changed shape or number. */
function partsChanged(refit = false): void {
  if (!model) return;
  for (const uid of [...selection]) if (!model.parts.some((p) => p.uid === uid)) selection.delete(uid);
  viewer.setParts(model.parts, refit);
  refresh();
}

function refresh(): void {
  if (!model) return;
  const tris = model.parts.reduce((n, p) => n + triangleCount(p.geometry), 0);
  const warn: string[] = [];
  if (tris > MAX_TRIANGLES) warn.push(`over the ${MAX_TRIANGLES / 1000}k triangle budget`);
  if (model.parts.length > MAX_PARTS) warn.push(`over the ${MAX_PARTS} part limit`);
  $('stats').innerHTML = `<b>${model.parts.length}</b> part${model.parts.length === 1 ? '' : 's'} · <b>${Math.round(tris / 100) / 10}k</b> triangles${
    warn.length ? `<em>${warn.join(', ')}</em>` : ''
  }`;
  $('notes').innerHTML = model.notes.map((n) => `<li>${esc(n)}</li>`).join('');
  const lic = model.source.licence;
  model.source.publishable = !PRIVATE.has(lic);
  $('publish').textContent = model.source.publishable
    ? lic.startsWith('CC BY')
      ? 'Can be published, with credit to the author.'
      : 'Can be published.'
    : 'Kept out of any public build.';
  viewer.setSelection(selection);
  renderList();
  renderEditor();
  renderInventory();
  const n = selection.size;
  $<HTMLButtonElement>('merge').disabled = n < 2;
  $<HTMLButtonElement>('remove').disabled = n < 1 || n >= model.parts.length;
  $<HTMLButtonElement>('identical').disabled = n !== 1;
  $<HTMLButtonElement>('split').textContent = n ? 'Split selected into pieces' : 'Split loose pieces';
}

function axisLabel(p: StudioPart): string {
  if (p.anchor) return 'stays';
  if (!p.axis) return 'auto';
  const hit = AXES.find((a) => a.v[0] === p.axis?.[0] && a.v[1] === p.axis?.[1] && a.v[2] === p.axis?.[2]);
  return hit ? hit.label : 'angled';
}

function renderList(): void {
  if (!model) return;
  const q = $<HTMLInputElement>('filter').value.trim().toLowerCase();
  const rows = model.parts
    .filter((p) => !q || p.name.toLowerCase().includes(q) || kindOf(p).includes(q))
    .map(
      (p) =>
        `<li data-uid="${p.uid}" role="option" aria-selected="${selection.has(p.uid)}" class="${selection.has(p.uid) ? 'on' : ''}"><span class="nm">${esc(p.name)}</span>${
          p.order ? `<span class="ord">${p.order}</span>` : ''
        }<span class="ax ${p.axisSource}">${axisLabel(p)}</span></li>`,
    );
  $('list').innerHTML = rows.join('') || '<li class="none">No parts match.</li>';
}

function renderEditor(): void {
  const parts = selectedParts();
  const ed = $('editor');
  ed.classList.toggle('off', !parts.length);
  if (!parts.length) return;
  const first = parts[0] as StudioPart;
  const same = <K extends keyof StudioPart>(k: K): boolean => parts.every((p) => p[k] === first[k]);
  $('ed-title').textContent = parts.length === 1 ? first.name : `${parts.length} parts selected`;
  const put = (id: string, k: 'name' | 'kind' | 'material' | 'does' | 'connects'): void => {
    const el = $<HTMLInputElement>(id);
    if (document.activeElement === el) return;
    el.value = same(k) ? first[k] : '';
    el.placeholder = same(k) ? el.dataset.ph ?? el.placeholder : 'Several values';
  };
  put('ed-name', 'name');
  put('ed-kind', 'kind');
  put('ed-material', 'material');
  put('ed-does', 'does');
  put('ed-connects', 'connects');
  if (!first.kind && parts.length === 1) $<HTMLInputElement>('ed-kind').placeholder = kindOf(first);
  $<HTMLInputElement>('ed-anchor').checked = parts.every((p) => p.anchor);
  if (document.activeElement !== $('ed-order')) $<HTMLInputElement>('ed-order').value = same('order') && first.order ? String(first.order) : '';
  const label = same('axis') || parts.every((p) => axisLabel(p) === axisLabel(first)) ? axisLabel(first) : '';
  ed.querySelectorAll<HTMLButtonElement>('[data-axis]').forEach((b) => {
    const key = b.dataset.axis as string;
    b.classList.toggle('on', key === 'auto' ? label === 'auto' : AXES[Number(key)]?.label === label);
  });
  $('ed-axis').textContent =
    parts.length === 1 && first.axis && label === 'angled'
      ? `Angled direction (${first.axis.map((v) => v.toFixed(2)).join(', ')}) suggested by the solver.`
      : first.axisSource === 'solver' && parts.length === 1
        ? 'Suggested by the solver. Pick another direction if it looks wrong.'
        : '';
}

function renderInventory(): void {
  if (!model) return;
  $('inv').innerHTML = inventory(model.parts)
    .map((r) => `<tr><td>${esc(r.name)}</td><td>${r.quantity}</td><td>${esc(r.material)}</td></tr>`)
    .join('');
}

// ───────────────────────── import ─────────────────────────

async function open(files: File[]): Promise<void> {
  if (!files.length) return;
  lastFiles = files;
  const next = await busy('Reading the file…', () =>
    importFiles(files, { sketch, dracoPath: `${import.meta.env.BASE_URL}studio/draco/` }),
  );
  if (!next) return;
  showShelf(false);
  setModel(next);
  toast(`Loaded ${next.parts.length} part${next.parts.length === 1 ? '' : 's'}.`);
}

// ───────────────────────── library shelf ─────────────────────────

const LIBRARY = `${import.meta.env.BASE_URL}library/`;

/** Read the library index and draw a card for each model. Returns how many there are. */
async function loadShelf(): Promise<number> {
  let index: LibraryIndex;
  try {
    const res = await fetch(`${LIBRARY}index.json`, { cache: 'no-cache' });
    if (!res.ok) return 0;
    index = sanitiseIndex(await res.json());
  } catch {
    return 0;
  }
  const models = index.models;
  $('shelf-count').textContent = `${models.length} model${models.length === 1 ? '' : 's'}`;
  $('shelf-grid').innerHTML = models
    .map(
      (m) =>
        `<button class="card" data-id="${esc(m.id)}">${m.thumb ? `<img src="${LIBRARY}${esc(m.thumb)}" alt="" loading="lazy" decoding="async" />` : '<span class="nothumb"></span>'}<b>${esc(m.name)}</b><small>${m.parts} parts · ${esc(
          m.licence,
        )}${m.publishable ? '' : ' · private'}</small></button>`,
    )
    .join('');
  return models.length;
}

/**
 * A library model as .glb bytes. The hosted copy cannot serve .glb files, so there each model
 * is stored as model.gltf.json (the same data with its buffer in base64) and repacked here.
 */
async function fetchModel(id: string): Promise<Blob> {
  const fail = new Error('Could not load that model from the library.');
  if (!hosted) {
    const res = await fetch(`${LIBRARY}${id}/model.glb`);
    if (res.ok) return res.blob();
  }
  const res = await fetch(`${LIBRARY}${id}/model.gltf.json`);
  if (!res.ok) throw fail;
  const gltf = (await res.json()) as { buffers?: { uri?: string; byteLength: number }[] };
  const uri = gltf.buffers?.[0]?.uri ?? '';
  const raw = atob(uri.slice(uri.indexOf(',') + 1));
  const bin = new Uint8Array(Math.ceil(raw.length / 4) * 4);
  for (let i = 0; i < raw.length; i++) bin[i] = raw.charCodeAt(i);
  if (gltf.buffers?.[0]) delete gltf.buffers[0].uri;
  let text = JSON.stringify(gltf);
  text += ' '.repeat((4 - (new TextEncoder().encode(text).length % 4)) % 4);
  const json = new TextEncoder().encode(text);
  const head = new DataView(new ArrayBuffer(12));
  head.setUint32(0, 0x46546c67, true);
  head.setUint32(4, 2, true);
  head.setUint32(8, 12 + 8 + json.length + 8 + bin.length, true);
  const chunk = (length: number, type: number): ArrayBuffer => {
    const v = new DataView(new ArrayBuffer(8));
    v.setUint32(0, length, true);
    v.setUint32(4, type, true);
    return v.buffer;
  };
  return new Blob([head.buffer, chunk(json.length, 0x4e4f534a), json, chunk(bin.length, 0x004e4942), bin]);
}

function showShelf(on: boolean): void {
  $('shelf').classList.toggle('off', !on);
  $('lib').classList.toggle('on', on);
}

$('lib').addEventListener('click', () => {
  const opening = $('shelf').classList.contains('off');
  if (!opening) return showShelf(false);
  void loadShelf().then((n) => {
    if (n) showShelf(true);
    else toast('The library is empty. Import a model and use Save to library.', 'warn');
  });
});
$('shelf-close').addEventListener('click', () => showShelf(false));
$('shelf-grid').addEventListener('click', (e) => {
  const card = (e.target as HTMLElement).closest<HTMLElement>('.card');
  const id = card?.dataset.id;
  if (!id) return;
  showShelf(false);
  void fetchModel(id)
    .then((b) => open([new File([b], `${id}.glb`)]))
    .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Could not load that model.', 'warn'));
});

$('open').addEventListener('click', () => $('file').click());
$('drop').addEventListener('click', () => $('file').click());
$<HTMLInputElement>('file').addEventListener('change', (e) => {
  const input = e.target as HTMLInputElement;
  void open([...(input.files ?? [])]);
  input.value = '';
});
// dragenter and dragleave fire for every element the pointer crosses, so count them.
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  dragDepth++;
  $('drop').classList.add('hot');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $('drop').classList.remove('hot');
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  $('drop').classList.remove('hot');
  void open([...(e.dataTransfer?.files ?? [])]);
});

const reSketch = (): void => {
  const is2D = lastFiles.some((f) => /\.(svg|png|jpe?g|webp)$/i.test(f.name));
  if (is2D) void open(lastFiles);
};
$<HTMLInputElement>('sk-thick').addEventListener('input', (e) => {
  sketch.thickness = Number((e.target as HTMLInputElement).value) / 100;
  $('sk-thick-out').textContent = `${Math.round(sketch.thickness * 100)}%`;
});
$<HTMLInputElement>('sk-thick').addEventListener('change', reSketch);
$<HTMLInputElement>('sk-stack').addEventListener('change', (e) => {
  sketch.stack = (e.target as HTMLInputElement).checked;
  reSketch();
});
$<HTMLInputElement>('sk-invert').addEventListener('change', (e) => {
  sketch.invert = (e.target as HTMLInputElement).checked;
  reSketch();
});

// ───────────────────────── model fields ─────────────────────────

$<HTMLInputElement>('model-name').addEventListener('input', (e) => {
  if (!model) return;
  model.name = (e.target as HTMLInputElement).value;
  model.id = slug(model.name) || 'model';
  touch();
});
$<HTMLSelectElement>('licence').addEventListener('change', (e) => {
  if (!model) return;
  model.source.licence = (e.target as HTMLSelectElement).value;
  touch();
  refresh();
});
$<HTMLInputElement>('author').addEventListener('input', (e) => {
  if (!model) return;
  touch();
  model.source.author = (e.target as HTMLInputElement).value;
  model.source.credit = model.source.author ? `${model.name} by ${model.source.author}` : '';
});
$<HTMLInputElement>('origin').addEventListener('input', (e) => {
  if (!model) return;
  model.source.origin = (e.target as HTMLInputElement).value;
  touch();
});

document.querySelectorAll<HTMLButtonElement>('[data-turn]').forEach((b) =>
  b.addEventListener('click', () => {
    if (!model) return;
    const axis = b.dataset.turn as 'x' | 'y' | 'z';
    const m = new THREE.Matrix4();
    if (axis === 'x') m.makeRotationX(Math.PI / 2);
    else if (axis === 'y') m.makeRotationY(Math.PI / 2);
    else m.makeRotationZ(Math.PI / 2);
    const v = new THREE.Vector3();
    for (const p of model.parts) {
      p.geometry.applyMatrix4(m);
      p.geometry.computeBoundingBox();
      if (p.axis) {
        v.set(...p.axis).applyMatrix4(m);
        p.axis = [Math.round(v.x * 1000) / 1000, Math.round(v.y * 1000) / 1000, Math.round(v.z * 1000) / 1000];
      }
    }
    undoStack.length = 0;
    $<HTMLButtonElement>('undo').disabled = true;
    viewer.forget(model.parts);
    touch();
    partsChanged(true);
  }),
);

// ───────────────────────── selection ─────────────────────────

function pick(uid: number | null, additive: boolean): void {
  if (uid === null) {
    if (!additive) selection.clear();
  } else if (additive) {
    if (selection.has(uid)) selection.delete(uid);
    else selection.add(uid);
  } else {
    selection.clear();
    selection.add(uid);
  }
  refresh();
  if (uid !== null) $('list').querySelector(`[data-uid="${uid}"]`)?.scrollIntoView({ block: 'nearest' });
}
viewer.onPick = pick;

let anchorRow = -1;
$('list').addEventListener('click', (e) => {
  const li = (e.target as HTMLElement).closest<HTMLElement>('li[data-uid]');
  if (!li || !model) return;
  const uid = Number(li.dataset.uid);
  const rows = [...$('list').querySelectorAll<HTMLElement>('li[data-uid]')].map((el) => Number(el.dataset.uid));
  const at = rows.indexOf(uid);
  if (e.shiftKey && anchorRow >= 0) {
    const [a, b] = at < anchorRow ? [at, anchorRow] : [anchorRow, at];
    for (const id of rows.slice(a, b + 1)) selection.add(id);
    refresh();
  } else {
    anchorRow = at;
    pick(uid, e.metaKey || e.ctrlKey);
  }
});
$<HTMLInputElement>('filter').addEventListener('input', renderList);
// The parts list works from the keyboard too: arrows move, Shift extends, Home and End jump.
$('list').addEventListener('keydown', (e) => {
  if (!model || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const rows = [...$('list').querySelectorAll<HTMLElement>('li[data-uid]')].map((el) => Number(el.dataset.uid));
  if (!rows.length) return;
  e.preventDefault();
  const last = rows.length - 1;
  const from = anchorRow >= 0 && anchorRow <= last ? anchorRow : e.key === 'ArrowUp' ? rows.length : -1;
  const to = e.key === 'Home' ? 0 : e.key === 'End' ? last : Math.min(last, Math.max(0, from + (e.key === 'ArrowDown' ? 1 : -1)));
  anchorRow = to;
  pick(rows[to] as number, e.shiftKey);
});

const signature = (p: StudioPart): string => {
  p.geometry.computeBoundingBox();
  const s = (p.geometry.boundingBox as THREE.Box3).getSize(new THREE.Vector3());
  const dims = [s.x, s.y, s.z].sort((a, b) => a - b).map((d) => d.toPrecision(3));
  return `${triangleCount(p.geometry)}|${dims.join('|')}`;
};
$('identical').addEventListener('click', () => {
  const first = selectedParts()[0];
  if (!model || !first) return;
  const sig = signature(first);
  for (const p of model.parts) if (signature(p) === sig) selection.add(p.uid);
  refresh();
  toast(`${selection.size} identical part${selection.size === 1 ? '' : 's'} selected. A name you type now is numbered across them.`);
});

// ───────────────────────── part editor ─────────────────────────

function editText(id: string, key: 'name' | 'kind' | 'material' | 'does' | 'connects'): void {
  $(id).addEventListener('input', (e) => {
    const value = (e.target as HTMLInputElement).value;
    const parts = selectedParts();
    if (parts.length) touch();
    parts.forEach((p, i) => {
      // One name across several parts is numbered: "Head bolt 1", "Head bolt 2", …
      p[key] = key === 'name' && parts.length > 1 && value.trim() ? `${value.trim()} ${i + 1}` : value;
    });
    renderList();
    renderInventory();
    if (parts.length === 1 && key === 'name') $('ed-title').textContent = value;
  });
}
editText('ed-name', 'name');
editText('ed-kind', 'kind');
editText('ed-material', 'material');
editText('ed-does', 'does');
editText('ed-connects', 'connects');

$('editor').addEventListener('submit', (e) => e.preventDefault());
$('editor').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-axis]');
  if (!b) return;
  const key = b.dataset.axis as string;
  for (const p of selectedParts()) {
    if (key === 'auto') {
      p.axis = null;
      p.axisSource = 'radial';
    } else {
      p.axis = [...(AXES[Number(key)] as (typeof AXES)[number]).v];
      p.axisSource = 'manual';
    }
  }
  touch();
  viewer.relayout();
  refresh();
  nudgeExplode();
});
$<HTMLInputElement>('ed-anchor').addEventListener('change', (e) => {
  const on = (e.target as HTMLInputElement).checked;
  for (const p of selectedParts()) p.anchor = on;
  touch();
  viewer.relayout();
  refresh();
});
$<HTMLInputElement>('ed-order').addEventListener('input', (e) => {
  const n = Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0));
  for (const p of selectedParts()) p.order = n;
  touch();
  renderList();
});

/** Show the effect of a direction change even when the slider is at zero. */
function nudgeExplode(): void {
  const slider = $<HTMLInputElement>('explode');
  if (Number(slider.value) < 35) {
    slider.value = '70';
    viewer.setExplode(0.7);
  }
}

// ───────────────────────── part tools ─────────────────────────

$('split').addEventListener('click', () => {
  if (!model) return;
  const m = model;
  void busy('Looking for separate pieces…', async () => {
    const targets = selection.size ? selectedParts() : m.parts;
    checkpoint();
    let made = 0;
    const next: StudioPart[] = [];
    for (const p of m.parts) {
      if (!targets.includes(p)) {
        next.push(p);
        continue;
      }
      const room = Math.max(1, MAX_PARTS - (m.parts.length - 1) - made);
      const pieces = absorbSmall(splitLoose(p.geometry), 0.02, room);
      if (pieces.length < 2) {
        next.push(p);
        continue;
      }
      made += pieces.length - 1;
      pieces.forEach((g, i) => {
        const base = targets.length === 1 && m.parts.length === 1 ? 'Piece' : p.name;
        next.push(makePart(g, `${base} ${i + 1}`, { color: p.color, group: p.group || (m.parts.length > 1 ? p.name : '') }));
      });
    }
    if (!made) {
      undoStack.pop();
      toast('No separate pieces found: this mesh is one connected surface. It cannot be split automatically.', 'warn', 7000);
      return;
    }
    m.parts = next;
    selection.clear();
    partsChanged(false);
    toast(`Split into ${m.parts.length} parts. Tiny fragments were folded into their neighbours.`);
  });
});

$('merge').addEventListener('click', () => {
  if (!model) return;
  const parts = selectedParts();
  if (parts.length < 2) return;
  checkpoint();
  const first = parts[0] as StudioPart;
  const merged = makePart(mergeGeometry(parts.map((p) => p.geometry)), first.name.replace(/\s+\d+$/, ''), {
    kind: first.kind,
    material: first.material,
    does: first.does,
    connects: first.connects,
    color: first.color,
    group: first.group,
  });
  const at = model.parts.indexOf(first);
  model.parts = model.parts.filter((p) => !parts.includes(p));
  model.parts.splice(Math.min(at, model.parts.length), 0, merged);
  selection.clear();
  selection.add(merged.uid);
  partsChanged(false);
});

$('remove').addEventListener('click', () => {
  if (!model) return;
  const parts = selectedParts();
  if (!parts.length || parts.length >= model.parts.length) return;
  checkpoint();
  model.parts = model.parts.filter((p) => !parts.includes(p));
  selection.clear();
  partsChanged(false);
  toast(`Deleted ${parts.length} part${parts.length === 1 ? '' : 's'}. Undo brings them back.`);
});

function undo(): void {
  const prev = undoStack.pop();
  if (!model || !prev) return;
  model.parts = prev;
  $<HTMLButtonElement>('undo').disabled = !undoStack.length;
  partsChanged(false);
}
$('undo').addEventListener('click', undo);

// ───────────────────────── explode ─────────────────────────

$<HTMLInputElement>('explode').addEventListener('input', (e) => viewer.setExplode(Number((e.target as HTMLInputElement).value) / 100));

$('solve').addEventListener('click', () => {
  if (!model) return;
  const m = model;
  if (m.parts.length < 2) {
    toast('There is only one part. Split the model first.', 'warn');
    return;
  }
  void busy('Working out how the parts come apart…', async () => {
    checkpoint();
    const result = await solveExplode(m.parts, (done, total) => toast(`Working out how the parts come apart… ${done}/${total}`, 'info', 0));
    viewer.relayout();
    viewer.fit();
    refresh();
    nudgeExplode();
    const stuck = result.interlocked ? ` ${result.interlocked} part${result.interlocked === 1 ? ' is' : 's are'} boxed in, so check ${result.interlocked === 1 ? 'it' : 'them'}.` : '';
    toast(`Directions suggested. "${result.anchor?.name ?? ''}" stays put.${stuck}`, 'info', 7000);
  });
});

$('radial').addEventListener('click', () => {
  if (!model) return;
  checkpoint();
  for (const p of model.parts) {
    p.axis = null;
    p.axisSource = 'radial';
    p.order = 0;
    p.anchor = false;
  }
  viewer.relayout();
  refresh();
});

// ───────────────────────── tabs, inventory, save ─────────────────────────

document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) =>
  b.addEventListener('click', () => {
    document.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
    $('tab-parts').classList.toggle('off', b.dataset.tab !== 'parts');
    $('tab-inventory').classList.toggle('off', b.dataset.tab !== 'inventory');
  }),
);

$('csv').addEventListener('click', () => {
  if (!model) return;
  const csv = inventoryCSV(inventory(model.parts));
  if (!hosted) return download(csv, `${model.id}-inventory.csv`, 'text/csv');
  void hostSave(`${model.id}-inventory.csv`, csv).then((r) => r === 'unavailable' && toast('Saving files is not available in this view. Open the page on claude.ai in a browser.', 'warn', 8000));
});

$('dl').addEventListener('click', () => {
  if (!model) return;
  const packed = packModel(model);
  download(packed.glb, `${model.id}.glb`, 'model/gltf-binary');
  unsaved = false;
  toast('Downloaded. Drop this file onto Holo Lab, or back onto the Studio to keep editing.');
});

$('save').addEventListener('click', () => {
  if (!model) return;
  const m = model;
  if (!m.name.trim()) {
    toast('Give the model a name first.', 'warn');
    return;
  }
  void busy('Saving…', async () => {
    const packed = packModel(m);
    if (hosted) {
      // One .zip holding the same three files the library keeps for a model.
      $<HTMLInputElement>('explode').value = '0';
      viewer.setExplode(0);
      const thumb = await viewer.snapshot();
      const files = [
        { path: `${m.id}/model.glb`, data: packed.glb },
        { path: `${m.id}/model.json`, data: new TextEncoder().encode(`${JSON.stringify(packed.manifest, null, 2)}\n`) },
      ];
      if (thumb) files.push({ path: `${m.id}/thumb.jpg`, data: new Uint8Array(await thumb.arrayBuffer()) });
      const result = await hostSave(`${m.id}.zip`, zip(files));
      if (result === 'saved') unsaved = false;
      if (result === 'saved') toast(`Downloaded ${m.id}.zip. Unzip it and drop model.glb onto Holo Lab, or back here to keep editing.`, 'info', 9000);
      else if (result === 'declined') toast('Nothing was saved.', 'info');
      else toast('Saving files is not available in this view. Open the page on claude.ai in a browser.', 'warn', 8000);
      return;
    }
    if (!canPickFolder()) {
      download(packed.glb, `${m.id}.glb`, 'model/gltf-binary');
      download(`${JSON.stringify(packed.manifest, null, 2)}\n`, `${m.id}.json`, 'application/json');
      unsaved = false;
      toast('This browser cannot write to a folder, so the files were downloaded. Use Chrome to save straight into the library.', 'warn', 9000);
      return;
    }
    $<HTMLInputElement>('explode').value = '0';
    viewer.setExplode(0);
    await new Promise((r) => setTimeout(r, 450));
    const thumb = await viewer.snapshot();
    let dir: FileSystemDirectoryHandle;
    try {
      dir = await libraryFolder();
    } catch {
      toast('Saving was cancelled. Choose the "library" folder inside Hololab/public when asked.', 'warn', 7000);
      return;
    }
    // Saving under a name the library already uses would silently replace that model.
    if (m.savedId !== m.id && (await libraryHas(dir, m.id))) {
      const replace = await ask(`The library already has a model saved as "${m.id}". Replace it with this one?`, 'Replace it');
      if (!replace) {
        toast('Nothing was saved. Change the model name to keep both.', 'info', 7000);
        return;
      }
    }
    await saveToLibrary(dir, packed, thumb);
    m.savedId = m.id;
    unsaved = false;
    void loadShelf();
    toast(`Saved "${m.name}" to the library (${packed.manifest.parts.length} parts). Reload Holo Lab to see it on the Models shelf.`, 'info', 9000);
  });
});

window.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName);
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing) {
    e.preventDefault();
    undo();
  } else if (e.key === 'Escape') {
    showShelf(false);
    selection.clear();
    refresh();
  } else if (e.key.toLowerCase() === 'e' && !typing) {
    const slider = $<HTMLInputElement>('explode');
    const next = Number(slider.value) > 50 ? 0 : 100;
    slider.value = String(next);
    viewer.setExplode(next / 100);
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a' && !typing && model) {
    e.preventDefault();
    for (const p of model.parts) selection.add(p.uid);
    refresh();
  }
});

// For tests and for loading a model by URL: studio.html?open=library/v-twin/model.glb
(window as unknown as { studio: object }).studio = {
  open,
  get model() {
    return model;
  },
  viewer,
  select: (uids: number[]) => {
    selection.clear();
    for (const u of uids) selection.add(u);
    refresh();
  },
};
/**
 * ?open= may only name a file on this same site (library/x/model.glb). A link must never make the
 * Studio fetch a file from another website: that would tell that site who opened the link.
 */
function sameSiteFile(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, location.href);
    return url.origin === location.origin && (url.protocol === 'http:' || url.protocol === 'https:') ? url.href : null;
  } catch {
    return null;
  }
}
const askedToOpen = new URLSearchParams(location.search).get('open');
const openParam = sameSiteFile(askedToOpen);
if (askedToOpen && !openParam) toast('That link points to a file on another website, so it was not opened.', 'warn');
// With nothing to open, start on the library shelf so there is something to pick straight away.
if (!openParam) void loadShelf().then((n) => n && !model && showShelf(true));
if (openParam) {
  void fetch(openParam)
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('Could not load that model.'))))
    .then((b) => {
      const name = decodeURIComponent(new URL(openParam).pathname.split('/').pop() || 'model.glb');
      return open([new File([b], name)]);
    })
    .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Could not load that model.', 'warn'));
}
