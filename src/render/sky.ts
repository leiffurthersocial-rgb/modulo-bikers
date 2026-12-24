import * as THREE from 'three/webgpu';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

/** Lighting scenarios. The skies are photographed; see tools/assets.config.mjs. */
export const SCENARIOS = {
  dusk: { label: 'Dusk', exposure: 0.62, sun: 0xffb685, sunPower: 3, minElevation: 9, fogDensity: 0.0011 },
  lowsun: { label: 'Harsh low sun', exposure: 1.05, sun: 0xffdca8, sunPower: 5.5, minElevation: 9, fogDensity: 0.0011 },
} as const;
export type Scenario = keyof typeof SCENARIOS;

export class Sky {
  readonly light = new THREE.DirectionalLight();
  private dir = new THREE.Vector3(-0.8, 0.2, -0.4).normalize();
  constructor(private scene: THREE.Scene, private renderer: THREE.WebGPURenderer) {
    const { shadow } = this.light;
    this.light.castShadow = true;
    shadow.mapSize.set(2048, 2048);
    Object.assign(shadow.camera, { left: -75, right: 75, top: 75, bottom: -75, near: 1, far: 420 });
    shadow.normalBias = 0.14;
    shadow.intensity = 0.9;
    scene.add(this.light, this.light.target);
  }
  async load(name: Scenario) {
    const [map, meta] = await Promise.all([
      new HDRLoader().loadAsync(`assets/sky_${name}.hdr`),
      fetch(`assets/sky_${name}.json`).then((r) => r.json() as Promise<{ sunDirection: [number, number, number] }>),
    ]);
    map.mapping = THREE.EquirectangularReflectionMapping;
    const old = this.scene.background;
    const { background, haze } = horizon(map);
    this.scene.environment?.dispose();
    this.scene.environment = map;
    this.scene.background = background;
    if (old instanceof THREE.Texture) old.dispose();
    const look = SCENARIOS[name];
    this.renderer.toneMappingExposure = look.exposure;
    this.scene.fog = new THREE.FogExp2(haze, look.fogDensity);
    this.light.color.set(look.sun);
    this.light.intensity = look.sunPower;
    // A sun on the horizon would stretch shadows for ever, so lift it slightly.
    const [x, y, z] = meta.sunDirection;
    const flat = Math.hypot(x, z), el = Math.max(Math.asin(y), (look.minElevation * Math.PI) / 180);
    this.dir.set((x / flat) * Math.cos(el), Math.sin(el), (z / flat) * Math.cos(el));
  }
  /** Keeps the shadow area just ahead of the bike, moving in whole steps so edges do not crawl. */
  follow(x: number, y: number, z: number) {
    const step = 150 / 2048 * 8;
    const snap = (n: number) => Math.round(n / step) * step;
    this.light.target.position.set(snap(x), snap(y), snap(z));
    this.light.position.copy(this.light.target.position).addScaledVector(this.dir, 200);
  }
}

/** Continues the horizon's colour downwards, and returns it for the fog, so distant ground melts into the sky. */
function horizon(map: THREE.DataTexture) {
  const { width: w, height: h } = map.image;
  const data = (map.image.data as Uint16Array).slice();
  const { fromHalfFloat, toHalfFloat } = THREE.DataUtils;
  const sum = [0, 0, 0];
  const top = Math.floor(h / 2) - 6; // just above the horizon, counted from the top of the image
  const at = top * w * 4;
  for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) sum[c] += Math.min(6, fromHalfFloat(data[at + x * 4 + c])) / w;
  for (let y = top + 1; y < h; y++) for (let x = 0; x < w; x++) {
    const t = Math.min(1, (y - top) / 40), i = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) data[i + c] = toHalfFloat(fromHalfFloat(data[at + x * 4 + c]) * (1 - t) + sum[c] * t);
  }
  const background = new THREE.DataTexture(data, w, h, map.format as THREE.PixelFormat, map.type);
  Object.assign(background, { mapping: map.mapping, colorSpace: map.colorSpace, flipY: map.flipY, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true });
  return { background, haze: new THREE.Color(sum[0], sum[1], sum[2]) };
}
