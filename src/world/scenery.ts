import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { noise, rng, smoothstep } from '../core/math';
import type { Assets } from '../render/assets';
import { box, clay, merge, release, rod } from './clay';
import { CHUNK, groundY, MEDIAN_HALF, RAIL, ROAD_END, sideAt } from './layout';
import type { Materials } from './materials';
import { LAYER } from '../render/layers';
import type { Frame, Road } from './road';
import { cables, crossesAt, overpass, pylon, pylonAt } from './structures';

const AHEAD = 13, BEHIND = 3;
const NAMES = ['Harrow Flats', 'Port Ellery', 'Dunmere', 'Saltmarsh Rd', 'Kestrel Valley', 'Old Quarry', 'Westbrook', 'Marlow Bay'];
const STEEL = 0x858b90;
/** How many chunks away each plant detail level reaches; the last one covers the rest. */
const REACH = [0, 3], GRASS = 2;
/** Trees first, then low scrub: [scan, part]. */
const TREES = [['searsia_burchellii', 'searsia_burchellii_large'], ['searsia_burchellii', 'searsia_burchellii_medium'], ['searsia_lucida', 'searsia_lucida_a'], ['searsia_lucida', 'searsia_lucida_b']] as const;
const SCRUB = [['wild_rooibos_bush', 'wild_rooibos_bush_a'], ['searsia_lucida', 'searsia_lucida_d']] as const;
const SPECIES = [...TREES, ...SCRUB];

interface Chunk { index: number; group: THREE.Group; origin: Frame; lods: THREE.Group[]; placed?: string; sown?: boolean; grass?: THREE.InstancedMesh }

/** Streams the road in 100 m pieces, building at most one per frame. */
export class Scenery {
  private chunks = new Map<number, Chunk>();
  private signs = new Map<string, THREE.Material>();
  private card = grassCard();
  /** Hides plants and grass, for the performance test. */ bare = false;
  /** Work in progress, done a little every frame so a new stretch of road never causes a hitch. */
  private jobs: Generator<void>[] = [];
  constructor(private scene: THREE.Object3D, private road: Road, private assets: Assets, private materials: Materials, private lush: number) { pylon(); overpass(); }

