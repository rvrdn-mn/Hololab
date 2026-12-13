// End-to-end check of the main Holo Lab page in headless Chromium (no camera, no hardware).
// Start the app first (npm run dev), then run: node tests/app.e2e.mjs
// APP_URL overrides the address (default http://localhost:5173/).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const SHOTS = new URL('./shots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const BASE = process.env.APP_URL ?? 'http://localhost:5173/';

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const ok = (cond, label) => { console.log(cond ? '  ✓' : '  ✗ FAIL', label); if (!cond) process.exitCode = 1; };

async function open(query) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${BASE}?input=none&autostart=1&relay=off${query}`);
  await page.waitForFunction(() => window.hololab?.assembly !== undefined && window.hololab.renderer.info.render.frame > 5, null, { timeout: 30000 });
  return { page, errors };
}
const frame = (page) => page.evaluate(() => window.hololab.renderer.info.render.frame);
const model = (page) => page.evaluate(() => window.hololab.assembly && { id: window.hololab.assembly.def.id, parts: window.hololab.assembly.parts.length });

// 1. A library model named in the address is fetched and shown.
console.log('library model from the address');
{
  const { page, errors } = await open('&model=lib:ball-bearing');
  await page.waitForFunction(() => window.hololab.assembly?.def.id === 'lib:ball-bearing', null, { timeout: 30000 });
  const m = await model(page);
  ok(m.parts === 13, `ball bearing shown with 13 parts (got ${m.parts})`);
  await page.waitForTimeout(600);
  await page.screenshot({ path: SHOTS + 'app-1-library-model.png' });
  ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);
  await page.close();
}

console.log('library on the shelf, loading on demand');
const { page, errors } = await open('&model=engine');
{
  // 2. The shelf lists every library model, but only the index was downloaded.
  const requests = [];
  page.on('request', (r) => { if (r.url().includes('/library/')) requests.push(r.url()); });
  await page.evaluate(() => { window.hololab.inventory.open('dock'); window.hololab.inventory.setTab('models'); });
  await page.waitForFunction(() => window.hololab.inventory.items?.some((i) => i.id.startsWith('lib:')), null, { timeout: 15000 }).catch(() => {});
  // A long list is shown a page at a time, with a "more" card that turns the page.
  const pages = await page.evaluate(async () => {
    const inv = window.hololab.inventory;
    const wait = () => new Promise((r) => setTimeout(r, 150));
    const seen = [];
    const sizes = [];
    for (let n = 0; n < 2; n++) {
      sizes.push(inv.items.length);
      for (const i of inv.items) if (i.type !== 'more') seen.push(i.id);
      const more = inv.items.find((i) => i.type === 'more');
      if (more) inv.activate(more, 'right');
      await wait();
    }
    return { seen, sizes, backOnFirst: inv.items[0]?.id === 'engine' };
  });
  ok(new Set(pages.seen).size === 13, `shelf lists 3 built-in + 10 library models over two pages (got ${new Set(pages.seen).size})`);
  ok(pages.sizes.every((n) => n <= 8), `never more than 8 cards at once (${pages.sizes.join(', ')})`);
  ok(pages.backOnFirst, 'after the last page the shelf returns to the first');
  ok(requests.filter((u) => u.endsWith('.glb')).length === 0, 'no model file downloaded before one is picked');
  await page.waitForTimeout(500);
  await page.screenshot({ path: SHOTS + 'app-2-shelf.png' });

  // 3. Picking one downloads just that one.
  const shown = await page.evaluate(() => window.hololab.loadModelAsync('lib:planetary-gearbox'));
  const m = await model(page);
  ok(shown === true && m.id === 'lib:planetary-gearbox', `gearbox shown (${m.id}, ${m.parts} parts)`);
  ok(requests.filter((u) => u.endsWith('.glb')).length === 1, 'exactly one model file downloaded');

  // 4. A slow download must not replace a newer choice.
  const last = await page.evaluate(async () => {
    const slow = window.hololab.loadModelAsync('lib:turbofan');
    window.hololab.loadModel('drone');
    const result = await slow;
    return { result, id: window.hololab.assembly.def.id };
  });
  ok(last.result === false && last.id === 'drone', 'the newer choice wins over a download still on its way');

  // 5. Unknown ids are refused politely.
  ok((await page.evaluate(() => window.hololab.loadModel('lib:does-not-exist'))) === false, 'unknown model refused');
}

console.log('saved workspaces');
{
  // 6. Round trip, then a damaged file.
  const round = await page.evaluate(async () => {
    const h = window.hololab;
    await h.loadModelAsync('lib:click-pen');
    h.assembly.setExplode(0.6, true);
    const saved = { app: 'hololab', version: 1, mode: 'inspect', view: { quat: [0, 0.6, 0, 0.8], zoom: 1.5 }, assembly: h.assembly.save(), strokes: [] };
    h.loadModel('engine');
    await h.loadWorkspace(JSON.parse(JSON.stringify(saved)));
    return { id: h.assembly.def.id, explode: h.assembly.explodeTarget, mode: h.mode.name, zoom: h.world.stage.targetZoom };
  });
  ok(round.id === 'lib:click-pen' && Math.abs(round.explode - 0.6) < 1e-6 && round.mode === 'inspect' && round.zoom === 1.5, 'workspace with a library model restores');
  const bad = await page.evaluate(async () => {
    const h = window.hololab;
    const out = [];
    for (const raw of [null, 42, 'x', [], { app: 'other' }, { app: 'hololab', version: 99 }]) {
      try { await h.loadWorkspace(raw); out.push('accepted'); } catch (e) { out.push('refused'); }
    }
    // Right label, rubbish inside: must load without throwing or poisoning the view.
    await h.loadWorkspace({ app: 'hololab', mode: 'nonsense', view: { quat: [NaN, 0, 0, 0], zoom: 'big' }, assembly: { model: 'engine', explode: 99, parts: [{ uid: 1 }, null, 'x'] }, strokes: [{ points: [[0, 0, NaN]] }, 7] });
    const q = h.world.stage.targetQuat;
    return { out, finite: [q.x, q.y, q.z, q.w, h.world.stage.targetZoom, h.assembly.explodeTarget].every(Number.isFinite), explode: h.assembly.explodeTarget, mode: h.mode.name };
  });
  ok(bad.out.every((r) => r === 'refused'), 'files that are not workspaces are refused');
  ok(bad.finite && bad.explode === 1 && bad.mode === 'explode', 'a damaged workspace is repaired, not applied blindly');
}

console.log('explode gesture, and zoom that keeps the explode');
{
  // Two open hands moved apart by synthetic tracking frames, through the real gesture engine.
  // Then two fists zoom in and out, and the explode amount must not change.
  const r = await page.evaluate(async () => {
    const h = window.hololab;
    h.loadModel('engine');
    h.inventory.close?.();
    h.world.stage.reset();
    let half = 0.12;
    let pose = 'open';
    const source = {
      start: async () => {}, stop: () => {},
      latest: () => ({ t: performance.now(), hands: [window.makeHand('left', pose, { x: -half, y: 0, z: 0 }), window.makeHand('right', pose, { x: half, y: 0, z: 0 })] }),
      info: () => ({ label: 'TEST', fps: 30 }),
    };
    await h.setSource(source);
    const wait = (ms) => new Promise((res) => setTimeout(res, ms));
    const glide = async (to) => { const from = half; for (let i = 1; i <= 12; i++) { half = from + (to - from) * (i / 12); await wait(60); } await wait(900); };
    const read = () => ({ explode: h.assembly.explodeTarget, zoom: h.world.stage.targetZoom, shown: h.world.stage.magnify, spread: h.gestures.spread.active, stretch: h.gestures.stretch.active });
    for (let i = 0; i < 100 && !h.gestures.spread.active; i++) await wait(100); // the engine wants a few steady frames first
    await wait(300);
    const start = read();
    await glide(0.3); // 36 cm of travel (3 cm of it is slack): the plain, full explode
    const full = read();
    await glide(0.5); // much wider: still just a full explode, no magnifying
    const wide = read();
    await glide(0.22); // back in part-way: the model closes part-way
    const back = read();
    pose = 'fist'; // two fists: zoom only
    for (let i = 0; i < 50 && !h.gestures.stretch.active; i++) await wait(100);
    await wait(200);
    const fists = read();
    await glide(0.4); // fists apart: zoom in
    const zoomedIn = read();
    await glide(0.1); // fists together: zoom out, past where it started
    const zoomedOut = read();
    pose = 'relaxed';
    await wait(400);
    await h.setSource(null);
    return { start, full, wide, back, fists, zoomedIn, zoomedOut };
  });
  ok(r.start.spread && r.start.explode < 0.05, 'open hands start the gesture without moving the model');
  ok(Math.abs(r.full.explode - 1) < 0.02 && Math.abs(r.full.zoom - 1) < 0.02, `half-wide hands give a full explode and do not zoom (explode ${r.full.explode.toFixed(2)}, zoom ${r.full.zoom.toFixed(2)}x)`);
  ok(r.wide.explode === 1 && r.wide.shown === 1 && Math.abs(r.wide.zoom - 1) < 0.02, `fully wide hands do not magnify (magnify ${r.wide.shown.toFixed(2)}, zoom ${r.wide.zoom.toFixed(2)}x)`);
  ok(r.back.explode > 0.3 && r.back.explode < 0.85, `closing the hands closes the model part-way (explode ${r.back.explode.toFixed(2)})`);
  ok(r.fists.stretch && !r.fists.spread, 'two fists are a zoom gesture, not an explode');
  ok(r.zoomedIn.zoom > 1.5 && Math.abs(r.zoomedIn.explode - r.back.explode) < 0.01, `fists apart zoom in and keep the explode (zoom ${r.zoomedIn.zoom.toFixed(2)}x, explode ${r.zoomedIn.explode.toFixed(2)})`);
  ok(r.zoomedOut.zoom < 0.9 && Math.abs(r.zoomedOut.explode - r.back.explode) < 0.01, `fists together zoom back out past the start and keep the explode (zoom ${r.zoomedOut.zoom.toFixed(2)}x)`);
}

console.log('mouse: scroll zooms, shift+scroll explodes, ZOOM buttons');
{
  await page.evaluate(() => { const h = window.hololab; h.world.stage.reset(); h.setMode('explode', true); h.driveExplode(0.5); });
  await page.waitForTimeout(200);
  const before = await page.evaluate(() => ({ e: window.hololab.assembly.explodeTarget, z: window.hololab.world.stage.targetZoom }));
  await page.mouse.move(640, 400);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -100);
  await page.waitForTimeout(200);
  const zoomed = await page.evaluate(() => ({ e: window.hololab.assembly.explodeTarget, z: window.hololab.world.stage.targetZoom }));
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 100);
  await page.waitForTimeout(200);
  const out = await page.evaluate(() => ({ e: window.hololab.assembly.explodeTarget, z: window.hololab.world.stage.targetZoom }));
  await page.keyboard.down('Shift');
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
  await page.keyboard.up('Shift');
  await page.waitForTimeout(200);
  const exploded = await page.evaluate(() => ({ e: window.hololab.assembly.explodeTarget, z: window.hololab.world.stage.targetZoom }));
  ok(zoomed.z > before.z * 1.5 && Math.abs(zoomed.e - before.e) < 0.01, `scroll up zooms in and keeps the explode (zoom ${zoomed.z.toFixed(2)}x, explode ${zoomed.e.toFixed(2)})`);
  ok(out.z < before.z && Math.abs(out.e - before.e) < 0.01, `scroll down zooms out past the start (zoom ${out.z.toFixed(2)}x)`);
  ok(exploded.e > before.e + 0.2 && Math.abs(exploded.z - out.z) < 0.01, `shift+scroll changes the explode only (explode ${exploded.e.toFixed(2)})`);
  const z0 = exploded.z;
  await page.click('.hb[data-cmd="zoomIn"]');
  await page.waitForTimeout(100);
  const z1 = await page.evaluate(() => window.hololab.world.stage.targetZoom);
  await page.click('.hb[data-cmd="zoomOut"]');
  await page.click('.hb[data-cmd="zoomOut"]');
  await page.waitForTimeout(100);
  const z2 = await page.evaluate(() => window.hololab.world.stage.targetZoom);
  ok(z1 > z0 * 1.2 && z2 < z0, `ZOOM + and ZOOM − buttons work (${z0.toFixed(2)} → ${z1.toFixed(2)} → ${z2.toFixed(2)})`);
  await page.evaluate(() => window.hololab.world.stage.reset());
}

console.log('a failing frame');
{
  // 7. One bad frame is survived; the picture keeps moving.
  const before = await frame(page);
  await page.evaluate(() => {
    const h = window.hololab;
    const real = h.mode.update;
    let thrown = 0;
    h.mode.update = function (dt) { if (thrown++ < 3) throw new Error('test fault'); return real.call(this, dt); };
  });
  await page.waitForTimeout(700);
  const after = await frame(page);
  ok(after > before + 5, `rendering carries on after a failed frame (${before} → ${after})`);
  ok(await page.evaluate(() => !window.hololab.halted), 'not halted by a passing fault');

  // 8. A fault on every frame stops cleanly with a message instead of spinning forever.
  await page.evaluate(() => { window.hololab.mode.update = () => { throw new Error('permanent test fault'); }; });
  await page.waitForFunction(() => window.hololab.halted === true, null, { timeout: 10000 });
  const alert = await page.evaluate(() => document.querySelector('.alert.show')?.textContent ?? '');
  ok(/Reload the page/.test(alert), `a permanent fault shows a clear message ("${alert}")`);
}
ok(errors.length === 0, `no uncaught page errors ${errors.join(' | ')}`);

await browser.close();
console.log(process.exitCode ? 'FAILED' : 'ALL PASSED');
