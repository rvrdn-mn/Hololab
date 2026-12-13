// Camera picker (N): choose one camera (mono depth) or two (stereo depth), load the
// stereo calibration and tune the rig. The choice is remembered.
import type { App } from '../app';
import { DEFAULT_RIG, fetchCalib, loadStereoConfig, saveStereoConfig, StereoHandSource, type StereoConfig } from '../input/stereo';
import { validateCalib, type StereoCalib } from '../input/stereoMath';
import { WebcamHandSource } from '../input/webcam';
import type { HandSource } from '../types';
import { store } from './store';

const CALIB_KEY = 'stereoCalib.v1';

/** The stereo calibration: an uploaded one wins, otherwise /calib.json from tools/calibrate.py. */
export async function loadCalib(): Promise<StereoCalib | null> {
  const stored = store.getJSON<unknown>(CALIB_KEY);
  if (validateCalib(stored)) return stored;
  return fetchCalib();
}

/** Build the hand source the saved settings ask for. Falls back to one webcam, with a reason. */
export async function buildCameraSource(wantStereo: boolean, pickedByHand = false): Promise<{ source: HandSource; note: string | null }> {
  const swapHands = store.get('swapHands') === '1';
  const config = loadStereoConfig();
  // At start-up a saved phone camera is passed over for the laptop's own camera; a camera just
  // picked in this panel is opened exactly as picked.
  const single = () =>
    new WebcamHandSource({ deviceId: config?.deviceA || store.get('cameraA') || undefined, swapHands, exact: pickedByHand });
  if (!wantStereo) return { source: single(), note: null };
  if (!config?.deviceA || !config.deviceB) return { source: single(), note: 'Stereo needs two cameras: press N to pick them' };
  const calib = await loadCalib();
  if (!calib) return { source: single(), note: 'No calib.json found: run tools/calibrate.py, then press N' };
  return { source: new StereoHandSource(config, calib), note: null };
}

async function listCameras(): Promise<MediaDeviceInfo[]> {
  const list = async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  let cams = await list();
  if (cams.some((c) => !c.label)) {
    // Labels are hidden until camera permission has been granted once.
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      s.getTracks().forEach((t) => t.stop());
      cams = await list();
    } catch {
      /* show what we have */
    }
  }
  return cams;
}

let open = false;

export async function openCameraPicker(app: App): Promise<void> {
  if (open || !navigator.mediaDevices?.enumerateDevices) return;
  open = true;
  const cams = await listCameras();
  const config: StereoConfig = loadStereoConfig() ?? { deviceA: store.get('cameraA') ?? '', deviceB: '', rig: { ...DEFAULT_RIG } };
  let calib = await loadCalib();

  // Camera names come from the device (a USB camera can call itself anything): never read them as HTML.
  const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const options = (selected: string, none?: string) =>
    (none ? `<option value="">${none}</option>` : '') +
    cams
      .map((c, i) => `<option value="${esc(c.deviceId)}" ${c.deviceId === selected ? 'selected' : ''}>${esc(c.label || `Camera ${i + 1}`)}</option>`)
      .join('');
  const calibText = () =>
    calib ? `calib.json loaded · RMS ${calib.rms.toFixed(3)} px · ${calib.imageSize.join('×')}` : 'No calib.json yet — run tools/calibrate.py (see README) or load one below';

  const { node, close } = app.hud.panel(`
    <h2>CAMERAS</h2>
    <label>CAMERA A (PRIMARY)</label><select data-k="a">${options(config.deviceA)}</select>
    <label>CAMERA B (STEREO DEPTH)</label><select data-k="b">${options(config.deviceB, 'None — single camera, estimated depth')}</select>
    <label>STEREO CALIBRATION</label><div data-k="calib">${calibText()}</div>
    <input type="file" data-k="file" accept=".json,application/json" style="margin-top:6px" />
    <label>WORKSPACE CENTRE: DISTANCE FROM CAMERAS <span data-k="dv"></span></label><input type="range" data-k="dist" min="0.2" max="1" step="0.01" value="${config.rig.originDist}" style="width:100%" />
    <label>CAMERA TILT DOWN <span data-k="tv"></span></label><input type="range" data-k="tilt" min="0" max="70" step="1" value="${config.rig.tiltDeg}" style="width:100%" />
    <div class="msg" data-k="msg"></div>
    <button class="primary" data-k="apply">APPLY</button><button data-k="close">CLOSE</button>
  `);
  const $ = <T extends HTMLElement>(k: string) => node.querySelector(`[data-k="${k}"]`) as T;
  const dist = $<HTMLInputElement>('dist');
  const tilt = $<HTMLInputElement>('tilt');
  const refresh = () => {
    $('dv').textContent = `${Math.round(Number(dist.value) * 100)} cm`;
    $('tv').textContent = `${tilt.value}°`;
    // Live rig tuning while stereo is running.
    const cam = app.source;
    if (cam instanceof StereoHandSource) cam.rig = { originDist: Number(dist.value), tiltDeg: Number(tilt.value) };
  };
  dist.oninput = tilt.oninput = refresh;
  refresh();

  $<HTMLInputElement>('file').onchange = async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const json: unknown = JSON.parse(await file.text());
      if (!validateCalib(json)) throw new Error('missing K1/D1/K2/D2/R/T');
      calib = json;
      store.setJSON(CALIB_KEY, json);
      $('calib').textContent = calibText();
    } catch (err) {
      $('msg').textContent = `That is not a calib.json (${err instanceof Error ? err.message : err})`;
    }
  };

  const done = () => {
    open = false;
    close();
  };
  $('close').onclick = done;
  $('apply').onclick = async () => {
    const next: StereoConfig = {
      deviceA: $<HTMLSelectElement>('a').value,
      deviceB: $<HTMLSelectElement>('b').value,
      rig: { originDist: Number(dist.value), tiltDeg: Number(tilt.value) },
    };
    if (next.deviceB && next.deviceB === next.deviceA) {
      $('msg').textContent = 'Pick two different cameras for stereo.';
      return;
    }
    saveStereoConfig(next);
    store.set('cameraA', next.deviceA);
    store.set('input', next.deviceB ? 'stereo' : 'webcam');
    const wantStereo = !!next.deviceB;
    if (wantStereo && !calib) $('msg').textContent = 'Using camera A only until a calibration is loaded.';
    $('msg').textContent ||= 'Starting cameras…';
    const { source, note } = await buildCameraSource(wantStereo, true);
    const error = await app.setSource(source);
    if (error) {
      $('msg').textContent = `Could not start: ${error}`;
      return;
    }
    app.toast(note ?? (wantStereo ? 'STEREO DEPTH ON' : 'SINGLE CAMERA · ESTIMATED DEPTH'), note ? 'warn' : 'info');
    done();
  };
}
