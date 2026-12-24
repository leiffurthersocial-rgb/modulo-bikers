import { clamp, smoothstep } from '../core/math';
import type { Bike } from '../bike/bike';

// PLACEHOLDER: synthesised, so speed and revs can be felt while testing.
// Milestone 6 replaces it with recorded CC0 engine loops.
export class Audio {
  private ctx?: AudioContext;
  private out!: GainNode;
  private engine!: { osc: OscillatorNode; mul: number }[];
  private engineGain!: GainNode;
  private engineTone!: BiquadFilterNode;
  private wind!: { gain: GainNode; tone: BiquadFilterNode };
  private tyre!: { gain: GainNode; tone: BiquadFilterNode };
  private noise!: AudioBuffer;

  /** Browsers only allow sound after a key press or click. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const ctx = (this.ctx = new AudioContext());
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    this.out.connect(limiter).connect(ctx.destination);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.engineTone = ctx.createBiquadFilter();
    this.engineTone.type = 'lowpass';
    const drive = ctx.createWaveShaper();
    drive.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * 2.6));
    this.engineGain = ctx.createGain();
    drive.connect(this.engineTone).connect(this.engineGain).connect(this.out);
    this.engine = ([[0.5, 'sawtooth', 0.22], [1, 'sawtooth', 0.4], [2, 'square', 0.13], [1.006, 'triangle', 0.35]] as const).map(([mul, type, level]) => {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = type; g.gain.value = level;
      osc.connect(g).connect(drive); osc.start();
      return { osc, mul };
    });
    const hiss = (type: BiquadFilterType) => {
      const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(), gain = ctx.createGain();
      src.buffer = this.noise; src.loop = true; tone.type = type; gain.gain.value = 0;
      src.connect(tone).connect(gain).connect(this.out); src.start(0, Math.random());
      return { gain, tone };
    };
    this.wind = hiss('lowpass');
    this.tyre = hiss('bandpass');
  }
  /** Silent at once when the page is hidden; start() brings it back. */
  sleep() { void this.ctx?.suspend(); }
  update(bike: Bike, live: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, set = (p: AudioParam, v: number, k = 0.03) => p.setTargetAtTime(v, t, k);
    set(this.out.gain, live ? 0.55 : 0, 0.08);
    const load = bike.shiftTimer > 0 ? 0.15 : bike.throttle, rev = bike.rpm / 14200;
    for (const e of this.engine) set(e.osc.frequency, (bike.rpm / 60) * 2 * e.mul, 0.015); // four cylinders fire twice per turn
    set(this.engineTone.frequency, 350 + rev * 2600 * (0.45 + load * 0.9));
    set(this.engineGain.gain, 0.05 + rev * 0.1 + load * 0.15);
    set(this.wind.gain.gain, smoothstep(4, 85, bike.v) * 0.75);
    set(this.wind.tone.frequency, 220 + bike.v * 14);
    set(this.tyre.gain.gain, clamp(bike.slide * 0.35 + bike.scrape * 0.5 + bike.offroad * clamp(bike.v / 60, 0, 0.4), 0, 0.6), 0.02);
    set(this.tyre.tone.frequency, bike.scrape ? 3400 : bike.offroad ? 500 : 1500);
  }
  private burst(length: number, level: number, from: number, to: number, pan = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(), g = ctx.createGain(), p = ctx.createStereoPanner();
    src.buffer = this.noise; tone.type = 'lowpass';
    tone.frequency.setValueAtTime(from, t); tone.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level, t + length * 0.25); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    p.pan.value = pan;
    src.connect(tone).connect(g).connect(p).connect(this.out);
    src.start(t, Math.random()); src.stop(t + length);
  }
  pass(closing: number, pan: number) { this.burst(0.34, clamp(closing / 45, 0.1, 0.9), 2600, 260, pan); }
  crash() { this.burst(0.09, 1, 5000, 700); this.burst(1.1, 0.9, 1800, 70); }
}
