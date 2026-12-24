import * as THREE from 'three/webgpu';
import { atan, exp, float, Fn, fog, max, mix, normalize, positionWorld, positionWorldDirection, pow, smoothstep, texture, uniform, vec2, vec3, cameraPosition, equirectUV } from 'three/tsl';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';

import { retry } from '../core/retry';
import { LAYER, mask } from './layers';

type N = any;

/** Lighting scenarios. The skies are photographed; see tools/assets.config.mjs. */
export const SCENARIOS = {
  lowsun: { label: 'Harsh low sun', exposure: 0.62, sun: 0xffc98a, sunPower: 6.5, fill: 1, minElevation: 8, haze: 0.0013, glow: 0.9, saturation: 1.12, contrast: 0.42, warmth: 0.5 },
  dusk: { label: 'Dusk', exposure: 0.27, sun: 0xffa36b, sunPower: 2.6, fill: 1, minElevation: 7, haze: 0.0014, glow: 0.5, saturation: 1.15, contrast: 0.45, warmth: 0.35 },
} as const;
export type Scenario = keyof typeof SCENARIOS;
const AZIMUTHS = 256;

export class Sky {
  readonly light = new THREE.DirectionalLight();
  private dir = new THREE.Vector3(-0.8, 0.2, -0.4).normalize();
  private shadows?: CSMShadowNode;
  private hills: THREE.Mesh;
  // Shared by the fog, the distant hills and the background, so they always agree.
  private horizonMap = new THREE.DataTexture(new Uint16Array(AZIMUTHS * 4), AZIMUTHS, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  private skyMap: N;
  private toSun = uniform(new THREE.Vector3(0, 1, 0));
  private realSun = uniform(new THREE.Vector3(0, 1, 0));
  private sunColour = uniform(new THREE.Color());
  private haze = uniform(0.0013);
  private glow = uniform(1);

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGPURenderer, private cascades: number) {
    const { shadow } = this.light;
    this.light.castShadow = true;
    shadow.mapSize.set(2048, 2048);
    Object.assign(shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 1, far: 600 });
    shadow.normalBias = 0.06;
    shadow.bias = -0.0002;
    shadow.camera.layers.mask = mask(LAYER.world, LAYER.far);
    scene.add(this.light, this.light.target);
    Object.assign(this.horizonMap, { wrapS: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });

    /** The sky's colour just above the horizon in a given direction. */
    const horizon = (d: N): N => texture(this.horizonMap, vec2(atan(d.z, d.x).mul(1 / (Math.PI * 2)).add(0.5), 0.5)).rgb;
    const towards = (d: N): N => max(d.dot(this.realSun), 0);
    const halo = (d: N): N => this.sunColour.mul(pow(towards(d), 6).mul(0.022).add(pow(towards(d), 60).mul(0.12))).mul(this.glow);

    // Haze takes the colour of the sky behind it, brighter towards the sun and thicker near the ground.
    const ray: N = positionWorld.sub(cameraPosition), distance: N = ray.length(), d: N = normalize(ray);
    const low: N = exp(max(positionWorld.y.sub(cameraPosition.y), 0).mul(-0.012));
    const depth: N = distance.mul(this.haze).mul(low.mul(0.75).add(0.25));
    scene.fogNode = fog(horizon(d).add(halo(d)), float(1).sub(exp(depth.mul(depth).add(depth.mul(0.14)).negate())));

    this.skyMap = texture(new THREE.DataTexture(new Uint8Array(4), 1, 1), equirectUV(positionWorldDirection));
    scene.backgroundNode = Fn(() => {
      const dir: N = positionWorldDirection;
      const photo: N = mix(horizon(dir), this.skyMap.rgb, smoothstep(0.004, 0.05, dir.y));
      const disc: N = smoothstep(0.99985, 0.99994, dir.dot(this.realSun)).mul(60);
      return photo.add(halo(dir)).add(this.sunColour.mul(disc).mul(this.glow));
    })();

