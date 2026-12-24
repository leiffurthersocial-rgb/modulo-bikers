// Taps through debug mode and the performance test as a tablet would. Usage: node tools/debug-test.mjs [webgpu|webgl] [quality]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
const [backend = 'webgl', quality = 'low'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://localhost:4173/?test&quality=${quality}${backend === 'webgl' ? '&backend=webgl' : ''}`);
await page.waitForFunction(() => window.game, null, { timeout: 60_000 });
// A tiny picture keeps software rendering quick; the page layout stays tablet-sized.
await page.evaluate(() => { const g = window.game, resize = g.resize.bind(g); g.resize = () => { resize(); g.renderer.setPixelRatio(g.renderer.getPixelRatio() * 0.15); }; g.resize(); });
// Short phases: this checks the steps, not the speed of software rendering.
await page.evaluate(() => { window.PerfTest.seconds = 0.3; window.PerfTest.patience = 1; });
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra); if (!ok) process.exitCode = 1; };
const screen = () => page.evaluate(() => document.body.dataset.screen);
const tap = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].find((e) => e.getClientRects().length)?.click(), sel);
await tap('[data-act=debug]');
await page.waitForFunction(() => document.getElementById('perf-text').textContent.includes('fps'), null, { timeout: 30_000 });
check('debug overlay', true, (await page.innerText('#perf-text')).replace(/\n/g, ' | '));
console.log('     canvas', JSON.stringify(await page.evaluate(() => { const c = window.game.renderer.domElement; return [c.width, c.height, innerWidth, innerHeight, window.game.renderer.getPixelRatio(), window.game.perf.scale]; })));
await page.screenshot({ path: `shots/t-title-${backend}.png` });
await tap('#start'); await page.waitForTimeout(700);
const pause = await page.isVisible('#pause-touch'); await tap('#pause-touch'); await page.waitForTimeout(300);
check('pause button', pause && (await screen()) === 'paused');
await tap('[data-act=test]'); await page.waitForFunction(() => document.getElementById('test-label').textContent, null, { timeout: 30_000 });
check('test runs', (await screen()) === 'testing', await page.innerText('#test-label'));
await page.waitForFunction(() => document.body.dataset.screen === 'results', null, { timeout: 75_000 }).catch(() => {});
check('results', (await screen()) === 'results', '\n' + (await page.innerText('.wide')));
const after = await page.evaluate(() => { const g = window.game; return [g.sky.frozen, g.scenery.bare, g.plain]; });
check('picture restored', after.join() === 'false,false,false', after.join());
await page.screenshot({ path: `shots/t-results-${backend}.png` });
await tap('[data-act=test-done]'); check('closes', (await screen()) === 'title');
if (errors.length) check('no errors', false, errors.join('\n'));
await browser.close();
