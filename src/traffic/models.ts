import * as THREE from 'three/webgpu';
import { attribute, cos, float, Fn, max, mix, normalLocal, positionGeometry, positionPrevious, positionView, sin, step, userData, vec3 } from 'three/tsl';
import { ball, box, clay, contactShadow, glow, loft, merge, rod, release } from '../world/clay';
import { finish } from '../world/clay';
import { modelMaterial, type Model } from '../render/model';
import type { Vehicle } from './traffic';

type N = any;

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

/** Parts of one built vehicle, one entry per level of detail. */
interface Built { paint: THREE.BufferGeometry[]; rest: THREE.BufferGeometry[]; lamps: THREE.BufferGeometry[]; radius: number }
const built = new Map<string, Built>();
let looks: { paint: THREE.Material; rest: THREE.Material; lamps: THREE.Material } | undefined;
/** Metres at which the next lighter version takes over. */
const LOD = [35, 120];

/**
 * Takes the vehicles from public/assets/vehicles.glb (made by tools/models/vehicles.py). Call it before the first
 * VehicleMesh; without it, traffic uses the simple shapes above.
 */
export function useVehicleModels({ parts, extras }: Model) {
  built.clear();
  for (const [name, mesh] of parts) {
    const [, kind, part, lod] = /^(\w+?)_(paint|rest|lamps)_lod(\d)$/.exec(name) ?? [];
    if (!kind) continue;
    const axles = (extras.get(name)?.axles ?? []) as [number, number][];
    if (!built.has(kind)) built.set(kind, { paint: [], rest: [], lamps: [], radius: axles[0]?.[0] ?? 0.33 });
    built.get(kind)![part as 'paint'][+lod] = settle(mesh, axles);
  }
  const paint = modelMaterial(null), rest = modelMaterial(null);
  paint.colorNode = (paint.colorNode as N).mul(userData('colour', 'color'));
  rest.positionNode = rolling();
  looks = { paint, rest, lamps: lampMaterial() };
}

/** Puts every level of detail in the same plain metres, so swapping one for another leaves no trace in the motion blur. */
function settle(mesh: THREE.Mesh, axles: [number, number][]) {
  const g = mesh.geometry, from = g.attributes.position, fin = g.attributes._finish, n = from.count, p = new THREE.Vector3();
  const position = new Float32Array(n * 3), axle = new Float32Array(n * 2);
  mesh.updateMatrix();
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(from, i).applyMatrix4(mesh.matrix).toArray(position, i * 3);
    const at = axles[Math.round(fin.getW(i) * 16) - 8];
    if (at) axle.set(at, i * 2);
  }
  const out = new THREE.BufferGeometry().setIndex(g.index);
  out.setAttribute('position', new THREE.BufferAttribute(position, 3));
  for (const a of ['normal', 'color', '_finish']) out.setAttribute(a, g.attributes[a]);
  out.setAttribute('axle', new THREE.BufferAttribute(axle, 2));
  return out;
}

/** Turns the wheels about their axles. Their spin is kept out of the motion vectors: it is far too fast to follow. */
const rolling = Fn((_: unknown, builder: N) => {
  const axle: N = attribute('axle', 'vec2'), angle: N = (userData('spin', 'float') as N).mul(step(0.01, axle.x));
  const c: N = cos(angle), s: N = sin(angle);
  const turn = (y: N, z: N): N[] => [y.mul(c).add(z.mul(s)), z.mul(c).sub(y.mul(s))];
  const from: N = positionGeometry, [y, z] = turn(from.y.sub(axle.x), from.z.sub(axle.y));
  const to: N = vec3(from.x, y.add(axle.x), z.add(axle.y)).toVar();
  const n: N = normalLocal, [ny, nz] = turn(n.y, n.z);
  n.assign(vec3(n.x, ny, nz));
  if (builder.needsPreviousData()) (positionPrevious as N).assign(to);
  return to;
}) as unknown as () => N;

