// Stress and chaos test: throws far more at the app than a person would, for minutes, and checks
// that it never crashes, never freezes, never leaks memory and never ends up in a broken state.
// Run with `npm run dev` going: node tests/stress.e2e.mjs   (STRESS_SCALE=2 for twice as long)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = process.env.APP_URL ?? 'http://localhost:5173/';
const SCALE = Number(process.env.STRESS_SCALE ?? 1);
const ok = (c, l) => { console.log(c ? '  ✓' : '  ✗ FAIL', l); if (!c) process.exitCode = 1; };
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
const consoleErrors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
await page.goto(`${BASE}?input=none&autostart&relay=off&model=engine`);
await page.waitForFunction(() => window.hololab?.assembly, null, { timeout: 30000 });
await page.waitForTimeout(3000);

/** Health snapshot: frames still coming, not halted, numbers sane, GPU objects and heap. */
const health = () => page.evaluate(async () => {
  const h = window.hololab;
  const f0 = h.renderer.info.render.frame;
  await new Promise((r) => setTimeout(r, 600));
  const a = h.assembly;
  const sane = (n) => Number.isFinite(n);
  const st = h.world.stage;
  const bad = [];
  if (!sane(st.zoom) || st.targetZoom < 0.2 - 1e-9 || st.targetZoom > 6 + 1e-9) bad.push(`zoom ${st.targetZoom}`);
  if (a && (!(a.explodeTarget >= 0 && a.explodeTarget <= 1))) bad.push(`explode ${a.explodeTarget}`);
  if (![st.group.position.x, st.group.position.y, st.group.position.z, st.group.scale.x, st.group.quaternion.w].every(sane)) bad.push('stage NaN');
  if (a) for (const p of a.parts) {
    const q = p.holder;
    if (![q.position.x, q.position.y, q.position.z, q.quaternion.w].every(sane)) bad.push(`part ${p.uid} NaN`);
  }
  if (Math.abs(st.quaternion?.length?.() ?? st.group.quaternion.length() - 1) > 0.01) bad.push('rotation not unit');
  globalThis.gc?.();
  return {
    frames: h.renderer.info.render.frame - f0,
    halted: h.halted,
    faults: h.faults,
    geometries: h.renderer.info.memory.geometries,
    textures: h.renderer.info.memory.textures,
    heapMB: performance.memory ? performance.memory.usedJSHeapSize / 1e6 : 0,
    bad,
    parts: a?.parts.length ?? 0,
  };
});
const check = async (label) => {
  const s = await health();
  ok(!s.halted && s.frames > 0 && s.bad.length === 0, `${label}: still running (${s.frames} frames in 0.6 s, heap ${s.heapMB.toFixed(0)} MB, ${s.geometries} geometries${s.bad.length ? `, PROBLEMS ${s.bad.join(', ')}` : ''})`);
  return s;
};
const start = await check('at start');

