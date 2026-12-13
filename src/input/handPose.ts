// Synthetic 21-joint hands. Used by the keyboard/mouse fallback (so fallbacks run
// through the real gesture engine) and by the tests.
import * as THREE from 'three';
import type { DepthSource, Hand, Joint, Side } from '../types';

export type Pose = 'open' | 'pinch' | 'fist' | 'point' | 'two' | 'relaxed';

// Right hand, seen from behind (the user's view): fingers up (+y), thumb towards -x,
// palm facing -z (into the scene). Metres, palm centre near the origin.
const WRIST: [number, number, number] = [0, -0.05, 0];
const MCP: [number, number, number][] = [
  [-0.028, 0.035, 0],
  [-0.008, 0.04, 0],
  [0.012, 0.035, 0],
  [0.03, 0.025, 0],
];
const SEG: [number, number, number][] = [
  [0.04, 0.025, 0.02],
  [0.045, 0.028, 0.022],
  [0.04, 0.026, 0.021],
  [0.032, 0.02, 0.018],
];
const BEND = [75, 95, 70].map((d) => (d * Math.PI) / 180);

const CURLS: Record<Pose, [number, number, number, number]> = {
  open: [0, 0, 0, 0],
  relaxed: [0.5, 0.52, 0.52, 0.5],
  pinch: [0.45, 0.2, 0.15, 0.1],
  fist: [1, 1, 1, 1],
  point: [0, 1, 1, 1],
  two: [0, 0, 1, 1],
};

function finger(mcp: [number, number, number], seg: [number, number, number], curl: number): number[][] {
  const pts: number[][] = [[...mcp]];
  let angle = 0;
  let [x, y, z] = mcp;
  for (let i = 0; i < 3; i++) {
    angle += curl * (BEND[i] as number);
    y += (seg[i] as number) * Math.cos(angle);
    z -= (seg[i] as number) * Math.sin(angle);
    pts.push([x, y, z]);
  }
  return pts;
}

/** Local joint positions for a right hand in the given pose. */
export function poseJoints(pose: Pose): number[][] {
  const curls = CURLS[pose];
  const fingers = MCP.map((m, i) => finger(m, SEG[i] as [number, number, number], curls[i] as number));
  const indexTip = (fingers[0] as number[][])[3] as number[];
  let thumb: number[][];
  if (pose === 'pinch') {
    const tip = [indexTip[0]! - 0.011, indexTip[1]! - 0.005, indexTip[2]!];
    thumb = [
      [-0.03, -0.03, -0.005],
      [-0.048, -0.008, -0.02],
      [(tip[0]! - 0.048) / 2 - 0.01, (tip[1]! - 0.008) / 2, (tip[2]! - 0.02) / 2 - 0.01],
      tip,
    ];
  } else if (pose === 'fist' || pose === 'point' || pose === 'two') {
    thumb = [
      [-0.03, -0.03, -0.005],
      [-0.04, -0.005, -0.02],
      [-0.03, 0.012, -0.034],
      [-0.012, 0.02, -0.04],
    ];
  } else {
    thumb = [
      [-0.03, -0.03, 0],
      [-0.055, -0.005, 0],
      [-0.07, 0.02, 0],
      [-0.08, 0.04, 0],
    ];
  }
  return [WRIST, ...thumb, ...fingers.flat()];
}

const tmp = new THREE.Vector3();

/**
 * Build a Hand whose palm centre sits at `position` (workspace metres).
 * `quat` rotates the hand about its palm centre.
 */
export function makeHand(
  side: Side,
  pose: Pose,
  position: { x: number; y: number; z: number },
  quat?: THREE.Quaternion,
  depth: DepthSource = 'mono',
): Hand {
  const local = poseJoints(pose);
  // Palm centre of the template (mean of wrist + 4 MCPs) so `position` is the palm.
  const cx = 0.0012;
  const cy = 0.017;
  const mirror = side === 'left' ? -1 : 1;
  const joints: Joint[] = local.map((p) => {
    tmp.set(((p[0] as number) - cx) * mirror, (p[1] as number) - cy, p[2] as number);
    if (quat) tmp.applyQuaternion(quat);
    return { x: tmp.x + position.x, y: tmp.y + position.y, z: tmp.z + position.z, c: 1 };
  });
  return { side, joints, depth };
}
