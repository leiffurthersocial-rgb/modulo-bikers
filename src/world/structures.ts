import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { merge, rod } from './clay';
import { CHUNK, groundY, ROAD_END } from './layout';

type Place = (s: number, t: number, y: number) => number[];
const GALV = 0x8d9296, WIRE = 0x3b3e41;

/** Chunks between pylons, and how far from the road the line runs. */
const SPAN = 3, LINE = 74;
/** Cross-arms: height and half-width. A cable hangs from each end. */
const ARMS = [[19, 5.2], [23.5, 6.6], [28, 4.6]];
const SAG = 7.5, TOP = 32;

let tower: THREE.BufferGeometry | undefined;
/** One shape for every pylon: building it takes too long to do on the move. */
export function pylon() {
  if (!tower) {
    const out: THREE.BufferGeometry[] = [], base = 0, s0 = 0, place = (s: number, t: number, y: number) => [t - LINE, y, -s];
    const half = (y: number) => (y < 17 ? 3.1 - (y / 17) * 2.1 : 1 - ((y - 17) / (TOP - 17)) * 0.85);
    const corner = (i: number, y: number) => { const h = half(y); return place(s0 + (i === 1 || i === 2 ? h : -h), LINE + (i > 1 ? h : -h), base + y); };
    const bar = (a: number[], b: number[], r: number) => out.push(rod(a, b, r, r, GALV, 4));
    const levels = [-0.4, 5, 9.6, 13.6, 17, 20, 23.5, 27, TOP];
    for (let l = 0; l < levels.length - 1; l++) for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4, [a, b] = [levels[l], levels[l + 1]];
      bar(corner(i, a), corner(i, b), 0.09);
      bar(corner(i, a), corner(j, b), 0.045); bar(corner(j, a), corner(i, b), 0.045);
      bar(corner(i, b), corner(j, b), 0.045);
    }
    for (const [y, w] of ARMS) for (const side of [-1, 1]) {
      const tip = place(s0, LINE + side * w, base + y);
      for (const i of side < 0 ? [0, 1] : [2, 3]) { bar(corner(i, y), tip, 0.06); bar(corner(i, y + 1.5), tip, 0.05); }
      out.push(rod(tip, place(s0, LINE + side * w, base + y - 1.7), 0.09, 0.09, 0x4a3a33, 6)); // insulator
    }
    tower = merge(out);
    tower.userData.shared = true;
  }
  return tower;
}
/** Where this chunk's pylon stands, if it has one: every 300 m. */
export const pylonAt = (index: number, place: Place) => (index % SPAN === 0 ? place(index * CHUNK, LINE, groundY(LINE)) : null);

/** This chunk's third of the cables between two pylons. */
export function cables(index: number, place: Place): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [], step = ((index % SPAN) + SPAN) % SPAN, s0 = (index - step) * CHUNK, base = groundY(LINE);
  const PIECES = 7;
  for (const [y, w] of [...ARMS, [TOP + 1.7, 0]]) for (const side of w ? [-1, 1] : [1]) {
    const a = place(s0, LINE + side * w, base + y - 1.7), b = place(s0 + SPAN * CHUNK, LINE + side * w, base + y - 1.7);
    const at = (u: number) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u - SAG * 4 * u * (1 - u), a[2] + (b[2] - a[2]) * u];
    for (let i = 0; i < PIECES; i++) out.push(rod(at((step + i / PIECES) / SPAN), at((step + (i + 1) / PIECES) / SPAN), 0.045, 0.045, WIRE, 3));
  }
  return out;
}

/** A road crossing overhead, clear of the gantries and pylons. */
export const crossesAt = (index: number) => ((index % 18) + 18) % 18 === 10;
const CLEAR = 5.7, WIDE = 11.4, END = 37;

