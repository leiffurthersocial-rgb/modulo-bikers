// Rides a scripted 24 s and records what the game plays, for checking levels and pitch without speakers.
// Usage: node tools/listen.mjs <out.f32>  (mono, 48 kHz)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const p = await b.newPage({ viewport: { width: 320, height: 180 } }), bad = [];
p.on('pageerror', (e) => bad.push(e.message)); p.on('console', (m) => m.type() === 'error' && bad.push(m.text()));
await p.goto('http://localhost:4173/?test&quality=low&backend=webgl');
await p.waitForFunction(() => window.game, null, { timeout: 60000 });
const { pcm, log } = await p.evaluate(async () => {
  const g = window.game, a = g.audio, log = [];
  g.renderer.setAnimationLoop(null);
  g.act('confirm'); await a.bank; await new Promise((r) => setTimeout(r, 300));
  const ctx = a.ctx, tap = ctx.createScriptProcessor(4096, 2, 1), got = [];
  a.out.connect(tap); tap.connect(ctx.destination);
  tap.onaudioprocess = (e) => { const l = e.inputBuffer.getChannelData(0), r = e.inputBuffer.getChannelData(1); got.push(Float32Array.from(l, (x, i) => (x + r[i]) / 2)); };
  g.bike.reset(300, 11.6, 25); g.traffic.collide = () => null;
  const start = performance.now(); let last = start, t = 0;
  g.input.read = () => ({ throttle: t < 11 ? 1 : t < 16 ? 0 : t < 19 ? 0.35 : 0, brake: t > 13 && t < 15 ? 0.4 : 0, rear: 0, steer: t > 20 ? 1 : 0, pull: false, shift: 0 });
  while (t < 24) { await new Promise((r) => setTimeout(r, 15)); const now = performance.now(); g.frame((now - last) / 1000); last = now; t = (now - start) / 1000; if (Math.floor(t * 2) > log.length) log.push([+t.toFixed(1), Math.round(g.bike.v * 3.6), Math.round(g.bike.rpm), g.bike.gear + 1, g.screen]); }
  const all = new Float32Array(got.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of got) { all.set(x, o); o += x.length; }
  let s = ''; const u = new Uint8Array(all.buffer); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
  return { pcm: btoa(s), log: [ctx.sampleRate, ...log] };
});
writeFileSync(process.argv[2], Buffer.from(pcm, 'base64')); console.log(JSON.stringify(log), bad); await b.close();