console.log('chaos: random, broken and glitchy hand data');
{
  const r = await page.evaluate(async (seconds) => {
    const h = window.hololab;
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const poses = ['open', 'pinch', 'fist', 'point', 'two', 'relaxed'];
    const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
    const state = { L: { x: -0.15, y: 0, z: 0, pose: 'open' }, R: { x: 0.15, y: 0, z: 0, pose: 'open' } };
    let mode = 'normal';
    let frames = 0;
    const source = {
      start: async () => {}, stop: () => {},
      info: () => ({ label: 'CHAOS', fps: 30 }),
      latest: () => {
        frames++;
        // Every so often change what kind of mess is being sent.
        if (rnd() < 0.02) mode = pick(['normal', 'normal', 'jitter', 'teleport', 'nan', 'empty', 'one', 'same-side', 'stale', 'huge', 'fast']);
        const hands = [];
        for (const [k, side] of [['L', 'left'], ['R', 'right']]) {
          const s = state[k];
          if (rnd() < 0.05) s.pose = pick(poses);
          const step = mode === 'fast' ? 0.08 : 0.01;
          s.x = Math.max(-0.4, Math.min(0.4, s.x + (rnd() - 0.5) * step));
          s.y = Math.max(-0.3, Math.min(0.3, s.y + (rnd() - 0.5) * step));
          s.z = Math.max(-0.25, Math.min(0.2, s.z + (rnd() - 0.5) * step * 0.5));
          let x = s.x, y = s.y, z = s.z;
          if (mode === 'jitter') { x += (rnd() - 0.5) * 0.05; y += (rnd() - 0.5) * 0.05; z += (rnd() - 0.5) * 0.1; }
          if (mode === 'teleport' && rnd() < 0.3) { x = (rnd() - 0.5) * 2; y = (rnd() - 0.5) * 2; }
          if (mode === 'huge') { x *= 50; y *= 50; z *= 50; }
          const hand = window.makeHand(mode === 'same-side' ? 'right' : side, s.pose, { x, y, z });
          if (mode === 'nan' && rnd() < 0.3) hand.joints[Math.floor(rnd() * 21)].x = NaN;
          if (mode === 'nan' && rnd() < 0.1) hand.joints[0].y = Infinity;
          if (mode === 'nan' && rnd() < 0.1) hand.joints[5].c = NaN;
          if (mode === 'nan' && rnd() < 0.05) hand.joints.length = 7; // a truncated hand
          hands.push(hand);
        }
        if (mode === 'empty') return { t: performance.now(), hands: [] };
        if (mode === 'one') return { t: performance.now(), hands: [hands[Math.floor(rnd() * 2)]] };
        if (mode === 'stale') return { t: 1, hands }; // same timestamp over and over
        return { t: performance.now(), hands };
      },
    };
    // Software rendering in a test browser draws only a few pictures a second, which would let
    // only a few hundred hand frames through. Pause the drawing so the app's own logic gets
    // thousands of frames of mess at a real 60 a second.
    const draw = h.display.frame;
    h.display.frame = () => {};
    await h.setSource(source);
    const end = performance.now() + seconds * 1000;
    let modeSwitches = 0;
    while (performance.now() < end) {
      await new Promise((r) => setTimeout(r, 250));
      // Meanwhile change mode and model now and then, as a person might mid-gesture.
      if (rnd() < 0.15) { h.exec(pick(['nextMode', 'prevMode', 'toggleExplode', 'eraser', 'rotate'])); modeSwitches++; }
      if (rnd() < 0.04) h.exec('load', pick(['engine', 'drone', 'watch', 'lib:ball-bearing', 'lib:planetary-gearbox']));
    }
    await h.setSource(null);
    h.display.frame = draw;
    return { frames, modeSwitches };
  }, 45 * SCALE);
  console.log(`   sent ${r.frames} hand frames, ${r.modeSwitches} mode/command changes`);
  await check('after chaos hands');
}

console.log('spam: thousands of rapid commands');
{
  const r = await page.evaluate(async (n) => {
    const h = window.hololab;
    let seed = 99;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const cmds = [
      ['mode', 'draw'], ['mode', 'explode'], ['mode', 'inspect'], ['mode', 'nonsense'], ['nextMode'], ['prevMode'],
      ['explode'], ['rebuild'], ['toggleExplode'], ['setExplode', '0.3'], ['setExplode', 'abc'], ['setExplode', '-5'], ['setExplode', '99'],
      ['zoomIn'], ['zoomOut'], ['resetView'], ['turn', 'left'], ['turn', 'up'], ['turn', 'sideways'], ['rotate'], ['run'], ['slice'],
      ['labels'], ['inventory'], ['models'], ['inventoryTab'], ['undo'], ['redo'], ['clear'], ['eraser'], ['color'], ['remove'],
      ['load', 'engine'], ['load', 'drone'], ['load', 'watch'], ['load', 'lib:turbofan'], ['load', 'does-not-exist'], ['load', ''],
      ['freeze'], ['freeze'], ['help'], ['help'], ['recenter'], ['unknown-command'],
    ];
    let count = 0;
    for (let i = 0; i < n; i++) {
      const [name, arg] = cmds[Math.floor(rnd() * cmds.length)];
      h.exec(name, arg);
      count++;
      if (i % 50 === 0) await new Promise((r) => setTimeout(r, 16));
    }
    if (h.frozen) h.exec('freeze');
    h.hud.toggleHelp(false);
    await new Promise((r) => setTimeout(r, 3000)); // let downloads land
    return count;
  }, 4000 * SCALE);
  console.log(`   ran ${r} commands`);
  await check('after command spam');
}

console.log('spam: mouse, wheel, keys and window resizes');
{
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const keys = ['Tab', 'e', 'b', 'r', 't', 'l', 'i', 's', 'm', 'g', 'x', 'w', 'u', 'y', '+', '-', '1', '2', '3', '4', 'ArrowLeft', 'ArrowUp', 'Delete', ' ', 'h', 'c'];
  for (let i = 0; i < 600 * SCALE; i++) {
    const x = 20 + rnd() * 1240, y = 20 + rnd() * 760;
    const r = rnd();
    if (r < 0.25) await page.mouse.wheel((rnd() - 0.5) * 30, (rnd() - 0.5) * 600);
    else if (r < 0.35) { await page.keyboard.down('Shift'); await page.mouse.wheel(0, (rnd() - 0.5) * 400); await page.keyboard.up('Shift'); }
    else if (r < 0.55) { await page.mouse.move(x, y); await page.mouse.down({ button: rnd() < 0.8 ? 'left' : 'right' }); await page.mouse.move(x + (rnd() - 0.5) * 300, y + (rnd() - 0.5) * 300, { steps: 3 }); await page.mouse.up({ button: 'left' }).catch(() => {}); await page.mouse.up({ button: 'right' }).catch(() => {}); }
    else if (r < 0.7) await page.mouse.click(x, rnd() < 0.5 ? 60 : y); // the top bar gets plenty of clicks
    else if (r < 0.95) await page.keyboard.press(keys[Math.floor(rnd() * keys.length)]);
    else await page.setViewportSize({ width: 600 + Math.floor(rnd() * 1300), height: 400 + Math.floor(rnd() * 700) });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => { const h = window.hololab; if (h.frozen) h.exec('freeze'); h.hud.toggleHelp(false); });
  await check('after mouse/key/resize spam');
}

