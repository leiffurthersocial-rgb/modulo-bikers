import { clamp, damp, noise } from '../core/math';
import { retry } from '../core/retry';
import type { Bike } from '../bike/bike';
import type { Vehicle } from '../traffic/traffic';
import { tuning } from '../tuning';

interface Bank { rate: number; rpms: number[]; sounds: Record<string, [start: number, length: number]> }
interface Loop { src: AudioBufferSourceNode; gain: GainNode }
interface Voice { car?: Vehicle; roll: Loop; diesel: Loop; pan: StereoPannerNode; out: GainNode; last: number }
const SOUND = 343, VOICES = 5, HEAR = 75;

/**
 * Engine: loops at eight engine speeds, on and off the throttle, crossfaded and pitched to the exact revs.
 * STAND-IN: tools/sound.py synthesises the loops. Recorded CC0 loops can replace sound.bin without changes here.
 */
export class Audio {
  private ctx?: AudioContext;
  private out!: GainNode;
  private bank?: Promise<{ info: Bank; data: Int16Array }>;
  private buffers = new Map<string, AudioBuffer>();
  private on: Loop[] = []; private off: Loop[] = []; private rpms: number[] = [];
  private engineOut!: GainNode; private engineTone!: BiquadFilterNode;
  private wind: { gain: GainNode; tone: BiquadFilterNode }[] = [];
  private scrape!: Loop; private skid!: Loop; private verge!: Loop;
  private voices: Voice[] = [];
  private ready = false;
  private load = 0; private gear = 0; private closed = 9; private time = 0;

  /** Fetches the sounds early, so they are there by the first key press. */
  preload() {
    this.bank ??= retry(async () => {
      const [info, data] = await Promise.all(['json', 'bin'].map((e) => fetch(`assets/sound.${e}`).then((r) => { if (!r.ok) throw new Error(`sound: ${r.status}`); return e === 'json' ? r.json() : r.arrayBuffer(); })));
      return { info: info as Bank, data: new Int16Array(data as ArrayBuffer) };
    });
    this.bank.catch(() => { this.bank = undefined; }); // the game is playable without sound
    return this.bank;
  }

  /** Browsers only allow sound after a key press or click. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const ctx = (this.ctx = new AudioContext());
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10; limiter.ratio.value = 8; limiter.attack.value = 0.004; limiter.release.value = 0.18;
    this.out.connect(limiter).connect(ctx.destination);
    void this.preload().then(({ info, data }) => this.wire(info, data)).catch(() => undefined);
  }
  private wire({ rate, rpms, sounds }: Bank, data: Int16Array) {
    const ctx = this.ctx!;
    for (const [name, [start, length]] of Object.entries(sounds)) {
      const b = ctx.createBuffer(1, length, rate), to = b.getChannelData(0);
      for (let i = 0; i < length; i++) to[i] = data[start + i] / 32768;
      this.buffers.set(name, b);
    }
    this.rpms = rpms;
    this.engineTone = ctx.createBiquadFilter(); this.engineTone.type = 'lowpass'; this.engineTone.Q.value = 0.4;
    this.engineOut = ctx.createGain();
    this.engineTone.connect(this.engineOut).connect(this.out);
    this.on = rpms.map((r) => this.loop(`on${r}`, this.engineTone));
    this.off = rpms.map((r) => this.loop(`off${r}`, this.engineTone));
    this.wind = ['L', 'R'].map((side, i) => {
      const tone = ctx.createBiquadFilter(), pan = ctx.createStereoPanner(), { gain } = this.loop(`wind${side}`, tone);
      tone.type = 'lowpass'; pan.pan.value = i ? 0.8 : -0.8;
      tone.connect(pan).connect(this.out);
      return { gain, tone };
    });
    this.scrape = this.loop('scrape', this.out); this.skid = this.loop('roll', this.out); this.verge = this.loop('windL', this.out);
    this.skid.src.playbackRate.value = 1.9; this.verge.src.playbackRate.value = 0.55;
    this.voices = Array.from({ length: VOICES }, () => {
      const pan = ctx.createStereoPanner(), out = ctx.createGain();
      out.gain.value = 0; out.connect(pan).connect(this.out);
      return { roll: this.loop('roll', out), diesel: this.loop('diesel', out), pan, out, last: 0 };
    });
    this.ready = true;
  }
  private loop(name: string, to: AudioNode): Loop {
    const src = this.ctx!.createBufferSource(), gain = this.ctx!.createGain();
    src.buffer = this.buffers.get(name)!; src.loop = true; gain.gain.value = 0;
    src.connect(gain).connect(to);
    src.start(0, Math.random() * src.buffer.duration);
    return { src, gain };
  }
  private once(name: string, level: number, rate = 1, pan = 0) {
    if (!this.ready) return;
    const src = this.ctx!.createBufferSource(), gain = this.ctx!.createGain(), side = this.ctx!.createStereoPanner();
    src.buffer = this.buffers.get(name)!; src.playbackRate.value = rate; gain.gain.value = level; side.pan.value = pan;
    src.connect(gain).connect(side).connect(this.out);
    src.start();
  }

  /** Silent at once when the page is hidden; start() brings it back. */
  sleep() { void this.ctx?.suspend(); }

