import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TUNING } from '../src/config';
import { OneEuro } from '../src/core/filters';
import { simplify } from '../src/core/strokes';
import { parseVoice } from '../src/core/voice';
import { GestureEngine, type GestureEvents } from '../src/gestures/engine';
import { extractFeatures, isFist, isOpen, isPalmUp, isPinch, isPoint, isTwoFinger } from '../src/gestures/rules';
import { makeHand, type Pose } from '../src/input/handPose';
import { composeHand, palmScale, scaleToDepth, DEFAULT_CALIBRATION } from '../src/input/monoDepth';
import type { Hand, HandFrame } from '../src/types';

const at = (x: number, y = 0, z = 0) => ({ x, y, z });

/** Drive an engine with a scripted sequence of frames at 30 Hz. */
function run(engine: GestureEngine, frames: Hand[][], startT = 0): number {
  let t = startT;
  for (const hands of frames) {
    t += 1000 / 30;
    engine.update({ t, hands } as HandFrame);
  }
  return t;
}
const repeat = <T>(n: number, fn: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => fn(i));

function record(engine: GestureEngine): string[] {
  const log: string[] = [];
  const names: (keyof GestureEvents)[] = [
    'pinchstart', 'pinchend', 'flick', 'doublepinch', 'fiststart', 'fistend', 'swipe', 'twoswipe',
    'pointhold', 'palmup', 'palmdown', 'spreadstart', 'spreadend', 'twiststart', 'twistend',
  ];
  for (const n of names) engine.on(n, () => log.push(n));
  return log;
}

describe('rules', () => {
  const f = (pose: Pose, side: 'left' | 'right' = 'right') => extractFeatures(makeHand(side, pose, at(0)));

  it('classifies the synthetic poses', () => {
    expect(isOpen(f('open'))).toBe(true);
    expect(isPinch(f('open'), false)).toBe(false);
    expect(isPinch(f('pinch'), false)).toBe(true);
    expect(isFist(f('pinch'))).toBe(false);
    expect(isFist(f('fist'))).toBe(true);
    expect(isPinch(f('fist'), false)).toBe(false);
    expect(isPoint(f('point'))).toBe(true);
    expect(isPoint(f('open'))).toBe(false);
    expect(isTwoFinger(f('two'))).toBe(true);
    // The release pose of the mouse fallback must be neutral: no gesture at all.
    const relaxed = f('relaxed');
    expect([isOpen(relaxed), isFist(relaxed), isPinch(relaxed, true), isPoint(relaxed), isTwoFinger(relaxed)]).toEqual([false, false, false, false, false]);
  });

  it('applies pinch hysteresis (on below pinchOn, off above pinchOff)', () => {
    const feat = f('open');
    feat.indexReach = 1;
    feat.pinchRatio = (TUNING.pinchOn + TUNING.pinchOff) / 2;
    expect(isPinch(feat, false)).toBe(false);
    expect(isPinch(feat, true)).toBe(true);
    feat.pinchRatio = TUNING.pinchOff + 0.01;
    expect(isPinch(feat, true)).toBe(false);
    feat.pinchRatio = TUNING.pinchOn - 0.01;
    expect(isPinch(feat, false)).toBe(true);
  });

  it('palm normal points into the scene for both hands, and palm-up is detected', () => {
    expect(f('open', 'right').normal.z).toBeLessThan(-0.9);
    expect(f('open', 'left').normal.z).toBeLessThan(-0.9);
    // Rotate the hand so the palm faces up.
    const up = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    expect(isPalmUp(extractFeatures(makeHand('left', 'open', at(0), up)))).toBe(true);
    expect(isPalmUp(f('open', 'left'))).toBe(false);
  });
});

