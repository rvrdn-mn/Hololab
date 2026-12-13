// Creates MediaPipe HandLandmarker instances. Assets are served from this site's own
// /mediapipe folder (copied by `npm run setup`). Only the development server may fall back to
// the public copies on the web: the published site never asks another server for anything.
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

const BASE = import.meta.env.BASE_URL;
const LOCAL_WASM = `${BASE}mediapipe/wasm`;
const LOCAL_MODEL = `${BASE}mediapipe/hand_landmarker.task`;
const CDN_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2/wasm';
const CDN_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

async function exists(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    // Vite's dev server answers unknown paths with index.html, so check the type too.
    return res.ok && !(res.headers.get('content-type') ?? '').includes('text/html');
  } catch {
    return false;
  }
}

let filesetPromise: ReturnType<typeof FilesetResolver.forVisionTasks> | null = null;
let modelUrl: Promise<string> | null = null;

export type Delegate = 'GPU' | 'CPU';

export interface LandmarkerHandle {
  landmarker: HandLandmarker;
  delegate: Delegate;
}

/** Create a hand landmarker. Tries the GPU delegate first unless `cpuOnly`, then the CPU. */
export async function createLandmarker(numHands = 2, cpuOnly = false): Promise<LandmarkerHandle> {
  const fallback = import.meta.env.DEV;
  filesetPromise ??= exists(`${LOCAL_WASM}/vision_wasm_internal.wasm`).then((ok) =>
    FilesetResolver.forVisionTasks(ok || !fallback ? LOCAL_WASM : CDN_WASM),
  );
  modelUrl ??= exists(LOCAL_MODEL).then((ok) => (ok || !fallback ? LOCAL_MODEL : CDN_MODEL));
  const [fileset, modelAssetPath] = await Promise.all([filesetPromise, modelUrl]);
  const make = async (delegate: Delegate): Promise<LandmarkerHandle> => ({
    delegate,
    landmarker: await HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath, delegate },
      runningMode: 'VIDEO',
      numHands,
      // Presence and tracking a little below MediaPipe's 0.5: a hand that is turning, partly
      // out of frame or in dim light is kept and followed instead of dropped and searched for
      // again, which is what made hands vanish and reappear. A new hand still needs 0.5.
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
    }),
  });
  if (cpuOnly) return make('CPU');
  try {
    return await make('GPU');
  } catch (err) {
    console.warn('[hololab] GPU delegate unavailable, falling back to CPU', err);
    return make('CPU');
  }
}

/**
 * Call `fn` for each new camera frame. Uses requestVideoFrameCallback where it works; some
 * browsers never fire it for a video that is not painted, so an animation-frame poll takes
 * over whenever no callback has arrived recently.
 */
export function onVideoFrame(video: HTMLVideoElement, fn: (captureMs: number) => void): () => void {
  let stopped = false;
  let lastFire = 0;
  let lastTime = -1;
  let rvfcSeen = false;
  const fire = (t: number) => {
    lastFire = performance.now();
    lastTime = video.currentTime;
    fn(t);
  };
  type RVFC = (cb: (now: number, meta: { captureTime?: number }) => void) => number;
  const rvfc = (video as unknown as { requestVideoFrameCallback?: RVFC }).requestVideoFrameCallback?.bind(video);
  if (rvfc) {
    const loop = (now: number, meta: { captureTime?: number }) => {
      if (stopped) return;
      rvfcSeen = true;
      fire(meta.captureTime ?? now);
      rvfc(loop);
    };
    rvfc(loop);
  }
  const poll = () => {
    if (stopped) return;
    const now = performance.now();
    // If rVFC is delivering, stay out of its way; otherwise sample at up to ~30 Hz.
    const quiet = now - lastFire > (rvfcSeen ? 250 : 30);
    if (video.paused && video.srcObject) void video.play().catch(() => {}); // some browsers pause unseen video
    if (quiet && video.readyState >= 2) {
      // currentTime normally advances per frame; if a browser keeps it frozen, sample anyway.
      if (video.currentTime !== lastTime || now - lastFire > 100) fire(now);
    }
    requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);
  return () => {
    stopped = true;
  };
}

/** Turn a getUserMedia failure into something a person can act on. */
function cameraError(err: unknown): Error {
  const name = (err as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new Error('the camera is blocked. Click the camera icon in the address bar, choose Allow, then press TRY AGAIN (on a Mac, also check System Settings › Privacy & Security › Camera)');
  }
  if (name === 'NotSupportedError') return new Error('this browser cannot open the camera here. Open Holo Lab in Google Chrome');
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new Error('no camera was found. Plug one in, then press TRY AGAIN');
  if (name === 'NotReadableError' || name === 'AbortError') return new Error('the camera is busy in another app. Close Zoom, FaceTime or Photo Booth, then press TRY AGAIN');
  return err instanceof Error ? err : new Error(String(err));
}

// Tracking videos live in the page (browsers stop decoding video that is not in the document)
// but are effectively invisible; the picture-in-picture view (C) shows a copy.
let holder: HTMLElement | null = null;
function videoHolder(): HTMLElement {
  if (!holder) {
    holder = document.createElement('div');
    holder.style.cssText = 'position:fixed;left:0;top:0;width:8px;height:8px;overflow:hidden;opacity:0.01;pointer-events:none;z-index:0';
    holder.setAttribute('aria-hidden', 'true');
    document.body.append(holder);
  }
  return holder;
}

export async function openCamera(constraints: MediaTrackConstraints): Promise<HTMLVideoElement> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('camera access needs a secure page (http://localhost or HTTPS)');
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 }, ...constraints },
    });
  } catch (err) {
    throw cameraError(err);
  }
  const video = document.createElement('video');
  video.playsInline = true;
  video.muted = true;
  video.autoplay = true;
  video.setAttribute('playsinline', '');
  video.style.cssText = 'width:160px;height:90px';
  video.srcObject = stream;
  videoHolder().append(video);
  // Wait for real pixels (not just play()), but never hang the boot on it.
  await Promise.race([
    new Promise<void>((resolve) => {
      const ready = () => video.videoWidth > 0 && resolve();
      video.addEventListener('loadeddata', ready);
      video.addEventListener('playing', ready);
      ready();
    }),
    new Promise<void>((resolve) => setTimeout(resolve, 4000)),
  ]);
  await video.play().catch(() => {});
  return video;
}

export function closeCamera(video: HTMLVideoElement | null): void {
  const stream = video?.srcObject as MediaStream | null;
  stream?.getTracks().forEach((t) => t.stop());
  if (video) {
    video.srcObject = null;
    video.remove();
  }
}
