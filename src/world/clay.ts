import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// CLAY STAGE: plain matte shapes with no textures, so gameplay can be tuned first.
// Milestone 2 replaces the materials and roadside shapes with the scanned assets.
export const clay = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide });
export const glow = new THREE.MeshBasicMaterial({ vertexColors: true });

/** Bakes a colour into the geometry so everything can share one material. */
export function paint(g: THREE.BufferGeometry, colour: THREE.ColorRepresentation) {
  const c = new THREE.Color(colour);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
}
export const box = (w: number, h: number, d: number, x: number, y: number, z: number, colour: THREE.ColorRepresentation, rx = 0, ry = 0, rz = 0) =>
  paint(new THREE.BoxGeometry(w, h, d).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z)), colour);

/** A cylinder between two points. */
export function rod(a: number[], b: number[], r0: number, r1: number, colour: THREE.ColorRepresentation, sides = 10) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
  const g = new THREE.CylinderGeometry(r1, r0, d.length(), sides);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return paint(g.translate(...A.add(B).multiplyScalar(0.5).toArray()), colour);
}
export const ball = (r: number, x: number, y: number, z: number, colour: THREE.ColorRepresentation, sx = 1, sy = 1, sz = 1, detail = 12) =>
  paint(new THREE.SphereGeometry(r, detail, Math.ceil(detail * 0.7)).scale(sx, sy, sz).translate(x, y, z), colour);

/** Lofts a closed body from cross-sections along Z: [z, halfWidth, bottomY, topY]. `top` narrows the roof line. */
export function loft(sections: number[][], colour: THREE.ColorRepresentation, top = 0.8, round = 0.25) {
  const ring = ([z, w, y0, y1]: number[]) => {
    const h = y1 - y0;
    return [[-w * 0.9, y0], [-w, y0 + h * 0.3], [-w * (top + (1 - top) * 0.5), y0 + h * (1 - round)], [-w * top * 0.8, y1], [w * top * 0.8, y1], [w * (top + (1 - top) * 0.5), y0 + h * (1 - round)], [w, y0 + h * 0.3], [w * 0.9, y0]].map(([x, y]) => [x, y, z]);
  };
  const rings = sections.map(ring);
  const p: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => p.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < 8; j++) { const k = (j + 1) % 8; quad(rings[i][j], rings[i + 1][j], rings[i + 1][k], rings[i][k]); }
  for (const r of [rings[0], rings[rings.length - 1]]) for (let j = 1; j < 7; j++) p.push(...r[0], ...r[j], ...r[j + 1]);
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.computeVertexNormals();
  return paint(g, colour);
}
export function merge(parts: THREE.BufferGeometry[]) {
  const g = mergeGeometries(parts);
  if (!g) throw new Error('Clay parts do not match');
  return g;
}

/** Soft dark patch under a vehicle: the clay stage has no ambient occlusion to ground it. */
export function contactShadow(width: number, length: number) {
  const m = new THREE.Mesh(shadowPlane, shadowMaterial());
  m.scale.set(width, 1, length);
  m.position.y = 0.02;
  m.renderOrder = -1;
  return m;
}
const shadowPlane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
let shadowMat: THREE.MeshBasicMaterial | undefined;
function shadowMaterial() {
  if (shadowMat) return shadowMat;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!, d = g.createImageData(64, 64);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const edge = (n: number) => Math.min(1, Math.max(0, (1 - Math.abs(n / 31.5 - 1)) / 0.42));
    const a = edge(x) * edge(y);
    d.data[(y * 64 + x) * 4 + 3] = 205 * a * a * (3 - 2 * a);
  }
  g.putImageData(d, 0, 0);
  return (shadowMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), color: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
}
