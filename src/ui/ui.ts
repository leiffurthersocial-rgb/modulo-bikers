import type { CrashKind } from '../bike/bike';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export type Screen = 'title' | 'riding' | 'crashed' | 'paused' | 'testing' | 'results';
const HEADLINE: Record<CrashKind, string> = {
  traffic: 'You hit traffic.', 'low-side': 'Out of grip: the tyres let go.', 'high-side': 'High-side: grip came back too fast.',
  barrier: 'You met the concrete.', guardrail: 'You met the guardrail.', 'loop-out': 'Too much wheelie.',
};
export interface Stats { impact: number; top: number; distance: number; close: number }

export class UI {
  mph = false;
  constructor() { try { this.mph = localStorage.getItem('modulo-units') === 'mph'; } catch { /* private mode */ } }
  toggleUnits() { this.mph = !this.mph; try { localStorage.setItem('modulo-units', this.mph ? 'mph' : 'kmh'); } catch { /* private mode */ } }
  show(screen: Screen) { document.body.dataset.screen = screen; }
  speed(v: number) { return `${Math.round(v * (this.mph ? 2.23694 : 3.6))} ${this.mph ? 'mph' : 'km/h'}`; }
  hud(v: number, gear: number, visible: boolean) {
    $('hud').hidden = !visible;
    if (visible) { $('hud-speed').textContent = this.speed(v); $('hud-gear').textContent = String(gear + 1); }
  }
  crash(kind: CrashKind, s: Stats) {
    $('crash-reason').textContent = HEADLINE[kind];
    const distance = this.mph ? `${(s.distance / 1609.34).toFixed(1)} mi` : `${(s.distance / 1000).toFixed(1)} km`;
    $('crash-stats').replaceChildren(...[['Speed at impact', this.speed(s.impact)], ['Top speed', this.speed(s.top)], ['Distance', distance], ['Close passes', String(s.close)]].map(([k, v]) => {
      const row = document.createElement('div'), dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = k; dd.textContent = v; row.append(dt, dd);
      return row;
    }));
    this.show('crashed');
  }
  private timer = 0;
  toast(text: string) {
    const el = $('toast');
    el.textContent = text; el.dataset.on = '';
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => delete el.dataset.on, 1400);
  }
  results(rows: string[][], verdict: string, device: string) {
    $('test-verdict').textContent = verdict;
    $('test-device').textContent = device;
    $('test-rows').replaceChildren(...rows.map((cells) => { const tr = document.createElement('tr'); for (const c of cells) tr.insertCell().textContent = c; return tr; }));
    const text = [verdict, device, 'Test | average fps | slowest fps | late frames | script | graphics', ...rows.map((r) => r.join(' | '))].join('\n');
    $('test-copy').onclick = async () => {
      this.toast((await copyText(text)) ? 'Copied' : 'Copying is blocked here: take a screenshot instead');
    };
    this.show('results');
  }
}

/** Embedded pages may block the clipboard; the older way often still works there. */
export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* try the older way */ }
  const box = document.createElement('textarea');
  box.value = text;
  box.style.cssText = 'position:fixed;opacity:0';
  document.body.append(box);
  box.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* blocked too */ }
  box.remove();
  return ok;
}
