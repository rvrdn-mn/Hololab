#!/usr/bin/env python3
"""Holo Lab stereo calibration (Phase 2).

Print a 9x6 checkerboard (inner corners), measure one square in millimetres, then:

    pip install opencv-python numpy
    python tools/calibrate.py --cam-a 0 --cam-b 1 --square-mm 24.5

Hold the board so BOTH cameras see all of it. A pair is captured automatically each time
the board has been held still in a new pose (or press SPACE). After 25 pairs the script
runs cv2.stereoCalibrate and writes public/calib.json with K1, D1, K2, D2, R, T (T in mm)
and the RMS reprojection error. It exits with an error if RMS > 0.6 px.

Rerun it whenever the rig is bumped. Use --from-dir to recalibrate from saved pairs.
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import sys
import time

try:
    import cv2
    import numpy as np
except ImportError:  # pragma: no cover
    sys.exit("This script needs OpenCV and NumPy:  pip install opencv-python numpy")

RMS_LIMIT = 0.6
CRITERIA = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 100, 1e-6)


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Stereo-calibrate two webcams for Holo Lab.")
    p.add_argument("--cam-a", type=int, default=0, help="index of camera A (primary; pick the same one in the app)")
    p.add_argument("--cam-b", type=int, default=1, help="index of camera B")
    p.add_argument("--square-mm", type=float, required=True, help="measured side of one checkerboard square, in mm")
    p.add_argument("--cols", type=int, default=9, help="inner corners per row (default 9)")
    p.add_argument("--rows", type=int, default=6, help="inner corners per column (default 6)")
    p.add_argument("--pairs", type=int, default=25, help="number of image pairs to capture (default 25)")
    p.add_argument("--width", type=int, default=1280)
    p.add_argument("--height", type=int, default=720)
    p.add_argument("--out", default="public/calib.json")
    p.add_argument("--save-dir", default="tools/captures", help="where captured pairs are stored")
    p.add_argument("--from-dir", default=None, help="skip capture: calibrate from pairs saved in this folder")
    return p.parse_args()


def open_camera(index: int, width: int, height: int) -> "cv2.VideoCapture":
    cap = cv2.VideoCapture(index)
    if not cap.isOpened():
        sys.exit(f"Could not open camera {index}. Check the index and that no other app is using it.")
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, width)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, height)
    cap.set(cv2.CAP_PROP_AUTOFOCUS, 0)  # a changing focus changes the intrinsics
    return cap


def find_corners(gray: "np.ndarray", pattern: tuple[int, int]):
    flags = cv2.CALIB_CB_ADAPTIVE_THRESH | cv2.CALIB_CB_NORMALIZE_IMAGE | cv2.CALIB_CB_FAST_CHECK
    ok, corners = cv2.findChessboardCorners(gray, pattern, flags)
    if not ok:
        return None
    return cv2.cornerSubPix(gray, corners, (11, 11), (-1, -1), CRITERIA)


def capture_pairs(args: argparse.Namespace, pattern: tuple[int, int]) -> list[tuple["np.ndarray", "np.ndarray"]]:
    cap_a = open_camera(args.cam_a, args.width, args.height)
    cap_b = open_camera(args.cam_b, args.width, args.height)
    os.makedirs(args.save_dir, exist_ok=True)
    pairs: list[tuple[np.ndarray, np.ndarray]] = []
    last_centre = None
    still_since = time.time()
    last_capture = 0.0
    seen_poses: list[np.ndarray] = []
    print(f"Show the {pattern[0]}x{pattern[1]} board to both cameras. SPACE = capture now, Q = quit.")

    while len(pairs) < args.pairs:
        # grab() both first, then retrieve(): keeps the two exposures as close together as possible.
        if not (cap_a.grab() and cap_b.grab()):
            sys.exit("A camera stopped delivering frames.")
        _, frame_a = cap_a.retrieve()
        _, frame_b = cap_b.retrieve()
        gray_a = cv2.cvtColor(frame_a, cv2.COLOR_BGR2GRAY)
        gray_b = cv2.cvtColor(frame_b, cv2.COLOR_BGR2GRAY)
        corners_a = find_corners(gray_a, pattern)
        corners_b = find_corners(gray_b, pattern)
        both = corners_a is not None and corners_b is not None

        take = False
        if both:
            centre = corners_a.mean(axis=0).ravel()
            if last_centre is None or np.linalg.norm(centre - last_centre) > 4:
                still_since = time.time()  # the board is moving
            last_centre = centre
            held_still = time.time() - still_since > 0.7
            new_pose = all(np.linalg.norm(centre - c) > 40 for c in seen_poses) or not seen_poses
            take = held_still and new_pose and time.time() - last_capture > 1.0

        view = np.hstack([frame_a.copy(), frame_b.copy()])
        if corners_a is not None:
            cv2.drawChessboardCorners(view[:, : frame_a.shape[1]], pattern, corners_a, True)
        if corners_b is not None:
            cv2.drawChessboardCorners(view[:, frame_a.shape[1] :], pattern, corners_b, True)
        status = "hold still..." if both else "board must be fully visible in BOTH views"
        cv2.putText(view, f"{len(pairs)}/{args.pairs}  {status}", (20, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (60, 220, 255), 2)
        cv2.imshow("Holo Lab stereo calibration", cv2.resize(view, None, fx=0.6, fy=0.6))
        key = cv2.waitKey(1) & 0xFF
        if key == ord("q"):
            break
        if key == ord(" ") and both:
            take = True

        if take:
            n = len(pairs)
            cv2.imwrite(os.path.join(args.save_dir, f"a_{n:02d}.png"), frame_a)
            cv2.imwrite(os.path.join(args.save_dir, f"b_{n:02d}.png"), frame_b)
            pairs.append((gray_a, gray_b))
            seen_poses.append(last_centre.copy())
            last_capture = time.time()
            print(f"  captured pair {n + 1}/{args.pairs} — now tilt or move the board")

    cap_a.release()
    cap_b.release()
    cv2.destroyAllWindows()
    return pairs


def load_pairs(folder: str) -> list[tuple["np.ndarray", "np.ndarray"]]:
    pairs = []
    for path_a in sorted(glob.glob(os.path.join(folder, "a_*.png"))):
        path_b = os.path.join(folder, "b_" + os.path.basename(path_a)[2:])
        if os.path.exists(path_b):
            pairs.append((cv2.imread(path_a, cv2.IMREAD_GRAYSCALE), cv2.imread(path_b, cv2.IMREAD_GRAYSCALE)))
    return pairs


def calibrate(pairs, pattern: tuple[int, int], square_mm: float) -> dict:
    board = np.zeros((pattern[0] * pattern[1], 3), np.float32)
    board[:, :2] = np.mgrid[0 : pattern[0], 0 : pattern[1]].T.reshape(-1, 2) * square_mm

    object_points, points_a, points_b = [], [], []
    for gray_a, gray_b in pairs:
        ca, cb = find_corners(gray_a, pattern), find_corners(gray_b, pattern)
        if ca is None or cb is None:
            continue
        object_points.append(board)
        points_a.append(ca)
        points_b.append(cb)
    if len(object_points) < 10:
        sys.exit(f"Only {len(object_points)} usable pairs (need at least 10). Capture more, with the whole board in both views.")

    size = pairs[0][0].shape[::-1]  # (width, height)
    rms_a, K1, D1, _, _ = cv2.calibrateCamera(object_points, points_a, size, None, None)
    rms_b, K2, D2, _, _ = cv2.calibrateCamera(object_points, points_b, size, None, None)
    rms, K1, D1, K2, D2, R, T, _, _ = cv2.stereoCalibrate(
        object_points, points_a, points_b, K1, D1, K2, D2, size,
        criteria=CRITERIA, flags=cv2.CALIB_USE_INTRINSIC_GUESS,
    )
    print(f"single-camera RMS: A {rms_a:.3f} px, B {rms_b:.3f} px")
    print(f"stereo RMS: {rms:.3f} px over {len(object_points)} pairs · baseline {np.linalg.norm(T):.1f} mm")
    return {
        "K1": K1.tolist(),
        "D1": D1.ravel().tolist()[:5],
        "K2": K2.tolist(),
        "D2": D2.ravel().tolist()[:5],
        "R": R.tolist(),
        "T": T.ravel().tolist(),  # millimetres: x2 = R * x1 + T
        "rms": float(rms),
        "imageSize": [int(size[0]), int(size[1])],
        "squareMm": square_mm,
        "pairs": len(object_points),
    }


def main() -> None:
    args = parse_args()
    pattern = (args.cols, args.rows)
    pairs = load_pairs(args.from_dir) if args.from_dir else capture_pairs(args, pattern)
    if not pairs:
        sys.exit("No image pairs to calibrate from.")
    result = calibrate(pairs, pattern, args.square_mm)

    if result["rms"] > RMS_LIMIT:
        print("\n" + "!" * 72, file=sys.stderr)
        print(f"CALIBRATION REJECTED: RMS {result['rms']:.3f} px is above the {RMS_LIMIT} px limit.", file=sys.stderr)
        print("Nothing was written. Common fixes: lock focus, light the board evenly, keep the", file=sys.stderr)
        print("board flat (glue it to something rigid), cover more angles and the image corners.", file=sys.stderr)
        print("!" * 72, file=sys.stderr)
        sys.exit(1)

    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w") as fh:
        json.dump(result, fh, indent=2)
    print(f"wrote {args.out} — reload Holo Lab and pick both cameras with N")


if __name__ == "__main__":
    main()
