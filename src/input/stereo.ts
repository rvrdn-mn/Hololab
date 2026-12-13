// Phase 2 input: two cameras, one HandLandmarker each, measured depth by triangulation.
// Per hand it falls back to the Phase 1 mono estimate when only one camera sees the hand,
// and blends between the two over 200 ms so there is no visible jump.
import type { HandLandmarker } from '@mediapipe/tasks-vision';
import { HandFilter } from '../core/filters';
import { store } from '../core/store';
import type { Hand, HandFrame, HandSource, Joint, Side, SourceInfo } from '../types';
import { closeCamera, createLandmarker, onVideoFrame, openCamera } from './landmarker';
import { composeHand, loadCalibration, scaleToDepth, type Landmark } from './monoDepth';
import {
  epipolarError,
  reprojectionError,
  scaleK,
  triangulate,
  undistort,
  validateCalib,
  type StereoCalib,
  type Vec3,
} from './stereoMath';
import { detectHands, type MonoHandResult } from './webcam';

export interface StereoRig {
  /** Distance (m) along camera 1's optical axis to the workspace origin. */
  originDist: number;
  /** How far the cameras are pitched down, in degrees. */
  tiltDeg: number;
}

export interface StereoConfig {
  deviceA: string;
  deviceB: string;
  rig: StereoRig;
}

export const DEFAULT_RIG: StereoRig = { originDist: 0.45, tiltDeg: 20 };
const CONFIG_KEY = 'stereoConfig.v1';
export const loadStereoConfig = (): StereoConfig | null => store.getJSON<StereoConfig>(CONFIG_KEY);
export const saveStereoConfig = (c: StereoConfig): void => store.setJSON(CONFIG_KEY, c);

/** Fetch calib.json (written by tools/calibrate.py into /public). */
export async function fetchCalib(url = `${import.meta.env.BASE_URL}calib.json`): Promise<StereoCalib | null> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const json: unknown = await res.json();
    return validateCalib(json) ? json : null;
  } catch {
    return null;
  }
}

const MAX_REPROJ_PX = 4;
const PAIR_WINDOW_MS = 8;
const BLEND_MS = 200;
const MIN_VALID = 8;
const PALM = [0, 5, 9, 13, 17];

interface View {
  video: HTMLVideoElement;
  landmarker: HandLandmarker;
  stop: () => void;
  /** The two most recent results, newest last. */
  history: { t: number; hands: MonoHandResult[] }[];
  lastStamp: number;
}

interface Blend {
  kind: 'stereo' | 'mono' | null;
  offset: Float32Array; // 21 × 3, decays to zero
  until: number;
  last: Joint[] | null;
}

/** Camera-1 frame (metres, OpenCV axes) → workspace (x right for the user, y up, z towards the user). */
export function rigToWorkspace(X: Vec3, rig: StereoRig): Vec3 {
  const x = -X[0];
  const y = -X[1];
  const z = X[2] - rig.originDist;
  const t = (rig.tiltDeg * Math.PI) / 180;
  return [x, y * Math.cos(t) - z * Math.sin(t), y * Math.sin(t) + z * Math.cos(t)];
}

/** Linear interpolation (or mild extrapolation) of a hand's image landmarks between two frames. */
function lerpHand(a: MonoHandResult, b: MonoHandResult, k: number): MonoHandResult {
  const image = b.image.map((p, i) => {
    const q = a.image[i]!;
    return { x: q.x + (p.x - q.x) * k, y: q.y + (p.y - q.y) * k, z: p.z };
  });
  return { ...b, image };
}

export class StereoHandSource implements HandSource {
  rig: StereoRig;
  private views: View[] = [];
  private frame: HandFrame | null = null;
  private filters: Record<Side, HandFilter> = {
    left: new HandFilter({ minCutoff: 1.6, beta: 6 }),
    right: new HandFilter({ minCutoff: 1.6, beta: 6 }),
  };
  private blends: Record<Side, Blend> = {
    left: { kind: null, offset: new Float32Array(63), until: 0, last: null },
    right: { kind: null, offset: new Float32Array(63), until: 0, last: null },
  };
  private seen: Record<Side, number> = { left: 0, right: 0 };
  private depthError: Partial<Record<Side, number>> = {};
  private mono = loadCalibration();
  private fps = 0;
  private lastT = 0;
  private calib: StereoCalib;

  constructor(
    private config: StereoConfig,
    calib: StereoCalib,
  ) {
    this.calib = calib;
    this.rig = { ...config.rig };
  }

