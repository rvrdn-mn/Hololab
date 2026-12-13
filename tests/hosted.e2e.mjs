// Checks the hosted copy: with a host save prompt present, "Download model" produces a valid .zip.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const out = process.argv[2] ?? '/tmp/hosted-test.zip';
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 820 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript(() => {
  window.saved = [];
  window.claude = { use: async (n) => (n === 'downloads' ? { save: async ({ filename, data }) => { window.saved.push({ filename, bytes: Array.from(new Uint8Array(await new Response(data).arrayBuffer())) }); return { status: 'saved' }; } } : null) };
});
await page.goto(process.env.STUDIO_URL ?? 'http://localhost:5173/studio.html');
await page.waitForSelector('#shelf:not(.off) .card', { timeout: 20000 });
console.log('save button:', await page.textContent('#save'), '| glb button hidden:', await page.$eval('#dl', (e) => e.hidden), '| lab link hidden:', await page.$eval('.link', (e) => e.hidden));
await page.click('#shelf .card[data-id="ball-bearing"]');
await page.waitForFunction(() => /Loaded 13 parts/.test(document.getElementById('toast').textContent), null, { timeout: 30000 });
await page.click('#save');
await page.waitForFunction(() => window.saved.length > 0, null, { timeout: 30000 });
await page.click('[data-tab="inventory"]');
await page.click('#csv');
await page.waitForFunction(() => window.saved.length > 1, null, { timeout: 30000 });
const saved = await page.evaluate(() => window.saved);
writeFileSync(out, Buffer.from(saved[0].bytes));
console.log(saved.map((s) => `${s.filename} ${s.bytes.length} bytes`).join(' | '));
console.log('toast:', await page.textContent('#toast'));
console.log(errors.length ? `page errors:\n${errors.join('\n')}` : 'no page errors');
await browser.close();