/** Lenses. Each corner knows its lamp (CHANNELS in vehicles.py); `lit` holds brake, left and right. */
function lampMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const col: N = attribute('color', 'vec4'), fin: N = attribute('_finish', 'vec4'), lit: N = userData('lit', 'vec3');
  const which: N = fin.w.mul(16).round(), is = (k: number): N => step(which.sub(k).abs(), 0.5);
  const red: N = vec3(1, 0.035, 0.014), amber: N = vec3(1, 0.3, 0.012);
  const light: N = red.mul(is(1).mul(mix(float(1.5), float(4), lit.x)).add(is(2).mul(lit.x).mul(9)))
    .add(amber.mul(is(3).mul(lit.y).add(is(4).mul(lit.z)).mul(8).add(is(6).mul(2))))
    .add(vec3(1, 0.93, 0.8).mul(is(5)).mul(9));
  m.colorNode = col.rgb.mul(col.rgb).mul(col.a.mul(0.45).add(0.55));
  m.roughnessNode = max(fin.x, 0.08);
  m.metalnessNode = float(0);
  // A lamp smaller than a pixel still reaches the camera as a point of light.
  m.emissiveNode = light.mul(fin.y).mul((positionView as N).z.negate().div(90).clamp(0, 3).add(1)).toVarying();
  return m;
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
  private paint = new THREE.Mesh(undefined, looks?.paint);
  private rest = new THREE.Mesh(undefined, looks?.rest);
  private lamps = new THREE.Mesh(undefined, looks?.lamps);
  private lod = -1;
  private then = 0;

  constructor(scene: THREE.Object3D) {
    scene.add(this.group);
    if (looks) {
      this.paint.receiveShadow = this.rest.receiveShadow = true;
      this.paint.userData.colour = new THREE.Color();
      this.rest.userData.spin = 0;
      this.lamps.userData.lit = new THREE.Vector3();
      this.group.add(this.paint, this.rest, this.lamps, this.shade);
      return;
    }
    this.body.castShadow = this.body.receiveShadow = true;
    this.group.add(this.body, this.tail, this.stop, this.left, this.right, this.shade);
  }
  /** Shapes are shared between vehicles, so only the meshes go. */
  dispose() { this.group.removeFromParent(); this.group.traverse(release); }
  sync(v: Vehicle, time: number, distance: number) {
    const model = built.get(v.kind.name);
    if (model) this.show(model, v, time, distance); else this.sketch(v, time, distance);
  }
  private show(model: Built, v: Vehicle, time: number, distance: number) {
    const { paint, rest, lamps, lod } = this, far = distance + (lod < 0 ? 0 : 1.5);
    this.shade.visible = distance < 220;
    // Changing back waits until it is clearly closer, so nothing flickers at the border.
    const next = LOD.findIndex((d, i) => (lod > i ? far : distance) < d), pick = next < 0 ? 2 : next;
    if (this.key !== v.kind.name || lod !== pick) {
      this.key = v.kind.name; this.lod = pick;
      paint.geometry = model.paint[pick]; rest.geometry = model.rest[pick]; lamps.geometry = model.lamps[pick];
      this.shade.scale.set(v.kind.width * 1.45, 1, v.kind.length * 1.16);
    }
    paint.castShadow = rest.castShadow = distance < 62;
    (paint.userData.colour as THREE.Color).set(PAINT[v.colour % PAINT.length]);
    rest.userData.spin = (rest.userData.spin + (v.v * Math.max(0, time - this.then)) / model.radius) % (Math.PI * 2);
    this.then = time;
    const blink = time % 0.7 < 0.38;
    (lamps.userData.lit as THREE.Vector3).set(+v.braking, +(blink && (v.signal < 0 || v.hit > 0)), +(blink && (v.signal > 0 || v.hit > 0)));
  }
  /** The simple shapes. */
  private sketch(v: Vehicle, time: number, distance: number) {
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
