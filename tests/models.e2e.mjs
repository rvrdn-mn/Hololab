// The Models button and shelf: every library model can be found and loaded with the mouse.
// Run with `npm run dev` going: node tests/models.e2e.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { mkdirSync } from 'node:fs';
const S = new URL('./shots/', import.meta.url).pathname;
mkdirSync(S, { recursive: true });
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errs = []; page.on('pageerror', e => errs.push(String(e)));
const ok = (c, l) => { console.log(c ? '  ✓' : '  ✗ FAIL', l); if (!c) process.exitCode = 1; };
await page.goto((process.env.APP_URL ?? 'http://localhost:5173/') + '?input=none&autostart');
await page.waitForFunction(() => window.hololab && document.querySelector('.hb[data-cmd="models"]'), null, { timeout: 30000 });
await page.waitForTimeout(6000);
// 1. SHELF with nothing loaded opens on Models (Parts and Removed would be empty)
await page.click('.hb[data-cmd="inventory"]');
await page.waitForTimeout(1500);
ok(await page.evaluate(() => window.hololab.inventory.tab) === 'models', 'SHELF with nothing loaded opens on Models');
await page.click('.hb[data-cmd="inventory"]');
await page.waitForTimeout(800);
// 2. The MODELS button
await page.click('.hb[data-cmd="models"]');
await page.waitForTimeout(2000);
const st = await page.evaluate(() => ({ open: window.hololab.inventory.isOpen, tab: window.hololab.inventory.tab, on: document.querySelector('.hb[data-cmd="models"]').classList.contains('on') }));
ok(st.open && st.tab === 'models' && st.on, 'MODELS opens the model list and lights up');
await page.screenshot({ path: S + 'models-1-allmodels.png' });
// 3. Real mouse click on the "Ball bearing" card
const where = async (label) => page.evaluate((label) => {
  const app = window.hololab, cam = app.world.camera, V = window.THREE.Vector3;
  const it = app.inventory.items.find((i) => i.id === label);
  if (!it) return null;
  const p = it.node.getWorldPosition(new V()).project(cam);
  const r = app.canvas.getBoundingClientRect();
  return { x: r.left + (p.x + 1) / 2 * r.width, y: r.top + (1 - p.y) / 2 * r.height };
}, label);
// Click like a person: hover first, and wait for the last click's pinch to finish. A headless
// browser can draw as slowly as 3 frames a second, so a mouse pinch takes a while to end.
const clickCard = async (p) => {
  await page.waitForFunction(() => !window.hololab.pointer.active && !window.hololab.gestures.hands.right.pinching, null, { timeout: 20000 });
  await page.mouse.move(p.x, p.y);
  await page.waitForTimeout(300);
  await page.mouse.click(p.x, p.y);
};
let pt = await where('lib:ball-bearing');
ok(!!pt, 'Ball bearing card is on the shelf');
await clickCard(pt);
await page.waitForFunction(() => window.hololab.assembly?.def.id === 'lib:ball-bearing', null, { timeout: 20000 }).catch(() => {});
ok(await page.evaluate(() => window.hololab.assembly?.def.id) === 'lib:ball-bearing', 'clicking the card loads the ball bearing');
await page.waitForTimeout(1500);
await page.screenshot({ path: S + 'models-2-bearing.png' });
// 4. Page 2 via the More card, then load the turbofan
pt = await where('more');
await clickCard(pt);
await page.waitForTimeout(1500);
const names = await page.evaluate(() => window.hololab.inventory.items.map((i) => i.id));
console.log('page 2:', names.join(' | '));
pt = await where('lib:turbofan');
await clickCard(pt);
await page.waitForFunction(() => window.hololab.assembly?.def.id === 'lib:turbofan', null, { timeout: 20000 }).catch(() => {});
await page.screenshot({ path: S + 'models-3-page2.png' });
ok(await page.evaluate(() => window.hololab.assembly?.def.id) === 'lib:turbofan', 'page 2 card loads the turbofan');
// 5. Key 4 closes the open model list, and opens it again
await page.keyboard.press('4'); await page.waitForTimeout(400);
ok(await page.evaluate(() => !window.hololab.inventory.isOpen), 'key 4 closes the model list');
await page.keyboard.press('4'); await page.waitForTimeout(400);
ok(await page.evaluate(() => window.hololab.inventory.isOpen && window.hololab.inventory.tab === 'models'), 'key 4 opens it on Models');
// 6. Every library model loads and has its parts
const ids = await page.evaluate(async () => (await import('/src/models/index.ts')).listLazyModels().map((m) => m.id).concat(['lib:ball-bearing', 'lib:turbofan']));
for (const id of [...new Set(ids)]) {
  const n = await page.evaluate(async (id) => {
    window.hololab.exec('load', id);
    for (let i = 0; i < 200 && window.hololab.assembly?.def.id !== id; i++) await new Promise((r) => setTimeout(r, 100));
    return window.hololab.assembly?.def.id === id ? window.hololab.assembly.parts.length : 0;
  }, id);
  ok(n > 1, `${id} loads with ${n} parts`);
}
ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
await browser.close();
