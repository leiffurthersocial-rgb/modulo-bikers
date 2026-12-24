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
  // Display
  volume: 0.8,
  fpsLimit: 0, // 0 = as fast as the screen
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

export type Quality = 'high' | 'medium' | 'low';
/** What each preset spends. `pixels` caps the internal resolution, which matters most on high-density screens. */
export const PRESETS = {
  high: { film: true, occlusion: true, cascades: 3, lush: 1, anisotropy: 12, pixels: 2.1e6 },
  medium: { film: true, occlusion: false, cascades: 2, lush: 0.5, anisotropy: 6, pixels: 1.3e6 },
  low: { film: false, occlusion: false, cascades: 0, lush: 0, anisotropy: 4, pixels: 1.6e6 },
} as const;
const QUALITY = 'modulo-quality';
const known = (q: string | null): q is Quality => q !== null && q in PRESETS;
/** The window's name survives a reload where storage is switched off, as in some embedded pages. */
function savedQuality(): Quality | null {
  let q: string | null = null;
  try { q = localStorage.getItem(QUALITY); } catch { /* blocked */ }
  q ??= window.name.startsWith(QUALITY) ? window.name.slice(QUALITY.length + 1) : null;
  return known(q) ? q : null;
}
const asked = () => { const q = new URLSearchParams(location.search).get('quality'); return known(q) ? q : null; };
/** `?quality=` or the panel. Low skips the film look, grass and close-up plants. */
export const quality = (): Quality => asked() ?? savedQuality() ?? 'high';
export function setQuality(q: Quality) {
  try { localStorage.setItem(QUALITY, q); } catch { window.name = `${QUALITY}=${q}`; }
  location.reload();
}
/** True until someone picks a preset, or a slow machine has been given a lower one. */
export const canStepDown = () => !asked() && !savedQuality();
