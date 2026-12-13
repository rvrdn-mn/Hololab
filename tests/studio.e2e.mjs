// End-to-end check of the Studio in headless Chromium. Run: node tests/studio.e2e.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { mkdirSync } from 'node:fs';
const A = new URL('./assets/', import.meta.url).pathname;
const SHOTS = new URL('./shots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const STEP = new URL('../node_modules/occt-import-js/test/testfiles/cax-if/as1_pe_203.stp', import.meta.url).pathname;

const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto((process.env.STUDIO_URL ?? 'http://localhost:5173/studio.html'));
await page.waitForSelector('#drop');

const info = () => page.evaluate(() => {
  const m = window.studio.model;
  return m && { id: m.id, name: m.name, n: m.parts.length, notes: m.notes, parts: m.parts.map((p) => ({ name: p.name, axis: p.axis, src: p.axisSource, anchor: p.anchor, order: p.order, group: p.group })) };
});
const load = async (files, expectParts) => {
  await page.setInputFiles('#file', files);
  await page.waitForFunction((f) => { const t = document.getElementById('toast').textContent; return /Loaded|not|No |could|needs/i.test(t); }, null, { timeout: 90000 });
  const i = await info();
  console.log('loaded', [].concat(files).map((f) => f.split('/').pop()).join('+'), '→', i ? `${i.n} parts` : 'FAILED', '|', await page.textContent('#toast'));
  return i;
};
const ok = (cond, label) => { console.log(cond ? '  ✓' : '  ✗ FAIL', label); if (!cond) process.exitCode = 1; };

// 1. Multi-part GLB
let i = await load(A + 'assembly.glb');
ok(i?.n === 8, 'GLB gives 8 parts');
ok(i.parts.some((p) => p.name === 'Base block') && i.parts.some((p) => p.name === 'Bolt 3'), 'names come from the meshes');
await page.screenshot({ path: SHOTS + '1-glb.png' });

// 2. Solver
await page.click('#solve');
await page.waitForFunction(() => /Directions suggested/.test(document.getElementById('toast').textContent), null, { timeout: 60000 });
i = await info();
console.log(i.parts.map((p) => `${p.name}: ${p.anchor ? 'ANCHOR' : JSON.stringify(p.axis)} #${p.order}`).join('\n'));
const by = Object.fromEntries(i.parts.map((p) => [p.name, p]));
ok(by['Base block'].anchor, 'the block is the anchor');
ok([1, 2, 3, 4].every((k) => by[`Bolt ${k}`].axis?.[1] === 1), 'bolts leave upward');
ok(by['Cover plate'].axis?.[1] === 1, 'cover leaves upward');
ok([1, 2, 3, 4].every((k) => by[`Bolt ${k}`].order < by['Cover plate'].order), 'bolts come out before the cover');
ok(by['Shaft'].axis?.[0] === 1 && by['Knob'].axis?.[0] === 1, 'shaft and knob leave along +X');
ok(by['Knob'].order < by['Shaft'].order, 'knob before shaft');
await page.waitForTimeout(900);
await page.screenshot({ path: SHOTS + '2-solved.png' });

// 3. Edit: select a bolt, select identical, rename, set kind/material
const boltUid = await page.evaluate(() => window.studio.model.parts.find((p) => p.name === 'Bolt 1').uid);
await page.evaluate((u) => window.studio.select([u]), boltUid);
await page.click('#identical');
await page.fill('#ed-name', 'Cap screw');
await page.fill('#ed-material', 'Steel');
i = await info();
ok(i.parts.filter((p) => /^Cap screw \d$/.test(p.name)).length === 4, 'four identical bolts renamed and numbered');
await page.click('[data-tab="inventory"]');
const inv = await page.$$eval('#inv tr', (rows) => rows.map((r) => r.textContent));
console.log('  inventory:', inv.join(' | '));
ok(inv.some((r) => /Cap screw4Steel/.test(r)), 'inventory groups the four screws');
await page.screenshot({ path: SHOTS + '3-inventory.png' });
await page.click('[data-tab="parts"]');

// 4. Export and re-import round trip (GLB carries the manifest)
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl')]);
const saved = SHOTS + 'roundtrip.glb';
await dl.saveAs(saved);
i = await load(saved);
ok(i?.n === 8 && i.id === 'assembly', 'round trip keeps 8 parts and the id');
ok(i.parts.filter((p) => /^Cap screw/.test(p.name)).length === 4, 'round trip keeps names');
ok(i.parts.find((p) => p.name === 'Shaft')?.axis?.[0] === 1, 'round trip keeps explode axes');
ok(i.parts.find((p) => p.name === 'Base block')?.anchor === true, 'round trip keeps the anchor');

// 5. Fused STL → split
i = await load(A + 'fused.stl');
ok(i?.n === 1, 'STL arrives as one part');
await page.click('#split');
await page.waitForFunction(() => /Split into|No separate/.test(document.getElementById('toast').textContent));
i = await info();
console.log('  after split:', i.n, 'parts');
ok(i.n === 12, 'split finds the 12 separate shells');
await page.screenshot({ path: SHOTS + '4-split.png' });
await page.click('#undo');
ok((await info()).n === 1, 'undo restores the fused part');

// 6. STEP assembly
i = await load(STEP);
ok(i && i.n > 3, 'STEP assembly gives several parts');
if (i) console.log('  STEP parts:', i.parts.map((p) => `${p.name}${p.group ? ' [' + p.group + ']' : ''}`).join(', '));
await page.click('#solve');
await page.waitForFunction(() => /Directions suggested/.test(document.getElementById('toast').textContent), null, { timeout: 60000 });
console.log('  ', await page.textContent('#toast'));
await page.waitForTimeout(900);
await page.screenshot({ path: SHOTS + '5-step.png' });

// 7. SVG outline
i = await load(A + 'gasket.svg');
ok(i?.n === 2, 'SVG gives two parts');
ok(i?.parts[0].name === 'gasket body', 'SVG ids become names');
await page.screenshot({ path: SHOTS + '6-svg.png' });

// 8. Raster outline: draw a ring and a bar on a canvas, save as PNG, import
const png = await page.evaluate(async () => {
  const c = document.createElement('canvas'); c.width = 400; c.height = 300;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 300);
  x.fillStyle = '#111'; x.beginPath(); x.arc(130, 150, 90, 0, 7); x.arc(130, 150, 45, 0, 7, true); x.fill('evenodd');
  x.fillRect(260, 60, 90, 180);
  const b = await new Promise((r) => c.toBlob(r, 'image/png'));
  return Array.from(new Uint8Array(await b.arrayBuffer()));
});
await page.setInputFiles('#file', { name: 'outline.png', mimeType: 'image/png', buffer: Buffer.from(png) });
await page.waitForFunction(() => /Loaded 2 parts|No clear/.test(document.getElementById('toast').textContent), null, { timeout: 30000 });
i = await info();
ok(i?.n === 2, 'PNG gives two traced parts (ring and bar)');
await page.screenshot({ path: SHOTS + '7-png.png' });

console.log(errors.length ? 'PAGE ERRORS:\n' + errors.join('\n') : 'no page errors');
await browser.close();
