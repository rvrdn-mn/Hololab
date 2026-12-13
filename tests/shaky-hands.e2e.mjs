// Shaky webcam hands: real tracking jitters by a centimetre or two, drops a hand for a frame,
// and now and then misreads a pose. None of that may explode, un-explode or turn the model.
// Run with `npm run dev` going: node tests/shaky-hands.e2e.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.APP_URL ?? 'http://localhost:5173/';
const ok = (c, l) => { console.log(c ? '  ✓' : '  ✗ FAIL', l); if (!c) process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${BASE}?input=none&autostart&relay=off&model=engine`);
await page.waitForFunction(() => window.hololab?.assembly && window.makeHand, null, { timeout: 30000 });
await page.waitForTimeout(2000);

const r = await page.evaluate(async () => {
  const h = window.hololab;
  h.setMode('explode', true);
  h.inventory.close?.();
  h.world.stage.reset();
  h.driveExplode(0.4);
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  // Scripted hands: `left`/`right` are { pose, x, y } or null; jitter is added on every frame.
  const scene = { left: null, right: null, jitter: 0.015, drop: 0, misread: 0 };
  const hand = (side) => {
    const s = scene[side];
    if (!s || Math.random() < scene.drop) return null;
    const pose = Math.random() < scene.misread ? 'relaxed' : s.pose;
    return window.makeHand(side, pose, { x: s.x + rnd() * scene.jitter, y: s.y + rnd() * scene.jitter, z: rnd() * scene.jitter });
  };
  let starts = 0;
  let ends = 0;
  h.gestures.on('spreadstart', () => starts++);
  h.gestures.on('spreadend', () => ends++);
  await h.setSource({
    start: async () => {}, stop: () => {},
    latest: () => ({ t: performance.now(), hands: ['left', 'right'].map(hand).filter(Boolean) }),
    info: () => ({ label: 'SHAKY TEST', fps: 30 }),
  });
  const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w))) * 180 / Math.PI;
  const out = {};

  // 1. Two open palms held "still" for 6 s: ±7 mm jitter, 1 in 25 frames drops a hand,
  //    1 in 30 frames misreads a pose. The explode must stay where it was.
  Object.assign(scene, { left: { pose: 'open', x: -0.13, y: 0 }, right: { pose: 'open', x: 0.13, y: 0 }, drop: 0.04, misread: 0.033 });
  const e0 = h.assembly.explodeTarget;
  let lo = e0;
  let hi = e0;
  for (let i = 0; i < 60; i++) { await wait(100); lo = Math.min(lo, h.assembly.explodeTarget); hi = Math.max(hi, h.assembly.explodeTarget); }
  out.palms = { e0, lo, hi, starts, ends };

  // 2. Then a real spread, still with the same noise: it must follow.
  for (let i = 1; i <= 15; i++) { scene.left.x = -0.13 - 0.01 * i; scene.right.x = 0.13 + 0.01 * i; await wait(70); }
  await wait(800);
  out.spreadTo = h.assembly.explodeTarget;
  Object.assign(scene, { left: null, right: null, drop: 0, misread: 0 });
  await wait(800);

  // 3. One fist held still with ±5 mm jitter for 4 s: the model must not drift round.
  h.world.stage.reset();
  await wait(300);
  scene.jitter = 0.01;
  scene.right = { pose: 'fist', x: 0.05, y: 0 };
  await wait(600); // grip settles
  const q0 = h.world.stage.targetQuat.clone();
  await wait(4000);
  out.stillTurn = angle(q0, h.world.stage.targetQuat);

  // 4. Then drag the fist 15 cm sideways: it must turn clearly.
  const q1 = h.world.stage.targetQuat.clone();
  for (let i = 1; i <= 15; i++) { scene.right.x = 0.05 + 0.01 * i; await wait(50); }
  await wait(300);
  out.dragTurn = angle(q1, h.world.stage.targetQuat);

  // 5. Open the hand: no jolt, and no spin carrying on afterwards.
  const q2 = h.world.stage.targetQuat.clone();
  scene.right.pose = 'open';
  await wait(300);
  const q3 = h.world.stage.targetQuat.clone();
  await wait(1500);
  out.releaseJolt = angle(q2, q3);
  out.afterSpin = angle(q3, h.world.stage.targetQuat);
  scene.right = null;
  await wait(300);
  await h.setSource(null);
  return out;
});

const p = r.palms;
ok(p.hi - p.lo < 0.03, `shaky open palms held still: explode stays put (moved between ${p.lo.toFixed(3)} and ${p.hi.toFixed(3)}, started ${p.starts}×, ended ${p.ends}×)`);
ok(r.spreadTo > p.hi + 0.2, `a real spread with the same noise still explodes (to ${r.spreadTo.toFixed(2)})`);
ok(r.stillTurn < 3, `a shaky fist held still barely turns the model (${r.stillTurn.toFixed(1)}°)`);
ok(r.dragTurn > 25, `dragging the fist turns the model (${r.dragTurn.toFixed(0)}°)`);
ok(r.releaseJolt < 6 && r.afterSpin < 3, `opening the fist: no jolt (${r.releaseJolt.toFixed(1)}°) and no spin afterwards (${r.afterSpin.toFixed(1)}°)`);
ok(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
await browser.close();
console.log(process.exitCode ? 'FAILED' : 'ALL PASSED');
