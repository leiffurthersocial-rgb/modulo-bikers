import type * as THREE from 'three/webgpu';

/** One frame: time since the last one, and script time spent on it. All in milliseconds. */
export interface Sample { gap: number; script: number }
export interface Knobs {
  scale: (share: number) => void;
  freezeShadows: (on: boolean) => void;
  hidePlants: (on: boolean) => void;
  plainPicture: (on: boolean) => void;
}
interface Phase { name: string; settle: number; on: (k: Knobs) => void; off: (k: Knobs) => void }
interface Row { name: string; fps: number; low: number; script: number; gpu: number | null }

const FULL: Phase = { name: 'Full picture', settle: 2.5, on: (k) => k.scale(1), off: () => {} };
const PHASES: Phase[] = [
  { name: 'Half resolution', settle: 1, on: (k) => k.scale(0.5), off: (k) => k.scale(1) },
  { name: 'Shadows frozen', settle: 0.8, on: (k) => k.freezeShadows(true), off: (k) => k.freezeShadows(false) },
  { name: 'No plants', settle: 0.8, on: (k) => k.hidePlants(true), off: (k) => k.hidePlants(false) },
];
const PLAIN: Phase = { name: 'No camera effects', settle: 2.5, on: (k) => k.plainPicture(true), off: (k) => k.plainPicture(false) };
const SECONDS = 3;

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const slowest = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.98)] ?? 0;

/** Rides the same stretch with parts of the picture switched off, to find what costs the time. */
export class PerfTest {
  private phases: Phase[];
  private at = 0;
  private clock = 0;
  private gaps: number[] = [];
  private scripts: number[] = [];
  private gpu: number[] = [];
  readonly rows: Row[] = [];
  private queue?: { onSubmittedWorkDone: () => Promise<unknown> };

  constructor(renderer: THREE.WebGPURenderer, private knobs: Knobs, film: boolean) {
    this.phases = [FULL, ...PHASES, ...(film ? [PLAIN] : [])];
    this.queue = (renderer.backend as { device?: { queue?: PerfTest['queue'] } }).device?.queue;
    this.phases[0].on(knobs);
  }
  get label() { return `Test ${this.at + 1} of ${this.phases.length}: ${this.phases[this.at].name}`; }
  get seconds() { return this.phases.slice(this.at).reduce((n, p) => n + p.settle + SECONDS, 0) - this.clock; }

  /** Call right after the frame has been handed to the graphics card. */
  submitted() {
    if (!this.queue || this.clock < this.phases[this.at].settle) return;
    const t = performance.now(), phase = this.at;
    void this.queue.onSubmittedWorkDone().then(() => { if (phase === this.at) this.gpu.push(performance.now() - t); });
  }
  /** Returns true once every phase is done. */
  frame({ gap, script }: Sample) {
    const phase = this.phases[this.at];
    this.clock += gap / 1000;
    if (this.clock < phase.settle) return false;
    this.gaps.push(gap); this.scripts.push(script);
    if (this.clock < phase.settle + SECONDS) return false;
    this.rows.push({ name: phase.name, fps: 1000 / mean(this.gaps), low: 1000 / slowest(this.gaps), script: mean(this.scripts), gpu: this.gpu.length ? mean(this.gpu) : null });
    phase.off(this.knobs);
    this.clock = 0; this.gaps = []; this.scripts = []; this.gpu = [];
    if (++this.at === this.phases.length) { this.at--; return true; }
    this.phases[this.at].on(this.knobs);
    return false;
  }
  /** Leaves the picture as it was when a test is cut short. */
  stop() { for (const p of this.phases) p.off(this.knobs); this.knobs.scale(1); }

  verdict() {
    const [full, ...rest] = this.rows;
    if (full.fps > 57) return `Smooth: ${full.fps.toFixed(0)} frames per second.`;
    if (Math.abs(full.fps - 30) < 1.5 && rest.every((r) => Math.abs(r.fps - 30) < 1.5)) return 'Locked at 30 frames per second whatever is drawn. That is usually Low Power Mode, not the game.';
    const best = rest.reduce((a, b) => (b.fps > a.fps ? b : a));
    if (best.fps < full.fps * 1.1) return `${full.fps.toFixed(0)} frames per second. Nothing tested makes much difference, so the limit is elsewhere.`;
    return `${full.fps.toFixed(0)} frames per second. Biggest gain: "${best.name}" reaches ${best.fps.toFixed(0)}.`;
  }
}

/** Live numbers and a graph of the last frames, shown in debug mode. */
export class Overlay {
  private gaps: number[] = [];
  private g: CanvasRenderingContext2D;
  constructor(private box: HTMLElement, private text: HTMLElement, canvas: HTMLCanvasElement) { this.g = canvas.getContext('2d')!; }
  set visible(on: boolean) { this.box.hidden = !on; }
  frame(gap: number) {
    if (this.box.hidden) return;
    this.gaps.push(gap);
    if (this.gaps.length > 120) this.gaps.shift();
    if (this.gaps.length % 4) return;
    const { width: w, height: h } = this.g.canvas, y = (ms: number) => h - Math.min(1, ms / 50) * h;
    this.g.clearRect(0, 0, w, h);
    this.g.fillStyle = '#ffffff44';
    for (const ms of [16.7, 33.3]) this.g.fillRect(0, y(ms), w, 1);
    this.gaps.forEach((ms, i) => { this.g.fillStyle = ms < 18 ? '#7fd38a' : ms < 35 ? '#f2b13c' : '#ff5a47'; this.g.fillRect(i * 2, y(ms), 2, h); });
  }
  lines(rows: string[]) { this.text.textContent = rows.join('\n'); }
}

const KEY = 'modulo-debug';
export const debugSaved = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export const saveDebug = (on: boolean) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode */ } };
