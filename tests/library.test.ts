// The model library, the Studio's pure building blocks, and the safety checks on every kind
// of file or message the app accepts from outside.
import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stripPrivateModels } from '../scripts/publicLibrary';
import { matchModel, parseVoice } from '../src/core/voice';
import { MAX_WORKSPACE_BYTES, parseWorkspace } from '../src/core/workspace';
import { newSideMemory, stabiliseSides, type MonoHandResult } from '../src/input/webcam';
import { ensureModel, getModel, knowsModel, listLazyModels, listModels, registerLazyModel, resetRegistry } from '../src/models';
import { libraryModelId, loadLibrary, modelFromGLB } from '../src/models/library';
import type { ModelDef } from '../src/models/types';
import { writeGLB, type GlbPart } from '../src/studio/glb';
import { explodeLayout } from '../src/studio/layout';
import { cleanAxis, MANIFEST_FORMAT, sanitiseIndex, sanitiseManifest, type LibraryManifest } from '../src/studio/manifest';
import { mergeGeometry, splitLoose } from '../src/studio/split';

const box = (x: number, size = 0.1): THREE.BufferGeometry => new THREE.BoxGeometry(size, size, size).translate(x, 0, 0);
const part = (key: string, geometry: THREE.BufferGeometry): GlbPart => ({ key, label: key, geometry, color: null });
const toBuffer = (bytes: Uint8Array): ArrayBuffer => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
const manifest = (parts: LibraryManifest['parts']): LibraryManifest => ({
  format: MANIFEST_FORMAT,
  id: 'test-model',
  name: 'Test model',
  source: { origin: 'test', author: '', licence: 'Self-made', credit: '', publishable: true },
  parts,
});
const gltfJson = (bytes: Uint8Array): { accessors: { componentType: number }[] } => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + view.getUint32(12, true))));
};

describe('library manifest checks', () => {
  it('rejects things that are not manifests', () => {
    for (const x of [null, undefined, 7, 'x', [], {}, { format: 'other/1', parts: [] }]) expect(sanitiseManifest(x)).toBeNull();
  });

  it('keeps good values and drops damaged ones', () => {
    const clean = sanitiseManifest({
      format: MANIFEST_FORMAT,
      id: 'My Model!!',
      name: 'My model',
      source: { licence: 'CC0', publishable: 'yes' },
      parts: [
        { mesh: 'p001', id: 'a', name: 'A', kind: 'a', axis: [0, 2, 0], order: 2, anchor: true },
        { mesh: 'p001', id: 'dup', name: 'Duplicate mesh', kind: 'x' },
        { mesh: 'p002', id: 'b', name: 'B', kind: 'b', axis: [NaN, 0, 0], order: 'first' },
        { mesh: 'p003', id: 'c', name: 'C', kind: 'c', axis: [0, 0, 0] },
        null,
        'nonsense',
      ],
    });
    expect(clean).not.toBeNull();
    expect(clean!.id).toMatch(/^[a-z0-9][a-z0-9-]*$/);
    expect(clean!.source.publishable).toBe(false); // only a real `true` counts
    expect(clean!.parts.map((p) => p.mesh)).toEqual(['p001', 'p002', 'p003']);
    expect(clean!.parts[0]!.axis).toEqual([0, 1, 0]);
    expect(clean!.parts[1]!.axis).toBeUndefined();
    expect(clean!.parts[2]!.axis).toBeUndefined();
    for (const p of clean!.parts) for (const v of p.axis ?? []) expect(Number.isFinite(v)).toBe(true);
  });

  it('cleanAxis returns unit vectors or nothing', () => {
    expect(cleanAxis([3, 0, 4])).toEqual([0.6, 0, 0.8]);
    for (const bad of [[0, 0, 0], [1, 2], [1, 2, '3'], [Infinity, 0, 0], 'up', null]) expect(cleanAxis(bad)).toBeUndefined();
  });

  it('the library index cannot point outside its own folders', () => {
    const index = sanitiseIndex({
      models: [
        { id: 'good-one', name: 'Good', parts: 3, triangles: 100, licence: 'CC0', publishable: true, thumb: 'good-one/thumb.jpg', updated: '2026-11-14' },
        { id: '../../etc', name: 'Escape', parts: 1, triangles: 1 },
        { id: 'UPPER', name: 'Bad id', parts: 1, triangles: 1 },
        { id: 'thumb-trick', name: 'Thumb', parts: 1, triangles: 1, thumb: 'https://example.com/x.jpg' },
        null,
      ],
    });
    expect(index.models.map((m) => m.id)).toEqual(['good-one', 'thumb-trick']);
    expect(index.models[1]!.thumb).toBeUndefined();
    expect(index.models[1]!.publishable).toBe(false);
    expect(sanitiseIndex('garbage').models).toEqual([]);
  });
});

describe('model files (.glb)', () => {
  it('a written model reads back with its names, directions and order', async () => {
    const sheet = manifest([
      { mesh: 'p001', id: 'base', name: 'Base plate', kind: 'base', anchor: true, order: 3 },
      { mesh: 'p002', id: 'lid', name: 'Lid', kind: 'lid', axis: [0, 1, 0], order: 1, does: 'Covers the box.' },
      { mesh: 'p003', id: 'bolt', name: 'Bolt', kind: 'bolt', axis: [1, 0, 0], order: 2 },
    ]);
    const bytes = writeGLB([part('p001', box(0)), part('p002', box(0.2)), part('p003', box(0.4))], 'Test', { hololab: sheet });
    const model = await modelFromGLB(toBuffer(bytes), 'fallback');
    expect(model.described).toBe(true);
    expect(model.def.id).toBe('lib:test-model');
    expect(model.def.name).toBe('Test model');
    expect(model.def.parts.map((p) => p.id)).toEqual(['lid', 'bolt', 'base']); // removal order
    expect(model.def.parts[0]!.axis).toEqual([0, 1, 0]);
    expect(model.def.parts[0]!.info.does).toBe('Covers the box.');
    expect(model.def.parts[2]!.anchor).toBe(true);
    expect(model.triangles).toBe(36);
    // Normalised to the lab's size: the longest side is 0.4 m and the model is centred.
    const xs = model.def.parts.map((p) => p.position[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.32, 5);
    expect(xs[0]! + xs[1]! + xs[2]!).toBeCloseTo(0, 5);
  });

  it('a plain model with no description still loads, one part per mesh', async () => {
    const bytes = writeGLB([part('Left_wheel', box(0)), part('Right_wheel', box(0.3))], 'Plain');
    const model = await modelFromGLB(toBuffer(bytes), 'cart');
    expect(model.described).toBe(false);
    expect(model.def.id).toBe('import:cart');
    expect(model.def.parts.map((p) => p.name)).toEqual(['Left wheel', 'Right wheel']);
  });

  it('small parts use 16-bit indices and large ones 32-bit', async () => {
    const small = writeGLB([part('p001', box(0))], 'Small');
    expect(gltfJson(small).accessors.some((a) => a.componentType === 5123)).toBe(true);
    expect(gltfJson(small).accessors.some((a) => a.componentType === 5125)).toBe(false);
    const big = new THREE.SphereGeometry(0.1, 300, 300); // about 90,000 vertices
    const large = writeGLB([part('p001', big)], 'Large');
    expect(gltfJson(large).accessors.some((a) => a.componentType === 5125)).toBe(true);
    const back = await modelFromGLB(toBuffer(large), 'sphere');
    expect(back.triangles).toBe(big.index!.count / 3);
  });

  it('damaged files give a plain message instead of a broken scene', async () => {
    await expect(modelFromGLB(new ArrayBuffer(64), 'junk')).rejects.toThrow(/could not be read/);
    const bytes = writeGLB([part('p001', box(0))], 'Cut');
    await expect(modelFromGLB(toBuffer(bytes.subarray(0, bytes.length >> 1)), 'cut')).rejects.toThrow();
    // Geometry full of NaN is left out rather than poisoning the whole model.
    const nan = box(0);
    (nan.getAttribute('position').array as Float32Array).fill(NaN);
    const mixed = writeGLB([part('good', box(0)), part('bad', nan)], 'Mixed');
    const model = await modelFromGLB(toBuffer(mixed), 'mixed');
    expect(model.def.parts).toHaveLength(1);
    expect(model.skipped).toBe(1);
  });
});

describe('models loaded on demand', () => {
  afterEach(() => {
    resetRegistry();
    vi.unstubAllGlobals();
  });
  const def = (id: string): ModelDef => ({ id, name: id, parts: [], spares: [], sockets: [] });

  it('a listed model is fetched once, however many times it is asked for', async () => {
    let loads = 0;
    registerLazyModel({ id: 'lib:x', name: 'X', parts: 1, triangles: 12, load: async () => (loads++, def('whatever')) });
    expect(knowsModel('lib:x')).toBe(true);
    expect(getModel('lib:x')).toBeUndefined();
    expect(listLazyModels()).toHaveLength(1);
    const [a, b] = await Promise.all([ensureModel('lib:x'), ensureModel('lib:x')]);
    expect(loads).toBe(1);
    expect(a).toBe(b);
    expect(a!.id).toBe('lib:x'); // registered under the id it was listed with
    expect(listLazyModels()).toHaveLength(0);
    expect(listModels().some((m) => m.id === 'lib:x')).toBe(true);
    await ensureModel('lib:x');
    expect(loads).toBe(1);
  });

  it('a failed download can be tried again', async () => {
    let attempt = 0;
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    registerLazyModel({
      id: 'lib:flaky',
      name: 'Flaky',
      parts: 1,
      triangles: 12,
      load: async () => {
        if (attempt++ === 0) throw new Error('offline');
        return def('lib:flaky');
      },
    });
    expect(await ensureModel('lib:flaky')).toBeUndefined();
    expect(knowsModel('lib:flaky')).toBe(true);
    expect((await ensureModel('lib:flaky'))?.id).toBe('lib:flaky');
    expect(await ensureModel('nope')).toBeUndefined();
    quiet.mockRestore();
  });

  it('reading the library downloads only the index', async () => {
    const asked: string[] = [];
    const index = { format: 'hololab-library/1', models: [{ id: 'gear', name: 'Gear', parts: 4, triangles: 900, licence: 'CC0', publishable: true, updated: '2026-11-14' }] };
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return new Response(JSON.stringify(index), { headers: { 'content-type': 'application/json' } });
    });
    expect(await loadLibrary('/library/')).toBe(1);
    expect(asked).toEqual(['/library/index.json']);
    expect(knowsModel(libraryModelId('gear'))).toBe(true);
  });

  it('a missing or broken library is not an error', async () => {
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }));
    expect(await loadLibrary('/library/')).toBe(0);
    vi.stubGlobal('fetch', async () => {
      throw new Error('offline');
    });
    expect(await loadLibrary('/library/')).toBe(0);
    vi.stubGlobal('fetch', async () => new Response('{broken', { headers: { 'content-type': 'application/json' } }));
    expect(await loadLibrary('/library/')).toBe(0);
  });
});

describe('saved workspaces', () => {
  it('refuses files that are not workspaces', () => {
    for (const x of [null, 3, 'x', [], {}, { app: 'other' }]) expect(() => parseWorkspace(x)).toThrow(/Not a Holo Lab workspace/);
    expect(() => parseWorkspace({ app: 'hololab', version: 2 })).toThrow(/newer/);
    expect(MAX_WORKSPACE_BYTES).toBeGreaterThan(1e6);
  });

  it('keeps a good workspace exactly', () => {
    const file = {
      app: 'hololab',
      version: 1,
      mode: 'inspect',
      view: { quat: [0, 0, 0, 1], zoom: 1.5 },
      assembly: { model: 'engine', explode: 0.4, running: true, parts: [{ uid: 'p1', def: 'piston', spare: false, state: 'free', slot: null, pos: [0.1, 0.2, 0.3], quat: [0, 0, 0, 1] }] },
      strokes: [{ points: [[0, 0, 0], [0.1, 0, 0]], color: 0x3fe0ff, radius: 0.004 }],
    };
    expect(parseWorkspace(JSON.parse(JSON.stringify(file)))).toEqual(file);
  });

  it('repairs a damaged one so nothing unusable reaches the scene', () => {
    const w = parseWorkspace({
      app: 'hololab',
      mode: 'fly',
      view: { quat: [0, 0, 0, 0], zoom: -3 },
      assembly: { model: 'engine', explode: 7, running: 'yes', parts: [{ uid: 'ok', def: 'd', state: 'attached', slot: 's', pos: [0, 0, 0], quat: [0, 0, 0, 2] }, { uid: 'bad', def: 'd', state: 'flying', pos: [0, 0, 0], quat: [0, 0, 0, 1] }, { uid: 1 }, null] },
      strokes: [{ points: [[0, 0, 0], [NaN, 0, 0], 'x'], color: 'red', radius: 99 }, { points: 'none' }, 4],
    });
    expect(w.mode).toBe('explode');
    expect(w.view).toEqual({ quat: [0, 0, 0, 1], zoom: 0.25 });
    expect(w.assembly!.explode).toBe(1);
    expect(w.assembly!.running).toBe(false);
    expect(w.assembly!.parts.map((p) => p.uid)).toEqual(['ok']);
    expect(w.assembly!.parts[0]!.quat).toEqual([0, 0, 0, 1]); // normalised
    expect(w.strokes).toEqual([{ points: [[0, 0, 0]], color: 0xffffff, radius: 0.05 }]);
    expect(parseWorkspace({ app: 'hololab' })).toMatchObject({ assembly: null, strokes: [] });
  });
});

describe('asking for a model by voice', () => {
  const models = [
    { id: 'engine', name: 'Engine' },
    { id: 'lib:ball-bearing', name: 'Ball bearing' },
    { id: 'lib:camera-lens', name: 'Camera lens (50 mm prime)' },
    { id: 'lib:dc-motor', name: 'DC motor' },
    { id: 'lib:stepper-motor', name: 'Stepper motor' },
  ];

  it('finds library models by their spoken name', () => {
    expect(parseVoice('load the ball bearing', models)).toEqual({ name: 'load', arg: 'lib:ball-bearing' });
    expect(parseVoice('please open camera lens', models)).toEqual({ name: 'load', arg: 'lib:camera-lens' });
    expect(parseVoice('show the DC motor', models)).toEqual({ name: 'load', arg: 'lib:dc-motor' });
  });

  it('never guesses between two equally good names, and leaves fixed phrases alone', () => {
    expect(matchModel('motor', models)).toBeNull();
    expect(matchModel('', models)).toBeNull();
    expect(parseVoice('load the spaceship', models)).toBeNull();
    expect(parseVoice('load the engine', models)).toEqual({ name: 'load', arg: 'engine' });
    expect(parseVoice('open inventory', models)).toEqual({ name: 'inventory' });
    expect(parseVoice('show all models', models)).toEqual({ name: 'models' });
    expect(parseVoice('more models', models)).toEqual({ name: 'models' });
    expect(parseVoice('show models', models)).toEqual({ name: 'models' });
    expect(parseVoice('show the DC motor', models)).toEqual({ name: 'load', arg: 'lib:dc-motor' });
  });
});

