import { approach, clamp, damp, DEG, lerp, smoothstep } from '../core/math';
import { MEDIAN_HALF, RAIL, ROAD_END, sideAt } from '../world/layout';
import type { Road } from '../world/road';
import { tuning } from '../tuning';

export interface Controls {
  throttle: number; brake: number; rear: number; steer: number;
  /** Pull back on the bars. */ pull: boolean;
  shift: number; // -1, 0, 1 on the frame it happens
}
export type CrashKind = 'low-side' | 'high-side' | 'barrier' | 'guardrail' | 'loop-out' | 'traffic';

const G = 9.81;
const MASS = 270;
const WHEEL = 0.32;
export const REDLINE = 14200;
const IDLE = 1500;
/** Engine turns per wheel turn. */
export const RATIOS = [10.6, 8.5, 7.2, 6.35, 5.75, 5.25];
const COG_H = 0.62, TO_REAR = 0.68, TO_FRONT = 0.72;

/** Newton metres. Peaks high, like a litre sportbike. */
function torque(rpm: number) {
  const x = rpm / 1000;
  return x < 11 ? lerp(62, 116, smoothstep(2, 11, x)) : lerp(116, 84, smoothstep(11, 14.5, x));
}

/** Rides in road space (s, t), so streaming and collisions stay simple. */
export class Bike {
  s = 0; t = 0; v = 0;
  /** Heading relative to the road. */ psi = 0;
  lean = 0; leanRate = 0;
  /** The lean you see: follows the physics on a soft spring, so quick steering still looks fluid. */ show = 0; showRate = 0;
  /** Nose up is positive. */ pitch = 0; pitchRate = 0;
  gear = 0; rpm = IDLE; auto = true;
  throttle = 0; brake = 0; steer = 0;
  accel = 0; lateral = 0;
  /** 0 = gripping, 1 = down. */ slide = 0;
  scrape = 0; offroad = 0;
  shiftTimer = 0; justShifted = 0;
  crash: CrashKind | null = null;

  reset(s: number, t: number, v: number) {
    Object.assign(this, { s, t, v, psi: 0, lean: 0, leanRate: 0, show: 0, showRate: 0, pitch: 0, pitchRate: 0, slide: 0, scrape: 0, accel: 0, lateral: 0, crash: null, shiftTimer: 0, throttle: 0, brake: 0, steer: 0 });
    this.gear = Math.max(0, RATIOS.findIndex((r) => this.rpmAt(v, r) < 9000));
  }
  private rpmAt(v: number, ratio: number) { return (v / WHEEL) * ratio * 9.549; }

  update(dt: number, c: Controls, road: Road) {
    this.justShifted = 0;
    this.throttle = approach(this.throttle, c.throttle, dt * (c.throttle > this.throttle ? 5 : 9));
    this.brake = approach(this.brake, c.brake, dt * (c.brake > this.brake ? 5 : 10));
    this.steer = approach(this.steer, c.steer, dt * tuning.steerSpeed * (Math.abs(c.steer) > Math.abs(this.steer) || c.steer * this.steer < 0 ? 5 : 8));
    const frame = road.at(this.s);
    this.offroad = Math.abs(this.t) > ROAD_END ? 1 : 0;
    const grip = this.offroad ? 0.65 : tuning.grip;

    const drive = this.tractionControl(this.engine(dt, c), grip);
    const frontBrake = this.brakeForce(c);
    const rearBrake = c.rear * 4 * tuning.brakes;
    const drag = (0.5 * 1.2 * tuning.topSpeedDrag * this.v ** 2) / MASS + 0.15 + this.offroad * (1.2 + this.v * 0.07);
    const push = drive - frontBrake - rearBrake;
    this.accel = push - (this.v > 0.2 ? drag : 0) - G * frame.slope;
    this.v = Math.max(0, this.v + this.accel * dt);
    if (this.v < 0.05 && push <= 0) this.v = 0;

    this.pitching(dt, drive, frontBrake, c.pull);
    this.steering(dt, frame.k);

    // Path in road space.
    const along = (this.v * Math.cos(this.psi)) / Math.max(0.3, 1 - frame.k * this.t);
    const yaw = this.yawRate();
    this.psi = clamp(this.psi + (yaw - frame.k * along) * dt, -0.9, 0.9);
    this.s += along * dt;
    this.t += this.v * Math.sin(this.psi) * dt;

    this.traction(dt, push, grip);
    this.borders(dt);
  }

