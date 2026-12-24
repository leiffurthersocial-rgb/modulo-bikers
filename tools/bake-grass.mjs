// Renders the scanned grass clumps side-on into one card texture (colour + alpha), then writes KTX2.
// Thousands of flat cards are affordable where thousands of scanned clumps are not. Needs Playwright.
import { createRequire } from 'node:module';
import { createServer } from 'vite';
import { writeFileSync } from 'node:fs';
import { encodeToKTX2 } from 'ktx2-encoder';
import sharp from 'sharp';

const { chromium } = createRequire(import.meta.url)('playwright');
const server = await createServer({ configFile: false, root: '.', publicDir: false, server: { port: 5199 }, logLevel: 'error' });
await server.listen();
const browser = await chromium.launch();
const page = await browser.newPage();
page.on('pageerror', (e) => console.error(e.message));
await page.goto('http://localhost:5199/tools/bake-grass.html');
await page.waitForFunction(() => window.baked, null, { timeout: 60_000 });
const raw = Buffer.from((await page.evaluate(() => window.baked)).split(',')[1], 'base64');
await browser.close();
await server.close();

// Rendered at 4x: shrink for smooth edges, and bleed colour outwards so edges do not go dark.
const W = 1024, H = 512;
const small = await sharp(raw).resize(W, H, { kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer();
const blurred = await sharp(raw).resize(W, H).blur(6).ensureAlpha().raw().toBuffer();
const mean = [0, 0, 0]; let weight = 0;
for (let i = 0; i < small.length; i += 4) { const a = small[i + 3]; weight += a; for (let c = 0; c < 3; c++) mean[c] += small[i + c] * a; }
for (let i = 0; i < small.length; i += 4) if (small[i + 3] < 200) {
  const t = small[i + 3] / 200;
  for (let c = 0; c < 3; c++) small[i + c] = small[i + c] * t + (blurred[i + 3] > 12 ? blurred[i + c] : mean[c] / weight) * (1 - t);
}
const png = await sharp(small, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
writeFileSync('.assets-src/grass_card.png', png);
const decode = async (b) => { const r = await sharp(b).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: new Uint8Array(r.data), width: r.info.width, height: r.info.height }; };
const data = await encodeToKTX2(new Uint8Array(png), { imageDecoder: decode, generateMipmap: true, enableDebug: false, isUASTC: true, enableRDO: true, rdoQualityLevel: 2, needSupercompression: true, isPerceptual: true, isSetKTX2SRGBTransferFunc: true });
writeFileSync('public/assets/grass_card.ktx2', data);
console.log('grass_card.ktx2', Math.round(data.length / 1024), 'KB');
