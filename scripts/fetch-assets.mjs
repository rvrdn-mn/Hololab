// Copies the MediaPipe WASM runtime out of node_modules and downloads the hand
// model once, so the app runs fully offline from /public/mediapipe.
// If the download fails the app falls back to the hosted model at runtime.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const quiet = process.argv.includes('--quiet');
const log = (...a) => { if (!quiet) console.log('[setup]', ...a); };
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'mediapipe');
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
// The exact model file Holo Lab was built and tested with. A download that does not match it
// (changed or tampered with on the way) is thrown away, so the site never ships an unknown file.
const MODEL_SHA256 = 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1';
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const strict = process.argv.includes('--strict');

mkdirSync(out, { recursive: true });
if (existsSync(wasmSrc)) {
  cpSync(wasmSrc, join(out, 'wasm'), { recursive: true });
  log('copied MediaPipe WASM runtime');
} else {
  log('MediaPipe WASM not found in node_modules yet (run npm install first)');
}

const modelPath = join(out, 'hand_landmarker.task');
if (existsSync(modelPath) && sha256(readFileSync(modelPath)) !== MODEL_SHA256) {
  console.warn('[setup] the saved hand model is not the expected file; downloading it again');
  rmSync(modelPath);
}
if (existsSync(modelPath)) {
  log('hand model already present');
} else {
  try {
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (sha256(bytes) !== MODEL_SHA256) throw new Error('the downloaded file is not the expected hand model');
    writeFileSync(modelPath, bytes);
    log('downloaded hand_landmarker.task');
  } catch (err) {
    console.warn(
      `[setup] could not download the hand model (${err?.message ?? err}). ` +
        'The development server will load it from the network instead. Run "npm run setup" to retry.',
    );
  }
}
// The published site has no network fallback, so a build for it must have both files.
if (strict && (!existsSync(modelPath) || !existsSync(join(out, 'wasm', 'vision_wasm_internal.wasm')))) {
  console.error('[setup] the hand-tracking files are missing; the site would not work without them');
  process.exit(1);
}