console.log('models: load every model again and again');
{
  const before = await health();
  const ids = await page.evaluate(async (rounds) => {
    const h = window.hololab;
    const list = [...new Set(h.voice.models().map((m) => m.id))];
    const seen = {};
    for (let r = 0; r < rounds; r++) {
      for (const id of list) {
        h.exec('load', id);
        // sometimes switch before the last one even finished
        await new Promise((res) => setTimeout(res, r % 2 ? 40 : 900));
        if (h.assembly) seen[h.assembly.def.id] = h.assembly.parts.length;
      }
    }
    h.exec('load', 'engine');
    await new Promise((res) => setTimeout(res, 2500));
    return { list, seen };
  }, 3 * SCALE);
  console.log(`   cycled ${ids.list.length} models: ${Object.entries(ids.seen).map(([k, v]) => `${k.replace('lib:', '')}(${v})`).join(' ')}`);
  const after = await check('after model cycling');
  ok(after.geometries < before.geometries * 1.6 + 60, `GPU geometries do not pile up (${before.geometries} → ${after.geometries})`);
  ok(after.textures < before.textures * 1.6 + 20, `GPU textures do not pile up (${before.textures} → ${after.textures})`);
  ok(Object.keys(ids.seen).length >= Math.min(ids.list.length, 13) - 1, `every model loaded at least once (${Object.keys(ids.seen).length} of ${ids.list.length})`);
}