  update(dt: number, bike: Bike, live: boolean, down: boolean, near: boolean, cars: { ours: Vehicle[]; oncoming: Vehicle[] }) {
    if (!this.ready) return;
    const t = this.ctx!.currentTime, set = (p: AudioParam, v: number, k = 0.025) => p.setTargetAtTime(v, t, k);
    set(this.out.gain, live ? tuning.volume : 0, 0.08);
    this.time += dt;
    this.engine(dt, bike, live && !down, near, set);

    // Air: rises with the square of speed, comes in gusts, and drowns out most else past 200 km/h.
    const v = down ? bike.v * 0.4 : bike.v, blow = clamp(v / 85, 0, 1.1) ** 1.6;
    this.wind.forEach(({ gain, tone }, i) => {
      const gust = 1 + 0.3 * noise(this.time * 1.9, 31 + i) + 0.22 * noise(this.time * 7.3, 33 + i);
      set(gain.gain, blow * 1.25 * gust * (near ? 1 : 0.55), 0.05);
      set(tone.frequency, 260 + v * 38 * gust, 0.05);
    });
    set(this.scrape.gain.gain, down ? clamp(bike.v / 18, 0, 1) * 1.3 : clamp(bike.scrape, 0, 1) * 0.35, 0.02);
    set(this.scrape.src.playbackRate, 0.6 + clamp(bike.v / 60, 0, 0.7));
    set(this.skid.gain.gain, down ? 0 : clamp(bike.slide, 0, 1) * 0.5, 0.02);
    set(this.verge.gain.gain, bike.offroad * clamp(bike.v / 25, 0, 1) * 1.6);
    this.passing(bike, set, cars, dt);
  }

  private engine(dt: number, bike: Bike, running: boolean, near: boolean, set: (p: AudioParam, v: number, k?: number) => void) {
    const cut = bike.shiftTimer > 0, want = cut ? 0 : bike.throttle;
    this.load = damp(this.load, want, want > this.load ? 22 : 30, dt);
    // Never perfectly steady, like a real engine.
    const rpm = Math.max(900, bike.rpm * (1 + 0.004 * noise(this.time * 9, 41)));
    let i = this.rpms.findIndex((r) => r > rpm);
    if (i < 0) i = this.rpms.length;
    const lo = Math.max(0, i - 1), hi = Math.min(this.rpms.length - 1, i);
    const x = lo === hi ? 0 : Math.log(rpm / this.rpms[lo]) / Math.log(this.rpms[hi] / this.rpms[lo]);
    const pull = Math.sin((this.load * Math.PI) / 2), coast = Math.cos((this.load * Math.PI) / 2);
    this.rpms.forEach((r, k) => {
      const share = !running ? 0 : k === lo ? Math.cos((x * Math.PI) / 2) : k === hi ? Math.sin((x * Math.PI) / 2) : 0;
      set(this.on[k].gain.gain, share * pull, 0.012); set(this.off[k].gain.gain, share * coast, 0.012);
      if (share > 0) for (const l of [this.on[k], this.off[k]]) set(l.src.playbackRate, rpm / r, 0.012);
    });
    // Behind the screen and inside a helmet the top end is duller; it opens up with the throttle.
    set(this.engineTone.frequency, near ? 2600 + 5200 * this.load : 11000);
    set(this.engineOut.gain, near ? 1.15 : 1.5);
    if (!running) return;
    // The ignition cut on a quick upshift, and fuel burning off in the pipes when the throttle shuts.
    if (bike.gear !== this.gear) { if (bike.gear > this.gear && bike.throttle > 0.4) this.once(`pop${Math.floor(Math.random() * 2)}`, 0.4, 0.9 + Math.random() * 0.2); else if (bike.rpm > 6000) this.once('pop1', 0.3, 1.1); this.gear = bike.gear; }
    this.closed = bike.throttle < 0.06 ? this.closed + dt : 0;
    if (this.closed > 0.05 && bike.rpm > 5200 && Math.random() < dt * (11 * Math.exp(-this.closed / 0.55) + 1.6)) this.once(`pop${Math.floor(Math.random() * 5)}`, 0.12 + Math.random() ** 2 * 0.42, 0.8 + Math.random() * 0.5, (Math.random() - 0.5) * 0.4);
  }