describe('Studio building blocks', () => {
  it('splits a merged mesh back into its loose pieces', () => {
    const merged = mergeGeometry([box(0), box(0.5), box(1.0)]);
    const pieces = splitLoose(merged);
    expect(pieces).toHaveLength(3);
    for (const p of pieces) expect(p.getAttribute('position').count).toBe(36);
    expect(splitLoose(box(0))).toHaveLength(1);
  });

  it('splitting a large mesh stays fast', () => {
    const many: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 400; i++) many.push(new THREE.SphereGeometry(0.01, 12, 8).translate((i % 20) * 0.05, Math.floor(i / 20) * 0.05, 0));
    const merged = mergeGeometry(many);
    const t0 = performance.now();
    const pieces = splitLoose(merged);
    expect(pieces).toHaveLength(400);
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  it('the explode layout moves parts apart and keeps the anchor still', () => {
    const item = (x: number, axis: THREE.Vector3 | null, anchor = false) => ({ centre: new THREE.Vector3(x, 0, 0), half: new THREE.Vector3(0.05, 0.05, 0.05), axis, anchor });
    const layout = explodeLayout([item(0, null, true), item(0.1, new THREE.Vector3(1, 0, 0)), item(0.2, new THREE.Vector3(1, 0, 0)), item(-0.1, null)]);
    expect(layout.travel[0]).toBe(0);
    expect(layout.travel[1]).toBeGreaterThan(0);
    expect(layout.travel[2]).toBeGreaterThan(layout.travel[1]!); // same axis: stepped so they clear
    expect(layout.dirs[3]!.x).toBeLessThan(0); // radial: away from the centre
    for (const t of layout.travel) expect(Number.isFinite(t)).toBe(true);
    expect(layout.reach).toBeGreaterThan(layout.radius);
    expect(() => explodeLayout([])).not.toThrow();
  });
});

describe('public builds', () => {
  it('private models are removed from the copy that goes online', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hololab-lib-'));
    const model = (id: string) => {
      mkdirSync(join(dir, id));
      writeFileSync(join(dir, id, 'model.glb'), 'x');
    };
    for (const id of ['open-one', 'private-one', 'unmarked', 'orphan']) model(id);
    writeFileSync(
      join(dir, 'index.json'),
      JSON.stringify({ format: 'hololab-library/1', models: [{ id: 'open-one', publishable: true }, { id: 'private-one', publishable: false }, { id: 'unmarked' }, { id: 'ghost', publishable: true }] }),
    );
    const { kept, removed } = stripPrivateModels(dir);
    expect(kept).toEqual(['open-one']);
    expect(removed.sort()).toEqual(['orphan', 'private-one', 'unmarked']);
    expect(existsSync(join(dir, 'private-one'))).toBe(false);
    expect(existsSync(join(dir, 'open-one', 'model.glb'))).toBe(true);
    const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as { models: { id: string }[] };
    expect(index.models.map((m) => m.id)).toEqual(['open-one']); // "ghost" had no files
  });

  it('an unreadable index publishes nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hololab-lib-'));
    mkdirSync(join(dir, 'secret'));
    writeFileSync(join(dir, 'index.json'), '{broken');
    expect(stripPrivateModels(dir).removed).toEqual(['secret']);
    expect(stripPrivateModels(join(dir, 'missing'))).toEqual({ kept: [], removed: [] });
  });
});

describe('left and right hands stay put', () => {
  // A stand-in for one tracked hand: only the wrist position, the label and the score matter here.
  const seen = (side: 'left' | 'right', x: number, score = 0.95): MonoHandResult => ({
    side,
    image: [{ x, y: 0.5, z: 0 }],
    world: [],
    score,
    scale: 1,
  });

  it('a hand keeps its side when the tracker changes its mind for a few frames', () => {
    const memory = newSideMemory();
    let t = 0;
    const frame = (...hands: MonoHandResult[]): string[] => {
      stabiliseSides(hands, memory, (t += 33));
      return hands.map((h) => h.side);
    };
    expect(frame(seen('left', 0.7), seen('right', 0.3))).toEqual(['left', 'right']);
    // The tracker flips both labels, then one, while the hands barely move.
    expect(frame(seen('right', 0.71), seen('left', 0.29))).toEqual(['left', 'right']);
    expect(frame(seen('right', 0.72), seen('right', 0.3))).toEqual(['left', 'right']);
    // One hand alone, mislabelled: still the same hand.
    expect(frame(seen('right', 0.73))).toEqual(['left']);
  });

  it('a new hand takes the free side, and a hand that left is forgotten', () => {
    const memory = newSideMemory();
    const a = [seen('right', 0.3)];
    stabiliseSides(a, memory, 0);
    const b = [seen('right', 0.31), seen('right', 0.8)];
    stabiliseSides(b, memory, 33);
    expect(b.map((h) => h.side)).toEqual(['right', 'left']);
    // Much later, a hand appears where the left one was: the tracker's own label is trusted again.
    const c = [seen('right', 0.8)];
    stabiliseSides(c, memory, 5000);
    expect(c[0]!.side).toBe('right');
  });

  it('a wrong first guess is corrected when the tracker keeps insisting', () => {
    const memory = newSideMemory();
    let side = '';
    for (let i = 0; i < 60; i++) {
      // First frame says left; every later frame confidently says right.
      const h = [seen(i === 0 ? 'left' : 'right', 0.5)];
      stabiliseSides(h, memory, i * 33);
      side = h[0]!.side;
      if (i === 10) expect(side).toBe('left'); // not swayed by a short run
    }
    expect(side).toBe('right');
  });

  it('a far jump is a different hand, not the same one', () => {
    const memory = newSideMemory();
    stabiliseSides([seen('left', 0.9)], memory, 0);
    const h = [seen('right', 0.1)];
    stabiliseSides(h, memory, 33);
    expect(h[0]!.side).toBe('right');
  });
});