  async start(): Promise<void> {
    const open = async (deviceId: string): Promise<View> => {
      const [video, handle] = await Promise.all([openCamera({ deviceId: { exact: deviceId } }), createLandmarker(2)]);
      return { video, landmarker: handle.landmarker, stop: () => {}, history: [], lastStamp: 0 };
    };
    this.views = await Promise.all([open(this.config.deviceA), open(this.config.deviceB)]);

    // The calibration was shot at one resolution; rescale intrinsics if the live video differs.
    const [cw, ch] = this.calib.imageSize;
    const [a, b] = this.views as [View, View];
    this.calib = {
      ...this.calib,
      K1: scaleK(this.calib.K1, a.video.videoWidth / cw, a.video.videoHeight / ch),
      K2: scaleK(this.calib.K2, b.video.videoWidth / cw, b.video.videoHeight / ch),
    };

    this.views.forEach((view, index) => {
      view.stop = onVideoFrame(view.video, (captureMs) => this.onFrame(index, captureMs));
    });
  }

  /** One camera delivered a frame: run its landmarker; the primary camera then emits a paired frame. */
  private onFrame(index: number, captureMs: number): void {
    const view = this.views[index];
    if (!view || view.video.readyState < 2) return;
    const stamp = Math.max(performance.now(), view.lastStamp + 1);
    view.lastStamp = stamp;
    let hands: MonoHandResult[];
    try {
      hands = detectHands(view.landmarker, view.video, stamp, false);
    } catch (err) {
      console.warn('[hololab] stereo tracker error', err);
      return;
    }
    view.history.push({ t: captureMs, hands });
    if (view.history.length > 2) view.history.shift();
    if (index === 0) this.emit(captureMs);
  }

  /** The secondary view of a hand at time t: nearest frame, or interpolated if more than 8 ms away. */
  private secondaryAt(t: number): MonoHandResult[] {
    const h = this.views[1]?.history ?? [];
    const newest = h[h.length - 1];
    if (!newest) return [];
    const older = h.length > 1 ? h[0] : undefined;
    if (!older || Math.abs(newest.t - t) <= PAIR_WINDOW_MS || newest.t === older.t) {
      return Math.abs(newest.t - t) < 120 ? newest.hands : [];
    }
    const k = Math.min(Math.max((t - older.t) / (newest.t - older.t), 0), 1.75);
    return newest.hands.map((hand) => {
      const prev = older.hands.find((o) => o.side === hand.side);
      return prev ? lerpHand(prev, hand, k) : hand;
    });
  }

  /** Pair the hands of the two views: by handedness first, then by epipolar consistency. */
  private match(a: MonoHandResult[], b: MonoHandResult[]): [MonoHandResult, MonoHandResult | null][] {
    const cost = (p: MonoHandResult, q: MonoHandResult): number => {
      const [va, vb] = this.views as [View, View];
      let sum = 0;
      for (const i of PALM) {
        const [x1, y1] = undistort(p.image[i]!.x * va.video.videoWidth, p.image[i]!.y * va.video.videoHeight, this.calib.K1, this.calib.D1);
        const [x2, y2] = undistort(q.image[i]!.x * vb.video.videoWidth, q.image[i]!.y * vb.video.videoHeight, this.calib.K2, this.calib.D2);
        sum += epipolarError(x1, y1, x2, y2, this.calib.R, this.calib.T);
      }
      return sum / PALM.length;
    };
    if (a.length === 2 && b.length === 2) {
      // Two candidates each: take the assignment with the smaller total epipolar residual.
      const straight = cost(a[0]!, b[0]!) + cost(a[1]!, b[1]!);
      const crossed = cost(a[0]!, b[1]!) + cost(a[1]!, b[0]!);
      return straight <= crossed ? [[a[0]!, b[0]!], [a[1]!, b[1]!]] : [[a[0]!, b[1]!], [a[1]!, b[0]!]];
    }
    return a.map((p) => {
      const same = b.find((q) => q.side === p.side) ?? b[0];
      // A lone candidate must still be epipolar-consistent (≈ 3° of residual at most).
      return [p, same && cost(p, same) < 0.05 ? same : null];
    });
  }

