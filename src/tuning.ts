/** Every number worth arguing about. The in-game panel (T) edits these live. */
export const defaults = {
  // Engine and chassis
  power: 1, // multiplies engine torque
  brakes: 1,
  grip: 1.45,
  tractionControl: 1, // 0 = full power can slide the rear in a bend
  topSpeedDrag: 0.4, // lower = faster
  // Steering
  maxLean: 50, // degrees
  steerSpeed: 3.5, // how fast a key press turns into full steering
  leanSpeed: 19, // how fast the bike tips in
  steerGain: 3, // >1 turns tighter than physics says
  straighten: 1.2, // pulls the bike parallel to the road when you let go
  sideSpeed: 13, // most metres per second across the lanes
  curveAssist: 1, // leans into bends for you
  // Tricks
  wheelieLimit: 11, // degrees before electronics cut power
  stoppieLimit: 9,
  // Camera
  fov: 74,
  fovSpeed: 16, // extra degrees at top speed
  cameraLean: 0.55,
  shake: 1,
  // World
  traffic: 1,
  trafficSpeed: 1,
  slowmo: 0.16,
};
export type Tuning = typeof defaults;
const KEY = 'modulo-tuning';
/** Steering values from the first playable version, whose saves held every number, changed or not. */
const FIRST: Partial<Tuning> = { leanSpeed: 7.5, steerGain: 1.25, straighten: 1 };
function load(): Partial<Tuning> {
  try {
    const saved: Partial<Tuning> = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (!('steerSpeed' in saved)) for (const k of Object.keys(FIRST) as (keyof Tuning)[]) if (saved[k] === FIRST[k]) delete saved[k];
    return saved;
  } catch { return {}; }
}
export const tuning: Tuning = { ...defaults, ...load() };
export function saveTuning() { try { localStorage.setItem(KEY, JSON.stringify(tuning)); } catch { /* private mode */ } }
