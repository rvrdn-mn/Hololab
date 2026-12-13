// The two contracts every phase plugs into (see HOLOLAB_SPEC.md → Architecture).
// Every input source produces HandFrames; every display implements DisplayTarget.
import type * as THREE from 'three';

/** A joint in workspace metres (x right, y up, z towards the user). c = confidence 0–1. */
export type Joint = { x: number; y: number; z: number; c: number };

export type Side = 'left' | 'right';
export type DepthSource = 'mono' | 'stereo' | 'xr';

export interface Hand {
  side: Side;
  /** 21 joints in MediaPipe order. */
  joints: Joint[];
  depth: DepthSource;
}

export interface HandFrame {
  /** Capture time in ms (performance.now() clock of the producing device). */
  t: number;
  hands: Hand[];
}

export interface SourceInfo {
  label: string;
  /** Tracking frames per second actually delivered. */
  fps: number;
  /** Short state for the HUD when the source is not simply "tracking" (e.g. waiting for permission). */
  status?: string;
  /** True when `status` describes a problem the user should see. */
  problem?: boolean;
  /** One-line technical detail for the debug overlay. */
  detail?: string;
  /** Optional per-hand live depth error in mm (stereo reprojection), keyed by side. */
  depthError?: Partial<Record<Side, number>>;
}

export interface HandSource {
  start(): Promise<void>;
  latest(): HandFrame | null;
  stop(): void;
  /** Optional extras; the core never requires them. */
  info?(): SourceInfo;
  /** Preview element(s) for the picture-in-picture camera view. */
  previews?(): HTMLVideoElement[];
  /** XR sources are fed from the render loop. */
  onXRFrame?(frame: XRFrame, refSpace: XRReferenceSpace): void;
}

export interface RenderCtx {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
}

export interface DisplayTarget {
  kind: 'desktop' | 'phone-stereo' | 'webxr';
  attach(ctx: RenderCtx): void;
  frame(dt: number): void;
  /** Optional extras. */
  resize?(width: number, height: number): void;
  dispose?(): void;
  /** XR displays expose their reference space so XR hand sources can be fed. */
  xrRefSpace?(): XRReferenceSpace | null;
}

export type ModeName = 'draw' | 'explode' | 'inspect';
export const MODE_ORDER: ModeName[] = ['draw', 'explode', 'inspect'];

/** MediaPipe hand landmark indices. */
export const J = {
  WRIST: 0,
  THUMB_CMC: 1, THUMB_MCP: 2, THUMB_IP: 3, THUMB_TIP: 4,
  INDEX_MCP: 5, INDEX_PIP: 6, INDEX_DIP: 7, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_DIP: 11, MIDDLE_TIP: 12,
  RING_MCP: 13, RING_PIP: 14, RING_DIP: 15, RING_TIP: 16,
  PINKY_MCP: 17, PINKY_PIP: 18, PINKY_DIP: 19, PINKY_TIP: 20,
} as const;

export const BONES: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export const FINGERTIPS = [4, 8, 12, 16, 20] as const;
