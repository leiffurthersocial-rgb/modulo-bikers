// Plays the real build with real key presses: start, accelerate, crash, ride again, pause.
// Usage: node tools/play-test.mjs [url] [webgpu|webgl]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [url = 'http://localhost:4173/', backend = 'webgl'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 240, height: 135 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`${url}?test&quality=${process.env.QUALITY ?? "low"}${backend === 'webgl' ? '&backend=webgl' : ''}`);
await page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 60_000 });
const state = () => page.evaluate(() => { const g = window.game; return { shown: document.body.dataset.screen, screen: g.screen, mph: Math.round(g.bike.v * 2.237), gear: g.bike.gear + 1, t: +g.bike.t.toFixed(2), view: g.rig.view }; });
const check = (name, ok, s) => { console.log(ok ? 'ok  ' : 'FAIL', name, JSON.stringify(s)); if (!ok) process.exitCode = 1; };
let s = await state(); check('title', s.shown === 'title', s);
await page.keyboard.press('Enter');
s = await state(); check('ride starts in first person', s.shown === 'riding' && s.view === 'rider', s);
const v0 = s.mph;
await page.keyboard.down('KeyW'); await page.waitForTimeout(2500);
await page.waitForTimeout(500); s = await state(); check('throttle speeds up', s.mph > v0 || s.screen === 'crashed', s);
await page.keyboard.press('KeyC'); s = await state(); check('camera changes', s.view === 'chase' || s.screen === 'crashed', s);
await page.keyboard.press('Escape'); s = await state(); check('pause', s.shown === 'paused' || s.screen === 'crashed', s);
await page.keyboard.press('Escape');
await page.keyboard.down('KeyA');
await page.waitForFunction(() => document.body.dataset.screen === 'crashed', null, { timeout: 45_000 }).catch(() => {});
await page.keyboard.up('KeyA'); await page.keyboard.up('KeyW');
s = await state(); check('steering into the median crashes', s.shown === 'crashed', s);
console.log('    ', (await page.textContent('#crash-reason')), '|', (await page.innerText('#crash-stats')).replace(/\n+/g, ' '));
await page.setViewportSize({ width: 1280, height: 720 });
await page.waitForTimeout(900);
await page.screenshot({ path: `shots/p-crash-${backend}.png` });
await page.setViewportSize({ width: 240, height: 135 });
await page.keyboard.press('Enter'); await page.waitForTimeout(300); s = await state(); check('ride again', s.shown === 'riding' && s.screen === 'riding', s);
if (errors.length) { console.log('ERRORS', [...new Set(errors)].slice(0, 5)); process.exitCode = 1; }
await browser.close();
