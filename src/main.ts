import { Game } from './game';
import { createRenderer } from './render/renderer';
import { tuning } from './tuning';
import { SCENARIOS, type Scenario } from './render/sky';

async function start() {
  const { renderer, backend } = await createRenderer(document.querySelector<HTMLCanvasElement>('#view')!);
  const game = new Game(renderer, backend);
  const asked = new URLSearchParams(location.search).get('sky') ?? '';
  await game.loadSky(asked in SCENARIOS ? (asked as Scenario) : 'lowsun');
  addEventListener('resize', () => game.resize());
  game.resize();
  game.warm();
  if (new URLSearchParams(location.search).has('test')) Object.assign(window, { game, tuning });
  let last = performance.now();
  let frames = 0;
  renderer.setAnimationLoop((now: number) => {
    game.frame(Math.max(0, now - last) / 1000);
    last = now;
    renderer.render(game.scene, game.camera);
    if (++frames === 3) document.documentElement.dataset.ready = backend;
  });
}

start().catch((error: unknown) => {
  console.error(error);
  const el = document.querySelector<HTMLElement>('#fatal')!;
  el.hidden = false;
  el.textContent = `Could not start: ${error instanceof Error ? error.message : String(error)}`;
});