  /** Tyres and engines of the closest vehicles, shifted in pitch as they approach and fall behind. */
  private passing(bike: Bike, set: (p: AudioParam, v: number, k?: number) => void, { ours, oncoming }: { ours: Vehicle[]; oncoming: Vehicle[] }, dt: number) {
    const at = (c: Vehicle) => { const away = c.id >= 1000; const s = c.s - bike.s, x = (away ? -c.t : c.t) - bike.t; return { s, x, d: Math.hypot(s, x, 1), v: away ? -c.v : c.v }; };
    const close = [...ours, ...oncoming].filter((c) => Math.abs(c.s - bike.s) < HEAR).sort((a, b) => at(a).d - at(b).d).slice(0, VOICES);
    for (const o of this.voices) if (o.car && !close.includes(o.car)) { o.car = undefined; set(o.out.gain, 0, 0.05); }
    for (const c of close) {
      let o = this.voices.find((q) => q.car === c);
      if (!o) { o = this.voices.find((q) => !q.car); if (!o) continue; o.car = c; o.last = at(c).d; }
      const { x, d, v } = at(c), big = c.kind.name === 'truck' ? 1 : c.kind.name === 'van' ? 0.35 : 0.1;
      const opening = dt > 0 ? clamp((d - o.last) / dt, -170, 170) : 0; o.last = d;
      const shift = SOUND / (SOUND + opening * 1.3); // a touch more than physics, as films do
      const loud = Math.min(1, 5 / d) ** 1.35 * clamp(0.25 + (Math.abs(bike.v - v) + Math.abs(v)) / 70, 0, 1.4);
      set(o.out.gain, loud * (0.75 + big * 0.7), 0.02); set(o.pan.pan, clamp((x / d) * 1.1, -0.95, 0.95), 0.02);
      set(o.roll.gain.gain, 1); set(o.diesel.gain.gain, big);
      set(o.roll.src.playbackRate, shift * (0.75 + Math.abs(v) / 90), 0.02); set(o.diesel.src.playbackRate, shift * 1.15, 0.02);
    }
  }
  /** The slap of air when passing something closely. */
  pass(closing: number, pan: number) {
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime, src = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner(), long = clamp(7 / closing, 0.12, 0.5);
    src.buffer = this.buffers.get('windR')!; src.playbackRate.setValueAtTime(1.7, t); src.playbackRate.exponentialRampToValueAtTime(0.7, t + long);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(clamp(closing / 30, 0.1, 1.6), t + long * 0.3); g.gain.exponentialRampToValueAtTime(0.0001, t + long);
    p.pan.value = pan;
    src.connect(g).connect(p).connect(this.out);
    src.start(t, Math.random() * 2); src.stop(t + long);
  }
  /** Someone did not enjoy that. Falls in pitch and fades as you leave it behind. */
  horn(truck: boolean, closing: number, pan: number) {
    if (!this.ready) return;
    const ctx = this.ctx!, t = ctx.currentTime + 0.25, src = ctx.createBufferSource(), g = ctx.createGain(), p = ctx.createStereoPanner(), long = 0.5 + Math.random() * 0.8;
    src.buffer = this.buffers.get('horn')!; src.loop = true; src.playbackRate.value = (truck ? 0.5 : 0.92 + Math.random() * 0.2) * (SOUND / (SOUND + closing));
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(truck ? 0.8 : 0.5, t + 0.02); g.gain.exponentialRampToValueAtTime(0.02, t + long); g.gain.linearRampToValueAtTime(0, t + long + 0.05);
    p.pan.value = pan;
    src.connect(g).connect(p).connect(this.out);
    src.start(t); src.stop(t + long + 0.1);
  }
  crash() { this.once('crash0', 1.3); this.once('crash1', 0.8, 0.7, 0.3); }
}
