// Start-up camera choice: Holo Lab opens the laptop's own camera, never a nearby iPhone
// (Continuity Camera), even when the browser lists the phone first or it was saved before.
// Run with `npm run dev` going: node tests/camera.e2e.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const ok = (c, l) => { console.log(c ? '  ✓' : '  ✗ FAIL', l); if (!c) process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

/** A fake camera list: the phone first, as macOS often reports it. */
function fakeCameras({ labelsBeforePermission, saved }) {
  if (saved) localStorage.setItem('hololab.cameraA', saved);
  const cams = [
    { deviceId: 'phone', label: "iPhone Camera" },
    { deviceId: 'mac', label: 'FaceTime HD Camera' },
  ];
  let granted = labelsBeforePermission;
  window.__camLog = [];
  const md = navigator.mediaDevices;
  md.enumerateDevices = async () => cams.map((c) => ({ kind: 'videoinput', deviceId: c.deviceId, groupId: c.deviceId, label: granted ? c.label : '', toJSON() { return this; } }));
  md.getUserMedia = async (constraints) => {
    granted = true;
    const v = constraints.video || {};
    const want = v.deviceId?.exact ?? v.deviceId;
    // Like a Mac with an iPhone nearby: the browser's default camera is the phone.
    const cam = cams.find((c) => c.deviceId === want) ?? cams[0];
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 360;
    const g = canvas.getContext('2d');
    setInterval(() => { g.fillStyle = `hsl(${Date.now() / 10 % 360},50%,40%)`; g.fillRect(0, 0, 640, 360); }, 33);
    const stream = canvas.captureStream(30);
    const track = stream.getVideoTracks()[0];
    Object.defineProperty(track, 'label', { value: cam.label });
    const settings = track.getSettings.bind(track);
    track.getSettings = () => ({ ...settings(), deviceId: cam.deviceId });
    const entry = { asked: JSON.stringify(v.deviceId ?? v.facingMode ?? null), got: cam.deviceId, stopped: false };
    const stop = track.stop.bind(track);
    track.stop = () => { entry.stopped = true; stop(); };
    window.__camLog.push(entry);
    return stream;
  };
}

async function scenario(name, opts) {
  console.log(name);
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(fakeCameras, opts);
  await page.goto((process.env.APP_URL ?? 'http://localhost:5173/') + '?input=webcam&autostart');
  await page.waitForFunction(() => (window.__camLog?.length ?? 0) > 0, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  const log = await page.evaluate(() => window.__camLog);
  await page.close();
  return log;
}

{
  const log = await scenario('camera permission given before (names visible)', { labelsBeforePermission: true });
  ok(log.length === 1 && log[0].got === 'mac', `opens the laptop camera straight away (${JSON.stringify(log)})`);
}
{
  const log = await scenario('first visit (names hidden until permission)', { labelsBeforePermission: false });
  const live = log.filter((e) => !e.stopped);
  ok(live.length === 1 && live[0].got === 'mac', `ends on the laptop camera, phone closed (${JSON.stringify(log)})`);
}
{
  const log = await scenario('the phone was saved as the camera earlier', { labelsBeforePermission: true, saved: 'phone' });
  const live = log.filter((e) => !e.stopped);
  ok(live.length === 1 && live[0].got === 'mac', `still starts on the laptop camera (${JSON.stringify(log)})`);
}
await browser.close();
console.log(process.exitCode ? 'FAILED' : 'ALL PASSED');