describe('gesture engine', () => {
  it('confirms a pinch only after 3 consecutive frames', () => {
    const e = new GestureEngine();
    const log = record(e);
    run(e, repeat(2, () => [makeHand('right', 'pinch', at(0.1))]));
    expect(log).toEqual([]);
    run(e, [[makeHand('right', 'pinch', at(0.1))]]);
    expect(log).toEqual(['pinchstart']);
    expect(e.hands.right.pinching).toBe(true);
  });

  it('a single noisy frame does not break a pinch', () => {
    const e = new GestureEngine();
    const log = record(e);
    run(e, [
      ...repeat(5, () => [makeHand('right', 'pinch', at(0))]),
      [makeHand('right', 'relaxed', at(0))],
      ...repeat(5, () => [makeHand('right', 'pinch', at(0))]),
    ]);
    expect(log).toEqual(['pinchstart']);
  });

  it('reports a flick when released while moving fast', () => {
    const e = new GestureEngine();
    const log = record(e);
    let velocity = new THREE.Vector3();
    e.on('flick', (ev) => (velocity = ev.velocity));
    run(e, [
      ...repeat(5, () => [makeHand('right', 'pinch', at(0))]),
      ...repeat(6, (i) => [makeHand('right', 'pinch', at(0.07 * (i + 1)))]), // 2.1 m/s
      ...repeat(4, (i) => [makeHand('right', 'relaxed', at(0.42 + 0.07 * (i + 1)))]),
    ]);
    expect(log).toContain('flick');
    expect(velocity.x).toBeGreaterThan(TUNING.flickSpeed);
  });

  it('a slow release is not a flick', () => {
    const e = new GestureEngine();
    const log = record(e);
    run(e, [...repeat(6, () => [makeHand('right', 'pinch', at(0))]), ...repeat(5, () => [makeHand('right', 'relaxed', at(0))])]);
    expect(log).toEqual(['pinchstart', 'pinchend']);
  });

  it('detects a double pinch', () => {
    const e = new GestureEngine();
    const log = record(e);
    const tap = [...repeat(4, () => [makeHand('right', 'pinch', at(0))]), ...repeat(4, () => [makeHand('right', 'relaxed', at(0))])];
    run(e, [...tap, ...tap]);
    expect(log.filter((n) => n === 'doublepinch')).toHaveLength(1);
  });

  it('fist outranks pinch and reports wrist rotation', () => {
    const e = new GestureEngine();
    const log = record(e);
    const turn = (deg: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(deg));
    run(e, repeat(5, () => [makeHand('right', 'fist', at(0))]));
    expect(log).toEqual(['fiststart']);
    run(e, [[makeHand('right', 'fist', at(0), turn(10))]], 200);
    const angle = 2 * Math.acos(Math.min(Math.abs(e.hands.right.deltaQuat.w), 1));
    expect(THREE.MathUtils.radToDeg(angle)).toBeCloseTo(10, 0);
  });

  it('two open hands spread: delta follows the palm distance', () => {
    const e = new GestureEngine();
    const log = record(e);
    const pair = (half: number) => [makeHand('left', 'open', at(-half)), makeHand('right', 'open', at(half))];
    let t = run(e, repeat(8, () => pair(0.1)));
    expect(e.spread.active).toBe(true);
    t = run(e, repeat(10, (i) => pair(0.1 + 0.008 * (i + 1))), t);
    // 16 cm further apart, less the 3 cm of slack before it follows.
    expect(e.spread.delta).toBeCloseTo(0.16 - TUNING.spreadSlack, 2);
    expect(log).toContain('spreadstart');
    expect(log).not.toContain('swipe'); // two open hands never swipe
  });

  it('two open hands waving about do not start an explode', () => {
    const e = new GestureEngine();
    const log = record(e);
    // Both hands open and in view, but moving quickly the whole time.
    run(e, repeat(60, (i) => [
      makeHand('left', 'open', at(-0.15 + 0.06 * Math.sin(i * 0.9), 0.04 * Math.cos(i * 0.7))),
      makeHand('right', 'open', at(0.15 + 0.06 * Math.sin(i * 1.1 + 1), 0.04 * Math.sin(i * 0.8))),
    ]));
    expect(log).not.toContain('spreadstart');
  });

  it('small wobble of open hands leaves the explode alone; a real move needs the slack first', () => {
    const e = new GestureEngine();
    const pair = (half: number) => [makeHand('left', 'open', at(-half)), makeHand('right', 'open', at(half))];
    let t = run(e, repeat(8, () => pair(0.12)));
    expect(e.spread.active).toBe(true);
    // ±1 cm per hand (±2 cm gap) back and forth: under the 3 cm slack.
    for (let i = 0; i < 40; i++) {
      t = run(e, [pair(0.12 + 0.01 * Math.sin(i * 0.8))], t);
      expect(e.spread.delta).toBe(0);
    }
    // Apart by 10 cm: follows (less the slack). Back together by 2 cm: stays put.
    t = run(e, repeat(10, (i) => pair(0.12 + 0.005 * (i + 1))), t);
    const out = e.spread.delta;
    expect(out).toBeCloseTo(0.1 - TUNING.spreadSlack, 2);
    t = run(e, [pair(0.16)], t);
    expect(e.spread.delta).toBeCloseTo(out, 5);
  });

  it('two pinching hands twist: rotation and scale per frame', () => {
    const e = new GestureEngine();
    record(e);
    const pair = (angle: number, half: number) => [
      makeHand('left', 'pinch', at(-Math.cos(angle) * half, -Math.sin(angle) * half)),
      makeHand('right', 'pinch', at(Math.cos(angle) * half, Math.sin(angle) * half)),
    ];
    const t = run(e, repeat(5, () => pair(0, 0.15)));
    expect(e.twist.active).toBe(true);
    run(e, [pair(0.1, 0.18)], t);
    const q = e.twist.rotation;
    expect(2 * Math.acos(Math.min(Math.abs(q.w), 1))).toBeCloseTo(0.1, 1);
    expect(e.twist.scale).toBeGreaterThan(1.1);
  });

  it('two fists stretch: apart zooms in, together zooms out, and it is not a spread', () => {
    const e = new GestureEngine();
    const log = record(e);
    const pair = (half: number) => [makeHand('left', 'fist', at(-half)), makeHand('right', 'fist', at(half))];
    let t = run(e, repeat(5, () => pair(0.12)));
    expect(e.stretch.active).toBe(true);
    expect(e.spread.active).toBe(false);
    t = run(e, [pair(0.14)], t);
    expect(e.stretch.scale).toBeGreaterThan(1.05);
    t = run(e, [pair(0.12)], t);
    expect(e.stretch.scale).toBeLessThan(0.95);
    run(e, [pair(0.12)], t);
    expect(e.stretch.scale).toBe(1); // still fists do not creep
    expect(log).not.toContain('spreadstart');
  });

  it('a hand with broken numbers is ignored, never spread into the state', () => {
    const e = new GestureEngine();
    const good = () => [makeHand('left', 'fist', at(-0.12)), makeHand('right', 'fist', at(0.12))];
    let t = run(e, repeat(5, good));
    const bad = good();
    bad[0]!.joints[4]!.x = NaN;
    bad[1]!.joints[0]!.y = Infinity;
    t = run(e, [bad, bad], t);
    t = run(e, [good()], t);
    expect(Number.isFinite(e.stretch.scale)).toBe(true);
    expect(Number.isFinite(e.hands.left.f.palm.x)).toBe(true);
    expect(Number.isFinite(e.hands.right.delta.length())).toBe(true);
  });

  it('two still fists with webcam-like jitter barely zoom', () => {
    const e = new GestureEngine();
    let seed = 42;
    const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) * 0.004; // ±2 mm
    const pair = () => [makeHand('left', 'fist', at(-0.12 + noise(), noise())), makeHand('right', 'fist', at(0.12 + noise(), noise()))];
    let t = run(e, repeat(5, pair));
    expect(e.stretch.active).toBe(true);
    let zoom = 1;
    for (let i = 0; i < 300; i++) {
      t = run(e, [pair()], t);
      zoom *= e.stretch.scale;
    }
    expect(zoom).toBeGreaterThan(0.9);
    expect(zoom).toBeLessThan(1.1);
  });

  it('an open palm swipe switches direction with the hand', () => {
    const e = new GestureEngine();
    const dirs: number[] = [];
    e.on('swipe', (ev) => dirs.push(ev.dir));
    let t = run(e, repeat(5, () => [makeHand('right', 'open', at(0))]));
    t = run(e, repeat(6, (i) => [makeHand('right', 'open', at(0.06 * (i + 1)))]), t);
    expect(dirs).toEqual([1]);
  });

  it('point and hold fires once after one second of stillness', () => {
    const e = new GestureEngine();
    const log = record(e);
    run(e, repeat(20, () => [makeHand('right', 'point', at(0))]));
    expect(log).not.toContain('pointhold');
    expect(e.hands.right.pointProgress).toBeGreaterThan(0.4);
    run(e, repeat(30, () => [makeHand('right', 'point', at(0))]), 700);
    expect(log.filter((n) => n === 'pointhold')).toHaveLength(1);
  });

  it('left palm up for 0.5 s opens the inventory; turning away closes it', () => {
    const e = new GestureEngine();
    const log = record(e);
    const up = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const t = run(e, repeat(22, () => [makeHand('left', 'open', at(0), up)]));
    expect(log).toContain('palmup');
    run(e, repeat(6, () => [makeHand('left', 'open', at(0))]), t);
    expect(log).toContain('palmdown');
  });

  it('releases everything when the hand disappears', () => {
    const e = new GestureEngine();
    const log = record(e);
    const t = run(e, repeat(5, () => [makeHand('right', 'pinch', at(0))]));
    run(e, repeat(12, () => []), t);
    expect(log).toEqual(['pinchstart', 'pinchend']);
    expect(e.hands.right.present).toBe(false);
  });
});

