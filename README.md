# Modulo Bikers

A photoreal, first-person motorcycle game for the browser. Three.js (WebGPU, with a WebGL2 fallback),
Rapier physics, TypeScript, Vite.

**Status: milestone 1 of 8.** The renderer, physics module and build work. There is no road or bike yet.
See [PLAN.md](PLAN.md) for the plan and [CREDITS.md](CREDITS.md) for asset licenses.

## Run

Needs Node 22 or newer.

```bash
npm ci
```

```bash
npm run dev
```

Add `?backend=webgl` to the URL to force the WebGL2 fallback.

| Script | Does |
|---|---|
| `npm run build` | Type-checks and builds to `dist/` |
| `npm run preview` | Serves the build on port 4173 |
| `npm run shot -- <url> <out.png> [webgpu\|webgl]` | Headless screenshot; needs Playwright with Chromium. Fails on errors or a blank canvas |

## Deploy

`vercel.json` holds the settings. Once the repository is imported in Vercel, pushes to `main` deploy to
production and other branches get preview URLs. Rapier's `.wasm` is emitted by Vite with a hashed name;
the KTX2 transcoder is copied to `/basis/` by `vite.config.ts`.
