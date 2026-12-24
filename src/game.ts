import * as THREE from 'three/webgpu';
import { Audio } from './audio/audio';
import { Autopilot } from './bike/autopilot';
import { Bike, type Controls, type CrashKind } from './bike/bike';
import { BikeModel } from './bike/model';
import { CameraRig, VIEWS } from './camera/rig';
import { approach, clamp, damp } from './core/math';
import { Input, type Action } from './input/input';
import type { Assets } from './render/assets';
import { Post } from './render/post';
import { Sky, type Scenario } from './render/sky';
import { VehicleMesh } from './traffic/models';
import { Traffic, type Vehicle } from './traffic/traffic';
import { canStepDown, PRESETS, type Quality, setQuality, tuning } from './tuning';
import { createPanel } from './ui/panel';
import { UI, type Screen } from './ui/ui';
import { laneCentre } from './world/layout';
import { contactShadow } from './world/clay';
import { createMaterials } from './world/materials';
import { Road } from './world/road';
import { Scenery } from './world/scenery';

const STEP = 1 / 120;

export class Game {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(tuning.fov, 1, 0.05, 3000);
  readonly bike = new Bike();
  readonly traffic = new Traffic();
  readonly road = new Road();
  screen: Screen = 'title';
  private model = new BikeModel();
  private scenery: Scenery;
  private post?: Post;
  private lastFrame = 0;
  private rig = new CameraRig(this.camera, this.road);
  private meshes = new Map<Vehicle, VehicleMesh>();
  private origin = new THREE.Vector3();
  private shade = new THREE.Group();
  private sky: Sky;
  private audio = new Audio();
  private ui = new UI();
  private input: Input;
  private panel: { toggle: () => void };
  private pilot = new Autopilot(46);
  private time = 0;
  private stats = { impact: 0, top: 0, start: 0, close: 0 };
  private wreck = { time: 0, side: 1, kind: 'low-side' as CrashKind, spin: 0, carded: false };
  private passed = new Map<Vehicle, number>();
  private showPerf = new URLSearchParams(location.search).has('perf');
  private perf = { frames: 0, time: 0, slow: 0, scale: 1 };

