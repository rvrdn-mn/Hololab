# Phone setup (Phase 3: iPhone in a VR box)

The Mac tracks your hands and streams them over Wi-Fi; the iPhone renders the lab in
side-by-side stereo and turns the view with your head. iOS only gives a web page the motion
sensors over **HTTPS**, so the Mac needs a certificate the iPhone trusts. This takes about
ten minutes, once.

Both devices must be on the same Wi-Fi network (5 GHz if you can: lower lag).

## 1. Create a certificate on the Mac

```bash
brew install mkcert
```

```bash
mkcert -install
```

Find the Mac’s address on your network (it looks like `192.168.1.23`):

```bash
ipconfig getifaddr en0
```

In the Holo Lab folder, create the certificate for that address (replace the example IP):

```bash
mkdir -p certs && mkcert -key-file certs/key.pem -cert-file certs/cert.pem 192.168.1.23 localhost 127.0.0.1
```

If your router gives the Mac a different address later, rerun that last command with the
new one. The `certs/` folder is ignored by git.

## 2. Trust the certificate on the iPhone

1. Show where mkcert keeps its root certificate:

   ```bash
   open "$(mkcert -CAROOT)"
   ```

2. AirDrop the file **`rootCA.pem`** to the iPhone. (Never share `rootCA-key.pem`.)
3. On the iPhone: **Settings → Profile Downloaded → Install** (enter your passcode, tap Install twice).
4. Then **Settings → General → About → Certificate Trust Settings** and switch on full trust for the *mkcert* certificate.

## 3. Start Holo Lab for the network

```bash
npm run dev:lan
```

With `certs/` present, Vite serves HTTPS and prints a **Network** URL such as
`https://192.168.1.23:5173/`. The hand-frame relay runs on the same server and certificate.

- **On the Mac**, open `https://localhost:5173/` in Chrome and start it as usual. This page
  tracks your hands and takes the voice commands.
- **On the iPhone**, open `https://192.168.1.23:5173/?view=phone` in Safari.

## 4. Make it full screen

In Safari tap **Share → Add to Home Screen**, then launch Holo Lab from the home-screen icon.
That hides Safari’s toolbars and keeps the screen awake. Tap once to start: iOS asks for
**Motion & Orientation Access** — allow it. Turn the phone to landscape and put it in the box.

## 5. In the headset

- The line at the top is the **latency probe**: `LAT 45 MS · 60 HZ · RTT 6 MS`. Hand lag
  should stay under about 80 ms. `NO LINK` means the Mac page is not open.
- **Recenter:** hold both hands in front of you and say “recenter” (the Mac hears it), or tap
  the screen / press the VR box button.
- **LENS** (bottom centre) opens the lens settings: IPD, the two distortion sliders and image
  shift. They are saved per headset name, so tune them once for your box. If straight lines
  bow outwards, raise K1; if you see double, adjust IPD and shift.
- Look at your **left palm** for the wrist menu (mode, explode, load model, clear).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| iPhone says the connection is not private | Step 2.4 was skipped (full trust), or the IP in the certificate is not the one you opened |
| No motion prompt, view does not turn | The page was opened over `http://`; or Motion access was denied — Settings → Safari → Motion & Orientation Access |
| `NO LINK` on the phone | Open the Mac page from the same server (`https://localhost:5173/`), and check both devices are on the same Wi-Fi |
| Hands lag | Move to 5 GHz Wi-Fi, close other tabs on the Mac, keep the Mac page visible (background tabs are throttled) |
| Screen dims | Launch from the home-screen icon; Low Power Mode also blocks the wake lock |
