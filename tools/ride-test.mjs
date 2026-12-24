// Checks the riding model and traffic without graphics timing getting in the way.
// Usage: node tools/ride-test.mjs [url]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`${process.argv[2] ?? 'http://localhost:4173/'}?test&quality=low&backend=webgl`);
await page.waitForFunction(() => window.game && document.documentElement.dataset.ready, null, { timeout: 60_000 });
const r = await page.evaluate(() => {
  const { game } = window, { road } = game, Bike = game.bike.constructor, dt = 1 / 120, MPH = 2.23694, D = 57.2958;
  const idle = { throttle: 0, brake: 0, rear: 0, steer: 0, pull: false, shift: 0 };
  const ride = (v, input, seconds, each = () => {}, start = 9.7) => {
    const b = new Bike(); b.reset(60, start, v);
    let i = 0; for (; i < seconds * 120 && !b.crash; i++) { b.update(dt, { ...idle, ...(typeof input === 'function' ? input(i * dt, b) : input) }, road); each(b, i * dt); }
    return { b, t: i * dt };
  };
  const out = {};
  let t60, t100, pitch = 0;
  const top = ride(0, { throttle: 1 }, 60, (b, t) => { if (b.v * MPH > 60) t60 ??= t; if (b.v * MPH > 100) t100 ??= t; pitch = Math.max(pitch, b.pitch * D); });
  Object.assign(out, { '0-60 mph (s)': t60, '0-100 mph (s)': t100, 'top speed (mph)': top.b.v * MPH, 'launch wheelie (deg)': pitch, 'crashed at full throttle': top.b.crash, 'lane drift after 60 s (m)': top.b.t - 9.7 });
  pitch = 0; const w = ride(15, { throttle: 1, pull: true }, 4, (b) => { pitch = Math.max(pitch, b.pitch * D); }); out['held wheelie (deg)'] = pitch; out['wheelie crash'] = w.b.crash;
  pitch = 0; let stop; const br = ride(26.8, { brake: 1 }, 6, (b, t) => { pitch = Math.min(pitch, b.pitch * D); if (b.v < 0.1) stop ??= [t, b.s - 60]; });
  Object.assign(out, { '60-0 mph (s, m)': stop, 'stoppie (deg)': -pitch, 'braking crash': br.b.crash });
  for (const mph of [50, 90, 150]) {
    let done, lean = 0; const tap = mph === 50 ? 0.55 : mph === 90 ? 0.5 : 0.55;
    const l = ride(mph / MPH, (t) => ({ throttle: 0.3, steer: t < tap ? 1 : 0 }), 6, (b, t) => { lean = Math.max(lean, b.lean * D); if (Math.abs(b.psi) < 0.004 && t > tap + 0.2) done ??= [t, b.t - 9.7]; });
    out[`${mph} mph: ${tap}s tap → settle (s), shift (m), lean`] = [...(done ?? ['never']), lean, l.b.crash];
  }
  const full = ride(40, { steer: 1, throttle: 0.2 }, 1.5, undefined, 2.5); out['full lean held 1.5 s'] = [full.b.lean * D, full.b.slide, full.b.crash];
  const pw = ride(30, { steer: 1, throttle: 1 }, 1.6, undefined, 2.5); out['full throttle at full lean'] = [pw.t, pw.b.slide, pw.b.crash];
  const lb = ride(35, (t) => ({ steer: 0.9, brake: t > 0.6 ? 1 : 0 }), 2.5, undefined, 2.5); out['full brake while leaned'] = [lb.t, lb.b.crash];
  const wall = ride(40, { steer: -1 }, 5); out['steer into median'] = [wall.t, wall.b.crash];

  // Autopilot through traffic, and traffic against itself.
  const T = game.traffic, bike = game.bike; let cutIn = 0, hits = 0, minutes = 3, overlaps = 0, changes = 0, brakes = 0, n = 0, vs = 0;
  bike.reset(200, 9.7, 30); T.populate(200);
  const lanes = new Map();
  for (let i = 0; i < minutes * 60 * 60; i++) {
    const h = 1 / 60; bike.crash = null; bike.update(h, game.pilot.controls(h, bike, T), road); T.update(h, bike);
    const hit = T.collide(bike, bike.lean); if (hit) { hits++; if (hit.signal) cutIn++; bike.reset(bike.s + 60, 9.7, 30); }
    if (i % 30 === 0) for (const v of T.ours) {
      n++; vs += v.v; if (v.braking) brakes++;
      if (lanes.has(v) && lanes.get(v)[0] !== v.lane && Math.abs(v.s - lanes.get(v)[1]) < 40) changes++; lanes.set(v, [v.lane, v.s]);
      for (const o of T.ours) if (o.id > v.id && Math.abs(o.s - v.s) < (o.kind.length + v.kind.length) / 2 && Math.abs(o.t - v.t) < (o.kind.width + v.kind.width) / 2 - 0.1) overlaps++;
    }
  }
  Object.assign(out, { 'autopilot hits in 3 min': hits, 'of which cars changing lane': cutIn, 'autopilot distance (km)': bike.s / 1000, 'traffic overlaps seen': overlaps, 'lane changes': changes, 'share braking': brakes / n, 'mean traffic mph': (vs / n) * MPH });
  return out;
});
const show = (v) => (typeof v === 'number' ? +v.toFixed(2) : Array.isArray(v) ? v.map(show).join(', ') : v);
for (const [k, v] of Object.entries(r)) console.log(k.padEnd(48), show(v));
if (errors.length) { console.log('ERRORS', errors); process.exitCode = 1; }
await browser.close();
