import { describe, expect, it } from 'vitest';
import { decodeFrame, encodeFrame } from '../src/input/codec';
import { makeHand } from '../src/input/handPose';
import { rigToWorkspace } from '../src/input/stereo';
import { epipolarError, project, reprojectionError, toCam2, triangulate, undistort, type Mat3, type StereoCalib, type Vec3 } from '../src/input/stereoMath';
import { XR_TO_MEDIAPIPE } from '../src/input/webxr';

// A plausible rig: two 720p webcams 12 cm apart, camera 2 toed in by 3°.
const a = (3 * Math.PI) / 180;
const calib: StereoCalib = {
  K1: [[920, 0, 640], [0, 920, 360], [0, 0, 1]],
  D1: [-0.08, 0.05, 0.001, -0.0005, 0.01],
  K2: [[935, 0, 652], [0, 933, 349], [0, 0, 1]],
  D2: [-0.1, 0.07, -0.001, 0.0008, 0.0],
  R: [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]] as Mat3,
  T: [-120, 1.5, 4],
  rms: 0.3,
  imageSize: [1280, 720],
};

function observe(X: Vec3): { px1: [number, number]; px2: [number, number] } {
  return { px1: project(X, calib.K1, calib.D1), px2: project(toCam2(X, calib.R, calib.T), calib.K2, calib.D2) };
}

function solve(px1: [number, number], px2: [number, number]): Vec3 | null {
  const [x1, y1] = undistort(px1[0], px1[1], calib.K1, calib.D1);
  const [x2, y2] = undistort(px2[0], px2[1], calib.K2, calib.D2);
  return triangulate(x1, y1, x2, y2, calib.R, calib.T);
}

describe('stereo geometry', () => {
  it('undistort inverts the distortion model', () => {
    const [u, v] = project([180, -90, 500], calib.K1, calib.D1);
    const [x, y] = undistort(u, v, calib.K1, calib.D1);
    expect(x).toBeCloseTo(180 / 500, 6);
    expect(y).toBeCloseTo(-90 / 500, 6);
  });

  it('triangulates points across the workspace to well under a millimetre', () => {
    for (const X of [[0, 0, 450], [150, -80, 380], [-200, 120, 700], [60, 40, 300]] as Vec3[]) {
      const { px1, px2 } = observe(X);
      const got = solve(px1, px2) as Vec3;
      expect(Math.hypot(got[0] - X[0], got[1] - X[1], got[2] - X[2])).toBeLessThan(0.05);
      expect(reprojectionError(got, calib, px1, px2)).toBeLessThan(0.01);
    }
  });

  it('a mismatched landmark is caught by the 4 px reprojection test', () => {
    const { px1, px2 } = observe([40, 30, 450]);
    const bad: [number, number] = [px2[0], px2[1] + 14]; // 14 px off the epipolar line
    const got = solve(px1, bad) as Vec3;
    expect(reprojectionError(got, calib, px1, bad)).toBeGreaterThan(4);
  });

  it('epipolar residual separates the right pairing from the wrong one', () => {
    const left = observe([-150, 20, 450]);
    const right = observe([160, -60, 480]);
    const n = (p: [number, number], cam: 1 | 2) => undistort(p[0], p[1], cam === 1 ? calib.K1 : calib.K2, cam === 1 ? calib.D1 : calib.D2);
    const e = (p1: [number, number], p2: [number, number]) => epipolarError(...n(p1, 1), ...n(p2, 2), calib.R, calib.T);
    expect(e(left.px1, left.px2)).toBeLessThan(1e-6);
    expect(e(left.px1, right.px2)).toBeGreaterThan(0.05);
  });

  it('moving 30 cm towards the cameras moves 30 cm in the scene', () => {
    const rig = { originDist: 0.45, tiltDeg: 25 };
    const p = rigToWorkspace([0.05, 0.02, 0.6], rig);
    const q = rigToWorkspace([0.05, 0.02, 0.3], rig);
    expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])).toBeCloseTo(0.3, 6);
    expect(q[2]).toBeLessThan(p[2]); // nearer the cameras = deeper into the scene
    expect(rigToWorkspace([0, 0, 0.45], rig)).toEqual([-0, -0, 0]);
  });
});

describe('wire format and XR mapping', () => {
  it('round-trips a two-hand frame in about 0.7 KB', () => {
    const frame = { t: 1_794_000_000_123.5, hands: [makeHand('left', 'open', { x: -0.1, y: 0, z: 0 }), makeHand('right', 'pinch', { x: 0.1, y: 0.05, z: -0.1 }, undefined, 'stereo')] };
    const buf = encodeFrame(frame);
    expect(buf.byteLength).toBe(684);
    const back = decodeFrame(buf)!;
    expect(back.t).toBe(frame.t);
    expect(back.hands.map((h) => [h.side, h.depth])).toEqual([['left', 'mono'], ['right', 'stereo']]);
    expect(back.hands[1]!.joints[8]!.x).toBeCloseTo(frame.hands[1]!.joints[8]!.x, 5);
    expect(decodeFrame(new ArrayBuffer(4))).toBeNull();
  });

  it('maps the 25 WebXR joints onto the 21 MediaPipe joints', () => {
    expect(XR_TO_MEDIAPIPE).toHaveLength(21);
    expect(XR_TO_MEDIAPIPE[0]).toBe('wrist');
    expect(XR_TO_MEDIAPIPE[4]).toBe('thumb-tip');
    expect(XR_TO_MEDIAPIPE[5]).toBe('index-finger-phalanx-proximal'); // the knuckle, not the metacarpal base
    expect(XR_TO_MEDIAPIPE[8]).toBe('index-finger-tip');
    expect(XR_TO_MEDIAPIPE[20]).toBe('pinky-finger-tip');
    expect(XR_TO_MEDIAPIPE.filter((n) => n.includes('metacarpal'))).toEqual(['thumb-metacarpal']);
  });
});
