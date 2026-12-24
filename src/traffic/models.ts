import * as THREE from 'three/webgpu';
import { ball, box, clay, contactShadow, glow, loft, merge, rod, release } from '../world/clay';
import { finish } from '../world/clay';
import type { Vehicle } from './traffic';

const PAINT = [0xc9ccd0, 0x2b2d31, 0x8f959c, 0xf0f0ec, 0x7a1f22, 0x24406b, 0x50575c, 0x9a8f7c];
const GLASS = 0x14181c, RUBBER = 0x141414, TRIM = 0x26282b;
finish(PAINT, 0.38, 0.25, 1); finish([GLASS], 0.04, 0, 1); finish([RUBBER], 0.85); finish([TRIM], 0.55); finish([0xd9d9d4], 0.45, 0, 0.3);
const wheel = (x: number, z: number, r = 0.33, w = 0.23) => rod([x - w / 2, r, z], [x + w / 2, r, z], r, r, RUBBER, 16);
const wheels = (x: number, zs: number[], r?: number) => zs.flatMap((z) => [wheel(-x, z, r), wheel(x, z, r)]);

/** Forward is -Z. */
function body(name: string, c: number) {
  if (name === 'truck') return merge([
    box(2.5, 2.75, 12, 0, 2.5, 1.7, 0xd9d9d4), box(1, 0.35, 11.6, 0, 0.95, 1.7, TRIM),
    loft([[-7.7, 1.15, 0.5, 2.2], [-7.2, 1.2, 0.45, 2.9], [-6.3, 1.22, 0.45, 3.4], [-4.9, 1.22, 0.45, 3.5]], c, 0.9),
    box(2.05, 0.8, 0.1, 0, 2.5, -7.42, GLASS, -0.35),
    ...wheels(1.05, [-6.6, -3.6, 4.6, 5.8], 0.5),
  ]);
  if (name === 'motorbike') return merge([
    wheel(0, -0.72, 0.31, 0.12), wheel(0, 0.7, 0.32, 0.18),
    loft([[-0.85, 0.12, 0.55, 0.95], [-0.4, 0.22, 0.4, 1.1], [0.1, 0.2, 0.35, 0.95], [0.9, 0.08, 0.75, 0.95]], c),
    loft([[-0.35, 0.19, 0.95, 1.35], [0.05, 0.23, 0.85, 1.42], [0.35, 0.19, 0.78, 1.1]], 0x1d1f22),
    ball(0.15, 0, 1.52, -0.3, 0x33363a, 1, 1.05, 1.15),
  ]);
  const suv = name === 'suv', van = name === 'van';
  if (van) return merge([
    loft([[-2.9, 0.85, 0.35, 0.95], [-2.6, 0.98, 0.28, 1.2], [-1.9, 1.0, 0.28, 2.1], [-1.4, 1.0, 0.28, 2.45], [2.8, 1.0, 0.3, 2.5], [2.93, 0.97, 0.4, 2.4]], c, 0.92, 0.2),
    box(1.6, 0.72, 0.06, 0, 1.62, -2.27, GLASS, -0.62), box(1.4, 0.55, 0.04, 0, 1.8, 2.94, GLASS), box(2.02, 0.5, 1, 0, 1.65, -1.2, GLASS),
    ...wheels(0.88, [-1.95, 1.85]),
  ]);
  const roof = suv ? 1.74 : 1.44, belt = suv ? 1.08 : 0.94, w = suv ? 0.95 : 0.9;
  return merge([
    loft([[-2.36, w * 0.8, 0.35, 0.62], [-2.2, w * 0.95, 0.25, belt - 0.2], [-1.2, w, 0.22, belt], [1.5, w, 0.24, belt + 0.03], [2.15, w * 0.96, 0.28, belt + 0.02], [2.36, w * 0.86, 0.42, belt - 0.08]], c, 0.94, 0.3),
    loft(suv
      ? [[-1.25, w * 0.82, belt - 0.06, belt], [-0.5, w * 0.86, belt - 0.06, roof], [1.7, w * 0.86, belt - 0.06, roof - 0.04], [2.2, w * 0.84, belt - 0.06, belt + 0.12]]
      : [[-1.2, w * 0.82, belt - 0.06, belt], [-0.35, w * 0.86, belt - 0.06, roof], [0.95, w * 0.86, belt - 0.06, roof - 0.01], [1.85, w * 0.82, belt - 0.06, belt + 0.03]], GLASS, 0.78, 0.2),
    box(w * 1.26, 0.05, suv ? 2.2 : 1.35, 0, roof - 0.005, suv ? 0.6 : 0.3, c),
    box(w * 1.7, 0.16, 0.08, 0, 0.42, 2.36, TRIM), box(0.5, 0.13, 0.03, 0, suv ? 0.78 : 0.68, 2.37, 0xd0d0c8),
    ...wheels(w * 0.88, [-1.42, 1.42]),
  ]);
}
const cache = new Map<string, THREE.BufferGeometry>();
function cached(key: string, make: () => THREE.BufferGeometry) {
  let g = cache.get(key);
  if (!g) { g = make(); cache.set(key, g); }
  return g;
}

