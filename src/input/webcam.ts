// Phase 1 input: one webcam, MediaPipe HandLandmarker, estimated ("mono") depth.
import type { HandLandmarker } from '@mediapipe/tasks-vision';
import { HandFilter } from '../core/filters';
import type { Hand, HandFrame, HandSource, Side, SourceInfo } from '../types';
import { betterThanOpened, startCameraConstraints } from './cameraChoice';
import { closeCamera, createLandmarker, onVideoFrame, openCamera, type Delegate } from './landmarker';
import {
  composeHand,
  loadCalibration,
  palmScale,
  saveCalibration,
  scaleToDepth,
  ScaleSampler,
  type Landmark,
  type MonoCalibration,
} from './monoDepth';

export interface WebcamOptions {
  deviceId?: string;
  /** Swap MediaPipe's left/right labels (toggle with the H key if hands come out reversed). */
  swapHands?: boolean;
  /**
   * Open exactly `deviceId`, even if it is a phone: the camera was just picked by hand in the
   * camera panel. Otherwise start-up prefers the laptop's own camera (see cameraChoice.ts).
   */
  exact?: boolean;
}

export interface MonoHandResult {
  side: Side;
  image: Landmark[];
  world: Landmark[];
  score: number;
  /** Apparent palm scale, image heights per metre. */
  scale: number;
}

/** Shared by the webcam and stereo sources: run the landmarker and label the hands. */
export function detectHands(
  landmarker: HandLandmarker,
  video: HTMLVideoElement,
  timestampMs: number,
  swapHands: boolean,
): MonoHandResult[] {
  const res = landmarker.detectForVideo(video, timestampMs);
  const aspect = video.videoWidth / Math.max(video.videoHeight, 1);
  const out: MonoHandResult[] = [];
  for (let i = 0; i < res.landmarks.length; i++) {
    const image = res.landmarks[i] as Landmark[];
    const world = res.worldLandmarks[i] as Landmark[];
    const cat = res.handedness[i]?.[0];
    if (!image || !world || !cat) continue;
    // MediaPipe labels the subject's own hand when the image is not mirrored (ours is not).
    let side: Side = cat.categoryName === 'Left' ? 'left' : 'right';
    if (swapHands) side = side === 'left' ? 'right' : 'left';
    out.push({ side, image, world, score: cat.score, scale: palmScale(image, world, aspect) });
  }
  // Two hands with the same label: the one further right from the user's view is the right hand.
  if (out.length === 2 && out[0]!.side === out[1]!.side) {
    const [a, b] = out as [MonoHandResult, MonoHandResult];
    const aIsRight = a.image[0]!.x < b.image[0]!.x; // unmirrored image: smaller x = user's right
    a.side = aIsRight ? 'right' : 'left';
    b.side = aIsRight ? 'left' : 'right';
  }
  return out;
}

/** Where each hand was last seen, so a hand keeps its side from one frame to the next. */
export interface SideMemory {
  left: SideSlot | null;
  right: SideSlot | null;
}

interface SideSlot {
  x: number;
  y: number;
  t: number;
  /** Frames in a row on which the tracker confidently called this hand the other side. */
  against: number;
}

export const newSideMemory = (): SideMemory => ({ left: null, right: null });

/** A hand cannot plausibly move further than this (in image widths) between two frames. */
const SAME_HAND_REACH = 0.22;
/** A side that has not been seen for this long is forgotten. */
const SIDE_MEMORY_MS = 500;
/** This many confident frames in a row saying "other side" means the first guess was wrong. */
const CHANGE_OF_MIND_FRAMES = 40;

/**
 * Keep left and right from swapping. The tracker decides left or right afresh on every frame
 * and sometimes changes its mind for a frame or two, which made a hand jump to the other
 * side, drop what it held and flash. A hand that is where a hand was a moment ago is the same
 * hand, so it keeps the side it had; the tracker's own label is only trusted for a hand that
 * has just appeared. Changes `results` in place.
 */
