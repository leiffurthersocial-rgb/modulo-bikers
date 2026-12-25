# Modulo Bikers

A photoreal, first-person motorcycle game for the browser. Three.js (WebGPU, with a WebGL2 fallback),
Rapier physics, TypeScript, Vite.

**Status: playable, first realistic stretch.** The road, sky, light and plants use scanned materials and an
action-camera look, and the bike, cockpit, rider and traffic are detailed original models. The sound is modelled
in code until recorded loops replace it, and crashes end in a plain "Crashed" card. Graphics presets (High, Medium, Low) are in the
Settings panel (`T`). Debug mode (`F3` or the title screen) shows live numbers, and the performance test there
finds what is slowest. `?quality=` and `?sky=dusk` override them.

## Controls

| Action | Keyboard | Gamepad |
|---|---|---|
| Throttle, front brake | W, S or arrows | Right, left trigger |
| Lean | A, D or arrows | Left stick |
| Rear brake | Space | B |
| Wheelie (with throttle) | F | X |
| Look left, right | Q, E | Right stick |
| Camera: rider, chase, cinematic | C | Y |
| Automatic or manual gears | G | |
| Shift up, down (manual) | Shift, X | Bumpers |
| Units, restart, pause | U, R, Esc | Back restarts, Start pauses |
| Tuning panel, performance readout | T, F3 | |

## Run

Needs Node 22 or newer.

```bash
npm ci
```

```bash
npm run dev
```

Add `?backend=webgl` to force the WebGL2 fallback, `?sky=dusk` for the softer light, or `?perf` for the
frame rate.

| Script | Does |
|---|---|
| `npm run build` | Type-checks and builds to `dist/` |
| `npm run preview` | Serves the build on port 4173 |
| `npm run assets` | Downloads the scans and rebuilds `public/assets/`. Behind a proxy, set `NODE_USE_ENV_PROXY=1` |
| `npm test` | Checks the riding numbers and plays the build on port 4173 with real key presses; needs Playwright |
| `npm run shot -- <url> <out.png> [webgpu\|webgl]` | Headless screenshot; needs Playwright with Chromium. Fails on errors or a blank canvas |

## Models

The Modulo RR, its rider and the traffic are built by code in `tools/models/`, with Blender as a Python module
(Python 3.13, `pip install -r tools/models/requirements.txt`). Rebuild from the repository root:

```bash
python tools/models/bike.py && node tools/models.mjs bike
```

```bash
python tools/models/vehicles.py && node tools/models.mjs vehicles
```

Give `bike.py` a folder to also get preview renders. `--gloves` repaints the glove textures, which
`npm run assets -- glove` then compresses.

## Sound

`python tools/sound.py` renders every sound into `public/assets/sound.bin` (raw 16-bit samples, listed in
`sound.json`). It is a stand-in: engine loops recorded at a few steady revs can take the same places.
`node tools/listen.mjs out.f32` records what a scripted ride sounds like.

## Deploy

`vercel.json` holds the settings. Once the repository is imported in Vercel, pushes to `main` deploy to
production and other branches get preview URLs. The KTX2 transcoder is copied to `/basis/` by `vite.config.ts`.
