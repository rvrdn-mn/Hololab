# Holo Lab — PROGRESS

Last updated: 14 Dec 2026 (v1.0.3: licence changed from MIT to GPL 3.0).

## State in one line

All four phases are written and the project type-checks, builds and passes its 56 unit
tests. Phase 1 has been driven end to end in a browser with scripted mouse input and
synthetic hands. The MacBook camera has had one live session (15 Nov), which led to the fixes below; those
fixes have **not** been tried live yet. A phone, a VR box and a headset are still untried —
see "Not verified" below.

![Holo Lab](screenshot.png)

## Licence changed to GPL 3.0, v1.0.3 (14 Dec)

- `LICENSE` is now the GNU General Public License version 3 (unchanged text from the FSF);
  `package.json` says `GPL-3.0-or-later`; README and the About panel say so in plain words.
- Everything bundled was checked to be GPL-compatible: three.js and three-mesh-bvh (MIT),
  MediaPipe and the Draco decoder (Apache 2.0), occt-import-js (LGPL 2.1), JetBrains Mono
  (OFL, a font licence that allows bundling), Poly Haven lighting (CC0), library models
  (made in code for Holo Lab).

## Rebuild by bringing the hands together, v1.0.1 (13 Dec)

Reported on the live site: exploding and rebuilding with two open hands felt off. Rebuilding was
the real fault: the explode only went down by the gap change over `spreadRange` (30 cm), so with
the hands starting less than about 35 cm apart they met before the model closed (it stayed at
about 60 %).

- Closing now shrinks the explode in proportion to the room left before the hands meet
  (`App.spreadDrive`, `TUNING.spreadClosedGap` 14 cm), so hands together always mean rebuilt.
- If the tracker loses a hand as they meet with the model nearly shut (under 25 %), it shuts.
- With one camera, "hands held still" ignores the jittery depth (`GestureEngine` uses only the
  movement across the picture for mono hands).
- Open hands doing a two-hand gesture no longer press top-bar buttons they pass over.
- New test `tests/spread-rebuild.e2e.mjs` (JITTER=0.02 for shakier hands); the old code failed it.

## Shipping polish, v1.0.0 (5 Dec)

- **Start screen:** the three basic gestures as cards, a START button, a Chrome notice when the
  browser has no speech recognition, a notice on phones, the Model Studio link and the version.
- **Engine on the table at start** (`?model=none` for an empty lab).
- **Top bar** in captioned groups (MODE · PEN · MODEL · LOAD · VIEW) across the full width, with a
  `?` help button and tooltips. The explode action is now SPLIT / REBUILD, so it no longer
  repeats the EXPLODE mode name. Fits 1280 px windows without squashed labels.
- **Stats panel (FPS, TRIS…) hidden** until D; a one-line status under the logo instead
  (RAISE YOUR HANDS, BOTH HANDS, NO HAND TRACKING…).
- **Help panel** rewritten: START HERE cards, wider readable columns, close button, About
  section (version, privacy, credits).
- **Part labels no longer pile up:** on the desktop a label that would cover a bigger part's
  label on screen fades out (`Assembly.declutter`).
- **Camera problems** shown in plain words with a TRY AGAIN button that reopens the camera.
- **Website-ready:** the phone relay is only tried on the dev server (or `?relay=on`); the phone
  view is only used with `?view=phone` (remembered for the home-screen icon); the app manifest
  opens the normal view; page description and noscript text; version 1.0.0 from package.json.
- Public README, MIT licence, docs/DEVELOPING.md for the experimental modes.

Tests: 65 unit, all browser tests (app, models, studio, save, camera, camera-faults, draw-snap,
stress, shaky-hands) pass; the built site was checked served from a
sub-folder as on GitHub Pages.

## Laptop camera first, for real (5 Dec)

The iPhone was still chosen at start-up. Cause: the switch away from the browser's default
camera only happened when its name looked like a phone, and Continuity Camera can name the phone
without "iPhone" in it. Now the laptop's own
camera always wins when there is one: start-up moves to it from any other camera, and it also
beats a camera saved from the panel (N). A camera picked by hand in the panel is still used for
the rest of that session. Tests: `tests/cameraChoice.test.ts`, scenario `first-visit-odd-phone`
in `tests/camera-faults.e2e.mjs`.

