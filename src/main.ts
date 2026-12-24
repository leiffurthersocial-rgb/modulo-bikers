import { PerfTest } from './debug';
import { Game } from './game';
import { createRenderer } from './render/renderer';
import { loadAssets } from './render/assets';
import { PRESETS, quality, tuning } from './tuning';
import { SCENARIOS, type Scenario } from './render/sky';

async function start() {
  const q = quality();
  const { renderer, backend } = await createRenderer(document.querySelector<HTMLCanvasElement>('#view')!, PRESETS[q].film);
  const bar = document.querySelector<HTMLElement>('#loading')!;
  const assets = await loadAssets(renderer, PRESETS[q].anisotropy, (share) => bar.style.setProperty('--share', String(share)));
  const game = new Game(renderer, backend, assets, q);
  const asked = new URLSearchParams(location.search).get('sky') ?? '';
  await game.loadSky(asked in SCENARIOS ? (asked as Scenario) : 'lowsun');
  addEventListener('resize', () => game.resize());
  game.resize();
  game.warm();
  if (new URLSearchParams(location.search).has('test')) Object.assign(window, { game, tuning, PerfTest });
  let last = performance.now();
  let frames = 0;
  renderer.setAnimationLoop((now: number) => {
    // A little early counts as on time: screen refreshes never land exactly on the limit.
    if (game.limit && now - last < 1000 / game.limit - 3) return;
    game.frame(Math.max(0, now - last) / 1000);
    last = now;
    // A paused picture stands still: redrawing it now and then saves battery and heat.
    if (game.idle && frames % 10) { frames++; return; }
    game.render();
    if (++frames === 3) { document.documentElement.dataset.ready = backend; bar.remove(); }
  });
}

start().catch((error: unknown) => {
  console.error(error);
  const el = document.querySelector<HTMLElement>('#fatal')!;
  el.hidden = false;
  el.textContent = `Could not start: ${error instanceof Error ? error.message : String(error)}`;
});