export class VehicleMesh {
  group = new THREE.Group();
  private body = new THREE.Mesh(undefined, clay);
  private tail = new THREE.Mesh(undefined, glow);
  private stop = new THREE.Mesh(undefined, glow);
  private left = new THREE.Mesh(undefined, glow);
  private right = new THREE.Mesh(undefined, glow);
  private shade = contactShadow(1, 1);
  private key = '';

  constructor(scene: THREE.Object3D) {
    this.body.castShadow = this.body.receiveShadow = true;
    this.group.add(this.body, this.tail, this.stop, this.left, this.right, this.shade);
    scene.add(this.group);
  }
  /** Shapes are shared between vehicles, so only the meshes go. */
  dispose() { this.group.removeFromParent(); this.group.traverse(release); }
  sync(v: Vehicle, time: number, distance: number) {
    // Beyond this a soft patch on the road is enough, and it keeps moving things out of the far shadow map.
    this.body.castShadow = distance < 62;
    this.shade.visible = distance < 220;
    const name = v.kind.name;
    const c = v.colour % PAINT.length;
    if (this.key !== name + c) {
      this.key = name + c;
      const z = v.kind.length / 2 + 0.01, w = v.kind.width / 2;
      const y = { sedan: 0.76, suv: 0.98, van: 1.0, truck: 0.95, motorbike: 0.88 }[name]!;
      const x = name === 'motorbike' ? 0 : w - 0.2;
      this.shade.scale.set(v.kind.width * 1.45, 1, v.kind.length * 1.16);
      const pair = (part: string, sx: number, sy: number, at: number, colour: number, dx = 0) => cached(name + part, () => merge([-1, 1].map((d) => box(sx, sy, 0.05, d * (x - dx), y, at, colour))));
      this.body.geometry = cached(this.key, () => body(name, PAINT[c]));
      this.tail.geometry = cached(name + 'lamps', () => merge([pair('tail', 0.3, 0.13, z, 0x8a0d08), pair('head', 0.3, 0.12, -z, 0xfff2d8)]));
      this.stop.geometry = pair('stop', 0.32, 0.15, z + 0.02, 0xff2a16);
      this.left.geometry = cached(name + 'l', () => box(0.12, 0.15, 0.05, -x - 0.08, y, z + 0.04, 0xff9a1a));
      this.right.geometry = cached(name + 'r', () => box(0.12, 0.15, 0.05, x + 0.08, y, z + 0.04, 0xff9a1a));
    }
    const blink = time % 0.7 < 0.38;
    this.stop.visible = v.braking;
    this.left.visible = blink && (v.signal < 0 || v.hit > 0);
    this.right.visible = blink && (v.signal > 0 || v.hit > 0);
  }
}