## Bigger explode, steadier rotation, no accidental explode (4 Dec, evening)

From a report that the explode was too small, rotation rough, and open palms
exploding and closing on their own:

- **Parts fly about twice as far.** Travel is 2.4 × the model radius (was 1.5), and parts that
  sit on the same line (bolts, stages of a turbofan) are fanned out in even steps instead of
  bunching. The view shrinks less as the model explodes (no smaller than 45 %, was 35 %) and is
  centred on the exploded layout, so nothing runs off the top; zoom out to see more. The removal
  ring follows the layout. Code: `src/core/assembly.ts` (`EXPLODE_TRAVEL`, `CLUSTER_STEP`, `explodedCentre`).
- **Open palms no longer explode by accident.** Two open hands must be held fairly still for
  6 frames before the gesture starts, and once it has, the first 3 cm of hand movement either way
  is ignored, so wobble and tracking jitter do nothing. Tuning: `spreadStartSpeed`,
  `spreadStartFrames`, `spreadSlack` in `src/config.ts`.
- **Rotation (one fist and drag).** The first 4 frames of a fist are ignored (the grip settling),
  tiny movements are filtered out, roll only happens with a clear twist after the fist has been
  held a moment, and opening the fist undoes the last few frames of movement (the hand shifts as
  it opens) and stops any leftover spin. Gain 6.5. Code: `src/app.ts`, `src/core/scene.ts`.
- **Test** `tests/shaky-hands.e2e.mjs`: fake hands with ±7 mm jitter, dropped frames and misread
  poses. With the old settings the explode wandered 0.33–0.41 while the hands were "still"; now it
  does not move at all, while a real spread still explodes fully and a fist drag still turns.

## Zoom, laptop camera first, steadier tracking (4 Dec, later)

From a bug report on 4 Dec:

- **Zoom is separate from explode.** Spreading the hands (or Shift+scroll) only explodes, 0–100 %.
  It no longer magnifies past 100 %, which had no way back out. Zoom in and out at any explode
  amount with: two fists apart / together, mouse scroll or trackpad pinch, the − and + buttons in
  the top bar (press with a hand or click), + − keys, or voice "zoom in / zoom out". The EXPLODE
  read-out shows the zoom. (The model still shrinks a little as it explodes so the parts stay on screen.)
- **Laptop camera first.** Start-up always opens the laptop's own camera (FaceTime / built-in),
  never a nearby iPhone (Continuity Camera, Desk View), even if the phone is listed first or was
  saved before. A camera picked by hand in the camera panel (N) is still opened as picked for that
  session. Code: `src/input/cameraChoice.ts`; tests `tests/cameraChoice.test.ts`, `tests/camera.e2e.mjs`.
- **Tracking keeps hands longer.** MediaPipe presence and tracking confidence 0.5 → 0.4, so a hand
  that turns or dims is followed instead of dropped. The phone camera (wrong angle, portrait picture)
  was probably a large part of the poor tracking.
- **Eraser.** ERASE in the top bar (or W, or voice "eraser") turns pinch into a rubber: pinch on a
  line and rub to erase it; UNDO brings it back. CLEAR (or X, or voice "clear") removes every line.
- **Parts snap back in the exploded view.** A slot now accepts a part both at its exploded spot and
  where it goes in the closed model (people put a part back into the body), the snap zone is 6.5 cm
  instead of 5, and a part that was in a snap zone in the last 0.35 s still snaps when let go (opening
  the fingers moves the pinch point). Test `tests/draw-snap.e2e.mjs`.

## Solid, real-colour models (4 Dec)

Models used to be drawn as see-through, glowing hologram glass. Now every part is a solid,
fully opaque object in its real-world colour, lit like a product photo, and it still
explodes, slices and snaps as before.

- **Materials.** `solidMaterial` in `src/core/materials.ts` (lit, opaque, with the slice cut
  and a warm glow for hover/grab); glossy paint and plastic get a clear-coat reflection.
