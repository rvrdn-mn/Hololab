// Stereo geometry for Phase 2: undistortion, linear (DLT) triangulation, reprojection
// error and epipolar matching. Pure functions, OpenCV conventions (x right, y down, z forward).

export type Mat3 = [number[], number[], number[]];
export type Vec3 = [number, number, number];

export interface StereoCalib {
  /** Intrinsics and distortion (k1, k2, p1, p2, k3) per camera. */
  K1: Mat3;
  D1: number[];
  K2: Mat3;
  D2: number[];
  /** Pose of camera 1 in camera 2's frame: x2 = R·x1 + T. T is in millimetres. */
  R: Mat3;
  T: Vec3;
  rms: number;
  imageSize: [number, number];
}

export function validateCalib(c: unknown): c is StereoCalib {
  const k = c as StereoCalib;
  const m3 = (m: unknown) => Array.isArray(m) && m.length === 3 && m.every((r) => Array.isArray(r) && r.length === 3);
  return !!k && m3(k.K1) && m3(k.K2) && m3(k.R) && Array.isArray(k.T) && k.T.length === 3 && Array.isArray(k.D1) && Array.isArray(k.D2) && Array.isArray(k.imageSize);
}

/** Scale intrinsics when the live video resolution differs from the calibration resolution. */
export function scaleK(K: Mat3, sx: number, sy: number): Mat3 {
  return [
    [K[0][0]! * sx, K[0][1]! * sx, K[0][2]! * sx],
    [K[1][0]! * sy, K[1][1]! * sy, K[1][2]! * sy],
    [0, 0, 1],
  ];
}

/** Apply the Brown–Conrady model to normalised coordinates. */
function distort(x: number, y: number, D: number[]): [number, number] {
  const [k1 = 0, k2 = 0, p1 = 0, p2 = 0, k3 = 0] = D;
  const r2 = x * x + y * y;
  const radial = 1 + r2 * (k1 + r2 * (k2 + r2 * k3));
  return [x * radial + 2 * p1 * x * y + p2 * (r2 + 2 * x * x), y * radial + p1 * (r2 + 2 * y * y) + 2 * p2 * x * y];
}

/** Pixel → undistorted normalised coordinates (iterative inverse of the distortion model). */
export function undistort(u: number, v: number, K: Mat3, D: number[]): [number, number] {
  const xd = (u - K[0][2]!) / K[0][0]!;
  const yd = (v - K[1][2]!) / K[1][1]!;
  let x = xd;
  let y = yd;
  for (let i = 0; i < 8; i++) {
    const [dx, dy] = distort(x, y, D);
    x += xd - dx;
    y += yd - dy;
  }
  return [x, y];
}

/** Project a camera-frame point to pixels (with distortion). */
export function project(X: Vec3, K: Mat3, D: number[]): [number, number] {
  const [x, y] = distort(X[0] / X[2], X[1] / X[2], D);
  return [K[0][0]! * x + K[0][2]!, K[1][1]! * y + K[1][2]!];
}

export const toCam2 = (X: Vec3, R: Mat3, T: Vec3): Vec3 => [
  R[0][0]! * X[0] + R[0][1]! * X[1] + R[0][2]! * X[2] + T[0],
  R[1][0]! * X[0] + R[1][1]! * X[1] + R[1][2]! * X[2] + T[1],
  R[2][0]! * X[0] + R[2][1]! * X[1] + R[2][2]! * X[2] + T[2],
];

/**
 * Linear DLT triangulation from undistorted normalised coordinates, with
 * P1 = [I | 0] and P2 = [R | T] (intrinsics already removed). Returns the point in
 * camera 1's frame, in the units of T, or null if the rays are degenerate.
 */
export function triangulate(x1: number, y1: number, x2: number, y2: number, R: Mat3, T: Vec3): Vec3 | null {
  // Rows of A·[X Y Z 1]ᵀ = 0, split into A3·X = b.
  const rows: [number, number, number, number][] = [
    [-1, 0, x1, 0],
    [0, -1, y1, 0],
    [x2 * R[2][0]! - R[0][0]!, x2 * R[2][1]! - R[0][1]!, x2 * R[2][2]! - R[0][2]!, x2 * T[2] - T[0]],
    [y2 * R[2][0]! - R[1][0]!, y2 * R[2][1]! - R[1][1]!, y2 * R[2][2]! - R[1][2]!, y2 * T[2] - T[1]],
  ];
  // Normal equations (AᵀA) X = Aᵀb, with b = -last column.
  const m = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const rhs = [0, 0, 0];
  for (const r of rows) {
    for (let i = 0; i < 3; i++) {
      rhs[i]! -= r[i]! * r[3];
      for (let j = 0; j < 3; j++) m[i * 3 + j]! += r[i]! * r[j]!;
    }
  }
  const [a, b, c, d, e, f, g, h, i] = m as [number, number, number, number, number, number, number, number, number];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return null;
  const [p, q, r] = rhs as [number, number, number];
  const X = (p * (e * i - f * h) - b * (q * i - f * r) + c * (q * h - e * r)) / det;
  const Y = (a * (q * i - f * r) - p * (d * i - f * g) + c * (d * r - q * g)) / det;
  const Z = (a * (e * r - q * h) - b * (d * r - q * g) + p * (d * h - e * g)) / det;
  return Z > 0 ? [X, Y, Z] : null;
}

/** Worst reprojection error (pixels) of a triangulated point against both observations. */
export function reprojectionError(
  X: Vec3,
  calib: Pick<StereoCalib, 'K1' | 'D1' | 'K2' | 'D2' | 'R' | 'T'>,
  px1: [number, number],
  px2: [number, number],
): number {
  const [u1, v1] = project(X, calib.K1, calib.D1);
  const [u2, v2] = project(toCam2(X, calib.R, calib.T), calib.K2, calib.D2);
  return Math.max(Math.hypot(u1 - px1[0], v1 - px1[1]), Math.hypot(u2 - px2[0], v2 - px2[1]));
}

/**
 * Epipolar residual |x2ᵀ·E·x1| for normalised points, E = [T]×·R. Zero for a perfect
 * correspondence; used to decide which hand in view 1 is which hand in view 2.
 */
export function epipolarError(x1: number, y1: number, x2: number, y2: number, R: Mat3, T: Vec3): number {
  // r = R·x1
  const rx = R[0][0]! * x1 + R[0][1]! * y1 + R[0][2]!;
  const ry = R[1][0]! * x1 + R[1][1]! * y1 + R[1][2]!;
  const rz = R[2][0]! * x1 + R[2][1]! * y1 + R[2][2]!;
  // l = T × r, then x2·l, normalised to a point–line distance.
  const lx = T[1] * rz - T[2] * ry;
  const ly = T[2] * rx - T[0] * rz;
  const lz = T[0] * ry - T[1] * rx;
  const n = Math.hypot(lx, ly);
  return n > 1e-12 ? Math.abs(x2 * lx + y2 * ly + lz) / n : 0;
}
