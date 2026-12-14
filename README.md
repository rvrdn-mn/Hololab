# Holo Lab

**A holographic workshop in your browser.** Pull 3D models apart, look at every part, and draw
glowing lines in the air, using nothing but your hands and a webcam.

**Try it:** https://rvrdn-mn.github.io/Hololab/ (a laptop or desktop with a camera; works in
any modern browser, best in Google Chrome)

![Holo Lab with the engine pulled apart](docs/screenshot.png)

Nothing to install and no account. Your camera picture never leaves your computer.

## Contents

- [Getting started](#getting-started)
- [Browsers](#browsers)
- [The three modes](#the-three-modes)
- [Hand gestures](#hand-gestures)
- [Mouse and keyboard](#mouse-and-keyboard)
- [Voice commands](#voice-commands)
- [The top bar](#the-top-bar)
- [Models](#models)
- [More tools](#more-tools)
- [Model Studio: add your own models](#model-studio-add-your-own-models)
- [Privacy](#privacy)
- [Run it on your own computer](#run-it-on-your-own-computer)
- [Page options](#page-options)
- [Experimental](#experimental)
- [How it is built](#how-it-is-built)
- [Credits](#credits)
- [Licence](#licence)

## Getting started

1. Open the link, press **START** and allow the camera.
2. Sit about an arm's length from the screen and raise both hands. An engine is already on the
   table.
3. Try the three basic gestures:

| Gesture | What it does |
| --- | --- |
| **Pinch** (thumb and index finger together) | Grab a part, or draw in the air in DRAW mode |
| **Two open hands, move apart** | Pull the model apart. Bring them back together to rebuild it |
| **Fist and move** | Turn the model. Two fists moving apart or together zoom |

Press **?** at any time for the full list of gestures and keys.

Tips for good tracking: a well-lit room, your hands fully in the picture, and a plain
background behind them help most. If the camera does not start, the app shows what went wrong
and a **TRY AGAIN** button. No camera at all? Everything also works with the mouse and keyboard.

## Browsers

| Browser | What works |
| --- | --- |
| **Google Chrome**, **Microsoft Edge** | Everything |
| **Brave, Opera, Arc** (same engine as Chrome) | Everything. Voice commands may not work, as some of these switch speech recognition off |
| **Firefox** | Everything except voice commands (Firefox has no speech recognition). The Model Studio downloads files instead of saving straight into a folder |
| **Safari** (Mac) | Everything. Voice commands use Safari's own speech recognition and are untested there. The Model Studio downloads files instead of saving straight into a folder |

Holo Lab is made for a laptop or desktop computer. On a phone or tablet you can look around,
but hand tracking needs a computer with a camera.

## The three modes

Switch with the **MODE** buttons in the top bar, the **Tab** key, or an open-palm swipe.

- **DRAW**: pinch and move to draw glowing tubes in the air. Pick a pen colour with **G**,
  rub lines out with the eraser (**ERASE** or **W**), or wipe them all with **CLEAR** (**X**).
  Drawings can be exported as a `.glb` 3D file (**Shift+E**).
- **EXPLODE**: pull the model apart with two open hands, grab single parts with a pinch, take
  them off and put them back. Parts snap into place when you bring them close to where they
  belong, even while the model is pulled apart.
- **INSPECT**: point at a part and hold still for one second (or click it) to open its info
  card: what it is called, what it does and what it is made of. Pinch on the model and drag
  to measure the distance between two points.

## Hand gestures

| Gesture | What it does |
| --- | --- |
| Pinch | Draw a tube (DRAW) or grab the nearest part |
| Two open hands apart · together | Pull the model apart · rebuild it |
| Fist and drag | Turn the model |
| Pinch empty space and drag | Turn the model |
| Two fists apart · together | Zoom in · out |
| Pinch with both hands and twist | Rotate and zoom together |
| Flick a held part away | Remove it (it goes to the **Removed** tray on the shelf) |
| Point and hold for 1 second | Select a part and show its info |
| Open palm swipe | Switch mode |
| Two-finger swipe left · right | Undo · redo |
| Double pinch on empty space | Reset the view |
| Left palm facing up for half a second | Open the shelf |
| Rest a hand on a top-bar button (or pinch on it) | Press the button |

## Mouse and keyboard

The mouse pointer works like a pinching hand, so every hand action has a mouse or key version.

| Key or mouse | What it does |
| --- | --- |
| Click · drag (or hold **Space**) | Pinch at the pointer |
| Right-drag · arrow keys | Turn the model |
| Scroll · **+** **−** | Zoom |
| **E** · **B** · Shift+scroll | Explode · rebuild · set how far apart |
| **1** **2** **3** · **4** | Engine · drone · watch · all models |
| **Tab** | Next mode |
| Click a part · **Delete** | Select it · remove it |
| **⌘Z** / **Ctrl+Z** · **Shift+⌘Z** (also **U** · **Y**) | Undo · redo |
| **R** · **T** · **L** | Reset view · auto-spin · part labels on/off |
| **I** · **S** · **M** | Shelf · slice (X-ray cut) · run the mechanism |
| **G** · **W** · **X** | Pen colour · eraser · clear all lines |
| **O** · **Shift+R** · **⌘S** / **Ctrl+S** | Snapshot picture · record 10 seconds of video · save workspace |
| **Shift+E** | Export your drawings as a `.glb` file |
| **P** | Freeze the scene |
| **V** (hold) · **Shift+V** | Talk · always listening (voice commands) |
| **C** · **H** · **N** | Show the camera picture · swap left and right hands · pick a camera |
| **K** | Depth calibration (two-camera setup only) |
| **D** · **?** · **Esc** | Stats and tracking details · help · close panels |

## Voice commands

Hold **V** and speak, or press **Shift+V** to keep listening. Works in Chrome and Edge, not in
Firefox (see [Browsers](#browsers) and [Privacy](#privacy)). Things you can say:

| Say | What it does |
| --- | --- |
| "load the engine" · "load the drone" · "load the watch" | Load a built-in model |
| "load" + any model name, e.g. "load the ball bearing" | Load a library model |
| "show all models" | Open the models shelf |
| "draw mode" · "explode mode" · "inspect mode" | Switch mode |
| "explode" · "rebuild" (or "assemble") | Pull apart · put back together |
| "rotate left / right" · "turn up / down" · "spin" | Turn the model |
| "zoom in" · "zoom out" · "reset view" · "recenter" | Move the view |
| "eraser" · "clear" · "undo" · "redo" | Drawing and history |
| "slice" · "run" · "stop" · "freeze" | Tools |
| "snapshot" · "record" · "save" · "inventory" | Pictures, video, saving, the shelf |
| "help" | Show help |

## The top bar

The buttons are grouped by what they do. Every button works with a hand (rest on it, or pinch)
as well as the mouse.

| Group | Buttons |
| --- | --- |
| **MODE** | DRAW · EXPLODE · INSPECT |
| **PEN** | ERASE · CLEAR |
| **MODEL** | SPLIT / REBUILD · SPIN · RUN |
| **LOAD** | ENGINE · DRONE · WATCH · MODELS |
| **VIEW** | SHELF · − · + (zoom) · UNDO · RESET · ? (help) |

A small status light shows what the app is doing (for example "RAISE YOUR HANDS"). Press **D**
for frame rate and tracking details.

## Models

Every model is built from real, separately movable parts with names, descriptions and
real-world colours and materials.

**Built in**

- **Engine**: a two-cylinder engine with engine block, crankshaft, two pistons, flywheel,
  cylinder head and eight head bolts.
- **Drone**: a quadcopter with body, arms, motors, propellers, camera and battery, plus spare
  parts on the shelf (prop guard, camera gimbal, payload hook, extra battery) that snap on.
- **Watch**: a chronograph wristwatch with case, bezel, dial, hour, minute and second hands,
  chronograph module, sapphire caseback and straps.

**Library** (open with **MODELS**, key **4**, or by voice)

| Model | Parts |
| --- | --- |
| Ball bearing | 13 |
| Camera lens (50 mm prime) | 20 |
| Click pen | 9 |
| DC motor | 16 |
| Disc brake | 14 |
| Hard disk drive | 17 |
| Loudspeaker driver | 10 |
| Mechanical keyboard switch | 9 |
| Planetary gearbox | 19 |
| Turbofan engine | 14 |

Library models download only when you first open them, so the site starts quickly.

## More tools

- **Shelf** (**SHELF**, key **I**, or left palm up): three tabs. **Models** lists every model,
  **Parts** holds spare parts you can drag onto the model, and **Removed** keeps every part you
  took off so you can put it back.
- **Labels**: part names float next to the model. They hide automatically when they would
  overlap. Toggle with **L**.
- **Run** (**RUN** or **M**): sets the built-in models in motion: the engine's crankshaft and
  pistons turn, the drone's propellers spin and the watch's hands move.
- **Slice** (**S**): an X-ray cut through the model so you can see inside.
- **Auto-spin** (**SPIN** or **T**): the model turns slowly by itself.
- **Undo and redo** for every change: removing, moving and snapping parts, drawing and erasing.
- **Snapshot** (**O**) saves a picture, **Record** (**Shift+R**) saves a 10-second video.
- **Save workspace** (**⌘S** / **Ctrl+S**) downloads a `.json` file with the model, the
  positions of its parts and your drawings. Drop it back onto the page to carry on later.
- **Drop a `.glb` file** onto the page to open your own model straight away.
- **Graphics quality** adjusts itself to keep things smooth on slower computers.
- **Camera choice**: the built-in laptop camera is used first. Press **N** to pick another.

## Model Studio: add your own models

Open **`studio.html`** (the **Model Studio** link on the start screen, or
https://rvrdn-mn.github.io/Hololab/studio.html).

1. Drop in a 3D file (GLB, GLTF, OBJ, FBX, STL, PLY, 3MF, DAE, STEP or IGES), or a flat 2D
   outline (SVG, PNG or JPG) that it turns into a 3D shape.
2. **Split loose pieces** separates the model into parts; **Merge selected** joins parts back.
3. It suggests a direction for each part to fly out in when exploded. Change it if you like.
4. Give each part a name, its material, what it does and what it connects to. Add the model's
   name, author, source and licence.
5. Save into the library. In Chrome and Edge it writes straight into the project's
   `public/library/` folder; other browsers download the files so you can copy them in.

The Studio is meant for when you run Holo Lab on your own computer, so your models end up in
your copy of the library.

## Privacy

- **Hand tracking runs entirely on your computer.** The camera picture is never uploaded,
  recorded or saved. Snapshots and recordings show only the 3D scene, and are saved only when you
  ask.
- **No accounts, no tracking, no analytics, no cookies.** A few settings (such as your chosen
  camera) are remembered in your own browser.
- **Voice commands are optional.** They use the browser's built-in speech recognition. In Chrome
  and Edge this sends the audio to the browser maker's speech service (Google or Microsoft),
  but only while you hold **V** or have always-listening switched on.
- **The camera turns off when you leave.** Switch to another tab or minimise the window and the
  camera is switched off (its light goes out); it comes back when you return.
- **Nothing is loaded from, or sent to, other websites.** The hand-tracking files, fonts and
  models are served by the site itself, and the published pages carry a security policy that
  blocks any other address, so neither a bug nor an imported file can send anything elsewhere.
- **Holo Lab will not run inside another website's frame**, so no other page can trick you into
  clicking its buttons or allowing the camera for it.
- **Files you open in the Studio stay in your browser.** A Studio link can only open files from
  this site, never from somewhere else.

Found a security or privacy problem? See [SECURITY.md](SECURITY.md).

## Run it on your own computer

You need [Node.js](https://nodejs.org/) 22 or newer.

```bash
git clone https://github.com/rvrdn-mn/Hololab.git
cd Hololab
npm install        # also fetches the hand-tracking model
npm run dev        # then open http://localhost:5173
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server on http://localhost:5173 |
| `npm run dev:lan` | The same, reachable from other devices on your Wi-Fi (for the phone view) |
| `npm run build` | Type-check and build the site into `dist/` |
| `npm run preview` | Serve the built site to check it |
| `npm run typecheck` | Type-check only |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | Browser tests (needs `npm run dev` running and [Playwright](https://playwright.dev/)) |
| `npm run library` | Rebuild the ten library models in `public/library/` from their scripts |
| `npm run setup` | Fetch the hand-tracking model again |

**Publishing.** Pushing to `main` builds the site and publishes it to GitHub Pages through
`.github/workflows/deploy.yml`. To publish your own copy: fork the repository, then in
**Settings › Pages** set **Source** to **GitHub Actions**.

## Page options

Add these to the end of the address, for example `…/Hololab/?model=lib:dc-motor`.

| Option | What it does |
| --- | --- |
| `?model=engine` · `drone` · `watch` · `lib:<id>` | Start with that model (`lib:` ids are the file names in `public/library/`) |
| `?model=none` | Start with an empty table |
| `?input=webcam` · `stereo` · `remote` · `xr` · `none` | Choose the hand input (`none` = mouse and keyboard only) |
| `?view=desktop` · `phone` · `xr` | Choose the display (see [Experimental](#experimental)) |
| `?relay=on` | Connect to the phone relay on a self-hosted server |

## Experimental

These are written and tested in code, but have not been tried on real devices yet:

- **Phone in a VR box** (`?view=phone`, run with `npm run dev:lan`): a side-by-side stereo view
  that follows the phone's motion, with your computer's camera doing the hand tracking. See
  [SETUP-PHONE.md](SETUP-PHONE.md).
- **Headsets** with WebXR (such as Meta Quest): uses the headset's own hand tracking.
- **Two-camera depth**: two webcams side by side give true depth. Make a calibration file with
  `tools/calibrate.py` (needs Python and OpenCV), then press **N** and pick both cameras.

More detail is in [docs/DEVELOPING.md](docs/DEVELOPING.md).

## How it is built

Written in [TypeScript](https://www.typescriptlang.org/), with
[three.js](https://threejs.org/) for the 3D scene,
[MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker)
for hand tracking and [Vite](https://vite.dev/) to build it. It is a static website: no server,
no database.

Every input (webcam, two cameras, phone, headset, mouse) produces the same 21-joint hand data,
and every display (desktop, phone, headset) draws the same scene, so gestures and modes are
written only once.

```text
src/input/        hand sources: webcam, two cameras, phone relay, headset, mouse
src/gestures/     gesture engine: pinch, spread, fist, swipe, twist…
src/modes/        draw · explode · inspect
src/display/      desktop · phone · headset
src/core/         scene, models, parts, shelf, voice, top bar and help
src/models/       the engine, drone and watch, and the library loader
src/studio/       the Model Studio
scripts/library/  the ten library models, made in code
tests/            browser tests (*.e2e.mjs); unit tests sit next to the code
relay/            the optional phone relay for the development server
```

The development log is in [docs/PROGRESS.md](docs/PROGRESS.md).

## Credits

- [three.js](https://threejs.org/) (MIT)
- [MediaPipe](https://ai.google.dev/edge/mediapipe) (Apache 2.0)
- [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) (MIT)
- [JetBrains Mono](https://www.jetbrains.com/lp/mono/) font (SIL Open Font Licence)
- [occt-import-js](https://github.com/kovacsv/occt-import-js) (LGPL 2.1, used only by the Model
  Studio to read STEP and IGES files)
- [Draco](https://github.com/google/draco) decoder (Apache 2.0, used only by the Model Studio)
- Studio lighting from [Poly Haven](https://polyhaven.com/) (CC0)
- Every library model is made in code for Holo Lab.

## Licence

Copyright (C) 2026 rvrdn-mn

Holo Lab is free software under the [GNU General Public License, version 3](LICENSE) or (at
your option) any later version.

In plain words: anyone may use, study, copy, change and share Holo Lab, for free. If you share
it, or a changed version of it, you must share it under the same licence and make its source
code available too, so it stays free for everyone. It comes with no warranty.
