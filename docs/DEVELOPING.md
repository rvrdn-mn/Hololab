# Developing Holo Lab

Notes for the experimental inputs and displays. The main guide is the [README](../README.md).

## Choosing input and display

`?input=webcam|stereo|remote|xr|none` and `?view=desktop|phone|xr`. Without flags the app
picks an XR session if the browser offers one, otherwise the desktop with the webcam. The phone
view is only used with `?view=phone` (a phone remembers it for its home-screen icon), because it
needs the relay on the development server. `?model=none` starts with an empty lab.

| Phase | URL | Notes |
| --- | --- | --- |
| 1 · MacBook webcam | `/` | Press `K` once for the 5-second depth calibration |
| 2 · Two cameras | `/` then press `N` | Needs `public/calib.json` from `tools/calibrate.py` |
| 3 · iPhone in a VR box | `https://<mac-ip>:5173/?view=phone` | See [SETUP-PHONE.md](../SETUP-PHONE.md) |
| 4 · Quest | your deployed HTTPS URL | [deploy.yml](../.github/workflows/deploy.yml) publishes to GitHub Pages |

### Phase 2: stereo calibration

```bash
pip install opencv-python numpy
python tools/calibrate.py --cam-a 0 --cam-b 1 --square-mm 24.5
```

Print a 9×6 checkerboard, measure one square, and show it to both cameras at 25 different
angles. The script writes `public/calib.json` and refuses to if the RMS error is above
0.6 px. Then press `N` in the app, pick both cameras, and set how far the workspace centre
is from the cameras and how far they are tilted down.

### Phase 4: before the headset arrives

Install Meta’s Immersive Web Emulator extension in Chrome, open the app with `?view=xr`,
and press **ENTER VR**. Look at your left palm for the wrist menu; pinch to place the model.


## If something goes wrong

Holo Lab is built to keep going rather than stop:

- A fault in one frame is reported once and the next frame is drawn as usual. Only a fault
  that repeats on every frame stops the lab, with a message asking you to reload.
- If the browser pauses 3D graphics (sleep, GPU reset), a notice is shown and the view comes
  back by itself.
- Dropped files are checked before use. A damaged model or workspace gives a plain message
  and changes nothing; a partly damaged workspace is repaired where that is safe.
- A missing or unreadable library leaves the three built-in models.

