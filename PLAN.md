# Modulo Bikers: plan

Goal: a screenshot should briefly pass for GoPro footage. Riding and crashing should be fun.
Polish beats features.

## 1. Stack (versions checked on npm, 24 Dec 2026)

| Piece | Choice | Version |
|---|---|---|
| Renderer | Three.js `WebGPURenderer` + TSL, built-in WebGL2 fallback | 0.188.0 |
| Post stack | Three's own TSL nodes through `RenderPipeline` | 0.188.0 |
| Physics | Own bike model; `@dimforge/rapier3d` for crashes later | 0.21.0 |
| Build | Vite, TypeScript | 8.4.6, 7.1.2 |

**Why `WebGPURenderer`.** The Three.js manual says the project's focus is on it and that no major
features are planned for `WebGLRenderer`. The r188 migration notes make it concrete: `GTAOPass`,
`SSAOPass`, `SSRPass` and `TAARenderPass` were removed in favour of TSL nodes that need
`WebGPURenderer`. One TSL codebase compiles to both WebGPU and WebGL2.

**Why not pmndrs `postprocessing` (6.39.6).** It targets `WebGLRenderer`. Using it would mean giving
up the maintained GTAO, SSR, TRAA and cascaded-shadow nodes.

**Why not Babylon.js (9.40.0).** It is a credible alternative: 9.0 added clustered lighting, volumetric
lighting and a frame graph. Three wins here on the ready-made GoPro-style nodes and on TSL for custom
road shaders, not on a measured quality or speed difference. I found no current benchmark.

API changes to respect (older tutorials are wrong about these):
- `PostProcessing` is now `RenderPipeline` (r183); `Clock` is now `Timer`.
- r188 uses multi-bounce AO, which weakens AO on bright surfaces: raise GTAO `scale`, never
  `aoMapIntensity` above 1.
- r188 hemisphere and ambient lights also add specular, so the HDRI should do the fill alone.
- `PCFSoftShadowMap` is gone from `WebGPURenderer`; `PCFShadowMap` is already soft.

## 2. How the look is built

Taken from the official r188 examples (`postprocessing_ao`, `_traa`, `_motion_blur`, `_3dlut`,
`shadowmap_csm`), in this order:

1. **Pre-pass**: normals, depth, velocity.
2. **GTAO** fed into the ambient term with `builtinAOContext`, so sunlit areas are not dirtied.
3. **Scene pass** (HDR): photographed HDRI for image-based light, plus one directional sun aligned to
   the HDRI's sun. The sun disc is clamped out of the HDRI so it is not counted twice.
4. **Shadows**: `CSMShadowNode`, texel-snapped so they stay stable at speed, with a wider filter as
   distance to the caster grows. Cheap contact shadows under cars.
5. **Haze**: analytic height fog coloured by the angle to the sun. God rays on Ultra only.
6. **TRAA**, then **motion blur** from per-object velocity. Cockpit velocity is relative to the bike,
   so the dash stays sharp while the road smears.
7. **Lens**: barrel distortion, edge chromatic aberration, bloom, vignette.
8. **AgX**, then a warm **LUT**, then light sharpening and sensor grain last, as a camera would.

What usually exposes a render as fake, and so gets the most time: uniform road roughness, clean lane
paint, visible texture tiling, over-saturated grass, perfectly sharp edges, and even exposure. Footage
shot into the sun clips the sky and crushes the shadows.

## 3. Assets

Policy: CC0 first; CC-BY only where CC0 has nothing good enough. Every file gets a row in CREDITS.md.

| Need | Source | License | Candidates |
|---|---|---|---|
| Skies | Poly Haven | CC0 | `qwantani_sunrise_puresky` (soft dusk), `syferfontein_6d_clear_puresky` (harsh low sun) |
| Asphalt, concrete, gravel, dry grass | Poly Haven, ambientCG | CC0 | chosen by eye once downloads work |
| Road damage, paint, metal, plastic, rubber | ambientCG | CC0 | same |
| Rocks, shrubs, trees, barriers | Poly Haven models | CC0 | same |
| Traffic vehicles | Sketchfab | CC0 / CC-BY | **not found yet**, see risks |
| Engine, wind, impact audio | Freesound | CC0 | **not found yet**, see risks |

