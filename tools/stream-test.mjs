// Checks that road is always there and nothing piles up, after waiting on the title screen and across restarts.
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 160, height: 90 } });
await p.goto('http://localhost:4173/?test&backend=webgl&quality=high');
await p.waitForFunction(() => window.game, null, { timeout: 50_000 });
const r = await p.evaluate(() => {
  const g = window.game; g.renderer.setAnimationLoop(null);
  g.traffic.collide = () => null; g.input.read = () => ({ throttle: 1, brake: 0, rear: 0, steer: 0, pull: false, shift: 0 });
  let holes = 0, t0;
  const run = (seconds, count) => { for (let i = 0; i < seconds * 60; i++) { g.bike.crash = null; g.frame(1 / 60); const c = g.scenery.chunks.get(Math.floor(g.bike.s / 100)); if (count && !(c && c.group.visible)) holes++; } };
  const groups = () => g.scene.children.filter((o) => o.type === 'Group').length;
  const out = [];
  for (const [wait, how] of [[30, 'confirm'], [0, 'reset'], [15, 'test']]) {
    if (how === 'test') g.toTitle();
    run(wait); holes = 0; t0 = performance.now(); g.act(how); g.frame(1 / 60); const start = performance.now() - t0;
    run(how === 'test' ? 8 : 20, true);
    out.push({ how, holes, tracked: g.scenery.chunks.size, sceneGroups: groups(), jobs: g.scenery.jobs.length, startMs: Math.round(start) });
  }
  return out;
});
let bad = false;
for (const x of r) { const ok = !x.holes && x.tracked === 17 && x.jobs < 20; bad ||= !ok; console.log(ok ? 'ok  ' : 'FAIL', JSON.stringify(x)); }
if (new Set(r.map((x) => x.sceneGroups)).size > 1) { bad = true; console.log('FAIL groups pile up'); }
await b.close(); process.exitCode = bad ? 1 : 0;
