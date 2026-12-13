// Checks the library shelf and the Save to library flow. The folder picker is replaced by the
// browser's private file system, so the same code path runs without a dialog.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const SHOTS = new URL('./shots/', import.meta.url).pathname;
const ASSETS = new URL('./assets/', import.meta.url).pathname;
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 820 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('crash', () => console.log('PAGE CRASHED'));
page.on('close', () => console.log('PAGE CLOSED'));
page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text()));
let fails = 0;
const check = (ok, label) => { console.log(`  ${ok ? '✓' : '✗'} ${label}`); if (!ok) fails++; };

await page.addInitScript(() => { window.showDirectoryPicker = async () => navigator.storage.getDirectory(); });
await page.goto((process.env.STUDIO_URL ?? 'http://localhost:5173/studio.html'));
await page.waitForSelector('#shelf:not(.off) .card', { timeout: 20000 });
const cards = await page.$$eval('#shelf .card b', (els) => els.map((e) => e.textContent));
console.log('shelf:', cards.join(' | '));
check(cards.length >= 10, 'shelf lists the starter models');
await page.waitForTimeout(800);
await page.screenshot({ path: `${SHOTS}8-shelf.png` });

await page.click('#shelf .card[data-id="planetary-gearbox"]');
await page.waitForFunction(() => /Loaded 19 parts/.test(document.getElementById('toast').textContent), null, { timeout: 30000 });
check(await page.$eval('#shelf', (e) => e.classList.contains('off')), 'picking a card opens the model and closes the shelf');
check((await page.inputValue('#model-name')) === 'Planetary gearbox', 'the library model keeps its name');

// Save an imported model.
await page.setInputFiles('#file', `${ASSETS}assembly.glb`);
await page.waitForFunction(() => /Loaded 8 parts/.test(document.getElementById('toast').textContent), null, { timeout: 30000 });
await page.fill('#model-name', 'Test block');
await page.dispatchEvent('#model-name', 'change');
await page.click('#save');
await page.waitForFunction(() => /Saved "/.test(document.getElementById('toast').textContent), null, { timeout: 30000 });
const saved = await page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  const index = JSON.parse(await (await (await root.getFileHandle('index.json')).getFile()).text());
  const id = index.models[0].id;
  const dir = await root.getDirectoryHandle(id);
  const size = async (n) => (await (await dir.getFileHandle(n)).getFile()).size;
  const manifest = JSON.parse(await (await (await dir.getFileHandle('model.json')).getFile()).text());
  return { index, id, glb: await size('model.glb'), thumb: await size('thumb.jpg'), manifest };
});
console.log('saved:', saved.id, saved.glb, 'bytes glb,', saved.thumb, 'bytes thumb,', saved.manifest.parts.length, 'parts');
check(saved.index.format === 'hololab-library/1' && saved.index.models.length === 1, 'index.json written');
check(saved.id === 'test-block' && saved.manifest.name === 'Test block', 'id follows the name');
check(saved.glb > 1000 && saved.thumb > 1000, 'model.glb and thumb.jpg written');
check(saved.manifest.parts.length === 8 && saved.manifest.format === 'hololab-model/1', 'model.json lists the parts');
check(saved.index.models[0].thumb === 'test-block/thumb.jpg', 'index points at the thumbnail');

// Saving again replaces the entry rather than adding a second one. The remembered folder is
// forgotten first: the headless test browser has no permission service and exits when a stored
// handle is queried, which real Chrome does not.
await page.evaluate(() => new Promise((res) => { const q = indexedDB.deleteDatabase('hololab-studio'); q.onsuccess = q.onerror = q.onblocked = () => res(null); }));
await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
await page.click('#save');
await page.waitForFunction(() => /Saved "/.test(document.getElementById('toast').textContent), null, { timeout: 30000 });
const count = await page.evaluate(async () => JSON.parse(await (await (await (await navigator.storage.getDirectory()).getFileHandle('index.json')).getFile()).text()).models.length);
check(count === 1, 'saving twice keeps one entry');
console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
await browser.close();
process.exit(fails || errors.length ? 1 : 0);
