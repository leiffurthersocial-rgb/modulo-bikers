import * as THREE from 'three/webgpu';
import { attribute, cos, float, Fn, max, mix, normalLocal, positionGeometry, positionPrevious, positionView, sin, step, userData, vec3 } from 'three/tsl';
import { contactShadow, release } from '../world/clay';
import { LAYER } from '../render/layers';
import { modelMaterial, type Model } from '../render/model';
import type { Vehicle } from './traffic';

type N = any;

const PAINT = [0xc9ccd0, 0x2b2d31, 0x8f959c, 0xf0f0ec, 0x7a1f22, 0x24406b, 0x50575c, 0x9a8f7c];
/** Parts of one built vehicle, one entry per level of detail. */
interface Built { paint: THREE.BufferGeometry[]; rest: THREE.BufferGeometry[]; lamps: THREE.BufferGeometry[]; /** Coarse whole, for the further shadow maps. */ cast?: THREE.BufferGeometry; radius: number }
const shadowOnly = new THREE.MeshBasicMaterial();
const built = new Map<string, Built>();
let looks: { paint: THREE.Material; rest: THREE.Material; lamps: THREE.Material };
/** Metres at which the next lighter version takes over. */
const LOD = [35, 120];

/**
 * Takes the vehicles from public/assets/vehicles.glb (made by tools/models/vehicles.py). Call it before the first
 * VehicleMesh.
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
  for (const b of built.values()) b.cast = outlineOf([b.paint[2], b.rest[2]]);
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

/** Joins the positions of several shapes: all a shadow needs. */
function outlineOf(shapes: THREE.BufferGeometry[]) {
  const at: number[] = [], index: number[] = [];
  for (const g of shapes) {
    const first = at.length / 3;
    for (const v of g.attributes.position.array) at.push(v);
    for (const i of g.index!.array) index.push(first + i);
  }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3));
  g.setIndex(index);
  return g;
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
  private shade = contactShadow(1, 1);
  private key = '';
  private paint = new THREE.Mesh(undefined, looks.paint);
  private rest = new THREE.Mesh(undefined, looks.rest);
  private lamps = new THREE.Mesh(undefined, looks.lamps);
  private cast = new THREE.Mesh(undefined, shadowOnly);
  private lod = -1;
  private then = 0;

  constructor(scene: THREE.Object3D) {
    scene.add(this.group);
    this.paint.receiveShadow = this.rest.receiveShadow = true;
    this.paint.userData.colour = new THREE.Color();
    this.rest.userData.spin = 0;
    this.lamps.userData.lit = new THREE.Vector3();
    for (const m of [this.paint, this.rest, this.lamps, this.shade]) m.layers.set(LAYER.near);
    this.cast.layers.set(LAYER.far);
    this.group.add(this.paint, this.rest, this.lamps, this.shade, this.cast);
  }
  /** Shapes are shared between vehicles, so only the meshes go. */
  dispose() { this.group.removeFromParent(); this.group.traverse(release); }
  sync(v: Vehicle, time: number, distance: number) {
    this.show(built.get(v.kind.name)!, v, time, distance);
  }
  private show(model: Built, v: Vehicle, time: number, distance: number) {
    const { paint, rest, lamps, lod } = this, far = distance + (lod < 0 ? 0 : 1.5);
    this.shade.visible = distance < 220;
    // Changing back waits until it is clearly closer, so nothing flickers at the border.
    const next = LOD.findIndex((d, i) => (lod > i ? far : distance) < d), pick = next < 0 ? 2 : next;
    if (this.key !== v.kind.name || lod !== pick) {
      this.key = v.kind.name; this.lod = pick;
      paint.geometry = model.paint[pick]; rest.geometry = model.rest[pick]; lamps.geometry = model.lamps[pick];
      if (model.cast) this.cast.geometry = model.cast;
      this.shade.scale.set(v.kind.width * 1.45, 1, v.kind.length * 1.16);
    }
    paint.castShadow = rest.castShadow = distance < LOD[0];
    this.cast.castShadow = distance < 62;
    (paint.userData.colour as THREE.Color).set(PAINT[v.colour % PAINT.length]);
    rest.userData.spin = (rest.userData.spin + (v.v * Math.max(0, time - this.then)) / model.radius) % (Math.PI * 2);
    this.then = time;
    const blink = time % 0.7 < 0.38;
    (lamps.userData.lit as THREE.Vector3).set(+v.braking, +(blink && (v.signal < 0 || v.hit > 0)), +(blink && (v.signal > 0 || v.hit > 0)));
  }
}
