import * as THREE from 'three/webgpu';
import { rng } from '../core/math';
import { ball, box, clay, merge, paint, rod } from './clay';
import { CHUNK, EDGE, groundY, LANE, LANES, MEDIAN_HALF, RAIL, ROAD_END, sideAt, YELLOW } from './layout';
import type { Frame, Road } from './road';

const AHEAD = 13, BEHIND = 3;
const NAMES = ['Harrow Flats', 'Port Ellery', 'Dunmere', 'Saltmarsh Rd', 'Kestrel Valley', 'Old Quarry', 'Westbrook', 'Marlow Bay'];
const ASPHALT = 0x3b3c3e, WHITE = 0xd8d8d2, AMBER = 0xc79a35, CONCRETE = 0x8d8b84, STEEL = 0x858b90, GRASS = 0x5c6238;

interface Chunk { index: number; group: THREE.Group; origin: Frame }

/** Streams the road in 100 m pieces, building at most one per frame. */
export class Scenery {
  private chunks = new Map<number, Chunk>();
  private signs = new Map<string, THREE.Material>();
  private tree = [this.makeTree(1), this.makeTree(2), this.makeTree(3)];
  constructor(private scene: THREE.Object3D, private road: Road) {}

  update(s: number, origin: THREE.Vector3, all = false) {
    const now = Math.floor(s / CHUNK);
    for (const [i, c] of this.chunks) if (i < now - BEHIND || i > now + AHEAD) {
      c.group.traverse((o) => { if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) o.geometry.dispose(); else if (o instanceof THREE.InstancedMesh) o.dispose(); });
      this.scene.remove(c.group);
      this.chunks.delete(i);
    }
    for (let i = now - BEHIND; i <= now + AHEAD; i++) if (!this.chunks.has(i)) { this.build(i); if (!all) break; }
    for (const c of this.chunks.values()) c.group.position.set(c.origin.x - origin.x, c.origin.y - origin.y, c.origin.z - origin.z);
  }

  private build(index: number) {
    const s0 = index * CHUNK;
    const origin = this.road.at(s0);
    const frames = Array.from({ length: 26 }, (_, i) => this.road.at(s0 + i * 4));
    /** Road coordinates to chunk space. */
    const place = (s: number, t: number, y: number): number[] => {
      const f = this.road.at(s, tmp);
      return [f.x + Math.cos(f.h) * t - origin.x, f.y + y - origin.y, f.z + Math.sin(f.h) * t - origin.z];
    };
    /** Sweeps a profile of [t, y] points along the chunk. */
    const sweep = (profile: number[][], colour: number, from = 0, to = 25) => {
      const p: number[] = [], idx: number[] = [], n = profile.length;
      for (let i = from; i <= to; i++) for (const [t, y] of profile) {
        const f = frames[i];
        p.push(f.x + Math.cos(f.h) * t - origin.x, f.y + y - origin.y, f.z + Math.sin(f.h) * t - origin.z);
      }
      for (let i = 0; i < to - from; i++) for (let j = 0; j < n - 1; j++) { const a = i * n + j; idx.push(a, a + 1, a + n, a + 1, a + n + 1, a + n); }
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      return paint(g, colour);
    };
    const strip = (t: number, w: number, s: number, length: number, colour: number) => {
      const y = 0.012;
      const a = place(s, t - w / 2, y), b = place(s, t + w / 2, y), c = place(s + length, t + w / 2, y), d = place(s + length, t - w / 2, y);
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
      g.computeVertexNormals();
      return paint(g, colour);
    };
    const line = (t: number, colour: number) => sweep([[t - 0.075, 0.012], [t + 0.075, 0.012]], colour);

    const flat: THREE.BufferGeometry[] = [sweep([[-ROAD_END, 0], [0, 0], [ROAD_END, 0]], ASPHALT)];
    const verge = [ROAD_END, 21.5, 23, 25, 27, 30, 34, 40, 50, 75, 130, 260, 520];
    flat.push(sweep(verge.map((t) => [t, groundY(t) - (t > ROAD_END ? 0.02 : 0)]), GRASS));
    flat.push(sweep([...verge].reverse().map((t) => [-t, groundY(t) - (t > ROAD_END ? 0.02 : 0)]), GRASS));
    for (const d of [1, -1]) {
      flat.push(line(d * YELLOW, AMBER), line(d * EDGE, WHITE));
      for (let l = 1; l < LANES; l++) for (let s = s0; s < s0 + CHUNK - 1; s += 12.5) flat.push(strip(d * (YELLOW + LANE * l), 0.13, s, 3.4, WHITE));
    }
    const solid: THREE.BufferGeometry[] = [sweep([[-MEDIAN_HALF, 0], [-0.17, 0.28], [-0.09, 0.95], [0.09, 0.95], [0.17, 0.28], [MEDIAN_HALF, 0]], CONCRETE)];
    const side = sideAt(s0 + 1);
    const border = (t: number, kind: typeof side) => {
      const out = Math.sign(t);
      if (kind === 'wall') solid.push(sweep([[t - out * 0.1, 0], [t, 0.3], [t + out * 0.05, 0.95], [t + out * 0.3, 0.95], [t + out * 0.3, -0.5]], CONCRETE));
      if (kind !== 'rail') return;
      solid.push(sweep([[t, 0.45], [t - out * 0.07, 0.51], [t, 0.6], [t - out * 0.07, 0.69], [t, 0.76]], STEEL));
      for (let s = s0; s < s0 + CHUNK; s += 4) { const [x, y, z] = place(s, t + out * 0.12, 0.2); solid.push(box(0.12, 1.1, 0.16, x, y, z, 0x5b5148, 0, -this.road.heading(s))); }
    };
    border(RAIL, side);
    border(-RAIL, sideAt(s0 + 5001));

    for (let s = s0 + 25; s < s0 + CHUNK; s += 50) {
      const t = 23, foot = place(s, t, groundY(t) - 0.2), neck = place(s, t, 9.6), arm = place(s, t - 1.2, 10.6), tip = place(s, t - 3.4, 10.9);
      solid.push(rod(foot, neck, 0.11, 0.07, STEEL, 8), rod(neck, arm, 0.07, 0.055, STEEL, 6), rod(arm, tip, 0.055, 0.045, STEEL, 6));
      solid.push(box(0.3, 0.12, 0.7, tip[0], tip[1], tip[2], 0x3a3d40, 0, -this.road.heading(s) + Math.PI / 2));
    }
    const group = new THREE.Group();
    if (index % 9 === 6) this.gantry(group, solid, s0 + 50, place, index);

    const add = (parts: THREE.BufferGeometry[], cast: boolean) => {
      const mesh = new THREE.Mesh(merge(parts), clay);
      mesh.receiveShadow = true;
      mesh.castShadow = cast;
      group.add(mesh);
    };
    add(flat, false);
    add(solid, true);
    this.trees(group, index, place);
    this.scene.add(group);
    this.chunks.set(index, { index, group, origin });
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
      g.font = '600 60px Helvetica, Arial, sans-serif'; g.fillText(i ? 'EXIT  1/2 MILE' : '↓          ↓', 320, 212, 580);
      const map = new THREE.CanvasTexture(c);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      m = new THREE.MeshStandardMaterial({ map, roughness: 0.7 });
      this.signs.set(key, m);
    }
    return m;
  }

  private makeTree(seed: number) {
    const rnd = rng(seed * 97);
    const parts = [rod([0, -0.4, 0], [0, 3.2, 0], 0.16, 0.09, 0x4a4037, 6)];
    for (let i = 0; i < 7; i++) {
      const a = rnd() * 6.28, r = rnd() * 1.3, size = 1 + rnd() * 0.8;
      parts.push(ball(size, Math.cos(a) * r, 3 + rnd() * 2.7, Math.sin(a) * r, new THREE.Color().setHSL(0.19 + rnd() * 0.05, 0.28, 0.17 + rnd() * 0.06), 1, 0.8, 1, 7));
    }
    return merge(parts);
  }
  private trees(group: THREE.Group, index: number, place: (s: number, t: number, y: number) => number[]) {
    const rnd = rng(index * 31 + 5);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), k = new THREE.Vector3();
    const lists: THREE.Matrix4[][] = [[], [], []];
    for (const d of [-1, 1]) {
      const dense = rnd() < 0.62;
      const n = dense ? 58 : 12;
      for (let i = 0; i < n; i++) {
        const t = d * (dense ? 34 + rnd() ** 1.6 * 60 : 40 + rnd() * 110);
        v.set(...(place(index * CHUNK + rnd() * CHUNK, t, groundY(t)) as [number, number, number]));
        const size = 0.9 + rnd() * 0.9;
        lists[Math.floor(rnd() * 3)].push(m.compose(v, q.setFromAxisAngle(up, rnd() * 6.28), k.set(size, size * (0.9 + rnd() * 0.4), size)).clone());
      }
    }
    lists.forEach((list, i) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(this.tree[i], clay, list.length);
      list.forEach((x, j) => mesh.setMatrixAt(j, x));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
    });
  }
}
const tmp = {} as Frame;
