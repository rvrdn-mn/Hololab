# Holo Lab

**A holographic workshop in your browser.** Pull 3D models apart, look at every part, and draw
glowing lines in the air, using nothing but your hands and a webcam.

**Try it:** https://rvrdn-mn.github.io/Hololab/ (Google Chrome on a laptop or desktop with a camera)

![Holo Lab with the engine pulled apart](docs/screenshot.png)

## How to use it

1. Open the link in **Google Chrome**, press **START** and allow the camera.
2. Raise both hands. An engine is already on the table.
3. Try the three basic gestures:

| Gesture | What it does |
| --- | --- |
| **Pinch** (thumb and finger together) | Grab a part, or draw in the air in DRAW mode |
| **Two open hands apart** | Pull the model apart. Bring them back together to rebuild it |
| **Fist and move** | Turn the model. Two fists moving apart or together zoom |

The buttons along the top work with your hands too: hold a hand over one for a second, or
pinch on it. **MODELS** opens every model (engine, drone, watch, and a library of ten more:
gearbox, turbofan, hard drive, camera lens and others). Press **?** at any time for every
gesture and key.

No camera? Everything also works with the mouse and keyboard: drag to pinch, right-drag to
turn, scroll to zoom, **E** to explode.

## Privacy

Hand tracking runs entirely on your computer. The camera picture is never uploaded or saved.
Voice commands are optional (hold **V**); they use Chrome's built-in speech service, which
sends the audio to Google while you hold the key.

## Run it on your own computer

You need [Node.js](https://nodejs.org/) 22 or newer.

```bash
npm install        # also fetches the hand-tracking model
npm run dev        # then open http://localhost:5173 in Chrome
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server (with the phone relay on `/relay`) |
| `npm run build` | Type-check and build the site into `dist/` |
| `npm test` | Unit tests |
| `npm run test:e2e` | Browser tests (needs `npm run dev` running and Playwright) |
| `npm run library` | Rebuild the ten library models in `public/library/` |

Pushing to `main` publishes the site to GitHub Pages through `.github/workflows/deploy.yml`.

### Adding models

Open **`studio.html`** (the **Model Studio** link on the start screen). It imports GLB, GLTF,
OBJ, FBX, STL, PLY, 3MF, DAE, STEP and IGES files, splits loose pieces into parts, suggests
explode directions and saves into the library. A `.glb` file can also be dropped straight onto
the lab.

### Experimental

These work in code but have not been tried on real devices yet:

- **Phone in a VR box** (`?view=phone`, needs `npm run dev:lan`): see [SETUP-PHONE.md](SETUP-PHONE.md).
- **Headsets** with WebXR (Meta Quest): opens automatically when the browser supports it.
- **Two-camera depth**: press **N**, calibrate with `tools/calibrate.py`.

## How it is built

TypeScript, [three.js](https://threejs.org/) for the 3D scene and
[MediaPipe Hands](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) for
hand tracking, bundled with [Vite](https://vite.dev/). Every input (webcam, two cameras, phone,
headset, mouse) produces the same 21-joint hand data, and every display (desktop, phone, headset)
draws the same scene, so gestures and modes are written once.

```text
src/input/      hand sources        src/display/   desktop · phone · headset
src/gestures/   gesture engine      src/modes/     draw · explode · inspect
src/core/       scene, models, HUD  src/studio/    the Model Studio
src/models/     built-in models     scripts/library/  the library models, made in code
```

More on the experimental modes is in [docs/DEVELOPING.md](docs/DEVELOPING.md), and the development log in [docs/PROGRESS.md](docs/PROGRESS.md).

## Credits

three.js (MIT), MediaPipe (Apache 2.0), JetBrains Mono (OFL), occt-import-js (LGPL, Model
Studio only). Studio lighting HDRI from [Poly Haven](https://polyhaven.com/) (CC0). All library
models are made in code for Holo Lab.

## Licence

MIT. See [LICENSE](LICENSE).
