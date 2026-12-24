// Renders chosen moments with the full film look, without waiting for real time.
// Usage: node tools/look.mjs <out.png> [view=rider|road|verge|chase|title] [km/h] [sky] [WxH] [webgpu|webgl] [s]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [out = 'shots/look.png', view = 'rider', kmh = '150', sky = 'lowsun', size = '960x540', backend = 'webgpu', at = '300'] = process.argv.slice(2);
const [width, height] = size.split('x').map(Number);
const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width, height } });
const problems = new Set();
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.add(m.text().slice(0, 600)));
page.on('pageerror', (e) => problems.add(`pageerror: ${e.message}`));
await page.goto(`${process.env.URL_BASE ?? 'http://localhost:4173/'}?test&quality=${process.env.QUALITY ?? 'high'}&sky=${sky}${backend === 'webgl' ? '&backend=webgl' : ''}`);
await page.waitForFunction(() => window.game, null, { timeout: 60_000 }).catch(() => problems.add('did not start'));
const info = await page.evaluate(async ({ view, v, at, frames }) => {
  const { game } = window, THREE = game.camera.constructor;
  game.renderer.setAnimationLoop(null);
  const none = { throttle: 0.4, brake: 0, rear: 0, steer: 0, pull: false, shift: 0 };
  if (view !== 'title') { game.act('confirm'); game.bike.reset(at, 11.6, v); game.refill(); }
  if (view === 'chase') game.rig.view = 'chase';
  document.body.dataset.screen = view === 'title' ? 'title' : 'riding';
  for (let i = 0; i < 16; i++) game.scenery.update(game.bike.s, game.origin);
  game.input.read = () => ({ ...none });
  document.getElementById('loading')?.remove();
  if (view !== 'title') for (let i = 0; i < 90; i++) game.frame(1 / 60); // let the camera settle
  if (view !== 'title') { game.bike.s = at; game.refill(); for (let i = 0; i < 16; i++) game.scenery.update(at, game.origin); }
  const t0 = performance.now();
  for (let i = 0; i < frames; i++) {
    game.frame(1 / 60);
    if (view === 'road' || view === 'verge') {
      const f = game.road.at(at), o = game.origin, c = game.camera, side = view === 'verge' ? 18.2 : 9.7;
      c.position.set(f.x + Math.cos(f.h) * side - o.x, f.y + 1.5 - o.y, f.z + Math.sin(f.h) * side - o.z);
      c.rotation.set(-0.06, -f.h - (view === 'verge' ? 0.45 : 0), 0, 'YXZ'); c.fov = 62; c.updateProjectionMatrix(); c.updateMatrixWorld();
      game.model.root.visible = false; game.shade.visible = false;
      game.lastFrame = 0;
    }
    game.render();
    await new Promise((r) => requestAnimationFrame(r));
  }
  return { ms: Math.round((performance.now() - t0) / frames), draws: game.renderer.info.render.drawCalls, tris: game.renderer.info.render.triangles };
}, { view, v: +kmh / 3.6, at: +at, frames: +(process.env.FRAMES ?? 14) }).catch((e) => problems.add(e.message));
await page.screenshot({ path: out });
console.log(out, JSON.stringify(info), [...problems].slice(0, 6).join('\n'));
await browser.close();
