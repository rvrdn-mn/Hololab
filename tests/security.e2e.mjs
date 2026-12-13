// Security and privacy checks, best run against the public build:
//   HOLOLAB_PUBLIC=1 npm run build && npx vite preview --port 4173
//   APP_URL=http://localhost:4173/ node tests/security.e2e.mjs   (or with `npm run dev` going: node tests/security.e2e.mjs)
// 1. The lab tracks hands and talks to no other website (and the page carries its security rules).
// 2. The camera switches off while the tab is hidden and comes back when it is shown.
// 3. The Studio only opens ?open= files from its own site.
// 4. Neither page runs inside another website's frame.
// 5. The relay turns away other websites and non-local addresses, and survives bad messages.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const WebSocket = require('ws');

const ok = (c, l) => { console.log(c ? '  ✓' : '  ✗ FAIL', l); if (!c) process.exitCode = 1; };
const APP = process.env.APP_URL ?? 'http://localhost:5173/';
const base = new URL(APP);
const STUDIO = new URL('studio.html', APP).href;
const publicBuild = !/5173/.test(base.port);

const browser = await chromium.launch({
  args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
await ctx.grantPermissions(['camera'], { origin: base.origin });

/** Count the camera tracks that are still live. */
const trackCamera = () => {
  window.__streams = [];
  const md = navigator.mediaDevices;
  const real = md.getUserMedia.bind(md);
  md.getUserMedia = async (c) => {
    const s = await real(c);
    window.__streams.push(s);
    return s;
  };
  window.__liveTracks = () => window.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live').length;
};

// ── 1 + 2: the lab ──
{
  const page = await ctx.newPage();
  await page.addInitScript(trackCamera);
  const origins = new Set();
  const errors = [];
  page.on('request', (r) => origins.add(new URL(r.url()).origin));
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy/i.test(m.text())) errors.push(m.text()); });
  await page.goto(`${APP}?autostart`);
  await page.waitForFunction(() => window.hololab?.source?.info?.().fps > 1, null, { timeout: 90000 }).catch(() => {});
  const fps = await page.evaluate(() => window.hololab?.source?.info?.().fps ?? 0);
  ok(fps > 1, `hand tracking runs on the camera (${fps.toFixed(0)} frames/s)`);
  const foreign = [...origins].filter((o) => o !== base.origin && !o.startsWith('data:') && !o.startsWith('blob:'));
  ok(foreign.length === 0, `only its own site is contacted${foreign.length ? ` (also: ${foreign.join(', ')})` : ''}`);
  if (publicBuild) {
    const csp = await page.getAttribute('meta[http-equiv="Content-Security-Policy"]', 'content');
    ok(!!csp && /connect-src 'self'/.test(csp) && !/unsafe-eval'/.test(csp.replace("'wasm-unsafe-eval'", '')), 'the lab carries a strict security policy');
    ok((await page.getAttribute('meta[name="referrer"]', 'content')) === 'no-referrer', 'links do not tell other sites where you came from');
  }
  ok(await page.evaluate(() => window.__liveTracks()) === 1, 'one live camera while the tab is shown');

  const setHidden = (hidden) => page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
  await setHidden(true);
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => window.__liveTracks()) === 0, 'the camera is off while the tab is hidden');
  ok(await page.evaluate(() => (window.hololab.source.latest()?.hands.length ?? 0) === 0), 'no hands are reported while hidden');
  await setHidden(false);
  await page.waitForFunction(() => window.__liveTracks() === 1, null, { timeout: 15000 }).catch(() => {});
  ok(await page.evaluate(() => window.__liveTracks()) === 1, 'the camera comes back when the tab is shown');
  const before = await page.evaluate(() => window.hololab.source.info().fps);
  await page.waitForTimeout(1500);
  ok(await page.evaluate(() => window.hololab.source.info().fps) > 1 || before > 1, 'tracking runs again');
  ok(errors.length === 0, `no page errors or blocked requests${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
  await page.close();
}

// ── 3: Studio ?open= ──
{
  const page = await ctx.newPage();
  const asked = [];
  page.on('request', (r) => asked.push(r.url()));
  await page.goto(`${STUDIO}?open=${encodeURIComponent('https://example.com/evil.glb')}`);
  await page.waitForTimeout(1500);
  ok(!asked.some((u) => new URL(u).hostname === 'example.com'), 'a link to a file on another site is not fetched');
  ok(/another website/.test(await page.textContent('#toast')), 'the Studio says why it was not opened');
  await page.goto(`${STUDIO}?open=${encodeURIComponent('//example.com/evil.glb')}`);
  await page.waitForTimeout(800);
  ok(!asked.some((u) => new URL(u).hostname === 'example.com'), 'a protocol-relative link is refused too');
  await page.goto(`${STUDIO}?open=library/ball-bearing/model.glb`);
  await page.waitForFunction(() => window.studio?.model, null, { timeout: 30000 }).catch(() => {});
  ok(await page.evaluate(() => (window.studio.model?.parts.length ?? 0) > 1), 'a file on this site still opens');
  await page.close();
}

// ── 4: frames from another site ──
{
  // 127.0.0.1 and localhost are different origins, which makes a convenient "other site".
  const other = new URL(APP);
  other.hostname = other.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  for (const [label, url] of [['lab', `${APP}?autostart`], ['Studio', STUDIO]]) {
    const page = await ctx.newPage();
    await page.addInitScript(trackCamera);
    await page.goto(new URL('icon.svg', other).href);
    await page.evaluate((src) => {
      const f = document.createElementNS('http://www.w3.org/1999/xhtml', 'iframe');
      f.setAttribute('src', src);
      f.setAttribute('allow', 'camera');
      document.documentElement.append(f);
    }, url);
    await page.waitForTimeout(4000);
    const frame = page.frames().find((f) => f.url().startsWith(url.split('?')[0]));
    const text = frame ? await frame.evaluate(() => document.body.innerText) : '';
    ok(/does not run inside another website/.test(text), `the ${label} refuses to run inside another website`);
    if (label === 'lab') ok(frame && (await frame.evaluate(() => !window.hololab && !(window.__streams?.length))), 'and never asks for the camera there');
    await page.close();
  }
  const page = await ctx.newPage();
  await page.goto(APP);
  await page.evaluate((src) => {
    const f = document.createElement('iframe');
    f.src = src;
    document.body.append(f);
  }, STUDIO);
  await page.waitForTimeout(2500);
  const same = page.frames().find((f) => f.url().includes('studio.html'));
  ok(!!same && (await same.evaluate(() => !!document.getElementById('drop'))), 'a frame from Holo Lab itself still works');
  await page.close();
}
await browser.close();

// ── 5: the relay ──
const relay = `${base.protocol === 'https:' ? 'wss' : 'ws'}://${base.host}${base.pathname}relay?room=lab`;
const connect = (headers) =>
  new Promise((resolve) => {
    const ws = new WebSocket(relay, { headers, rejectUnauthorized: false });
    ws.on('open', () => resolve(ws));
    ws.on('error', () => resolve(null));
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
  });
const evil = await connect({ Origin: 'https://evil.example' });
ok(typeof evil === 'number' && evil === 403, `another website cannot join the relay (${evil?.readyState === 1 ? 'connected!' : evil})`);
const rebinding = await connect({ Host: `evil.example:${base.port}`, Origin: `http://evil.example:${base.port}` });
ok(typeof rebinding === 'number', 'a non-local address cannot join the relay');
const badRoom = await new Promise((resolve) => {
  const ws = new WebSocket(relay.replace('room=lab', `room=${'x'.repeat(200)}`), { headers: { Origin: base.origin } });
  ws.on('open', () => resolve('open'));
  ws.on('unexpected-response', (_r, res) => resolve(res.statusCode));
  ws.on('error', () => resolve('error'));
});
ok(badRoom === 400, 'a silly room name is refused');
const a = await connect({ Origin: base.origin });
const b = await connect({ Origin: base.origin });
ok(a?.readyState === 1 && b?.readyState === 1, 'Holo Lab pages on this machine can join');
if (a && b && typeof a === 'object') {
  a.send('{"type":"ping" this is not json');
  a.send('{"type":"ping","id":"x"}');
  await new Promise((r) => setTimeout(r, 300));
  const got = new Promise((resolve) => { b.once('message', (d) => resolve(String(d))); setTimeout(() => resolve(null), 2000); });
  a.send(JSON.stringify({ type: 'cmd', name: 'zoomIn' }));
  ok((await got)?.includes('zoomIn'), 'the relay survives malformed messages and still passes messages on');
  const closed = new Promise((resolve) => { a.once('close', (code) => resolve(code)); setTimeout(() => resolve(null), 3000); });
  a.send(Buffer.alloc(200 * 1024));
  ok((await closed) === 1009, 'an oversized message closes that connection');
  b.close();
}