  private yawRate() {
    const contact = this.pitch > 0.05 ? 0.45 : 1; // the front wheel does the steering
    return ((G * Math.tan(this.lean)) / Math.max(this.v, 9)) * tuning.steerGain * contact * smoothstep(0, 4, this.v);
  }

  private engine(dt: number, c: Controls) {
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    const wheelRpm = this.rpmAt(this.v, RATIOS[this.gear]);
    if (this.shiftTimer === 0) {
      let change = c.shift;
      if (this.auto) {
        if (wheelRpm > lerp(8200, REDLINE - 500, this.throttle) && this.gear < 5) change = 1;
        else if (this.gear > 0 && this.rpmAt(this.v, RATIOS[this.gear - 1]) < lerp(5200, 10500, Math.max(this.throttle, this.brake * 0.6))) change = -1;
      }
      const next = clamp(this.gear + change, 0, 5);
      if (next !== this.gear && this.rpmAt(this.v, RATIOS[next]) < REDLINE + 400) {
        this.justShifted = Math.sign(next - this.gear);
        this.gear = next;
        this.shiftTimer = this.justShifted > 0 ? 0.09 : 0.12;
      }
    }
    const rpm = this.rpmAt(this.v, RATIOS[this.gear]);
    // Clutch slip at walking pace lets the engine rev above the wheel.
    const slip = lerp(IDLE, 7500, this.throttle) * (1 - smoothstep(2, 13, this.v));
    this.rpm = damp(this.rpm, clamp(Math.max(rpm, slip), IDLE, REDLINE + 300), 28, dt);
    if (this.shiftTimer > 0) return 0;
    const limiter = rpm > REDLINE ? 0 : 1;
    const pull = this.throttle * torque(Math.max(rpm, slip)) * tuning.power * limiter;
    const engineBrake = (1 - this.throttle) * smoothstep(1500, 12000, rpm) * 24;
    return ((pull - engineBrake) * RATIOS[this.gear]) / WHEEL / MASS;
  }

  /** Trims power to what the leaned tyre can take, so holding the throttle in a bend is safe. */
  private tractionControl(drive: number, grip: number) {
    if (drive <= 0) return drive;
    const side = Math.abs(this.lateral) / tuning.steerGain / (grip * G);
    const spare = grip * 0.98 * G * Math.cos(this.lean) * Math.sqrt(Math.max(0, 0.86 - side * side));
    return lerp(drive, Math.min(drive, spare), tuning.tractionControl);
  }

  private brakeForce(c: Controls) {
    const soon = (this.pitch + this.pitchRate * 0.3) / DEG;
    const abs = clamp(1 + (soon + (c.pull ? 28 : tuning.stoppieLimit)) / 5, 0.25, 1);
    return this.brake * 13.2 * tuning.brakes * abs * smoothstep(0, 1.5, this.v);
  }

  /** Weight transfer: rotates about the wheel that stays down. */
  private pitching(dt: number, drive: number, brake: number, pull: boolean) {
    const limit = (pull ? 38 : tuning.wheelieLimit) * DEG;
    // Where the nose will be shortly, so the electronics act before the limit and not after it.
    const soon = this.pitch + this.pitchRate * 0.3;
    const cut = clamp(1 - (soon - limit) / (6 * DEG), 0, 1);
    const a = (drive + (pull ? 5.5 * this.throttle : 0)) * cut - brake;
    const up = a * (COG_H * Math.cos(this.pitch) + TO_REAR * Math.sin(this.pitch)) - G * (TO_REAR * Math.cos(this.pitch) - COG_H * Math.sin(this.pitch));
    const p = -this.pitch;
    const down = brake * (COG_H * Math.cos(p) + TO_FRONT * Math.sin(p)) - G * (TO_FRONT * Math.cos(p) - COG_H * Math.sin(p));
    let acc = 0;
    if (this.pitch > 0) acc = up - (soon > limit ? this.pitchRate * 7 + 3 : 0);
    else if (this.pitch < 0) acc = -down;
    else if (up > 0) acc = up;
    else if (down > 0) acc = -down;
    else { this.pitchRate = 0; return; }
    const before = this.pitch;
    this.pitchRate = (this.pitchRate + acc * dt) * Math.exp(-0.8 * dt);
    this.pitch += this.pitchRate * dt;
    if (before * this.pitch < 0) { this.pitch = 0; this.pitchRate = 0; } // wheel back on the ground
    if (this.pitch > 1.25 || this.pitch < -1.1) this.crash = 'loop-out';
  }