- **Product-photo lighting.** `src/core/environment.ts`: every model reflects a real photo
  studio (HDR image `public/env/studio.hdr`, Poly Haven, CC0), colours use the Khronos
  "PBR Neutral" tone mapping (true product colours, no ACES hue shift), and a key light
  casts soft shadows between parts (`src/core/scene.ts`). Bloom only catches the brightest glints.
- **Colours.** `src/core/looks.ts` decides each part's look: an explicit colour first
  (built-in model or `color`/`metalness`/`roughness` in a library `model.json`), then the
  3D file's own colour, then a guess from the material text ("Cast aluminium", "EPDM
  rubber"…). The library's real-world colours (blue pen, red switch stem, white nacelles…)
  live in `scripts/library/looks.ts` and are written into `model.json` and the `.glb` by
  `npx tsx scripts/build-library.ts`. Thumbnails were reshot with `node tests/shoot-library.mjs`.
- **Downloaded models keep their own look.** A `.glb` opened straight in the lab keeps its
  original colours, textures and vertex colours (only see-through is switched off). Going
  through the Studio keeps one colour per part, not textures (yet).
- The Studio preview uses the same colours and lighting, so what you prepare is what you see.

## Fixes after the live camera test (16 Nov)

The first real-camera session reported flicker, slow hand tracking, no way to zoom while
exploding, and an unfinished look. What changed:

- **Flicker.** Edges are now anti-aliased (4x MSAA on the post-processing target), the fine
  scan lines fade out when they get smaller than a pixel instead of shimmering, and the
  glow is calmer. Left and right hands no longer swap for a frame (`stabiliseSides` in
  `src/input/webcam.ts`), the hand's brightness no longer jumps with tracking confidence,
  and the two-hand distance ignores the unreliable depth estimate of a single camera.
- **Tracking speed.** The picture is drawn at a lower pixel density (1.5x at most, and it
  steps down to 1.25x and 1x by itself if the frame rate stays under 48), which leaves the
  graphics chip free for the hand tracker. The smoothing filter lags less, and the drawn
  hand is moved every screen frame towards where the hand is heading, so it no longer
  steps at camera rate.
- **Explode with zoom.** Spreading the hands about half as far as before gives a full
  explode. Spreading further keeps the model exploded and magnifies it, up to 2.2x. The
  mouse wheel does the same. There is a small pause at 100 % so a plain explode is easy to
  hold. Tuned in `src/config.ts`: `spreadRange`, `overDetent`, `overZoom`.
- **Look.** The top bar is one tidy row, the bottom text sits on a soft shade so it stays
  readable, the microphone text moved to the bottom right, and library models show their
  preview picture on the shelf before they are downloaded.

Checked in the cloud with simulated hands: type check, 56 unit tests, build, and the four
browser test scripts. **Not checked with a real camera**, so the speed and flicker results
need a live try. Known and left as is: labels of exploded parts can run under the top bar,
and shelf previews have a faint square behind them.

## Hardening pass (14 Nov)

A review of the whole project for correctness, robustness and speed. Nothing was rewritten;
weak points were fixed where they were found.

**Main app**
- One failing frame no longer freezes the lab. three.js stops its loop for good when a frame
  throws; the frame is now guarded, the fault is reported once, and only a fault on every
  frame halts with a "reload" message.
- The model library is part of the lab: models are listed from `public/library/index.json`
  and each downloads on first use. A slow download cannot replace a newer choice.
- The shelf pages after eight cards (thirteen models used to run off the bottom of the view).
- Saved workspaces are checked before anything is applied (`src/core/workspace.ts`).
- Dropped `.glb` files go through the same checked loader as library models; the older
  duplicate importer is gone.
- Lost 3D context (sleep, GPU reset) shows a notice and recovers.
- Library models can be loaded by voice.
- The Studio is built as a second page of the same site.
- Public builds leave out models not marked as free to share (`scripts/publicLibrary.ts`).

**Studio**
- Manifests and the library index read from files are sanitised (no NaN axes, no ids that
  point outside the library folder, `publishable` only when really `true`).
- Saving asks before replacing a different model with the same id; unsaved work is guarded
  on page close; one job runs at a time.
- Splitting loose pieces is faster (numeric vertex keys) and no longer risks a stack
  overflow on huge meshes; edge outlines are cached; `.glb` files use 16-bit indices where
  they fit (the starter library shrank from 3.6 MB to 3.1 MB).
