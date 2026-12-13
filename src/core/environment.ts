// Product-photo lighting shared by the lab and the Studio.
//
// Real objects look real mostly because of what they reflect. Every model is lit by a photo
// of a real photo studio (softboxes on a dark floor, an HDR image from Poly Haven, CC0), so
// chrome shows crisp highlights, painted parts get a soft sheen and matt rubber stays dull.
// Until that image has loaded (or if it cannot load) a built-in studio room stands in.
//
// Colours go through the Khronos "PBR Neutral" tone mapping, made for showing products in
// their true colours: unlike the film-style ACES curve it does not shift hues or wash out
// saturated paint, and it keeps highlights from clipping to white.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

export const TONE_MAPPING = THREE.NeutralToneMapping;
export const EXPOSURE = 1;
/** How strongly the studio image lights and reflects in the models. */
const ENV_INTENSITY = 1;

/** Light `scene` with the studio. Resolves once the real studio image is in use (or failed). */
export function useStudioLighting(renderer: THREE.WebGLRenderer, scene: THREE.Scene, url = `${import.meta.env.BASE_URL}env/studio.hdr`): Promise<boolean> {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const fallback = pmrem.fromScene(room, 0.04);
  room.dispose();
  scene.environment = fallback.texture;
  scene.environmentIntensity = ENV_INTENSITY * 0.8;
  // Turn the softboxes a little so the main highlight sits up and to the side, as in a product shot.
  scene.environmentRotation.set(0, Math.PI * 0.35, 0);
  return new HDRLoader()
    .loadAsync(url)
    .then((hdr) => {
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const target = pmrem.fromEquirectangular(hdr);
      hdr.dispose();
      scene.environment = target.texture;
      scene.environmentIntensity = ENV_INTENSITY;
      fallback.dispose();
      return true;
    })
    .catch(() => false)
    .finally(() => pmrem.dispose());
}
