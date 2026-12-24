/** Every number worth arguing about. The in-game panel (T) edits these live. */
export const defaults = {
  // Engine and chassis
  power: 1, // multiplies engine torque
  brakes: 1,
  grip: 1.45,
  tractionControl: 1, // 0 = full power can slide the rear in a bend
  topSpeedDrag: 0.4, // lower = faster
  // Steering
  maxLean: 38, // degrees
  steerSpeed: 3.5, // how fast a key press turns into full steering
  leanSpeed: 19, // how fast the bike tips in
  steerGain: 4, // >1 turns tighter than physics says
  leanShown: 0.95, // share of the lean you see
  leanFlow: 7, // lower = the visible lean is slower and softer
  straighten: 1.2, // pulls the bike parallel to the road when you let go
  sideSpeed: 13, // most metres per second across the lanes
  curveAssist: 1, // leans into bends for you
  // Tricks
  wheelieLimit: 11, // degrees before electronics cut power
  stoppieLimit: 9,
  // Camera
  fov: 74,
  fovSpeed: 16, // extra degrees at top speed
  cameraLean: 0.5,
  shake: 1,
  motionBlur: 1,
  lens: 1, // wide-angle bend
  // World
  traffic: 1,
  trafficSpeed: 1,
  slowmo: 0.16,
};
export type Tuning = typeof defaults;
const KEY = 'modulo-tuning';
/** Defaults from earlier versions. Saves hold every number, changed or not, so untouched ones must be dropped. */
const OLD: Partial<Record<keyof Tuning, number[]>> = { leanSpeed: [7.5], steerGain: [1.25, 3], straighten: [1], maxLean: [50], cameraLean: [0.55] };
function load(): Partial<Tuning> {
  try {
    const saved: Partial<Tuning> = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (!('leanFlow' in saved)) for (const k of Object.keys(OLD) as (keyof Tuning)[]) if (OLD[k]!.includes(saved[k]!)) delete saved[k];
    return saved;
  } catch { return {}; }
}
export const tuning: Tuning = { ...defaults, ...load() };
export function saveTuning() { try { localStorage.setItem(KEY, JSON.stringify(tuning)); } catch { /* private mode */ } }

export type Quality = 'high' | 'low';
const QUALITY = 'modulo-quality';
/** `?quality=low` or the panel. Low skips the film look, grass and close-up plants. */
export function quality(): Quality {
  const asked = new URLSearchParams(location.search).get('quality');
  if (asked === 'low' || asked === 'high') return asked;
  try { return localStorage.getItem(QUALITY) === 'low' ? 'low' : 'high'; } catch { return 'high'; }
}
export function setQuality(q: Quality) { try { localStorage.setItem(QUALITY, q); } catch { /* private mode */ } location.reload(); }
