// Which camera to start with. macOS offers a nearby iPhone as a camera (Continuity Camera) and
// browsers often hand that one out as the default, so asking for "the front camera" opened the
// phone. Holo Lab always starts on the laptop's own camera when there is one, even over a camera
// saved from the panel. A camera picked by hand (N) is used for the rest of that session only.

/** Cameras that are really a phone or tablet (Continuity Camera, Desk View, phone webcam apps). */
const PHONE = /iphone|ipad|continuity|desk view|android|\bphone\b|pixel|galaxy|droidcam|epoccam|iriun|\bcamo\b|ivcam/i;
/** The laptop's own camera, by the names macOS, Windows and Linux give it. */
const BUILT_IN = /facetime|built-?in|macbook|integrated|internal|isight/i;

export const looksLikePhone = (label: string): boolean => PHONE.test(label);
export const looksBuiltIn = (label: string): boolean => BUILT_IN.test(label) && !PHONE.test(label);

export interface CameraInfo {
  deviceId: string;
  label: string;
}

/**
 * The camera to start on: always the laptop's own camera when there is one. Otherwise a saved choice from
 * the camera panel (N) unless it is a phone, otherwise any camera that is not a phone.
 * Returns null when the labels are not known yet (no camera permission so far) or there is
 * nothing but phones, so the caller can fall back to the browser's default.
 */
export function chooseStartCamera(cams: CameraInfo[], savedId?: string): CameraInfo | null {
  if (!cams.length || cams.every((c) => !c.label)) return null;
  const builtIn = cams.find((c) => looksBuiltIn(c.label));
  if (builtIn) return builtIn;
  const saved = savedId ? cams.find((c) => c.deviceId === savedId) : undefined;
  if (saved && !looksLikePhone(saved.label)) return saved;
  return cams.find((c) => c.label && !looksLikePhone(c.label)) ?? null;
}

async function listCameras(): Promise<CameraInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  } catch {
    return [];
  }
}

/** Constraints for the start camera, as far as can be told before the camera is open. */
export async function startCameraConstraints(savedId?: string): Promise<MediaTrackConstraints> {
  const pick = chooseStartCamera(await listCameras(), savedId);
  if (pick) return { deviceId: { exact: pick.deviceId } };
  // Labels hidden (first visit) or no clear choice: the saved camera if it still exists, else the default.
  return savedId ? { deviceId: savedId } : { facingMode: 'user' };
}

/**
 * After the camera is open (so labels are visible): if the browser gave us anything other than
 * the laptop's own camera and the laptop has one, return the laptop camera's id so the caller
 * can switch to it. Continuity Camera may give the phone a name without
 * "iPhone" in it, so "does it look like a phone" is not enough; "is it the built-in camera" is the test.
 */
export async function betterThanOpened(video: HTMLVideoElement): Promise<string | null> {
  const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0];
  if (!track || looksBuiltIn(track.label)) return null;
  const openedId = track.getSettings().deviceId;
  const pick = chooseStartCamera(await listCameras());
  if (!pick || pick.deviceId === openedId) return null;
  // Only move away from a camera that is not a phone if the move is to the laptop's own camera.
  return looksLikePhone(track.label) || looksBuiltIn(pick.label) ? pick.deviceId : null;
}