let bridge: { concrete: THREE.BufferGeometry; beams: THREE.BufferGeometry; banks: THREE.BufferGeometry } | undefined;
/** One shape for every overpass, centred on the road. X points right, -Z ahead. */
export function overpass() {
  if (bridge) return bridge;
  const turn = new THREE.Matrix4();
  /** A block with its texture mapped in metres. */
  const slab = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, n = g.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      const across = Math.abs(n.getX(i)) > 0.5 ? d : w, up = Math.abs(n.getY(i)) > 0.5 ? d : h;
      uv.setXY(i, uv.getY(i) * up + y, uv.getX(i) * across + x);
    }
    return g.translate(x, y, z).applyMatrix4(turn);
  };
  const concrete: THREE.BufferGeometry[] = [slab(END * 2, 0.34, WIDE, 0, CLEAR + 1.5, 0)];
  for (const side of [-1, 1]) {
    concrete.push(slab(END * 2 + 6, 0.95, 0.28, 0, CLEAR + 1.95, (side * WIDE) / 2 - side * 0.14), slab(END * 2, 0.5, 0.16, 0, CLEAR + 1.25, (side * WIDE) / 2));
    concrete.push(slab(1.3, 2.6, WIDE, side * (END - 0.4), CLEAR + 0.2, 0)); // abutment
    // Paved slope from the abutment down to the verge.
    const foot = ROAD_END + 5.5, low = groundY(foot) - 0.25, long = Math.hypot(END - foot, CLEAR - low), tilt = Math.atan2(CLEAR - 0.6 - low, END - 1 - foot);
    const slope = new THREE.BoxGeometry(long, 0.3, WIDE + 2.4), uv = slope.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * long, uv.getY(i) * (WIDE + 2));
    concrete.push(slope.applyMatrix4(new THREE.Matrix4().makeRotationZ(side * tilt).setPosition((side * (foot + END - 1)) / 2, (low + CLEAR - 0.6) / 2, 0)).applyMatrix4(turn));
  }
  const beams: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) concrete.push(slab(END * 2 - 1, 1.1, 0.5, 0, CLEAR + 0.78, (i - 2) * 2.3));
  // Piers stand in the median and behind the guardrails.
  for (const t of [0, -23.2, 23.2]) {
    concrete.push(slab(1.1, 0.9, WIDE - 1, t, CLEAR - 0.2, 0));
    for (const z of [-3.4, 0, 3.4]) {
      const g = new THREE.CylinderGeometry(0.42, 0.42, CLEAR + 1.4, 14), uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * 7, uv.getX(i) * 2.6);
      concrete.push(g.translate(t, CLEAR / 2 - 0.9, z).applyMatrix4(turn));
    }
  }
  for (const z of [-WIDE / 2 + 0.14, WIDE / 2 - 0.14]) {
    const at = (x: number, y: number) => new THREE.Vector3(x, y, z).applyMatrix4(turn).toArray();
    beams.push(rod(at(-END, CLEAR + 2.85), at(END, CLEAR + 2.85), 0.04, 0.04, GALV, 5));
    for (let x = -END; x <= END; x += 3) beams.push(rod(at(x, CLEAR + 2.35), at(x, CLEAR + 2.85), 0.03, 0.03, GALV, 4));
  }
  bridge = { concrete: mergeGeometries(concrete)!, beams: merge(beams), banks: mergeGeometries([bank(-1), bank(1)])! };
  for (const g of Object.values(bridge)) g.userData.shared = true;
  return bridge;
}

/** Earth ramp that carries the crossing road back down to the fields. */
function bank(side: number) {
  const p: number[] = [], uv: number[] = [], index: number[] = [], foot = ROAD_END + 5.5, stations = [foot, END - 1.1, END - 0.6, 48, 70, 95, 125, 160, 200];
  for (const d of stations) {
    const ground = groundY(d), rise = d < END - 1 ? Math.max(0, ((d - foot) / (END - 1 - foot)) * (CLEAR - 0.6) - 0.35 - (d > foot ? ground : 0)) : (CLEAR + 1.62 - ground) * (1 - THREE.MathUtils.smoothstep(d, 45, 200));
    const half = WIDE / 2 + 0.6;
    for (const [z, y] of [[-half - rise * 2 - 0.8, -0.4], [-half - rise, rise * 0.52], [-half, rise], [half, rise], [half + rise, rise * 0.52], [half + rise * 2 + 0.8, -0.4]]) {
      p.push(side * d, ground + y, -z); uv.push(side * d, 50 + z);
    }
  }
  const n = 6;
  for (let i = 0; i < stations.length - 1; i++) for (let j = 0; j < n - 1; j++) {
    const a = i * n + j, q = [a, a + n, a + 1, a + 1, a + n, a + n + 1];
    index.push(...(side < 0 ? q.reverse() : q));
  }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)).setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