    // Far-off low hills, almost swallowed by the haze.
    const hill = new THREE.MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide });
    const hd: N = normalize(positionWorld.sub(cameraPosition));
    hill.colorNode = horizon(hd).add(halo(hd)).mul(vec3(0.74, 0.79, 0.86));
    this.hills = new THREE.Mesh(hillRing(), hill);
    this.hills.frustumCulled = false;
    scene.add(this.hills);
  }

  async load(name: Scenario) {
    const [map, meta] = await Promise.all([
      retry(() => new HDRLoader().loadAsync(`assets/sky_${name}.hdr`)),
      retry(() => fetch(`assets/sky_${name}.json`).then((r) => r.json() as Promise<{ sunDirection: [number, number, number] }>)),
    ]);
    this.scene.environment?.dispose();
    this.scene.environment = shrink(map);
    const picture = map; // sampled directly for the background
    Object.assign(picture, { mapping: THREE.UVMapping, wrapS: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true });
    this.skyMap.value.dispose();
    this.skyMap.value = picture;
    this.readHorizon(map);
    const look = SCENARIOS[name];
    this.renderer.toneMappingExposure = look.exposure;
    this.scene.environmentIntensity = look.fill;
    this.haze.value = look.haze;
    this.glow.value = look.glow;
    this.light.color.set(look.sun);
    this.sunColour.value.set(look.sun);
    this.light.intensity = look.sunPower;
    this.realSun.value.fromArray(meta.sunDirection);
    // A sun on the horizon would stretch shadows for ever, so its light comes from slightly higher.
    const [x, y, z] = meta.sunDirection;
    const flat = Math.hypot(x, z), el = Math.max(Math.asin(y), (look.minElevation * Math.PI) / 180);
    this.dir.set((x / flat) * Math.cos(el), Math.sin(el), (z / flat) * Math.cos(el));
    this.toSun.value.copy(this.dir);
    return look;
  }
  private readHorizon(map: THREE.DataTexture) {
    const { width: w, height: h } = map.image;
    const data = map.image.data as Uint16Array, out = this.horizonMap.image.data as Uint16Array;
    const { fromHalfFloat, toHalfFloat } = THREE.DataUtils;
    const top = Math.floor(h / 2) - 1, step = w / AZIMUTHS;
    for (let i = 0; i < AZIMUTHS; i++) {
      const sum = [0, 0, 0]; let n = 0;
      for (let y = top - 14; y < top - 3; y++) for (let k = -10; k < 10 + step; k++) {
        const j = (y * w + ((Math.floor(i * step + k) + w) % w)) * 4;
        for (let c = 0; c < 3; c++) sum[c] += Math.min(8, fromHalfFloat(data[j + c]));
        n++;
      }
      for (let c = 0; c < 3; c++) out[i * 4 + c] = toHalfFloat(sum[c] / n);
      out[i * 4 + 3] = toHalfFloat(1);
    }
    this.horizonMap.needsUpdate = true;
  }

  /** Cascades need to be recomputed when the lens changes. */
  /** Stops redrawing shadows, for the performance test. */ frozen = false;
  private lens = 0;
  private tick = 0;
  /** Set after a jump, when the far shadows must be redrawn at once. */ stale = true;
  follow(x: number, y: number, z: number, camera: THREE.PerspectiveCamera) {
    this.hills.position.set(camera.position.x, camera.position.y - 12, camera.position.z);
    if (this.cascades) {
      if (!this.shadows) {
        this.shadows = new CSMShadowNode(this.light, { cascades: this.cascades, maxFar: this.cascades === 3 ? 260 : 150, mode: 'custom', lightMargin: 150, customSplitsCallback: (_n: number, _near: number, _far: number, out: number[]) => { if (this.cascades === 3) out.push(0.055, 0.25, 1); else out.push(0.13, 1); } } as never);
        this.shadows.fade = true;
        (this.light.shadow as unknown as { shadowNode: unknown }).shadowNode = this.shadows;
      }
      this.light.target.position.set(0, 0, 0);
      this.light.position.copy(this.dir).multiplyScalar(200);
      if (Math.abs(this.lens - camera.fov * camera.aspect) > 1.5) { this.lens = camera.fov * camera.aspect; this.shadows.updateFrustums(); this.stale = true; }
      // With three cascades the furthest holds only things that stand still, so it can be a few frames old.
      const last = this.shadows.lights.at(-1) as unknown as { shadow?: THREE.LightShadow } | undefined;
      if (last?.shadow) { last.shadow.autoUpdate = false; if (!this.frozen && (this.stale || ++this.tick % (this.cascades === 3 ? 4 : 1) === 0)) last.shadow.needsUpdate = true; this.stale = false; }
      (this.shadows.lights as unknown as { shadow: THREE.LightShadow }[]).forEach((l, i) => { l.shadow.camera.layers.mask = i ? mask(LAYER.world, LAYER.far) : mask(LAYER.world, LAYER.near, LAYER.hidden); });
      for (const l of this.shadows.lights.slice(0, -1) as unknown as { shadow: THREE.LightShadow }[]) l.shadow.autoUpdate = !this.frozen;
      return;
    }
    this.light.shadow.autoUpdate = !this.frozen;
    // One map just ahead of the bike, moving in whole steps so its edges do not crawl.
    const step = (150 / 2048) * 8;
    const snap = (n: number) => Math.round(n / step) * step;
    this.light.target.position.set(snap(x), snap(y), snap(z));
    this.light.position.copy(this.light.target.position).addScaledVector(this.dir, 200);
  }
}

/** Half-size copy for reflections and ambient light, which never show the full detail. */
function shrink(map: THREE.DataTexture) {
  const { image } = map, { width, height } = image, data = image.data as Uint16Array, w = width >> 1, h = height >> 1;
  const out = new Uint16Array(w * h * 4), { fromHalfFloat: read, toHalfFloat: write } = THREE.DataUtils;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 4; c++) {
    const i = (y * 2 * width + x * 2) * 4 + c, j = i + width * 4;
    out[(y * w + x) * 4 + c] = write((read(data[i]) + read(data[i + 4]) + read(data[j]) + read(data[j + 4])) / 4);
  }
  const small = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.HalfFloatType, THREE.EquirectangularReflectionMapping);
  small.flipY = map.flipY;
  small.colorSpace = map.colorSpace;
  small.minFilter = small.magFilter = THREE.LinearFilter;
  small.needsUpdate = true;
  return small;
}

function hillRing() {
  const n = 360, R = 2600, p: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2, w = (f: number, o: number) => Math.sin(a * f + o);
    const y = 34 + 22 * w(3, 1) * w(5, 2) + 14 * w(9, 0.4) * w(4, 3) + 5 * w(31, 1.3) + 2.5 * w(77, 2);
    p.push(Math.cos(a) * R, -120, Math.sin(a) * R, Math.cos(a) * R, Math.max(6, y), Math.sin(a) * R);
    if (i < n) { const j = i * 2; idx.push(j, j + 1, j + 2, j + 1, j + 3, j + 2); }
  }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex(idx);
  return g;
}