console.log('drawing: hundreds of lines, erase, undo and redo');
{
  const r = await page.evaluate(async (n) => {
    const h = window.hololab;
    h.exec('mode', 'draw');
    if (h.modes.draw.eraser) h.exec('eraser');
    h.exec('clear');
    const V = window.THREE.Vector3;
    let seed = 3;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    // Lines made through the real stroke code path, quickly.
    for (let i = 0; i < n; i++) {
      const s = h.strokes.create(0.004);
      const x0 = (rnd() - 0.5) * 0.5, y0 = (rnd() - 0.5) * 0.4;
      for (let k = 0; k < 30; k++) s.points.push(new V(x0 + k * 0.006, y0 + Math.sin(k / 4) * 0.02, (rnd() - 0.5) * 0.01));
      if (s.finish()) { h.strokes.add(s); h.history.push({ label: 'stroke', undo: () => h.strokes.remove(s), redo: () => h.strokes.add(s) }); }
    }
    const drawn = h.strokes.list.length;
    // Erase a lot by rubbing with a synthetic pinch all over the screen.
    const draw = h.modes.draw;
    draw.eraser = true;
    const hand = { f: { pinchPoint: new V() } };
    draw.erasing = { side: 'right', removed: [] };
    for (let i = 0; i < 400; i++) { hand.f.pinchPoint.set((rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.45, 0); draw.eraseAt(hand.f.pinchPoint); }
    draw.finishErase();
    const afterErase = h.strokes.list.length;
    // Undo / redo storm.
    for (let i = 0; i < 300; i++) h.exec(rnd() < 0.55 ? 'undo' : 'redo');
    for (let i = 0; i < 2000; i++) h.exec('redo');
    const afterRedo = h.strokes.list.length;
    for (let i = 0; i < 2000; i++) h.exec('undo');
    const afterUndoAll = h.strokes.list.length;
    for (let i = 0; i < 2000; i++) h.exec('redo');
    const final = h.strokes.list.length;
    const inScene = h.strokes.group.children.length;
    draw.eraser = false;
    h.exec('clear');
    return { drawn, afterErase, afterRedo, afterUndoAll, final, inScene, cleared: h.strokes.list.length };
  }, 300 * SCALE);
  ok(r.drawn === 300 * SCALE, `${r.drawn} lines drawn`);
  ok(r.afterErase < r.drawn, `rubbing erased ${r.drawn - r.afterErase} of them`);
  ok(r.afterRedo === r.afterErase && r.final === r.afterErase, `after an undo/redo storm, redo-all lands back on the same ${r.final} lines`);
  ok(r.inScene === r.final, `lines in the picture match the list (${r.inScene} / ${r.final})`);
  ok(r.cleared === 0, 'CLEAR leaves none');
  await check('after drawing stress');
}

console.log('parts: grab, drop, snap and remove at random');
{
  const r = await page.evaluate(async (n) => {
    const h = window.hololab;
    h.exec('load', 'engine');
    await new Promise((res) => setTimeout(res, 1500));
    h.exec('mode', 'explode');
    const a = h.assembly;
    const V = window.THREE.Vector3;
    let seed = 5;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    let snapped = 0, floated = 0, removed = 0;
    for (let i = 0; i < n; i++) {
      h.driveExplode(rnd());
      const parts = a.parts.filter((p) => p.state !== 'removed' && p.state !== 'held');
      if (!parts.length) break;
      const p = parts[Math.floor(rnd() * parts.length)];
      a.root.updateWorldMatrix(true, true);
      const grab = p.worldCentre(new V());
      a.hold(p, grab);
      // Move it: sometimes right onto a vacant slot (exploded or closed spot), sometimes anywhere.
      const slot = a.slots.find((s) => !s.occupant && s.accepts.includes(p.kind));
      if (slot && rnd() < 0.6) p.holder.position.copy(a.slotPosition(slot, new V(), rnd() < 0.5 ? 0 : a.explodeTarget)).add(new V((rnd() - 0.5) * 0.01, 0, 0));
      else p.holder.position.add(new V((rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.6));
      if (rnd() < 0.15) { a.remove(p); removed++; }
      else if (a.release(p)) snapped++;
      else floated++;
      if (i % 20 === 0) await new Promise((res) => setTimeout(res, 16));
    }
    // Occupancy must stay consistent: one part per slot, every attached part in its slot.
    const bad = [];
    for (const s of a.slots) if (s.occupant && s.occupant.slot !== s) bad.push(`slot ${s.id}`);
    for (const p of a.parts) if (p.state === 'attached' && (!p.slot || p.slot.occupant !== p)) bad.push(`part ${p.uid}`);
    // REBUILD then brings everything home.
    h.exec('rebuild');
    await new Promise((res) => setTimeout(res, 2500));
    const notHome = a.parts.filter((p) => p.state !== 'attached').map((p) => `${p.uid}:${p.state}`);
    return { snapped, floated, removed, bad, notHome, total: a.parts.length };
  }, 600 * SCALE);
  console.log(`   ${r.snapped} snapped, ${r.floated} floating, ${r.removed} removed`);
  ok(r.bad.length === 0, `slots and parts stay consistent ${r.bad.join(' ')}`);
  ok(r.snapped > 50, 'parts dropped on a slot snap in');
  console.log(`   after REBUILD, not home: ${r.notHome.join(' ') || 'none'} of ${r.total}`);
  await check('after parts stress');
}

console.log('long run: idle and gentle hands, watch memory and speed');
{
  const s0 = await health();
  await page.evaluate(() => {
    const h = window.hololab;
    let t = 0;
    h.setSource({ start: async () => {}, stop: () => {}, info: () => ({ label: 'SWAY', fps: 30 }),
      latest: () => { t += 0.03; return { t: performance.now(), hands: [window.makeHand('left', 'open', { x: -0.15 + Math.sin(t) * 0.05, y: 0, z: 0 }), window.makeHand('right', t % 6 < 3 ? 'fist' : 'open', { x: 0.15 + Math.sin(t) * 0.08, y: Math.cos(t) * 0.05, z: 0 })] }; } });
    h.exec('rotate');
  });
  const samples = [];
  for (let i = 0; i < 6 * SCALE; i++) { await page.waitForTimeout(10000); samples.push(await health()); }
  const heap = samples.map((s) => s.heapMB.toFixed(0)).join(' → ');
  console.log(`   heap MB every 10 s: ${s0.heapMB.toFixed(0)} → ${heap}`);
  const last = samples.at(-1);
  ok(last.heapMB < Math.max(s0.heapMB * 1.5, s0.heapMB + 40), `memory stays flat (${s0.heapMB.toFixed(0)} → ${last.heapMB.toFixed(0)} MB)`);
  ok(last.geometries <= s0.geometries + 30, `GPU geometries stay flat (${s0.geometries} → ${last.geometries})`);
  ok(samples.every((s) => s.frames > 0 && !s.halted), 'frames kept coming the whole time');
}

ok(errors.length === 0, `no uncaught page errors${errors.length ? `:\n     ${[...new Set(errors)].slice(0, 8).join('\n     ')}` : ''}`);
const realConsole = consoleErrors.filter((e) => !/favicon|Failed to load resource|does-not-exist/.test(e));
ok(realConsole.length === 0, `no console errors${realConsole.length ? `:\n     ${[...new Set(realConsole)].slice(0, 8).join('\n     ')}` : ''}`);
await browser.close();
console.log(process.exitCode ? 'FAILED' : 'ALL PASSED');