- Parts list is keyboard and screen-reader accessible; errors appear as plain messages.

| Check | Result |
| --- | --- |
| `npm run build` (tsc strict + Vite, two pages) | Passes |
| `npm test` | 52 tests: the existing 28 plus 24 new ones for the library, file checks, voice names, Studio building blocks and the public-build filter |
| `node tests/app.e2e.mjs` (headless Chromium) | 17 checks: library model from the address, shelf paging, one download per model, newest choice wins, workspace round trip and damaged workspace, single and permanent frame faults |
| `node tests/studio.e2e.mjs`, `tests/save.e2e.mjs` | Pass, no page errors |

Still **not** verified in this pass: everything in "Not verified" below.

## How it was checked

| Check | Result |
| --- | --- |
| `npm run build` (tsc strict + Vite) | Passes |
| `npm test` | 26 tests: gesture rules and engine (pinch hysteresis, 3-frame confirmation, flick, double pinch, fist rotation, spread, twist, swipe, point-and-hold, palm-up, hand loss), One Euro, RDP, voice phrases, mono depth, stereo undistort/triangulate/reprojection/epipolar, rig transform, wire format, XR joint map |
| Browser, desktop view, scripted (`tests/harness.js`) | Load all three models; wheel explode; click → info card; drag a part out → floats; flick → Removed tray; undo/redo; draw a stroke, undo/redo; right-drag orbit; shelf: drag a spark plug into its socket (snaps), undo/redo, drop a spare near the shelf (returns); slice; run mechanism |
| Browser, synthetic 21-joint hands fed through the real gesture engine | Two-hand spread explodes; fist turns the model; pinch grabs and pulls a part; left palm up opens the shelf; wrist menu opens on gaze, fingertip press loads a model, closes when the palm turns away |
| Browser, phone view (`?view=phone`) | Side-by-side stereo with lens distortion renders; latency probe and LENS panel present |
| Browser, XR view (`?view=xr`) without WebXR | Falls back to the flat view with a disabled enter button |

## Camera tracking fix (11 Nov, after the first live try)

The first live run showed no hand tracking. The tracking `<video>` was never added to the
page and frames were only taken from `requestVideoFrameCallback`; browsers may stop
delivering frames for a video that is not in the document. Fixed in `src/input/landmarker.ts`
and `webcam.ts`: the video now lives in the page (invisible), an animation-frame poll takes
over if rVFC stays silent, a paused video is resumed, tracker errors on live frames switch
from the GPU to the CPU delegate, and failures show as a persistent red message plus a
live `TRACK` status (`WAITING FOR CAMERA…`, `LOADING HAND MODEL…`, `NO CAMERA FRAMES`).
`D` now also prints the camera/tracker details.

Verified afterwards in Chromium by feeding the real `WebcamHandSource` a canvas stream of a
hand photograph in place of the camera: model loads, 30 fps tracking, both hands appear and
"spread" is recognised. Still not verified: a real camera in Safari or a
Firefox-based browser.

## Usability pass after the first real-hands session (11 Nov)

Feedback: explode did not work, fist rotation was impossible, modes were hard to switch,
tracking felt inaccurate. What changed, and the evidence behind it:

- **Pinch could not trigger with a real hand.** Measured on a photo of an "OK" sign with
  `tests/measure.ts`: the fingertips were 1.4 cm apart across the image but 5.7 cm apart in
  MediaPipe's estimated depth, so the 3D ratio read 0.71 against a 0.25 threshold. With one
  camera, fingertip depth now barely counts for pinch (weight 0.12; full weight for
  stereo/XR), palm width is taken from the least-foreshortened palm edge, and the
  thresholds are 0.33 on / 0.46 off. The same photo now reads 0.19 → pinch.
- **Hand shape follows the image.** Joint positions across the screen now come from the
  image landmarks (steady) scaled to metres by the apparent palm size; only per-joint depth
  comes from the world landmarks, and it is damped to 60 %. Smoothing is lighter.
- **Rotation is drag, not wrist angle.** Make a fist and move it: the model follows like a
  ball under your palm (6 rad per metre); rolling the fist rolls the model. A pinch on empty
  space and a drag does the same. Voice: "turn left / right / up / down". The spec's
  "turn your wrist" rule is gone: wrist orientation from one camera is too noisy.
