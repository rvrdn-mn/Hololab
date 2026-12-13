// Explode and rebuild with webcam-like hands: the depth from one camera jitters by centimetres
// while the side-to-side position is steady to a few millimetres. Two open hands held still must
// still start the explode, and bringing the hands together must always rebuild the model.
// Run with `npm run dev` going: node tests/spread-rebuild.e2e.mjs   (JITTER=0.01 for shakier hands, in m)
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

const r = await page.evaluate(async (XY) => {
  const h = window.hololab;
  h.setMode('explode', true);
  h.world.stage.reset();
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  let seed = 11;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) - 0.5;
  const scene = { left: null, right: null, xy: XY, z: 0.06 };
  const hand = (side) => {
    const s = scene[side];
    if (!s) return null;
    return window.makeHand(side, 'open', { x: s.x + rnd() * scene.xy, y: s.y + rnd() * scene.xy, z: rnd() * scene.z });
  };
  await h.setSource({
    start: async () => {}, stop: () => {},
    latest: () => ({ t: performance.now(), hands: ['left', 'right'].map(hand).filter(Boolean) }),
    info: () => ({ label: 'WEBCAM-LIKE TEST', fps: 30 }),
  });
  const out = {};
  const until = async (cond, ms) => { for (let t = 0; t < ms && !cond(); t += 50) await wait(50); return cond(); };
  const place = (gap) => { scene.left = { x: -gap / 2, y: 0 }; scene.right = { x: gap / 2, y: 0 }; };
  const move = async (from, to, steps = 20) => { for (let i = 1; i <= steps; i++) { place(from + ((to - from) * i) / steps); await wait(60); } };

  // 1. Two open hands held still, depth jittering ±3 cm: the explode gesture starts.
  h.driveExplode(0);
  place(0.2);
  out.started = await until(() => h.gestures.spread.active, 3000);
  // 2. Pulling them apart explodes the model fully.
  await move(0.2, 0.6);
  await wait(600);
  out.exploded = h.assembly.explodeTarget;
  // 3. Hands out of view, then back in fairly close together (as people do): the gesture starts
  //    again, and bringing them together rebuilds the model completely.
  scene.left = scene.right = null;
  await until(() => !h.gestures.spread.active, 2000);
  place(0.25);
  out.restarted = await until(() => h.gestures.spread.active, 3000);
  await move(0.25, 0.1);
  await wait(600);
  out.rebuilt = h.assembly.explodeTarget;
  // 4. Exploded again, then hands come together and one is lost by the tracker just before they
  //    meet: the model still closes.
  scene.left = scene.right = null;
  await until(() => !h.gestures.spread.active, 2000);
  h.driveExplode(1);
  place(0.3);
  await until(() => h.gestures.spread.active, 3000);
  await move(0.3, 0.15);
  scene.right = null;
  await wait(800);
  out.lost = h.assembly.explodeTarget;
  scene.left = null;
  return out;
}, Number(process.env.JITTER ?? 0.004));
ok(r.started, 'two open hands held still start the explode gesture, even with jittery depth');
ok(r.exploded > 0.99, `pulling them apart explodes fully (${r.exploded.toFixed(2)})`);
ok(r.restarted, 'the gesture starts again with the hands fairly close');
ok(r.rebuilt < 0.01, `bringing the hands together rebuilds the model (${r.rebuilt.toFixed(2)})`);
ok(r.lost < 0.01, `a hand lost just before they meet still leaves the model closed (${r.lost.toFixed(2)})`);
ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);
console.log(process.exitCode ? 'FAILED' : 'ALL PASSED');
await browser.close();