  update(s: number, origin: THREE.Vector3, all = false, speed = 0) {
    // Fast riding smears the verge, so about half of the grass goes unseen.
    const thin = 1 - 0.55 * smoothstep(45, 75, speed);
    const now = Math.floor(s / CHUNK);
    for (const [i, c] of this.chunks) if (i < now - BEHIND || i > now + AHEAD) {
      c.group.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); else if (o instanceof THREE.Mesh) { if (!o.geometry.userData.shared) o.geometry.dispose(); release(o); } });
      this.scene.remove(c.group);
      this.chunks.delete(i);
    }
    for (let i = now - BEHIND; i <= now + AHEAD; i++) if (!this.chunks.has(i)) {
      const job = this.build(i);
      job.next(); // registers the chunk now, so it cannot be queued twice
      this.jobs.push(job);
      if (!all) break;
    }
    const until = performance.now() + (all ? 1e9 : 1.5);
    while (this.jobs.length) { if (this.jobs[0].next().done) this.jobs.shift(); if (performance.now() > until) break; }
    for (const c of this.chunks.values()) {
      const away = Math.max(c.index - now, now - c.index - 1);
      let level = REACH.findIndex((r) => away <= r);
      if (level < 0) level = REACH.length;
      if (!this.lush) level = Math.max(1, level);
      c.lods.forEach((g, i) => { g.visible = i === level && !this.bare; });
      if (away <= GRASS && !c.sown && this.lush > 0) { c.sown = true; this.jobs.push(this.grass(c)); }
      if (c.grass) { c.grass.visible = away <= GRASS && !this.bare; c.grass.count = Math.round(c.grass.instanceMatrix.count * thin); }
      // Nothing in a chunk moves by itself, so its matrices only change when the origin does.
      const spot = `${origin.x},${origin.z},${c.group.children.length},${c.lods[2].children.length}`;
      if (c.placed === spot) continue;
      c.placed = spot;
      c.group.position.set(c.origin.x - origin.x, c.origin.y - origin.y, c.origin.z - origin.z);
      c.group.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
      c.group.updateMatrixWorld(true);
    }
  }

  private *build(index: number): Generator<void> {
    const s0 = index * CHUNK;
    const origin = this.road.at(s0);
    const group = new THREE.Group(), lods = [0, 1, 2].map(() => new THREE.Group());
    group.add(...lods);
    group.visible = false;
    const chunk: Chunk = { index, group, origin, lods };
    this.chunks.set(index, chunk);
    this.scene.add(group);
    yield;
    const frames = Array.from({ length: 26 }, (_, i) => this.road.at(s0 + i * 4));
    const place = this.placer(origin);
    const v0 = ((s0 % 1600) + 1600) % 1600;
    /**
     * Sweeps a profile of [t, y] points along the chunk. `flat` surfaces are mapped by their distance from
     * the median; upright ones by the distance along the profile.
     */
    const sweep = (profile: number[][], flat = false) => {
      const p: number[] = [], u: number[] = [], idx: number[] = [], n = profile.length;
      const arc = profile.map(() => 0);
      for (let j = 1; j < n; j++) arc[j] = arc[j - 1] + Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]);
      for (let i = 0; i <= 25; i++) for (let j = 0; j < n; j++) {
        const f = frames[i], [t, y] = profile[j];
        p.push(f.x + Math.cos(f.h) * t - origin.x, f.y + y - origin.y, f.z + Math.sin(f.h) * t - origin.z);
        u.push(flat ? t : arc[j], v0 + i * 4);
      }
      for (let i = 0; i < 25; i++) for (let j = 0; j < n - 1; j++) { const a = i * n + j; idx.push(a, a + 1, a + n, a + 1, a + n + 1, a + n); }
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)).setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
      g.setIndex(idx);
      g.computeVertexNormals();
      return g;
    };
    const verge = [ROAD_END - 0.05, 20.6, 21.5, 23, 25, 27, 30, 34, 40, 50, 75, 130, 260, 520];
    const land = verge.map((t) => [t, groundY(t) - (t > ROAD_END ? 0.015 : 0.01)]);
    const road = [sweep([[-ROAD_END, 0], [0, 0], [ROAD_END, 0]], true)];
    const fields = [sweep(land, true), sweep([...land].reverse().map(([t, y]) => [-t, y]), true)];
    // The base sits slightly in the road, so no light leaks under it.
    const concrete = [sweep([[-MEDIAN_HALF, -0.03], [-MEDIAN_HALF + 0.015, 0.07], [-0.17, 0.3], [-0.09, 0.93], [-0.075, 0.95], [0.075, 0.95], [0.09, 0.93], [0.17, 0.3], [MEDIAN_HALF - 0.015, 0.07], [MEDIAN_HALF, -0.03]])];
    yield;
    const rails: THREE.BufferGeometry[] = [], solid: THREE.BufferGeometry[] = [];
    const side = sideAt(s0 + 1);
    const border = (t: number, kind: typeof side) => {
      const out = Math.sign(t);
      if (kind === 'wall') concrete.push(sweep([[t - out * 0.12, -0.03], [t, 0.3], [t + out * 0.05, 0.93], [t + out * 0.07, 0.95], [t + out * 0.3, 0.95], [t + out * 0.3, -0.5]]));
      if (kind !== 'rail') return;
      rails.push(sweep([[0.015, 0.44], [-0.01, 0.455], [-0.06, 0.5], [-0.07, 0.52], [-0.06, 0.545], [0, 0.585], [0, 0.615], [-0.06, 0.655], [-0.07, 0.68], [-0.06, 0.7], [-0.01, 0.745], [0.015, 0.76]].map(([a, y]) => [t + out * a, y])));
      for (let s = s0; s < s0 + CHUNK; s += 4) { const [x, y, z] = place(s, t + out * 0.12, 0.2); solid.push(box(0.12, 1.1, 0.16, x, y, z, 0x5b5148, 0, -this.road.heading(s))); }
    };
    border(RAIL, side);
    border(-RAIL, sideAt(s0 + 5001));

    for (let s = s0 + 25; s < s0 + CHUNK; s += 50) {
      const t = 23, foot = place(s, t, groundY(t) - 0.2), neck = place(s, t, 9.6), arm = place(s, t - 1.2, 10.6), tip = place(s, t - 3.4, 10.9);
      solid.push(rod(foot, neck, 0.11, 0.07, STEEL, 8), rod(neck, arm, 0.07, 0.055, STEEL, 6), rod(arm, tip, 0.055, 0.045, STEEL, 6));
      solid.push(box(0.3, 0.12, 0.7, tip[0], tip[1], tip[2], 0x3a3d40, 0, -this.road.heading(s) + Math.PI / 2));
    }
    yield;
    const spot = pylonAt(index, place);
    if (spot) {
      const mesh = new THREE.Mesh(pylon(), clay);
      mesh.position.set(...(spot as [number, number, number]));
      mesh.rotation.y = -this.road.heading(s0);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    solid.push(...cables(index, place));
    yield;
    if (crossesAt(index)) {
      const over = overpass(), at = place(s0 + 50, 0, 0) as [number, number, number], m = this.materials;
      for (const [g, look] of [[over.concrete, m.concrete], [over.beams, clay], [over.banks, m.ground]] as [THREE.BufferGeometry, THREE.Material][]) {
        const mesh = new THREE.Mesh(g, look);
        mesh.position.set(...at);
        mesh.rotation.y = -this.road.heading(s0 + 50);
        mesh.castShadow = mesh.receiveShadow = true;
        group.add(mesh);
      }
    }
    yield;
    if (index % 9 === 6) this.gantry(group, solid, s0 + 50, place, index);

    yield;
    const add = (parts: THREE.BufferGeometry[], material: THREE.Material, cast: boolean) => {
      if (!parts.length) return;
      const mesh = new THREE.Mesh(parts.length > 1 ? mergeGeometries(parts)! : parts[0], material);
      mesh.receiveShadow = true;
      mesh.castShadow = cast;
      group.add(mesh);
    };
    const m = this.materials;
    add(road, m.asphalt, false);
    add(fields, m.ground, false);
    add(concrete, m.concrete, true);
    add(rails, m.steel, true);
    yield;
    if (solid.length) add([merge(solid)], clay, true);
    group.visible = true;
    yield* this.plants(lods, index, place);
  }
  /** Road coordinates to positions relative to a chunk's origin. */
  private placer(origin: Frame) {
    return (s: number, t: number, y: number): number[] => {
      const f = this.road.at(s, tmp);
      return [f.x + Math.cos(f.h) * t - origin.x, f.y + y - origin.y, f.z + Math.sin(f.h) * t - origin.z];
    };
  }

  private gantry(group: THREE.Group, solid: THREE.BufferGeometry[], s: number, place: (s: number, t: number, y: number) => number[], seed: number) {
    const a = RAIL + 1.2;
    for (const t of [0.9, a]) solid.push(rod(place(s, t, -0.6), place(s, t, 8), 0.2, 0.17, STEEL));
    for (const y of [6.6, 7.7]) solid.push(rod(place(s, 0.9, y), place(s, a, y), 0.08, 0.08, STEEL, 6));
    for (let t = 0.9; t < a - 1; t += 1.6) solid.push(rod(place(s, t, 6.6), place(s, t + 1.6, 7.7), 0.04, 0.04, STEEL, 5));
    const rnd = rng(seed);
    [6.2, 14.6].forEach((t, i) => {
      const name = NAMES[Math.floor(rnd() * NAMES.length)];
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.7), this.sign(name, i));
      mesh.position.set(...(place(s - 0.3, t, 7.2) as [number, number, number]));
      mesh.rotation.y = -this.road.heading(s);
      group.add(mesh);
    });
  }
  private sign(name: string, i: number) {
    const key = name + i;
    let m = this.signs.get(key);
    if (!m) {
      const c = document.createElement('canvas');
      c.width = 640; c.height = 270;
      const g = c.getContext('2d')!;
      g.fillStyle = '#d9dcd6'; g.fillRect(0, 0, 640, 270);
      g.fillStyle = '#1c5a41'; g.beginPath(); g.roundRect(7, 7, 626, 256, 22); g.fill();
      g.fillStyle = '#e8ebe4'; g.textAlign = 'center';
      g.font = '600 78px Helvetica, Arial, sans-serif'; g.fillText(name, 320, 112, 580);
      g.font = '600 60px Helvetica, Arial, sans-serif'; g.fillText(i ? 'EXIT  800 m' : '↓          ↓', 320, 212, 580);
      const map = new THREE.CanvasTexture(c);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      m = new THREE.MeshStandardMaterial({ map, roughness: 0.7 });
      this.signs.set(key, m);
    }
    return m;
  }

  private *plants(lods: THREE.Group[], index: number, place: (s: number, t: number, y: number) => number[]): Generator<void> {
    const rnd = rng(index * 31 + 5);
    const lists: THREE.Matrix4[][] = SPECIES.map(() => []);
    const h = this.road.heading(index * CHUNK), ahead = (m: THREE.Matrix4) => m.elements[12] * Math.sin(h) - m.elements[14] * Math.cos(h);
    const put = (kind: number, s: number, t: number, size: number) => {
      if (crossesAt(index) && Math.abs(s - (index + 0.5) * CHUNK) < 24) return; // the overpass stands here
      if (Math.abs(t - 74) < 5 && ((index % 3) + 3) % 3 === 0 && s - index * CHUNK < 6) return; // and a pylon here
      v.set(...(place(s, t, groundY(t) - 0.06 * size) as [number, number, number]));
      e.set((rnd() - 0.5) * 0.16, rnd() * 6.28, (rnd() - 0.5) * 0.16);
      lists[kind].push(new THREE.Matrix4().compose(v, q.setFromEuler(e), k.set(size, size * (0.85 + rnd() * 0.35), size)));
    };
    for (const d of [-1, 1]) {
      const s = () => (index + rnd()) * CHUNK;
      // Woods come and go along the road.
      const dense = smoothstep(-0.25, 0.35, noise(index * 0.23, d > 0 ? 51 : 52));
      for (let i = 0; i < 12 + dense * 40; i++) {
        const back = rnd() ** 1.7, t = d * (31 + back * (24 + dense * 26));
        put(Math.floor(rnd() * TREES.length), s(), t, (rnd() < 0.4 ? 1.5 : 2.2) + rnd() * 1.0 + back * 0.6);
      }
      for (let i = 0; i < 20; i++) put(TREES.length + (rnd() < 0.6 ? 0 : 1), s(), d * (23.5 + rnd() ** 1.4 * 18), 0.8 + rnd() * 1.1);
    }
    for (const [i, [scan, part]] of SPECIES.entries()) {
      yield;
      if (!lists[i].length) continue;
      // Nearest first: we ride towards +s, and plants in front hide the ones behind from being drawn.
      lists[i].sort((a, b) => ahead(a) - ahead(b));
      lods.forEach((group, lod) => {
        const mesh = new THREE.InstancedMesh(this.assets.plants[scan].parts.get(`${part}_lod${lod}`)!, this.materials.plants[scan], lists[i].length);
        lists[i].forEach((x, j) => mesh.setMatrixAt(j, x));
        mesh.receiveShadow = true;
        mesh.renderOrder = 1; // after everything solid
        mesh.computeBoundingSphere();
        group.add(mesh);
        // Shadows blur away fine detail, so the next lighter version casts them, unseen by the camera. They used to
        // cost twice as much as the plants themselves. The furthest level is beyond the shadows.
        if (lod === 2 || (lod === 1 && i >= TREES.length)) return;
        const cast = new THREE.InstancedMesh(this.assets.plants[scan].parts.get(`${part}_lod${lod + 1}`)!, this.materials.plants[scan], lists[i].length);
        cast.instanceMatrix = mesh.instanceMatrix;
        cast.castShadow = true;
        cast.layers.set(LAYER.hidden); cast.layers.enable(LAYER.far);
        cast.computeBoundingSphere();
        group.add(cast);
      });
    }
  }

  private *grass(chunk: Chunk): Generator<void> {
    const { index, origin } = chunk;
    const rnd = rng(index * 17 + 3), place = this.placer(origin), n = Math.round(9000 * this.lush);
    const mesh = new THREE.InstancedMesh(this.card, this.materials.grass, n);
    const colour = new THREE.Color(), m = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      if (i % 400 === 399) { yield; if (this.chunks.get(index) !== chunk) { mesh.dispose(); return; } }
      // Four passes along the chunk, each nearest first, so thinning out removes grass evenly.
      const d = rnd() < 0.5 ? -1 : 1, s = (index + (((i * 4) / n) % 1)) * CHUNK;
      const out = 0.55 + rnd() ** 1.7 * 15, t = d * (ROAD_END + out);
      const clump = noise(s * 0.17, 61) * 0.5 + noise(t * 0.9 + s * 0.31, 62) * 0.5;
      const size = (0.3 + rnd() ** 2.5 * 1.0 + clump * 0.3) * (0.5 + 0.6 * smoothstep(0.4, 3.5, out));
      v.set(...(place(s, t, groundY(t) - 0.03) as [number, number, number]));
      e.set((rnd() - 0.5) * 0.25, rnd() * 6.28, (rnd() - 0.5) * 0.25);
      mesh.setMatrixAt(i, m.compose(v, q.setFromEuler(e), k.set(size * 0.8, size * (0.8 + rnd() * 0.7), size * 0.8)));
      const dry = 0.5 + 0.5 * noise(s * 0.05 + d * 9, 63);
      mesh.setColorAt(i, colour.setRGB(0.6 + dry * 0.5 + rnd() * 0.25, 0.68 + dry * 0.28 + rnd() * 0.2, 0.55 + dry * 0.2 + rnd() * 0.1));
    }
    yield;
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    mesh.computeBoundingSphere();
    if (this.chunks.get(index) === chunk) chunk.group.add((chunk.grass = mesh));
    else mesh.dispose();
  }
}
const v = new THREE.Vector3(), k = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
/** Three crossed cards. The texture is 1.2 m wide and 0.6 m tall. */
function grassCard() {
  const g = mergeGeometries([0, 1, 2].map((i) => new THREE.PlaneGeometry(1.2, 0.6).translate(0, 0.3, 0).rotateY((i * Math.PI) / 3 + 0.2)))!;
  return g;
}
const tmp = {} as Frame;