  /** Triangulate one hand. Returns null when too few landmarks survive the reprojection test. */
  private triangulateHand(p: MonoHandResult, q: MonoHandResult): { joints: Joint[]; errorMm: number } | null {
    const [va, vb] = this.views as [View, View];
    const c = this.calib;
    const pts: (Vec3 | null)[] = [];
    let valid = 0;
    let errSum = 0;
    for (let i = 0; i < 21; i++) {
      const px1: [number, number] = [p.image[i]!.x * va.video.videoWidth, p.image[i]!.y * va.video.videoHeight];
      const px2: [number, number] = [q.image[i]!.x * vb.video.videoWidth, q.image[i]!.y * vb.video.videoHeight];
      const [x1, y1] = undistort(px1[0], px1[1], c.K1, c.D1);
      const [x2, y2] = undistort(px2[0], px2[1], c.K2, c.D2);
      const X = triangulate(x1, y1, x2, y2, c.R, c.T);
      const err = X ? reprojectionError(X, c, px1, px2) : Infinity;
      if (X && err <= MAX_REPROJ_PX) {
        pts.push(X);
        valid++;
        errSum += (err * X[2]) / c.K1[0][0]!; // pixels → millimetres at that depth
      } else {
        pts.push(null);
      }
    }
    if (valid < MIN_VALID) return null;

    // Rejected landmarks are filled in from the hand's metric shape, anchored on the valid ones.
    const world = p.world;
    let ox = 0;
    let oy = 0;
    let oz = 0;
    pts.forEach((X, i) => {
      if (!X) return;
      ox += X[0] / 1000 - world[i]!.x;
      oy += X[1] / 1000 - world[i]!.y;
      oz += X[2] / 1000 - world[i]!.z;
    });
    ox /= valid; oy /= valid; oz /= valid;
    const conf = Math.min(p.score, q.score);
    const joints: Joint[] = pts.map((X, i) => {
      const cam: Vec3 = X ? [X[0] / 1000, X[1] / 1000, X[2] / 1000] : [world[i]!.x + ox, world[i]!.y + oy, world[i]!.z + oz];
      const [x, y, z] = rigToWorkspace(cam, this.rig);
      return { x, y, z, c: X ? conf : conf * 0.5 };
    });
    return { joints, errorMm: errSum / valid };
  }

  private emit(t: number): void {
    const primary = this.views[0]?.history.at(-1)?.hands ?? [];
    const secondary = this.secondaryAt(t);
    const now = performance.now();
    const hands: Hand[] = [];
    const used = new Set<MonoHandResult>();
    this.depthError = {};

    const push = (side: Side, raw: Joint[], kind: 'stereo' | 'mono') => {
      const blend = this.blends[side];
      if (now - this.seen[side] > 400) {
        this.filters[side].reset();
        blend.kind = null;
      }
      this.seen[side] = now;
      // Source changed for this hand: carry the difference and fade it out over 200 ms.
      if (blend.kind && blend.kind !== kind && blend.last) {
        for (let i = 0; i < 21; i++) {
          blend.offset[i * 3] = blend.last[i]!.x - raw[i]!.x;
          blend.offset[i * 3 + 1] = blend.last[i]!.y - raw[i]!.y;
          blend.offset[i * 3 + 2] = blend.last[i]!.z - raw[i]!.z;
        }
        blend.until = now + BLEND_MS;
        this.filters[side].reset();
      }
      blend.kind = kind;
      const k = Math.max(0, (blend.until - now) / BLEND_MS);
      if (k > 0) {
        for (let i = 0; i < 21; i++) {
          raw[i]!.x += blend.offset[i * 3]! * k;
          raw[i]!.y += blend.offset[i * 3 + 1]! * k;
          raw[i]!.z += blend.offset[i * 3 + 2]! * k;
        }
      }
      const hand: Hand = { side, joints: raw, depth: kind };
      this.filters[side].apply(hand, now);
      blend.last = hand.joints.map((j) => ({ ...j }));
      hands.push(hand);
    };

    const mono = (r: MonoHandResult, video: HTMLVideoElement): Joint[] => {
      const aspect = video.videoWidth / Math.max(video.videoHeight, 1);
      return composeHand(r.side, r.image as Landmark[], r.world as Landmark[], aspect, scaleToDepth(r.scale, this.mono), r.score, 'mono', r.scale).joints;
    };

    for (const [p, q] of this.match(primary, secondary)) {
      if (hands.some((h) => h.side === p.side)) continue;
      const tri = q ? this.triangulateHand(p, q) : null;
      if (q) used.add(q);
      if (tri) {
        this.depthError[p.side] = tri.errorMm;
        push(p.side, tri.joints, 'stereo');
      } else {
        push(p.side, mono(p, this.views[0]!.video), 'mono');
      }
    }
    // Hands only the second camera can see still get a mono estimate.
    for (const q of secondary) {
      if (used.has(q) || hands.some((h) => h.side === q.side)) continue;
      push(q.side, mono(q, this.views[1]!.video), 'mono');
    }

    if (this.lastT) this.fps += (1000 / Math.max(now - this.lastT, 1) - this.fps) * 0.1;
    this.lastT = now;
    this.frame = { t: now, hands };
  }

  /** Put the workspace origin where the given camera-space distance is (hand held at the centre). */
  setRig(rig: StereoRig): void {
    this.rig = { ...rig };
    saveStereoConfig({ ...this.config, rig: this.rig });
  }

  latest(): HandFrame | null {
    return this.frame;
  }

  stop(): void {
    for (const v of this.views) {
      v.stop();
      closeCamera(v.video);
      v.landmarker.close();
    }
    this.views = [];
    this.frame = null;
  }

  info(): SourceInfo {
    return { label: 'STEREO', fps: this.fps, depthError: this.depthError };
  }

  previews(): HTMLVideoElement[] {
    return this.views.map((v) => v.video);
  }
}