describe('real-hand regressions', () => {
  it('an OK sign with wildly wrong fingertip depth still reads as a pinch (mono)', () => {
    // Measured from a photo: tips 1.4 cm apart across the image, 5.7 cm apart in estimated depth.
    const hand = makeHand('right', 'pinch', at(0));
    hand.joints[4]!.z += 0.03;
    hand.joints[8]!.z -= 0.027;
    expect(isPinch(extractFeatures(hand), false)).toBe(true);
    // With measured depth (stereo / XR) the same gap is real, so it is not a pinch.
    expect(isPinch(extractFeatures({ ...hand, depth: 'stereo' }), false)).toBe(false);
  });

  it('feature values measured on real photos classify correctly', () => {
    const f = extractFeatures(makeHand('right', 'open', at(0)));
    // Real fist: curl 0.70–0.83, fingertips 0.72–0.81 palm widths from the palm centre.
    Object.assign(f, { curl: [0.7, 0.7, 0.71, 0.83], tipDist: [0.72, 0.78, 0.75, 0.81], pinchRatio: 0.63, indexReach: 0.72 });
    expect([isFist(f), isOpen(f), isPinch(f, false)]).toEqual([true, false, false]);
    // Real relaxed open hand: curl 1.22–1.30.
    Object.assign(f, { curl: [1.22, 1.29, 1.3, 1.29], tipDist: [1.71, 1.82, 1.62, 1.38], pinchRatio: 1.63, indexReach: 1.71 });
    expect([isFist(f), isOpen(f), isPinch(f, false)]).toEqual([false, true, false]);
    // Real OK sign: index half curled (1.02), other three extended, tips together.
    Object.assign(f, { curl: [1.02, 1.37, 1.39, 1.41], tipDist: [1.47, 2.13, 2.05, 1.64], pinchRatio: 0.24, indexReach: 1.47 });
    expect([isFist(f), isOpen(f), isPinch(f, false)]).toEqual([false, false, true]);
  });
});