- **Explode works from every mode.** Two open hands always drive the explode amount (Draw
  switches to Explode). "Open" now needs three of four fingers extended, not all four.
- **The dock.** A row of big buttons along the top (modes, explode/rebuild, spin, run,
  the three models, shelf, undo, reset). Rest a hand on one for 1.1 s, or pinch on it, or
  click it. This is the reliable way to switch mode and load models, and it does not need
  voice (which Safari and Firefox-based browsers lack).
- **Fist** needs three curled fingers (not four) with the index not extended.
- The corner camera view is on by default (`C` hides it).

Checked: unit tests (28, including regressions built from the measured photo values);
real photos through the tracker — open hands → open, fist → fist, OK sign → pinch;
synthetic hands in the browser — spread explodes from Draw mode, fist drag and pinch-drag
turn the model, pinch on a part still grabs, resting on a dock button switches mode once,
pinching a dock button loads a model. Not yet checked: all of this with live hands.

## Not verified (needs you, hardware or a different machine)

- **Live webcam tracking with a real camera**, in Safari, Firefox-based browsers and Chrome. Things to check once
  hands appear: hands not swapped (`H` swaps them), pinch and fist thresholds (`D` shows
  live ratios; tune `TUNING` in `src/config.ts`), depth range (`K` calibrates).
- **`npm run dev` itself.** The build sandbox could not open a local port, so the dev
  server, HTTPS mode and the relay socket were not exercised. The relay code is small
  (`relay/server.ts`) but untested over a real connection.
- **Voice.** Needs Chrome and a microphone.
- **Phase 2** end to end (two cameras, `calibrate.py` with a real checkerboard). The maths
  is unit-tested against a synthetic rig; the script has not been run.
- **Phase 3** on an iPhone (motion permission, wake lock, lens tuning, latency numbers).
- **Phase 4** in a headset or the Immersive Web Emulator (session start, hit-test,
  anchors, 72/90 fps targets).
- **60 fps on the MacBook with the webcam running**, and audio by ear.

## What is built

### Phase 1 — MacBook webcam (spec "done when" list)

- [x] `HandSource` / `DisplayTarget` contracts with webcam and desktop implementations
- [x] Two hands, One Euro per landmark + slower depth filter, palm-size depth with the
      5-second calibration (`K`), 21-joint skeleton, fingertip reticles, gesture reticle
- [x] All 8 gestures with hysteresis and 3-frame confirmation, plus double pinch,
      two-finger swipe (undo/redo) and palm-up; every gesture has a key or mouse fallback
- [x] Explode: spring 120/14, 30 ms stagger, per-part axes, stepped distances, labels with
      leader lines ("04 · Crankshaft"), fit-to-view when exploded
- [x] Draw: 8 ms sampling, RDP, CatmullRom tubes, undo, clear, colour cycle, `.glb` export
- [x] Fist rotate with inertia, two-hand pinch rotate/zoom, reset view, pull-out removal
      (slide-out along the axis first, removal ring, trash zone, flick), Removed tray,
      command-history undo/redo
- [x] HUD: start gate, 1.2 s boot scan-line, readouts (FPS, tracking, confidence, depth
      source, explode %), PiP camera (`C`), help (`?`), gesture debug (`D`)
- [x] Bloom 1.2 / 0.2, Fresnel glass + edge overlay, palette, particles, synthesised audio
- [x] Voice: every phrase in the spec; unknown phrases show dimmed and do nothing
- [x] Engine, drone, watch (procedural, one mesh per part); `.glb`/`.gltf` drag-and-drop
- [x] Inventory shelf (palm-up, `I`, voice): Models / Parts / Removed, sockets, ghost
      preview, 5 cm snap with a click, layout recalculated on add
- [x] Extras shipped: info card, run mechanism, X-ray slice, measure tool, snapshot + 10 s
      record, workspace save/load. **Not built: assembly challenge.**

### Phase 2 — stereo depth