  constructor(private renderer: THREE.WebGPURenderer, private backend: string, assets: Assets, private quality: Quality) {
    const spend = PRESETS[quality];
    this.sky = new Sky(this.scene, renderer, spend.cascades);
    this.scenery = new Scenery(this.scene, this.road, assets, createMaterials(assets), spend.lush);
    if (spend.film) this.post = new Post(renderer, this.scene, this.camera, spend.occlusion);
    this.shade.add(contactShadow(0.95, 2.4));
    this.scene.add(this.model.root, this.shade);
    this.input = new Input((a) => this.act(a));
    this.panel = createPanel({ sky: (s) => void this.loadSky(s), traffic: () => this.refill(), toast: (t) => this.ui.toast(t) });
    document.getElementById('start')!.addEventListener('click', () => this.act('confirm'));
    document.getElementById('again')!.addEventListener('click', () => this.act('confirm'));
    document.getElementById('resume')!.addEventListener('click', () => this.act('pause'));
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.screen === 'riding') this.act('pause'); });
    this.bike.reset(200, laneCentre(1), 40);
    this.refill();
    this.rig.view = 'cinematic';
    this.ui.show('title');
  }
  async loadSky(name: Scenario) { const look = await this.sky.load(name); this.post?.grade(look); }

  private refill() {
    for (const m of this.meshes.values()) this.scene.remove(m.group);
    this.meshes.clear();
    this.passed.clear();
    this.traffic.populate(this.bike.s);
    for (const v of [...this.traffic.ours, ...this.traffic.oncoming]) this.meshes.set(v, new VehicleMesh(this.scene));
  }

  act(a: Action) {
    const riding = this.screen === 'riding';
    if (a === 'confirm') {
      this.audio.start();
      if (this.screen === 'title' || (this.screen === 'crashed' && this.wreck.carded)) this.ride();
      else if (this.screen === 'paused') this.act('pause');
    } else if (a === 'pause' && (riding || this.screen === 'paused')) { this.screen = riding ? 'paused' : 'riding'; this.ui.show(this.screen); }
    else if (a === 'camera' && riding) { this.rig.view = VIEWS[(VIEWS.indexOf(this.rig.view) + 1) % VIEWS.length]; this.ui.toast(`${this.rig.view} camera`); }
    else if (a === 'gearbox' && riding) { this.bike.auto = !this.bike.auto; this.ui.toast(this.bike.auto ? 'Automatic gears' : 'Manual gears: Shift up, X down'); }
    else if (a === 'units') this.ui.toggleUnits();
    else if (a === 'reset' && this.screen !== 'title') this.ride();
    else if (a === 'tuning') this.panel.toggle();
    else if (a === 'perf') { this.showPerf = !this.showPerf; if (!this.showPerf) this.ui.perf(null); }
  }

  ride() {
    const s = this.screen === 'title' ? 60 : this.bike.s + 40;
    if (this.screen === 'title' || this.rig.view === 'cinematic') this.rig.view = 'rider';
    this.bike.reset(s, laneCentre(2), 24);
    this.refill();
    this.stats = { impact: 0, top: 0, start: s, close: 0 };
    this.model.root.rotation.set(0, 0, 0);
    this.sky.stale = true;
    this.screen = 'riding';
    this.ui.show('riding');
  }

  private crash(kind: CrashKind, car?: Vehicle) {
    const b = this.bike;
    this.stats.impact = b.v;
    this.wreck = { time: 0, side: Math.sign(b.lean) || 1, kind, spin: (Math.random() - 0.5) * 3, carded: false };
    if (car) {
      const hard = b.v - car.v;
      car.hit = 0.001;
      car.v += clamp(hard * 0.12, -4, 6);
      car.spin = Math.sign(car.t - b.t) || 1;
      b.v = Math.max(3, car.v + hard * 0.15);
      b.t += Math.sign(b.t - car.t) * 0.4;
    } else if (kind === 'barrier' || kind === 'guardrail') b.v *= 0.6;
    this.rig.jolt = 1.6;
    this.audio.crash();
    this.input.rumble(1, 1, 500);
    this.screen = 'crashed';
    document.body.dataset.screen = 'riding'; // the card waits until the slide has been seen
  }

  /** Stand-in for the full crash: the bike goes down and slides, then the card appears. */
  private slideOut(dt: number, real: number) {
    const b = this.bike, w = this.wreck;
    w.time += real;
    const f = this.road.at(b.s);
    b.v = Math.max(0, b.v - 8 * dt);
    b.s += (b.v * Math.cos(b.psi) * dt) / Math.max(0.3, 1 - f.k * b.t);
    b.t = clamp(b.t + b.v * Math.sin(b.psi) * dt, 0.9, 40);
    b.lean = b.show = approach(b.show, w.side * 1.42, 4.5 * dt);
    b.pitch = damp(b.pitch, 0, 5, dt);
    b.leanRate = b.brake = b.throttle = 0;
    b.scrape = b.v > 1 ? 1 : 0;
    w.spin *= Math.exp(-0.5 * dt);
    if (!w.carded && w.time > 1.5) {
      w.carded = true;
      this.ui.crash(w.kind, { impact: this.stats.impact, top: this.stats.top, distance: b.s - this.stats.start, close: this.stats.close });
    }
  }

  /** Advances the simulation. Also called directly by the automated tests. */
  simulate(dt: number, c: Controls) {
    const b = this.bike;
    for (let left = dt; left > 1e-6; left -= STEP) {
      const h = Math.min(STEP, left);
      b.update(h, c, this.road);
      c.shift = 0;
      this.traffic.update(h, b);
      const car = this.traffic.collide(b, b.lean);
      if (this.screen !== 'riding') { b.crash = null; continue; }
      this.stats.top = Math.max(this.stats.top, b.v);
      if (car) { this.crash('traffic', car); return; }
      if (b.crash) { this.crash(b.crash); return; }
    }
    this.closePasses();
  }
  private closePasses() {
    const b = this.bike;
    for (const v of this.traffic.ours) {
      const d = v.s - b.s, was = this.passed.get(v);
      if (Math.abs(d) < 40) this.passed.set(v, d); else this.passed.delete(v);
      if (was === undefined || Math.sign(was) === Math.sign(d)) continue;
      const gap = Math.abs(v.t - b.t) - v.kind.width / 2 - 0.33, closing = Math.abs(b.v - v.v);
      if (gap > 4 || closing < 3) continue;
      if (this.screen === 'riding') this.audio.pass(closing / (1 + gap * 0.5), clamp((v.t - b.t) / 2, -0.9, 0.9));
      if (gap < 1 && closing > 7) { this.stats.close++; this.rig.jolt = Math.max(this.rig.jolt, 0.35); this.input.rumble(0, 0.4, 90); }
    }
  }

  frame(real: number) {
    real = Math.min(real, 0.05);
    const c = this.input.read();
    const b = this.bike;
    let dt = this.screen === 'paused' ? 0 : real;
    if (this.screen === 'crashed') {
      dt *= tuning.slowmo + (1 - tuning.slowmo) * clamp((this.wreck.time - 0.7) / 0.8, 0, 1);
      this.slideOut(dt, real);
      this.traffic.update(dt, b);
    } else if (dt > 0) this.simulate(dt, this.screen === 'title' ? this.pilot.controls(dt, b, this.traffic) : c);
    this.time += dt;
    if (b.slide > 0.4 && this.screen === 'riding') this.input.rumble(b.slide * 0.5, 0.3, 60);

    this.place(dt);
    const view = this.rig.view;
    if (this.screen === 'crashed' && view === 'rider') this.rig.view = 'chase';
    this.rig.look = this.input.look;
    this.rig.wide = this.post ? tuning.lens : 0;
    this.model.setFirstPerson(this.rig.view === 'rider');
    this.rig.update(real, b, this.origin, this.time, this.model.root);
    this.rig.view = view;
    const ahead = this.road.at(b.s + 45), o = this.origin;
    this.camera.updateMatrixWorld();
    this.sky.follow(ahead.x - o.x, ahead.y - o.y, ahead.z - o.z, this.camera);
    this.audio.update(b, this.screen === 'riding' || (this.screen === 'crashed' && !this.wreck.carded));
    this.ui.hud(b.v, b.gear, this.screen === 'riding' && view !== 'rider');
    this.measure(real);
    this.lastFrame = this.screen === 'paused' ? 0 : dt;
  }
  render() {
    this.renderer.info.reset(); // counts every pass of one frame, shadows included
    if (this.post) this.post.render(this.lastFrame, tuning.motionBlur, this.rig.bend);
    else this.renderer.render(this.scene, this.camera);
  }

  private place(dt: number) {
    const b = this.bike, f = this.road.at(b.s);
    const x = f.x + Math.cos(f.h) * b.t, z = f.z + Math.sin(f.h) * b.t;
    // The world moves back to the origin now and then: 32-bit GPU coordinates blur far from zero.
    if (Math.hypot(x - this.origin.x, z - this.origin.z) > 2000) { this.origin.set(Math.round(x), 0, Math.round(z)); this.sky.stale = true; }
    const o = this.origin, root = this.model.root;
    root.position.set(x - o.x, f.y - o.y, z - o.z);
    if (this.screen === 'crashed') { root.rotation.y += this.wreck.spin * dt * clamp(b.v / 15, 0, 1); root.position.y += 0.12 * Math.abs(Math.sin(b.lean)); } else root.rotation.y = -(f.h + b.psi);
    root.rotation.x = Math.atan(f.slope);
    // Stays flat on the road while the bike leans over it.
    this.shade.position.set(root.position.x, f.y - o.y, root.position.z);
    this.shade.rotation.set(root.rotation.x, root.rotation.y, 0, 'YXZ');
    root.rotation.z = -b.show;
    this.model.update(b, dt, this.ui);
    root.updateMatrixWorld();
    this.scenery.update(b.s, o, dt === 0 && this.time === 0);
    for (const [v, m] of this.meshes) {
      const gap = Math.abs(v.s - b.s), near = gap < 900;
      m.group.visible = near;
      if (!near) continue;
      const g = this.road.at(v.s);
      const away = this.traffic.oncoming.length > 0 && v.id >= 1000 ? -1 : 1;
      m.group.position.set(g.x + Math.cos(g.h) * v.t * away - o.x, g.y - o.y, g.z + Math.sin(g.h) * v.t * away - o.z);
      m.group.rotation.set(Math.atan(g.slope) * away, -g.h + (away < 0 ? Math.PI : 0) - v.spin * 0.25, 0, 'YXZ');
      m.sync(v, this.time + v.id * 0.13, gap);
    }
  }
  /** Fills the whole view at once, before the first frame. */
  warm() { this.scenery.update(this.bike.s, this.origin, true); this.place(0); }

  /** Lowers the resolution when the graphics card cannot keep up. */
  private measure(real: number) {
    const p = this.perf;
    p.frames++; p.time += real;
    if (p.time < 1) return;
    const fps = p.frames / p.time;
    // Below 52 fps, drop straight to the resolution that should fit; climb back slowly.
    p.slow = fps > 58 ? p.slow + 1 : 0;
    const min = 0.55;
    if (fps < 52 && p.scale > min) { p.scale = Math.max(min, p.scale * Math.max(0.7, Math.sqrt(fps / 62))); this.resize(); }
    else if (p.slow >= 6 && p.scale < 1) { p.scale = Math.min(1, p.scale + 0.08); p.slow = 0; this.resize(); }
    // Still struggling on the title screen: choose a lighter preset before the ride starts.
    if (this.screen === 'title' && fps < 40 && p.scale <= min && canStepDown()) setQuality(this.quality === 'high' ? 'medium' : 'low');
    if (this.showPerf) this.ui.perf(`${fps.toFixed(0)} fps  ${(p.scale * 100).toFixed(0)}% res\n${this.renderer.info.render.drawCalls} draws  ${(this.renderer.info.render.triangles / 1e6).toFixed(2)}M tris\n${this.backend}, ${this.quality}`);
    p.frames = p.time = 0;
  }
  resize() {
    const cap = Math.sqrt(PRESETS[this.quality].pixels / (innerWidth * innerHeight));
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2, cap) * this.perf.scale);
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }
}