export function stabiliseSides(results: MonoHandResult[], memory: SideMemory, now: number): void {
  for (const side of ['left', 'right'] as const) {
    const m = memory[side];
    if (m && now - m.t > SIDE_MEMORY_MS) memory[side] = null;
  }
  const taken = new Set<Side>();
  const unmatched: MonoHandResult[] = [];
  const said = new Map<MonoHandResult, Side>(results.map((r) => [r, r.side]));
  // Nearest hand first, so two hands close together cannot both claim the same memory.
  const pairs: { r: MonoHandResult; side: Side; d: number }[] = [];
  for (const r of results) {
    const w = r.image[0];
    if (!w) continue;
    for (const side of ['left', 'right'] as const) {
      const m = memory[side];
      if (m) pairs.push({ r, side, d: Math.hypot(w.x - m.x, w.y - m.y) });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const placed = new Set<MonoHandResult>();
  for (const p of pairs) {
    if (p.d > SAME_HAND_REACH || placed.has(p.r) || taken.has(p.side)) continue;
    p.r.side = p.side;
    placed.add(p.r);
    taken.add(p.side);
  }
  for (const r of results) if (!placed.has(r)) unmatched.push(r);
  // New hands: the tracker's label if that side is free, otherwise the other side.
  for (const r of unmatched) {
    if (taken.has(r.side)) r.side = r.side === 'left' ? 'right' : 'left';
    if (taken.has(r.side)) continue; // a third hand: detectHands never returns one, but be safe
    taken.add(r.side);
    placed.add(r);
  }
  const next: SideMemory = { left: memory.left, right: memory.right };
  for (const r of results) {
    const w = r.image[0];
    if (!w || !placed.has(r)) continue;
    const disagrees = said.get(r) !== r.side && r.score > 0.8;
    next[r.side] = { x: w.x, y: w.y, t: now, against: disagrees ? (memory[r.side]?.against ?? 0) + 1 : 0 };
  }
  memory.left = next.left;
  memory.right = next.right;
  // The first guess for a hand can be wrong. If the tracker keeps insisting, believe it: move a
  // lone hand across, or swap the two when both are the wrong way round.
  const l = memory.left;
  const r = memory.right;
  const lWrong = !!l && l.t === now && l.against >= CHANGE_OF_MIND_FRAMES;
  const rWrong = !!r && r.t === now && r.against >= CHANGE_OF_MIND_FRAMES;
  const lSeen = !!l && l.t === now;
  const rSeen = !!r && r.t === now;
  if ((lWrong && rWrong) || (lWrong && !rSeen) || (rWrong && !lSeen)) {
    memory.left = r && rSeen ? { ...r, against: 0 } : null;
    memory.right = l && lSeen ? { ...l, against: 0 } : null;
    for (const hand of results) if (placed.has(hand)) hand.side = hand.side === 'left' ? 'right' : 'left';
  }
}

export class WebcamHandSource implements HandSource {
  calibration: MonoCalibration = loadCalibration();
  swapHands: boolean;
  private video: HTMLVideoElement | null = null;
  private landmarker: HandLandmarker | null = null;
  private delegate: Delegate = 'GPU';
  private stopLoop: (() => void) | null = null;
  private frame: HandFrame | null = null;
  private filters: Record<Side, HandFilter> = { left: new HandFilter(), right: new HandFilter() };
  private seen: Record<Side, number> = { left: 0, right: 0 };
  private sides = newSideMemory();
  private sidesSwap = false;
  private fps = 0;
  private lastT = 0;
  private lastStamp = 0;
  private sampler: ScaleSampler | null = null;
  // Diagnostics: what stage start-up is at, and whether frames are really being processed.
  private stage: 'idle' | 'camera' | 'model' | 'running' = 'idle';
  private startedAt = 0;
  private frames = 0;
  private detectMs = 0;
  private failures = 0;
  private lastError = '';
  private switching = false;
  private reconnecting = false;
  /** The page is hidden, so the camera is switched off (see pause). */
  private paused = false;
  /** A camera id that just failed to open, so start-up does not try it twice in a row. */
  private failedId: string | null = null;

  constructor(private opts: WebcamOptions = {}) {
    this.swapHands = opts.swapHands ?? false;
  }

  async start(): Promise<void> {
    this.stage = 'camera';
    // Start loading the model while the browser asks for camera permission.
    const model = createLandmarker(2);
    model.catch(() => {}); // handled below; avoid an unhandled rejection if the camera fails first
    this.video = await this.openStartCamera();
    this.stage = 'model';
    try {
      ({ landmarker: this.landmarker, delegate: this.delegate } = await model);
    } catch (err) {
      closeCamera(this.video);
      this.video = null;
      this.stage = 'idle';
      throw new Error(`the hand-tracking model could not load (${err instanceof Error ? err.message : String(err)})`);
    }
    this.stage = 'running';
    this.startedAt = performance.now();
    this.watch(this.video);
  }

  /** Run the tracker on this camera's frames, and notice if the camera goes away. */
  private watch(video: HTMLVideoElement): void {
    this.stopLoop?.();
    this.stopLoop = onVideoFrame(video, () => this.process());
    const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0];
    track?.addEventListener('ended', () => {
      if (this.video === video) void this.reconnect();
    });
  }

  /** The camera was unplugged or taken away (an iPhone walked off, a USB cable pulled). */
  private lost(): boolean {
    const track = (this.video?.srcObject as MediaStream | null)?.getVideoTracks()[0];
    // "muted": another app (Zoom, FaceTime) has taken the camera; the picture is frozen until it comes back.
    return this.paused || this.reconnecting || track?.readyState === 'ended' || track?.muted === true;
  }

  /**
   * Privacy: while the page is hidden (another tab, minimised window) nobody can use the hand
   * tracking, so the camera is switched off and its light goes out. resume() opens it again.
   */
  pause(): void {
    if (this.paused || this.stage !== 'running') return;
    this.paused = true;
    this.stopLoop?.();
    this.stopLoop = null;
    closeCamera(this.video);
    this.video = null;
    this.frame = { t: performance.now(), hands: [] };
  }

  /** The page is visible again: open the camera that pause() closed. */
  async resume(): Promise<void> {
    if (!this.paused) return;
    this.paused = false;
    if (this.stage !== 'running' || this.reconnecting) return;
    try {
      const video = await this.openStartCamera();
      if (this.stage !== 'running' || this.paused || this.video) {
        closeCamera(video);
        return;
      }
      this.video = video;
      this.filters.left.reset();
      this.filters.right.reset();
      this.sides = newSideMemory();
      this.watch(video);
    } catch {
      void this.reconnect(); // keeps trying every two seconds, as after an unplugged camera
    }
  }

  /**
   * Keep trying to get a camera back, every two seconds, until one opens or the source is
   * stopped. Meanwhile no hands are reported (a frozen last frame must not leave frozen hands).
   */
  private async reconnect(): Promise<void> {
    if (this.reconnecting || this.stage !== 'running') return;
    this.reconnecting = true;
    this.frame = { t: performance.now(), hands: [] };
    this.stopLoop?.();
    this.stopLoop = null;
    closeCamera(this.video);
    this.video = null;
    while (this.stage === 'running' && !this.paused) {
      await new Promise((r) => setTimeout(r, 2000));
      if (this.stage !== 'running' || this.paused) break;
      try {
        const video = await this.openStartCamera();
        if (this.stage !== 'running' || this.paused) {
          closeCamera(video);
          break;
        }
        this.video = video;
        this.filters.left.reset();
        this.filters.right.reset();
        this.sides = newSideMemory();
        this.watch(video);
        break;
      } catch {
        /* still no camera: try again */
      }
    }
    this.reconnecting = false;
  }

  /** The laptop's own camera first, never a nearby phone, unless a camera was picked by hand. */
  private async openStartCamera(): Promise<HTMLVideoElement> {
    const id = this.opts.deviceId;
    if (id && this.opts.exact) return openCamera({ deviceId: { exact: id } });
    let video: HTMLVideoElement;
    const wanted = await startCameraConstraints(id);
    try {
      video = await openCamera(wanted);
    } catch (err) {
      // The chosen camera could not be opened (unplugged, busy, gone since it was saved): fall
      // back to whatever camera the browser offers. A refused permission is final, though.
      if (/permission|secure page/.test(err instanceof Error ? err.message : '')) throw err;
      const tried = wanted.deviceId;
      this.failedId = typeof tried === 'object' && tried && 'exact' in tried ? String(tried.exact) : null;
      video = await openCamera({ facingMode: 'user' });
    }
    // On a first visit the camera names are hidden until permission is given, so the browser's
    // default may have been a phone. Now that the names are visible, move to the laptop camera.
    const better = await betterThanOpened(video).catch(() => null);
    if (!better || better === this.failedId) return video;
    closeCamera(video);
    try {
      return await openCamera({ deviceId: { exact: better } });
    } catch {
      return openCamera({ facingMode: 'user' });
    }
  }

  private process(): void {
    const video = this.video;
    if (!video || !this.landmarker || this.switching || this.lost() || video.readyState < 2 || !video.videoWidth) return;
    const now = performance.now();
    // detectForVideo needs strictly increasing timestamps.
    const stamp = Math.max(now, this.lastStamp + 1);
    this.lastStamp = stamp;
    let results: MonoHandResult[];
    try {
      results = detectHands(this.landmarker, video, stamp, this.swapHands);
      this.failures = 0;
    } catch (err) {
      // Some browser/GPU combinations create the GPU tracker fine and then fail on every frame.
      this.lastError = err instanceof Error ? err.message : String(err);
      if (++this.failures >= 3 && this.delegate === 'GPU') void this.switchToCpu();
      return;
    }
    if (this.swapHands !== this.sidesSwap) {
      this.sidesSwap = this.swapHands; // H was pressed: let the new labelling take effect at once
      this.sides = newSideMemory();
    }
    stabiliseSides(results, this.sides, now);
    this.frames++;
    this.detectMs += (performance.now() - now - this.detectMs) * 0.1;
    const aspect = video.videoWidth / Math.max(video.videoHeight, 1);

    const hands: Hand[] = [];
    for (const r of results) {
      const filter = this.filters[r.side];
      if (now - this.seen[r.side] > 400) filter.reset(); // hand re-entered: do not smooth from stale state
      this.seen[r.side] = now;
      this.sampler?.add(r.scale);
      const z = filter.filterDepth(scaleToDepth(r.scale, this.calibration), now);
      const hand = composeHand(r.side, r.image, r.world, aspect, z, r.score, 'mono', filter.filterScale(r.scale, now));
      filter.apply(hand, now);
      hands.push(hand);
    }
    if (this.lastT) this.fps += (1000 / Math.max(now - this.lastT, 1) - this.fps) * 0.1;
    this.lastT = now;
    this.frame = { t: now, hands };
  }

  private async switchToCpu(): Promise<void> {
    if (this.switching) return;
    this.switching = true;
    console.warn('[hololab] GPU hand tracking failed on live frames; switching to CPU:', this.lastError);
    try {
      this.landmarker?.close();
      ({ landmarker: this.landmarker, delegate: this.delegate } = await createLandmarker(2, true));
      this.failures = 0;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
    }
    this.switching = false;
  }

  latest(): HandFrame | null {
    if (this.lost()) return this.frame?.hands.length ? (this.frame = { t: performance.now(), hands: [] }) : this.frame;
    // A stalled camera must not leave frozen hands on screen.
    if (this.frame && this.frame.hands.length && performance.now() - this.lastT > 600) this.frame = { t: performance.now(), hands: [] };
    return this.frame;
  }

  stop(): void {
    this.stopLoop?.();
    this.stopLoop = null;
    closeCamera(this.video);
    this.video = null;
    this.landmarker?.close();
    this.landmarker = null;
    this.frame = null;
    this.stage = 'idle';
    this.paused = false;
  }

  info(): SourceInfo {
    const v = this.video;
    const stalled = this.stage === 'running' && performance.now() - Math.max(this.lastT, this.startedAt) > 2500;
    let status: string | undefined;
    let problem = false;
    if (this.stage === 'camera') status = 'WAITING FOR CAMERA…';
    else if (this.stage === 'model') status = 'LOADING HAND MODEL…';
    else if (this.switching) status = 'SWITCHING TO CPU…';
    else if (this.lost()) [status, problem] = ['CAMERA DISCONNECTED · RECONNECTING…', true];
    else if (stalled && this.failures > 0) [status, problem] = ['TRACKER ERROR', true];
    else if (stalled) [status, problem] = ['NO CAMERA FRAMES', true];
    return {
      label: `WEBCAM${this.delegate === 'CPU' ? ' · CPU' : ''}`,
      fps: stalled ? 0 : this.fps,
      status,
      problem,
      detail:
        `${this.stage} · video ${v?.videoWidth ?? 0}×${v?.videoHeight ?? 0} ready ${v?.readyState ?? '-'}${v?.paused ? ' PAUSED' : ''}` +
        ` · ${this.delegate} · ${this.detectMs.toFixed(1)} ms · frames ${this.frames}${this.lastError ? ` · last error: ${this.lastError}` : ''}`,
    };
  }

  previews(): HTMLVideoElement[] {
    return this.video ? [this.video] : [];
  }

  /** Calibration step: sample the apparent palm size for `ms`, resolve with its median. */
  samplePalm(ms: number): Promise<number | null> {
    this.sampler = new ScaleSampler();
    return new Promise((resolve) => {
      setTimeout(() => {
        const median = this.sampler?.median() ?? null;
        this.sampler = null;
        resolve(median);
      }, ms);
    });
  }

  /** Apply and persist a far/near calibration. Returns false if the two poses were too similar. */
  setCalibration(scaleFar: number, scaleNear: number): boolean {
    if (!(scaleNear > scaleFar * 1.15)) return false;
    this.calibration = { scaleFar, scaleNear, calibrated: true };
    saveCalibration(this.calibration);
    this.filters.left.reset();
    this.filters.right.reset();
    return true;
  }
}