  private steering(dt: number, k: number) {
    const free = 1 - Math.abs(this.steer);
    const max = tuning.maxLean * DEG * lerp(0.45, 1, smoothstep(3, 18, this.v)) * lerp(1, 0.84, smoothstep(45, 85, this.v));
    const speed = Math.max(this.v, 9);
    const bend = Math.atan((this.v * speed * k) / (G * tuning.steerGain)) * tuning.curveAssist;
    const align = clamp(Math.atan((-this.psi * 2.6 * speed) / G), -0.65 * max, 0.65 * max) * free * tuning.straighten * smoothstep(1, 6, this.v);
    // Holding the key drifts across the lanes at a steady rate instead of turning the bike sideways.
    const widest = Math.min(0.5, tuning.sideSpeed / speed);
    const room = 1 - smoothstep(0.55, 1.05, (this.psi * Math.sign(this.steer)) / widest);
    const target = clamp(this.steer * max * room + bend + align, -58 * DEG, 58 * DEG);
    const w = tuning.leanSpeed * lerp(1, 0.72, smoothstep(30, 85, this.v)); // wheels act as gyroscopes
    this.leanRate += (w * w * (target - this.lean) - 1.7 * w * this.leanRate) * dt;
    this.leanRate = clamp(this.leanRate, -7, 7);
    this.lean += this.leanRate * dt;
    const f = tuning.leanFlow;
    this.showRate += (f * f * (this.lean * tuning.leanShown - this.show) - 2 * f * this.showRate) * dt;
    this.show += this.showRate * dt;
  }

  private traction(dt: number, push: number, grip: number) {
    this.lateral = this.v * this.yawRate();
    const real = Math.abs(this.lateral) / tuning.steerGain;
    // A leaned tyre has less left over for braking or driving.
    const use = Math.hypot(real / (grip * G), push / (grip * 0.98 * G * Math.cos(this.lean)));
    const before = this.slide;
    if (use > 1 && this.v > 5) this.slide += (use - 1) * 5.5 * dt;
    else this.slide = Math.max(0, this.slide - 1.6 * dt);
    // Grip snapping back while well leaned over spits the rider off.
    if (before > 0.6 && use < 0.62 && Math.abs(this.lean) > 27 * DEG && this.v > 14) this.crash = 'high-side';
    else if (this.slide >= 1) this.crash = 'low-side';
  }

  private borders(dt: number) {
    this.scrape = 0;
    const side = sideAt(this.s);
    const inner = MEDIAN_HALF + 0.42;
    const outer = side === 'open' ? 70 : RAIL - 0.45;
    const into = this.t < inner ? -Math.sin(this.psi) * this.v : this.t > outer ? Math.sin(this.psi) * this.v : null;
    if (into === null) return;
    if (into > 4.5 && this.v > 8) { this.crash = this.t < inner || side === 'wall' ? 'barrier' : 'guardrail'; return; }
    // Shallow contact: bounce off, lose speed, throw sparks.
    const sign = this.t < inner ? 1 : -1;
    this.t = this.t < inner ? inner : outer;
    this.psi = sign * Math.max(Math.abs(this.psi) * 0.4, 0.012);
    this.lean += sign * 0.05;
    this.v -= Math.min(this.v, (4 + into * 3) * dt + into * 0.35);
    this.scrape = 1;
  }
}
