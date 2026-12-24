// Usage: npm run shot -- <url> <out.png> [webgpu|webgl]
// Software-rendered (SwiftShader) unless the machine has a GPU: good for looks, useless for fps.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const [url = 'http://localhost:4173/', out = 'shots/shot.png', backend = 'webgpu'] = process.argv.slice(2);
const browser = await chromium.launch({
  // --use-angle matters: without it a software WebGPU device is lost at the first canvas present.
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-webgpu-adapter=swiftshader', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const problems = [];
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && problems.push(`${m.type()}: ${m.text()}`));
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
const target = new URL(url);
if (backend === 'webgl') target.searchParams.set('backend', 'webgl');
await page.goto(target.href);
let ok = true;
await page.waitForFunction(() => document.documentElement.dataset.ready, null, { timeout: 120_000 }).catch(() => { ok = false; });
mkdirSync(dirname(out), { recursive: true });
await page.waitForTimeout(500);
await page.screenshot({ path: out });
// A blank canvas is a failure even if the page says it is ready.
const canvasPng = await page.locator('#view').screenshot({ style: '.screen, #controls, #hud { visibility: hidden }' });
const colours = await page.evaluate(async (b64) => {
  const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
  const c = new OffscreenCanvas(64, 36).getContext('2d');
  c.drawImage(image, 0, 0, 64, 36);
  return new Set(new Uint32Array(c.getImageData(0, 0, 64, 36).data.buffer)).size;
}, canvasPng.toString('base64'));
if (colours < 8) { ok = false; problems.push(`blank canvas: only ${colours} colours`); }
if (problems.some((p) => p.startsWith('pageerror') || p.startsWith('error'))) ok = false;
console.log(await page.evaluate(() => document.documentElement.dataset.ready ?? document.querySelector("#fatal").textContent));
if (problems.length) console.log(problems.join('\n'));
await browser.close();
process.exit(ok ? 0 : 1);
