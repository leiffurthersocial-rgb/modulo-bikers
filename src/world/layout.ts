import { hash, smoothstep } from '../core/math';

/** Cross-section, in metres right of the median. Our carriageway is on the right. */
export const LANE = 3.66;
export const LANES = 4;
export const YELLOW = 2.4;
export const EDGE = YELLOW + LANE * LANES;
export const ROAD_END = EDGE + 3;
export const RAIL = ROAD_END + 0.7;
export const MEDIAN_HALF = 0.32;
export const laneCentre = (lane: number) => YELLOW + LANE * (lane + 0.5);
export const CHUNK = 100;

export type Side = 'rail' | 'wall' | 'open';
/** What borders the right-hand shoulder. Changes every few hundred metres. */
export function sideAt(s: number): Side {
  const h = hash(Math.floor(s / 400), 41);
  return h < 0.5 ? 'rail' : h < 0.65 ? 'wall' : 'open';
}
/** Ground height relative to the road: flat road, shallow ditch, then gentle rise. */
export function groundY(t: number) {
  const d = Math.abs(t) - ROAD_END;
  if (d <= 0) return 0;
  return -1.1 * smoothstep(1, 7, d) + 1.6 * smoothstep(9, 30, d) + Math.max(0, d - 30) * 0.02;
}
