export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Frame-rate independent approach to a target. */
export const damp = (x: number, target: number, rate: number, dt: number) => lerp(target, x, Math.exp(-rate * dt));
export const approach = (x: number, target: number, step: number) => (x < target ? Math.min(x + step, target) : Math.max(x - step, target));
export const smoothstep = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const DEG = Math.PI / 180;

export function hash(n: number, seed = 0) {
  let t = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(seed + 1, 0xc2b2ae35);
  t = Math.imul(t ^ (t >>> 15), 0x2c1b3c6d);
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
}
/** Smooth 1D noise in [-1, 1] with a continuous slope. */
export function noise(x: number, seed: number) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  return lerp(hash(i, seed), hash(i + 1, seed), u) * 2 - 1;
}
export function rng(seed: number) { let i = 0; return () => hash(i++, seed); }