The motorcycle, cockpit, gantries, guardrails and signs are modelled in-project, so they are original
and carry no branding.

**Storage: commit compressed assets, no Git LFS.** `tools/` downloads originals into the ignored
`.assets-src/`, then writes KTX2 textures and meshopt GLBs to `public/`, which are committed.
- *Git LFS*: Vercel supports it, but only after a project setting is switched on, and it has
  quotas. Too much for files this small.
- *Fetching during the Vercel build*: small repo, but deploys break whenever a third-party site does.
- *Committing compressed files*: the repo grows each time a binary changes. Accepted, with a budget of
  60 MB in total, no file over 10 MB, and about 25 MB for the first load on High.

## 4. Milestones

Order changed on request: a **clay version** (matte shapes, no textures) comes first, so riding and
traffic can be tested before the look is finished. It contains playable first versions of milestones
3, 4, 5 and 7. Ragdoll crashes are postponed; a "Crashed" screen stands in.

- [x] 1. Research, plan, scaffold, empty scene on both backends *(live at modulo-bikers.vercel.app)*
- [x] Clay version: endless road, bike, cockpit, traffic, crash screen, tuning panel
- [ ] Realistic road, sky, light, plants and camera look: built, waiting for review (look and real frame rate)
- [x] Realistic bike, cockpit, gloves and rider, built by `tools/models/bike.py`
- [ ] Realistic traffic vehicles, built the same way
- [ ] 2. Asset pipeline *(built; plants still need their alpha maps)* and one photoreal static stretch. **Stop for review.**
- [ ] 3. Endless streaming, roadside dressing, instancing, LODs
- [ ] 4. Bike physics, cockpit, live dash, camera feel, GoPro post stack
- [ ] 5. Traffic
- [ ] 6. Audio
- [ ] 7. Crashes
- [ ] 8. Menus, settings, presets, performance, credits

## 5. Look targets

Measured from the reference frames supplied for this project (sRGB, before our own grade):
upper sky about (115, 156, 205), horizon (247, 203, 157), near road neutral grey 50 to 74,
road further out 73 to 100, tree line (30, 32, 19). In those frames the sun is out of shot and the light
is soft. Lighting is a scenario (`src/render/sky.ts`), so a harsh low sun and others can sit beside it.

## 6. Risks

- **Cars are the hardest asset.** Realistic, unbranded, freely licensed vehicles are rare, and Sketchfab
  downloads need an account token. The CC0 packs I found look like toys. Fallback: model a few generic
  bodies in-project and rely on paint, glass, lights and motion blur.
- **Performance cannot be measured in the cloud sandbox**, which has no GPU. Frame rate needs testing on
  real hardware, using the in-game overlay.
- **WebGL2 fallback** may not run every effect. Presets will drop what it cannot do.
- **Temporal AA ghosting** at 180 mph past thin poles and grass needs tuning; SMAA is the fallback.

## Sources

- [Three.js migration guide](https://github.com/mrdoob/three.js/wiki/Migration-Guide)
- [Three.js manual: WebGPURenderer](https://threejs.org/manual/en/webgpurenderer.html)
- [Three.js r188 examples](https://github.com/mrdoob/three.js/tree/r188/examples)
- [Three.js vs Babylon.js, 2026](https://app.cinevva.com/guides/threejs-vs-babylonjs) (vendor that builds on Three.js)
- [Poly Haven API](https://polyhaven.com/our-api) and [license](https://polyhaven.com/license)
- [ambientCG API v3](https://docs.ambientcg.com/api/v3/)
- [Vercel Git LFS setting](https://vercel.com/docs/project-configuration/git-settings)
