// Camera trouble: every way the camera can fail must leave the lab usable with a clear message,
// never a crash or a frozen page. Run with `npm run dev` going: node tests/camera-faults.e2e.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.APP_URL ?? 'http://localhost:5173/';
const ok = (c, l) => { console.log(c ? '  ✓' : '  ✗ FAIL', l); if (!c) process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

/** Installed before the page loads: a scripted camera that fails in the way `fault` names. */
function fakeCamera(fault) {
  const cams = {
    normal: [{ deviceId: 'phone', label: 'iPhone Camera' }, { deviceId: 'mac', label: 'FaceTime HD Camera' }],
    'phone-only': [{ deviceId: 'phone', label: 'iPhone Camera' }],
    none: [],
    'laptop-broken': [{ deviceId: 'phone', label: 'iPhone Camera' }, { deviceId: 'mac', label: 'FaceTime HD Camera' }],
    'enumerate-throws': [{ deviceId: 'mac', label: 'FaceTime HD Camera' }],
    'unplugged-later': [{ deviceId: 'mac', label: 'FaceTime HD Camera' }],
    'saved-gone': [{ deviceId: 'mac', label: 'FaceTime HD Camera' }],
    // First visit: names hidden until permission, the browser's default is a phone whose
    // Continuity Camera name has no "iPhone" in it.
    'first-visit-odd-phone': [{ deviceId: 'phone', label: '15 Pro Camera' }, { deviceId: 'mac', label: 'MacBook Pro Camera' }],
  }[fault] ?? [];
  let granted = fault !== 'first-visit-odd-phone';
  if (fault === 'saved-gone') localStorage.setItem('hololab.cameraA', 'unplugged-usb-cam');
  window.__opened = [];
  window.__tracks = [];
  if (fault === 'no-api') {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    return;
  }
  const md = navigator.mediaDevices;
  md.enumerateDevices = async () => {
    if (fault === 'enumerate-throws') throw new Error('enumerate failed');
    return cams.map((c) => ({ kind: 'videoinput', deviceId: granted ? c.deviceId : '', groupId: '', label: granted ? c.label : '', toJSON() { return this; } }));
  };
  const fail = (name, msg) => { const e = new Error(msg); e.name = name; throw e; };
  md.getUserMedia = async (constraints) => {
    const v = constraints.video || {};
    const want = v.deviceId?.exact ?? v.deviceId;
    if (fault === 'denied') fail('NotAllowedError', 'Permission denied');
    if (fault === 'busy') fail('NotReadableError', 'Could not start video source');
    if (fault === 'none') fail('NotFoundError', 'Requested device not found');
    if (v.deviceId?.exact && !cams.some((c) => c.deviceId === want)) fail('OverconstrainedError', 'no such device');
    if (fault === 'laptop-broken' && want === 'mac') fail('NotReadableError', 'Could not start video source');
    const cam = cams.find((c) => c.deviceId === want) ?? cams[0];
    granted = true;
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 360;
    const g = canvas.getContext('2d');
    setInterval(() => { g.fillStyle = `hsl(${(Date.now() / 10) % 360},50%,40%)`; g.fillRect(0, 0, 640, 360); }, 33);
    const stream = canvas.captureStream(30);
    const track = stream.getVideoTracks()[0];
    Object.defineProperty(track, 'label', { value: cam.label });
    const settings = track.getSettings.bind(track);
    track.getSettings = () => ({ ...settings(), deviceId: cam.deviceId });
    window.__opened.push(cam.deviceId);
    window.__tracks.push(track);
    return stream;
  };
}

async function scenario(fault, expect) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.addInitScript(fakeCamera, fault);
  await page.goto(`${BASE}?input=webcam&autostart&relay=off&model=engine`);
  await page.waitForFunction(() => window.hololab?.assembly, null, { timeout: 30000 });
  await page.waitForTimeout(4000);
  let during = null;
  if (fault === 'unplugged-later') {
    // What a real unplug does: the track stops and fires "ended".
    await page.evaluate(() => window.__tracks.forEach((t) => { t.stop(); t.dispatchEvent(new Event('ended')); }));
    await page.waitForTimeout(700);
    during = await page.evaluate(() => ({ status: window.hololab.source.info().status ?? '', problem: !!window.hololab.source.info().problem, hands: window.hololab.source.latest()?.hands.length ?? 0 }));
    await page.waitForTimeout(4000); // it tries again every 2 s
  }
  const s = await page.evaluate(async () => {
    const h = window.hololab;
    const f0 = h.renderer.info.render.frame;
    await new Promise((r) => setTimeout(r, 500));
    const info = h.source?.info?.();
    return {
      frames: h.renderer.info.render.frame - f0,
      toast: (document.querySelector('.toast')?.textContent ?? '') + ' | ' + (document.querySelector('.alert.show')?.textContent ?? ''),
      status: info?.status ?? '',
      problem: !!info?.problem,
      opened: window.__opened ?? [],
      hands: h.gestures.anyPresent,
    };
  });
  // Keyboard and mouse must still work: zoom in with the + key.
  const z0 = await page.evaluate(() => window.hololab.world.stage.targetZoom);
  await page.keyboard.press('+');
  const z1 = await page.evaluate(() => window.hololab.world.stage.targetZoom);
  const verdict = expect(s, during);
  ok(s.frames > 0 && z1 > z0 && errors.length === 0 && verdict.pass, `${fault}: ${verdict.what} (toast "${s.toast.slice(0, 90)}", status "${s.status}", opened ${JSON.stringify(s.opened)}${errors.length ? `, ERRORS ${errors.join(' | ')}` : ''})`);
  await page.close();
}

const msg = (re) => (s) => ({ pass: re.test(s.toast), what: `clear message matching ${re}` });
await scenario('denied', msg(/permission|blocked/i));
await scenario('busy', msg(/busy/i));
await scenario('none', msg(/no camera/i));
await scenario('no-api', msg(/secure page|camera/i));
await scenario('phone-only', (s) => ({ pass: s.opened.at(-1) === 'phone', what: 'with only a phone, uses the phone' }));
await scenario('laptop-broken', (s) => ({ pass: s.opened.length >= 1 && !/hand tracking is off/i.test(s.toast), what: 'laptop camera fails to open → falls back to another camera instead of giving up' }));
await scenario('enumerate-throws', (s) => ({ pass: s.opened.length === 1 && !/hand tracking is off/i.test(s.toast), what: 'camera list unavailable → still opens a camera' }));
await scenario('saved-gone', (s) => ({ pass: s.opened.at(-1) === 'mac' && !/hand tracking is off/i.test(s.toast), what: 'saved camera unplugged → opens the laptop camera' }));
await scenario('first-visit-odd-phone', (s) => ({ pass: s.opened.at(-1) === 'mac' && s.opened.length <= 2, what: 'first visit, browser hands out a phone not named "iPhone" → moves to the laptop camera' }));
await scenario('unplugged-later', (s, d) => ({
  pass: d.problem && /DISCONNECTED/.test(d.status) && d.hands === 0 && s.opened.length === 2 && !s.problem,
  what: `camera unplugged mid-session → says "${d.status}" with no hands, then reconnects by itself`,
}));
await browser.close();
console.log(process.exitCode ? 'FAILED' : 'ALL PASSED');
