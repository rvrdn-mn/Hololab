// Pure, stateless gesture rules: turn 21 joints into features and raw pose tests.
// The engine adds hysteresis, 3-frame confirmation and timing on top.
import * as THREE from 'three';
import { TUNING } from '../config';
import { J, type Hand, type Joint } from '../types';

export interface HandFeatures {
  palm: THREE.Vector3;
  palmWidth: number;
  /** Unit vector out of the palm side of the hand. */
  normal: THREE.Vector3;
  /** Hand orientation (x: pinky→index, y: wrist→fingers). */
  quat: THREE.Quaternion;
  indexTip: THREE.Vector3;
  /** Midpoint between thumb tip and index tip. */
  pinchPoint: THREE.Vector3;
  /** Thumb tip to index tip, in palm widths. */
  pinchRatio: number;
  /** Index tip to palm centre, in palm widths. */
  indexReach: number;
  /** tip-to-wrist / pip-to-wrist for index, middle, ring, pinky. >1.18 extended, <1 curled. */
  curl: [number, number, number, number];
  /** Fingertip to palm centre in palm widths, index..pinky. */
  tipDist: [number, number, number, number];
  confidence: number;
}

const TIPS = [J.INDEX_TIP, J.MIDDLE_TIP, J.RING_TIP, J.PINKY_TIP] as const;
const PIPS = [J.INDEX_PIP, J.MIDDLE_PIP, J.RING_PIP, J.PINKY_PIP] as const;

const a = new THREE.Vector3();
const b = new THREE.Vector3();
const c = new THREE.Vector3();
const m = new THREE.Matrix4();

const set = (v: THREE.Vector3, j: Joint): THREE.Vector3 => v.set(j.x, j.y, j.z);
const dist = (p: Joint, q: Joint): number => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);

export function createFeatures(): HandFeatures {
  return {
    palm: new THREE.Vector3(),
    palmWidth: 0.08,
    normal: new THREE.Vector3(0, 0, -1),
    quat: new THREE.Quaternion(),
    indexTip: new THREE.Vector3(),
    pinchPoint: new THREE.Vector3(),
    pinchRatio: 1,
    indexReach: 1,
    curl: [1.4, 1.4, 1.4, 1.4],
    tipDist: [1.5, 1.5, 1.5, 1.5],
    confidence: 0,
  };
}

export function extractFeatures(hand: Hand, out: HandFeatures = createFeatures()): HandFeatures {
  const j = hand.joints as Joint[];
  const wrist = j[J.WRIST] as Joint;
  const iMcp = j[J.INDEX_MCP] as Joint;
  const mMcp = j[J.MIDDLE_MCP] as Joint;
  const rMcp = j[J.RING_MCP] as Joint;
  const pMcp = j[J.PINKY_MCP] as Joint;

  out.palm.set(
    (wrist.x + iMcp.x + mMcp.x + rMcp.x + pMcp.x) / 5,
    (wrist.y + iMcp.y + mMcp.y + rMcp.y + pMcp.y) / 5,
    (wrist.z + iMcp.z + mMcp.z + rMcp.z + pMcp.z) / 5,
  );
  // Palm width, robust to how the hand is turned: whichever edge of the rigid palm triangle
  // (index knuckle – pinky knuckle – wrist) is least foreshortened gives the size.
  out.palmWidth = Math.max(dist(iMcp, pMcp), 0.68 * dist(wrist, iMcp), 0.76 * dist(wrist, pMcp), 1e-4);

  // Palm normal: cross(index - wrist, pinky - wrist), flipped for the left hand.
  set(a, iMcp).sub(set(c, wrist));
  set(b, pMcp).sub(c);
  out.normal.crossVectors(a, b).normalize();
  if (hand.side === 'left') out.normal.negate();

  // Orientation basis: y = wrist→middle MCP, x = pinky→index (made orthogonal), z = x × y.
  set(a, mMcp).sub(c).normalize(); // y
  set(b, iMcp).sub(set(c, pMcp)); // x (raw)
  if (hand.side === 'left') b.negate(); // keep the basis right-handed and comparable
  b.addScaledVector(a, -b.dot(a)).normalize();
  c.crossVectors(b, a);
  m.makeBasis(b, a, c);
  out.quat.setFromRotationMatrix(m);

  const thumbTip = j[J.THUMB_TIP] as Joint;
  const indexTip = j[J.INDEX_TIP] as Joint;
  set(out.indexTip, indexTip);
  out.pinchPoint.set(
    (thumbTip.x + indexTip.x) / 2,
    (thumbTip.y + indexTip.y) / 2,
    (thumbTip.z + indexTip.z) / 2,
  );
  // With one camera the depth between two fingertips is unreliable (a real "OK" sign measured
  // 1.4 cm apart across the image but 5.7 cm in estimated depth), so it barely counts there.
  const zw = hand.depth === 'mono' ? 0.12 : 1;
  out.pinchRatio =
    Math.hypot(thumbTip.x - indexTip.x, thumbTip.y - indexTip.y, (thumbTip.z - indexTip.z) * zw) / out.palmWidth;
  out.indexReach = out.indexTip.distanceTo(out.palm) / out.palmWidth;

  let conf = 0;
  for (let i = 0; i < 21; i++) conf += (j[i] as Joint).c;
  out.confidence = conf / 21;

  for (let f = 0; f < 4; f++) {
    const tip = j[TIPS[f] as number] as Joint;
    const pip = j[PIPS[f] as number] as Joint;
    out.curl[f] = dist(tip, wrist) / Math.max(dist(pip, wrist), 1e-4);
    out.tipDist[f] = Math.hypot(tip.x - out.palm.x, tip.y - out.palm.y, tip.z - out.palm.z) / out.palmWidth;
  }
  return out;
}

const extended = (v: number): boolean => v > TUNING.curlExtended;
const curled = (v: number): boolean => v < TUNING.curlCurled;

/** Fist: fingertips in close to the palm centre, at least three fingers curled, index not sticking out. */
export function isFist(f: HandFeatures): boolean {
  let curledCount = 0;
  for (let i = 0; i < 4; i++) {
    if ((f.tipDist[i] as number) > TUNING.fistRadius) return false;
    if (curled(f.curl[i] as number)) curledCount++;
  }
  return curledCount >= 3 && f.curl[0] < 1.08;
}

/** Pinch with hysteresis: on below pinchOn, off above pinchOff. Never while a fist. */
export function isPinch(f: HandFeatures, wasPinching: boolean): boolean {
  if (f.indexReach < TUNING.pinchIndexReach || isFist(f)) return false;
  return f.pinchRatio < (wasPinching ? TUNING.pinchOff : TUNING.pinchOn);
}

/** Open hand: at least three of the four fingers extended and the thumb clear of the index finger. */
export function isOpen(f: HandFeatures): boolean {
  let n = 0;
  for (const c of f.curl) if (extended(c)) n++;
  return n >= 3 && f.pinchRatio > TUNING.pinchOff;
}

/** Pointing: index extended, the other three curled. */
export function isPoint(f: HandFeatures): boolean {
  return extended(f.curl[0]) && f.curl[1] < 1.08 && f.curl[2] < 1.08 && f.curl[3] < 1.08;
}

/** Two-finger pose (index + middle out, ring + pinky curled) used for undo/redo swipes. */
export function isTwoFinger(f: HandFeatures): boolean {
  return extended(f.curl[0]) && extended(f.curl[1]) && f.curl[2] < 1.08 && f.curl[3] < 1.08;
}

export function isPalmUp(f: HandFeatures): boolean {
  return f.normal.y > TUNING.palmUpDot;
}
