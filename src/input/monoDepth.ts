// Depth from one camera, the honest version:
//  1. hand shape comes from MediaPipe's metric world landmarks (relative to the hand),
//  2. hand distance comes from apparent palm size (image size ÷ metric size),
//     mapped to scene depth by a 5-second two-pose calibration,
//  3. the caller smooths depth with a slower filter than the other axes.
import { VIEW } from '../config';
import { store } from '../core/store';
import type { DepthSource, Hand, Joint, Side } from '../types';

export interface Landmark {
  x: number;
  y: number;
  z: number;
}

export interface MonoCalibration {
  /** Apparent palm scale (image heights per metre) with the hand far from / near the screen. */
  scaleFar: number;
  scaleNear: number;
  calibrated: boolean;
}

const KEY = 'monoCalibration.v1';
// Defaults assume a ~45° vertical field of view: hand at 65 cm and 30 cm from the camera.
export const DEFAULT_CALIBRATION: MonoCalibration = { scaleFar: 1.86, scaleNear: 4.02, calibrated: false };

export function loadCalibration(): MonoCalibration {
  const c = store.getJSON<MonoCalibration>(KEY);
  if (c && c.scaleFar > 0 && c.scaleNear > c.scaleFar * 1.15) return { ...c, calibrated: true };
  return { ...DEFAULT_CALIBRATION };
}

export function saveCalibration(c: MonoCalibration): void {
  store.setJSON(KEY, c);
}

// Bone pairs across the palm: rigid, so their image length only depends on distance and tilt.
const PALM_PAIRS: [number, number][] = [
  [0, 5], [0, 9], [0, 17], [5, 17], [5, 9], [9, 13], [13, 17], [0, 13],
];
const PALM_JOINTS = [0, 5, 9, 13, 17];

/**
 * Apparent palm scale in image heights per metre. Image-plane lengths are compared with the
 * same bones' metric lengths projected on the image plane, so a tilted hand reads correctly.
 */
export function palmScale(image: Landmark[], world: Landmark[], aspect: number): number {
  let img = 0;
  let met = 0;
  for (const [a, b] of PALM_PAIRS) {
    const ia = image[a]!;
    const ib = image[b]!;
    const wa = world[a]!;
    const wb = world[b]!;
    img += Math.hypot((ia.x - ib.x) * aspect, ia.y - ib.y);
    met += Math.hypot(wa.x - wb.x, wa.y - wb.y);
  }
  return met > 1e-5 ? img / met : 0;
}

/** Map an apparent palm scale to scene depth (z) using the calibration. */
export function scaleToDepth(scale: number, cal: MonoCalibration): number {
  if (scale <= 0) return 0;
  const inv = 1 / scale;
  const t = (inv - 1 / cal.scaleFar) / (1 / cal.scaleNear - 1 / cal.scaleFar);
  const clamped = Math.min(Math.max(t, -0.35), 1.4);
  return VIEW.zFar + (VIEW.zNear - VIEW.zFar) * clamped;
}

const TAN_HALF_FOV = Math.tan((VIEW.fov * Math.PI) / 360);
/** A little extra reach so the screen edges are reachable without leaving the camera image. */
const REACH = 1.15;

/**
 * Build a workspace-space Hand from MediaPipe output for a front (mirrored) camera.
 * The palm lands on screen where the mirrored image shows it. The hand's shape across the
 * image plane comes from the image landmarks (they are far steadier than the 3D estimate),
 * converted to metres with the apparent palm scale; only the per-joint depth offsets come
 * from the metric world landmarks.
 *
 * @param scale apparent palm scale in image heights per metre (see palmScale). When it is
 *   missing or zero the shape falls back to the world landmarks alone.
 */
export function composeHand(
  side: Side,
  image: Landmark[],
  world: Landmark[],
  aspect: number,
  z: number,
  confidence: number,
  depth: DepthSource = 'mono',
  scale = 0,
): Hand {
  let u = 0;
  let v = 0;
  let wx = 0;
  let wy = 0;
  let wz = 0;
  for (const i of PALM_JOINTS) {
    u += image[i]!.x;
    v += image[i]!.y;
    wx += world[i]!.x;
    wy += world[i]!.y;
    wz += world[i]!.z;
  }
  const n = PALM_JOINTS.length;
  u /= n; v /= n; wx /= n; wy /= n; wz /= n;

  const dist = VIEW.camZ - z;
  const ax = (0.5 - u) * 2 * REACH * aspect * TAN_HALF_FOV * dist; // mirrored
  const ay = (0.5 - v) * 2 * REACH * TAN_HALF_FOV * dist;

  const joints: Joint[] = new Array(21);
  for (let i = 0; i < 21; i++) {
    const w = world[i]!;
    // Offsets from the palm centre in the camera frame (x right, y down, z away from the camera).
    const dx = scale > 0 ? ((image[i]!.x - u) * aspect) / scale : w.x - wx;
    const dy = scale > 0 ? (image[i]!.y - v) / scale : w.y - wy;
    // Camera frame → workspace (x right for the user, y up, z towards the user): a 180° turn about z.
    // Per-joint depth is the least trustworthy part of a one-camera estimate: keep its shape, halve its reach.
    joints[i] = { x: ax - dx, y: ay - dy, z: z + (w.z - wz) * (scale > 0 ? 0.6 : 1), c: confidence };
  }
  return { side, joints, depth };
}

/** Collects palm-scale samples for one calibration pose and returns their median. */
export class ScaleSampler {
  private samples: number[] = [];
  add(scale: number): void {
    if (scale > 0) this.samples.push(scale);
  }
  get count(): number {
    return this.samples.length;
  }
  median(): number | null {
    if (this.samples.length < 8) return null;
    const s = [...this.samples].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)]!;
  }
}
