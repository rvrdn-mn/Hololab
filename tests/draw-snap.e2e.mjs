// The eraser (rub out one line, undo brings it back, CLEAR removes all) and snapping a part
// back into an exploded model, both with the mouse like a person.
// Run with `npm run dev` going: node tests/draw-snap.e2e.mjs
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const ok = (c, l) => { console.log(c ? '  ✓' : '  ✗ FAIL', l); if (!c) process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
await page.goto((process.env.APP_URL ?? 'http://localhost:5173/') + '?input=none&autostart&model=engine');
await page.waitForFunction(() => window.hololab?.assembly, null, { timeout: 30000 });
await page.waitForTimeout(5000);
const count = () => page.evaluate(() => window.hololab.strokes.list.length);
const drag = async (x0, y0, x1, y1, steps = 20) => {
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.waitForTimeout(150);
  for (let i = 1; i <= steps; i++) { await page.mouse.move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); await page.waitForTimeout(25); }
  await page.waitForTimeout(150);
  await page.mouse.up();
  // The app sees the release a few frames later (slow in a software-rendered test browser).
  await page.waitForFunction(() => {
    const h = window.hololab;
    return !h.grabber.any && !h.pointer.isPinching && !h.gestures.hands.right.pinching && !h.modes.draw.active && !h.modes.draw.erasing;
  }, null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(300);
};

console.log('eraser');
{
  await page.click('.hb[data-arg="draw"]');
  await page.waitForTimeout(300);
  await drag(380, 260, 620, 260);
  await drag(380, 620, 620, 640);
  ok(await count() === 2, `two lines drawn (${await count()})`);
  await page.click('.hb[data-cmd="eraser"]');
  await page.waitForFunction(() => document.querySelector('.hb[data-cmd="eraser"]').classList.contains('on'), null, { timeout: 4000 }).catch(() => {});
  const st = await page.evaluate(() => ({ mode: window.hololab.mode.name, on: document.querySelector('.hb[data-cmd="eraser"]').classList.contains('on') }));
  ok(st.mode === 'draw' && st.on, 'ERASE turns the eraser on and lights up');
  await drag(500, 240, 500, 280, 6); // rub across the first line only
  ok(await count() === 1, `rubbing across one line erases just that line (${await count()} left)`);
  await page.click('.hb[data-cmd="undo"]');
  await page.waitForTimeout(300);
  ok(await count() === 2, 'UNDO brings the erased line back');
  await page.click('.hb[data-cmd="eraser"]');
  await page.waitForTimeout(200);
  await drag(380, 450, 600, 450);
  ok(await count() === 3, 'ERASE again goes back to drawing');
  await page.click('.hb[data-cmd="clear"]');
  await page.waitForTimeout(300);
  ok(await count() === 0, 'CLEAR removes every line');
  await page.keyboard.press('w');
  await page.waitForTimeout(200);
  ok(await page.evaluate(() => window.hololab.modes.draw.eraser), 'W key turns the eraser on');
  await page.keyboard.press('w');
}

console.log('snap a part back into the exploded model');
{
  await page.click('.hb[data-arg="explode"]');
  await page.evaluate(() => window.hololab.driveExplode(1));
  await page.waitForTimeout(2500);
  // Where a part is on screen now, and where it would be in the closed model.
  const where = (id, e) => page.evaluate(([id, e]) => {
    const h = window.hololab, a = h.assembly, V = window.THREE.Vector3;
    const p = a.parts.find((q) => q.def.id === id);
    const slot = p.slot ?? p.lastSlot;
    a.root.updateWorldMatrix(true, true);
    const centre = p.worldCentre(new V());
    const holder = a.root.localToWorld(p.holder.position.clone());
    const seat = a.root.localToWorld(a.slotPosition(slot, new V(), e));
    const target = seat.add(centre.clone().sub(holder));
    const px = (v) => { const n = v.clone().project(h.world.camera); return [((n.x + 1) / 2) * innerWidth, ((1 - n.y) / 2) * innerHeight]; };
    return { now: px(centre), closed: px(target), state: p.state, slot: slot.id };
  }, [id, e]);
  for (const id of ['piston-2', 'flywheel']) {
    const w = await where(id, 0);
    // Drag it out, let go away from the model, then pick it up and put it where it goes in the closed model.
    await drag(w.now[0], w.now[1], w.now[0] + 60, w.now[1] + 150);
    const moved = await page.evaluate((id) => window.hololab.assembly.parts.find((q) => q.def.id === id).state, id);
    const w2 = await where(id, 0);
    await drag(w2.now[0], w2.now[1], w2.closed[0], w2.closed[1], 25);
    await page.waitForTimeout(800);
    const after = await page.evaluate((id) => { const p = window.hololab.assembly.parts.find((q) => q.def.id === id); return { state: p.state, slot: p.slot?.id }; }, id);
    ok(moved === 'free' && after.state === 'attached', `${id}: taken out (${moved}), then dropped where it goes in the closed model → snaps in (${after.state} ${after.slot ?? ''})`);
  }
  // Also at its spot in the exploded view.
  {
    const w = await where('piston-1', 1);
    await drag(w.now[0], w.now[1], w.now[0] - 50, w.now[1] + 160);
    const w2 = await where('piston-1', 1);
    await drag(w2.now[0], w2.now[1], w2.closed[0], w2.closed[1], 25);
    await page.waitForTimeout(800);
    const st = await page.evaluate(() => window.hololab.assembly.parts.find((q) => q.def.id === 'piston-1').state);
    ok(st === 'attached', `piston-1 dropped at its exploded spot snaps in (${st})`);
  }
}
ok(errors.length === 0, `no page errors ${errors.join(' | ')}`);
await browser.close();
console.log(process.exitCode ? 'FAILED' : 'ALL PASSED');
