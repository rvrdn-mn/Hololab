// Copies the MediaPipe WASM runtime out of node_modules and downloads the hand
// model once, so the app runs fully offline from /public/mediapipe.
// If the download fails the app falls back to the hosted model at runtime.
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const quiet = process.argv.includes('--quiet');
const log = (...a) => { if (!quiet) console.log('[setup]', ...a); };
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'mediapipe');
const wasmSrc = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

mkdirSync(out, { recursive: true });
if (existsSync(wasmSrc)) {
  cpSync(wasmSrc, join(out, 'wasm'), { recursive: true });
  log('copied MediaPipe WASM runtime');
} else {
  log('MediaPipe WASM not found in node_modules yet (run npm install first)');
}

const modelPath = join(out, 'hand_landmarker.task');
if (existsSync(modelPath)) {
  log('hand model already present');
} else {
  try {
    const res = await fetch(MODEL_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(modelPath, Buffer.from(await res.arrayBuffer()));
    log('downloaded hand_landmarker.task');
  } catch (err) {
    console.warn(
      `[setup] could not download the hand model (${err?.message ?? err}). ` +
        'The app will load it from the network at runtime instead. Run "npm run setup" to retry.',
    );
  }
}
