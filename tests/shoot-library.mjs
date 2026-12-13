// Renders each library model in the Studio, assembled and exploded, for a visual check
// and writes thumb.jpg next to each model. Run: node tests/shoot-library.mjs [id ...]
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const LIB = new URL('../public/library/', import.meta.url).pathname;
const SHOTS = new URL('./shots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const index = JSON.parse(readFileSync(LIB + 'index.json', 'utf8'));
const only = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 820 } });
page.on('pageerror', (e) => console.log('PAGE ERROR', String(e)));
for (const m of index.models) {
  if (only.length && !only.includes(m.id)) continue;
  await page.goto(`${process.env.STUDIO_URL ?? 'http://localhost:5173/studio.html'}?open=library/${m.id}/model.glb`);
  await page.waitForFunction(() => /Loaded/.test(document.getElementById('toast').textContent), null, { timeout: 60000 });
  await page.waitForTimeout(900);
  const thumb = await page.evaluate(async () => {
    const b = await window.studio.viewer.snapshot(320);
    return Array.from(new Uint8Array(await b.arrayBuffer()));
  });
  writeFileSync(`${LIB}${m.id}/thumb.jpg`, Buffer.from(thumb));
  const canvas = await page.$('#view');
  await canvas.screenshot({ path: `${SHOTS}lib-${m.id}-0.png` });
  await page.evaluate(() => { const s = document.getElementById('explode'); s.value = '100'; s.dispatchEvent(new Event('input')); });
  await page.waitForTimeout(1600);
  await canvas.screenshot({ path: `${SHOTS}lib-${m.id}-1.png` });
  console.log('shot', m.id);
}
await browser.close();