describe('filters, strokes, voice, mono depth', () => {
  it('One Euro removes jitter but keeps up with fast motion', () => {
    const f = new OneEuro(1.6, 6);
    let out = 0;
    for (let i = 0; i < 60; i++) out = f.filter(0.5 + (i % 2 ? 0.002 : -0.002), 1 / 30);
    expect(Math.abs(out - 0.5)).toBeLessThan(0.001);
    for (let i = 0; i < 6; i++) out = f.filter(0.5 + 0.05 * (i + 1), 1 / 30); // 1.5 m/s
    expect(out).toBeGreaterThan(0.72);
  });

  it('RDP drops collinear points and keeps corners', () => {
    const pts = [0, 1, 2, 3, 4].map((i) => new THREE.Vector3(i * 0.01, 0, 0));
    pts.push(new THREE.Vector3(0.04, 0.03, 0));
    expect(simplify(pts, 0.001)).toHaveLength(3);
  });

  it('parses the voice vocabulary', () => {
    expect(parseVoice('please load the engine')).toEqual({ name: 'load', arg: 'engine' });
    expect(parseVoice('Explode')).toEqual({ name: 'explode' });
    expect(parseVoice('draw mode')).toEqual({ name: 'mode', arg: 'draw' });
    expect(parseVoice('zoom in')).toEqual({ name: 'zoomIn' });
    expect(parseVoice('reset view')).toEqual({ name: 'resetView' });
    expect(parseVoice('what a lovely day')).toBeNull();
    for (const p of ['rebuild', 'clear', 'undo', 'save', 'rotate', 'inventory', 'freeze', 'slice', 'run', 'snapshot', 'record']) {
      expect(parseVoice(p), p).not.toBeNull();
    }
  });

  it('palm scale → depth: closer hands map deeper into the scene, and the hand keeps its shape', () => {
    // Fake a camera: project a metric hand at distance d with focal length 1.2 image heights.
    const project = (d: number) => {
      const hand = makeHand('right', 'open', at(0));
      const world = hand.joints.map((j) => ({ x: -j.x, y: -j.y, z: j.z })); // workspace → camera frame
      const aspect = 16 / 9;
      const image = world.map((w) => ({ x: 0.5 + (w.x * 1.2) / d / aspect, y: 0.5 + (w.y * 1.2) / d, z: 0 }));
      return { image, world, aspect };
    };
    const near = project(0.3);
    const far = project(0.65);
    const sNear = palmScale(near.image, near.world, near.aspect);
    const sFar = palmScale(far.image, far.world, far.aspect);
    expect(sNear).toBeCloseTo(1.2 / 0.3, 1);
    expect(scaleToDepth(sNear, DEFAULT_CALIBRATION)).toBeLessThan(scaleToDepth(sFar, DEFAULT_CALIBRATION));
    for (const scale of [0, sNear]) {
      // scale 0 = world landmarks only; otherwise the image landmarks give the shape.
      const hand = composeHand('right', near.image, near.world, near.aspect, -0.1, 1, 'mono', scale);
      const f = extractFeatures(hand);
      expect(isOpen(f)).toBe(true);
      expect(f.palm.z).toBeCloseTo(-0.1, 2);
      expect(f.palmWidth).toBeCloseTo(0.06, 2); // metric size is preserved either way
    }
  });
});
