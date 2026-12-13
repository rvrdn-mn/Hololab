// Browser-console test harness. Paste into DevTools on a running Holo Lab page
// (ideally `?input=none&autostart=1&model=engine`). It replaces the clock with a fake one and
// steps the app frame by frame, so mouse-driven gestures can be scripted deterministically:
//   T.frames(120); const [x, y] = T.xy('piston-1'); T.drag(x, y, x - 200, y); hololab.assembly.parts[1].state
(() => {
  let fake = performance.now();
  performance.now = () => fake;
  const h = window.hololab;
  window.T = {
    /** Advance the app by n frames of 1/60 s. */
    frames(n) {
      for (let i = 0; i < n; i++) {
        fake += 16.667;
        h.tick(fake);
      }
    },
    ev(type, x, y, button = 0) {
      const c = document.getElementById('stage');
      const e = new PointerEvent(type, {
        clientX: x, clientY: y, button, buttons: type === 'pointerup' ? 0 : 1,
        bubbles: true, pointerId: 1, pointerType: 'mouse',
      });
      (type === 'pointerdown' ? c : window).dispatchEvent(e);
    },
    /** Press at (x0, y0), move to (x1, y1) over `steps` frames, release. Few steps = a flick. */
    drag(x0, y0, x1, y1, steps = 30, hold = 8, button = 0) {
      T.ev('pointermove', x0, y0);
      T.ev('pointerdown', x0, y0, button);
      T.frames(hold);
      for (let i = 1; i <= steps; i++) {
        T.ev('pointermove', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, button);
        T.frames(1);
      }
      if (hold) T.frames(hold);
      T.ev('pointerup', x1, y1, button);
      T.frames(14);
    },
    /** Screen position of a part (by def id or uid). */
    xy(id) {
      const p = h.assembly.parts.find((q) => q.def.id === id || q.uid === id);
      return T.wxy(p.worldCentre(h.world.camera.position.clone()));
    },
    /** Screen position of a world point. */
    wxy(world) {
      const v = world.clone().project(h.world.camera);
      return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight];
    },
  };
})();