- [x] `tools/calibrate.py` (auto-capture, `stereoCalibrate`, fails loudly above 0.6 px)
- [x] `StereoHandSource`: two landmarkers, rVFC timestamps, nearest-frame pairing with
      interpolation beyond 8 ms, handedness + epipolar matching, undistortion, DLT
      triangulation, 4 px reprojection rejection, per-hand mono fallback, 200 ms blend
- [x] Camera picker (`N`), remembered; rig distance and tilt sliders; depth error readout
- [x] Push-to-grab (reach into a part, open the hand to let go) and zoom-by-reaching, both
      only for hands with measured depth

### Phase 3 — iPhone in a VR box

- [x] Relay on the Vite server (`/relay`) and standalone (`npm run relay`); binary 60 Hz
      frames (684 bytes for two hands), commands and state mirroring
- [x] `?view=phone`: `StereoCamera`, IPD / K1 / K2 / shift sliders saved per headset,
      DeviceOrientation with the iOS permission flow, manifest (`display: fullscreen`),
      wake lock, recenter (voice, tap, box button), latency probe
- [x] `SETUP-PHONE.md`
- [ ] Stretch goal (phone rear camera tracking) not built

### Phase 4 — WebXR

- [x] `WebXRHandSource` (25 → 21 joints), `WebXRDisplay` (immersive-ar, else immersive-vr),
      hit-test placement with anchors, in-front placement as the fallback, real scale,
      performance mode (no bloom, boosted emissive), foveation level 2
- [x] Wrist menu; automatic input/display selection; GitHub Pages workflow
- [ ] `plane-detection` is requested but placement only uses hit-test

## Decisions and deviations from the spec

- **Fist rule.** The spec's 0.3 × palm width cannot be reached with joint-centre landmarks
  (a real fist photo reads 0.45–0.8). Default is 0.9 plus a finger-curl test.
- **Pinch thresholds** are 0.33 / 0.46 instead of the spec's 0.25 / 0.35, and ignore most of
  the fingertip depth with one camera (see the usability pass above).
- **Fist rotates by dragging**, not by turning the wrist.
- **Palm size for depth** is measured across eight palm bones against their metric length,
  not just wrist-to-knuckle, so a tilted hand still reads the right distance.
- **Explode axes.** Built-in parts carry explicit axes (pistons leave along the bore);
  imported models use centre-minus-centre as the spec describes.
- **Fit to view.** On the desktop and phone the stage shrinks as it explodes so the whole
  layout stays on screen; in XR it stays at real scale.
- **Rebuild** also brings back removed and floating parts ("brings everything back").
- **Labels and cards are in the 3D scene**, drawn after the bloom pass, so the same ones
  work on the phone and in the headset.
- **Slice caps** are the cheap kind (opaque pass, back faces drawn as the cap), not stencil.
- **Watch strap** is two parts so the bracelet spare can replace each half.
- **Spares dropped away from the model** go back on the shelf rather than to the tray.
- **Mouse depth.** A mouse has none, so while it carries a part the cursor plane glides to
  the depth of the socket the part fits.
- **Phone mirroring.** The phone runs the same gesture engine on the streamed hands and
  receives voice/key commands plus a 5 Hz state snapshot (mode, model, explode, view). Part
  positions are not replicated separately, so the two views can drift after long sessions;
  "rebuild" resyncs them.
- **Handedness.** tasks-vision 1.2.2 labels the subject's own hand for an unmirrored image,
  so there is no swap by default.

## Next steps

1. Install Chrome, run `npm run dev`, and do the 30-second demo with real hands. Tune
   `TUNING` using the `D` overlay; note anything that misfires here.
2. Listen to the sounds and check the frame rate with the camera running.
3. Phase 2 when the webcams arrive: `calibrate.py`, then `N`.
4. Phase 3: follow `SETUP-PHONE.md`; tune the lens sliders for the actual VR box.
5. Phase 4: try `?view=xr` in the Immersive Web Emulator, then deploy (push to a GitHub
   repo with Pages set to "GitHub Actions").
6. Fix list for the last day: assembly challenge, stencil slice caps, plane-based placement,
   rear-camera phone mode.

## Environment notes

- `tests/harness.js` is a paste-in console harness that steps the app frame by frame;
  `window.hololab`, `window.THREE` and `window.makeHand` are exposed for it.
