// How quickly the bike changes lanes. Usage: node tools/steer-test.mjs [url] ['{"leanSpeed":12}' ...]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [url = 'http://localhost:4173/', ...sets] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 160, height: 90 } });
await page.goto(`${url}?test&quality=low&backend=webgl`);
await page.waitForFunction(() => window.game && document.documentElement.dataset.ready, null, { timeout: 60_000 });
const rows = await page.evaluate((sets) => {
  const { game, tuning } = window, Bike = game.bike.constructor, dt = 1 / 120, before = { ...tuning }, rows = [];
  game.renderer.setAnimationLoop(null);
  for (const set of sets) {
    Object.assign(tuning, before, JSON.parse(set));
    for (const kmh of [60, 100, 160, 250]) {
      // Hold right until `release`, then let go. Find the release that settles one lane over.
      const run = (release) => {
        const b = new Bike(); b.reset(60, 9.7, kmh / 3.6);
        let lane = null, settled = null, react = null, over = 0, lean = 0;
        for (let i = 0; i < 480 && !b.crash; i++) {
          const t = i * dt; b.update(dt, { throttle: 0.3, brake: 0, rear: 0, steer: t < release ? 1 : 0, pull: false, shift: 0 }, game.road);
          const d = b.t - 9.7; over = Math.max(over, d); lean = Math.max(lean, b.lean * 57.3);
          if (d > 0.3) react ??= t; if (d > 3.3) lane ??= t; if (t > release && Math.abs(b.psi) < 0.006 && Math.abs(b.lean) < 0.06) settled ??= [t, d];
        }
        return { react, lane, settled, lean, crash: b.crash };
      };
      let best = run(0.05), at = 0.05;
      for (let r = 0.05; r < 1.2; r += 0.02) { const x = run(r); if (Math.abs((x.settled?.[1] ?? 99) - 3.66) < Math.abs((best.settled?.[1] ?? 99) - 3.66)) { best = x; at = r; } }
      const hold = run(9), tap = run(0.1);
      rows.push(`${set.padEnd(60)} ${kmh} km/h: hold key, first 0.3 m ${hold.react?.toFixed(2)} s, one lane ${hold.lane?.toFixed(2)} s | clean lane change ${best.settled?.[0].toFixed(2)} s (key ${at.toFixed(2)} s, lean ${best.lean.toFixed(0)}, shift ${best.settled?.[1].toFixed(1)} m) | 0.1 s tap moves ${tap.settled?.[1].toFixed(2)} m`);
    }
  }
  return rows;
}, sets.length ? sets : ['{}']);
console.log(rows.join('\n'));
await browser.close();
