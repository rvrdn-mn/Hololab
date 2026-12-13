// Dev tool: run the real hand tracker on still photos and print the gesture features the
// rules see. Used to check thresholds against real hands instead of guesses.
//   node scripts/measure-page.mjs photo1.jpg photo2.jpg   → dist-file/measure.html
// Open that page and call `await measure()` in the console.
import { extractFeatures, isFist, isOpen, isPinch, isPoint, isTwoFinger } from '../src/gestures/rules';
import { createLandmarker } from '../src/input/landmarker';
import { composeHand, palmScale, type Landmark } from '../src/input/monoDepth';

const r2 = (n: number): number => Math.round(n * 100) / 100;

(window as unknown as { measure: () => Promise<unknown> }).measure = async () => {
  const { landmarker, delegate } = await createLandmarker(2);
  await landmarker.setOptions({ runningMode: 'IMAGE' });
  const out: unknown[] = [];
  for (const img of Array.from(document.querySelectorAll<HTMLImageElement>('img[data-name]'))) {
    await img.decode();
    const res = landmarker.detect(img);
    const aspect = img.naturalWidth / img.naturalHeight;
    if (!res.landmarks.length) out.push({ image: img.dataset.name, hands: 0 });
    res.landmarks.forEach((image, i) => {
      const world = res.worldLandmarks[i] as Landmark[];
      const label = res.handedness[i]?.[0];
      const side = label?.categoryName === 'Left' ? 'left' : 'right';
      const scale = palmScale(image as Landmark[], world, aspect);
      const f = extractFeatures(composeHand(side, image as Landmark[], world, aspect, 0, label?.score ?? 0, 'mono', scale));
      const w = extractFeatures(composeHand(side, image as Landmark[], world, aspect, 0, label?.score ?? 0, 'mono', 0));
      out.push({
        image: img.dataset.name,
        side,
        score: r2(label?.score ?? 0),
        pinchRatio: r2(f.pinchRatio),
        pinchRatioWorldOnly: r2(w.pinchRatio),
        indexReach: r2(f.indexReach),
        curl: f.curl.map(r2).join(' '),
        curlWorldOnly: w.curl.map(r2).join(' '),
        tipDist: f.tipDist.map(r2).join(' '),
        normal: [f.normal.x, f.normal.y, f.normal.z].map(r2).join(' '),
        is: [isOpen(f) && 'open', isFist(f) && 'fist', isPinch(f, false) && 'pinch', isPoint(f) && 'point', isTwoFinger(f) && 'two'].filter(Boolean).join('+') || 'none',
      });
    });
  }
  return { delegate, out };
};
