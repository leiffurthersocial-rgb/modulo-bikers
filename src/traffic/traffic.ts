import { approach, clamp, hash } from '../core/math';
import { LANES, laneCentre } from '../world/layout';
import { tuning } from '../tuning';

export interface Kind { name: string; length: number; width: number; height: number; speed: number; weight: number }
export const KINDS: Kind[] = [
  { name: 'sedan', length: 4.7, width: 1.84, height: 1.45, speed: 1, weight: 0.36 },
  { name: 'suv', length: 4.8, width: 1.95, height: 1.75, speed: 0.98, weight: 0.32 },
  { name: 'van', length: 5.9, width: 2.05, height: 2.5, speed: 0.93, weight: 0.12 },
  { name: 'truck', length: 15.5, width: 2.5, height: 3.9, speed: 0.84, weight: 0.13 },
  { name: 'motorbike', length: 2.1, width: 0.8, height: 1.5, speed: 1.15, weight: 0.07 },
];

export class Vehicle {
  s = 0; t = 0; v = 0; lane = 0;
  kind = KINDS[0]; colour = 0;
  want = 30; accel = 0;
  /** -1 left, 1 right, 0 off. */ signal = 0;
  signalTime = 0; moving = false; think = 0; braking = false;
  hit = 0; spin = 0;
  /** Seconds left of flinching away from a close pass, and to which side. */ startled = 0; shy = 0;
  readonly id: number;
  constructor(id: number) { this.id = id; }
}
interface Rider { s: number; t: number; v: number }

const AHEAD = 900, BEHIND = 220;
/** Miles per hour by lane, fastest on the left. */
const LANE_SPEED = [76, 69, 63, 57];

export class Traffic {
  ours: Vehicle[] = [];
  oncoming: Vehicle[] = [];
  private roll = 1;
  /** The same number gives the same traffic again. */
  reseed(n: number) { this.roll = n; }
  private rnd() { return hash(this.roll++, 77); }

  private spawn(v: Vehicle, s: number, avoid: Vehicle[]) {
    let pick = this.rnd(), k = 0;
    while (k < KINDS.length - 1 && pick > KINDS[k].weight) pick -= KINDS[k++].weight;
    v.kind = KINDS[k];
    v.colour = Math.floor(this.rnd() * 1000);
    v.lane = v.kind.name === 'truck' ? 2 + Math.floor(this.rnd() * 2) : Math.floor(this.rnd() * LANES);
    v.t = laneCentre(v.lane);
    v.want = LANE_SPEED[v.lane] * 0.447 * v.kind.speed * (0.92 + this.rnd() * 0.18);
    v.v = v.want;
    v.signal = v.accel = v.hit = v.spin = v.startled = 0;
    v.moving = false;
    v.think = this.rnd() * 6;
    v.s = s;
    // Shuffle along until there is room.
    for (let i = 0; i < 12; i++) {
      const clash = avoid.find((o) => o !== v && o.lane === v.lane && Math.abs(o.s - v.s) < (o.kind.length + v.kind.length) / 2 + 9);
      if (!clash) break;
      v.s += 28;
    }
  }

  populate(s: number) {
    const n = Math.round(58 * tuning.traffic);
    this.ours = Array.from({ length: n }, (_, i) => new Vehicle(i));
    this.oncoming = Array.from({ length: Math.round(30 * Math.min(1.5, tuning.traffic)) }, (_, i) => new Vehicle(1000 + i));
    for (const v of this.ours) this.spawn(v, s + 70 + this.rnd() * (AHEAD - 70), this.ours);
    for (const v of this.oncoming) this.spawn(v, s - 100 + this.rnd() * (AHEAD + 100), this.oncoming);
  }

  update(dt: number, rider: Rider) {
    this.ours.sort((a, b) => a.s - b.s);
    for (const v of this.ours) this.drive(v, dt, rider);
    for (const v of this.ours) {
      if (v.s < rider.s - BEHIND) this.spawn(v, rider.s + AHEAD * (0.8 + this.rnd() * 0.2), this.ours);
      else if (v.s > rider.s + AHEAD + 260) this.spawn(v, rider.s - BEHIND * 0.9, this.ours);
    }
    for (const v of this.oncoming) {
      v.s -= v.v * dt;
      if (v.s < rider.s - BEHIND) this.spawn(v, rider.s + AHEAD * (0.95 + this.rnd() * 0.15), this.oncoming);
    }
  }

  private gapAhead(v: Vehicle, lane: number, rider: Rider) {
    let gap = 1e3, speed = v.want;
    const y = laneCentre(lane);
    for (const o of this.ours) {
      if (o === v || Math.abs(o.t - y) > (o.kind.width + v.kind.width) / 2 + 0.2) continue;
      const d = o.s - v.s - (o.kind.length + v.kind.length) / 2;
      if (o.s > v.s && d < gap) { gap = d; speed = o.v; }
    }
    if (rider.s > v.s && Math.abs(rider.t - y) < v.kind.width / 2 + 0.5) {
      const d = rider.s - v.s - v.kind.length / 2 - 1;
      if (d < gap) { gap = d; speed = rider.v; }
    }
    return { gap: Math.max(gap, 0.5), speed };
  }
  private clear(v: Vehicle, lane: number, rider: Rider) {
    const y = laneCentre(lane);
    for (const o of this.ours) {
      if (o === v || (o.lane !== lane && Math.abs(o.t - y) > 2.6)) continue; // also someone on their way into it
      const d = Math.abs(o.s - v.s) - (o.kind.length + v.kind.length) / 2;
      if (d < 9 + Math.max(0, (o.s < v.s ? o.v - v.v : v.v - o.v) * 2.5)) return false;
    }
    // They check their mirrors, but judge a very fast bike badly.
    if (Math.abs(rider.t - y) < 2.6) {
      const d = v.s - rider.s;
      if (Math.abs(d) < 10 || (d > 0 && d < Math.min(60, (rider.v - v.v) * 1.6))) return false;
    }
    return true;
  }

  /** Would moving on into the new lane squeeze the bike? */
  private squeezes(v: Vehicle, rider: Rider) {
    const side = Math.sign(laneCentre(v.lane) - v.t), room = (rider.t - v.t) * side - v.kind.width / 2;
    if (room < 0.2 || room > 3.4) return false;
    const d = v.s - rider.s, reach = v.kind.length / 2 + 2.5;
    return d > -reach && d < reach + Math.max(0, rider.v - v.v) * 1.1;
  }
  /** The bike shot past a hand's width away. */
  startle(v: Vehicle, from: number) { v.startled = 1.6; v.shy = Math.sign(v.t - from) || 1; }

  private drive(v: Vehicle, dt: number, rider: Rider) {
    if (v.hit > 0) { // struck by the bike: hazards on, brake, swerve
      v.hit += dt;
      v.v = Math.max(0, v.v - 6.5 * dt);
      v.t += v.spin * v.v * 0.05 * dt;
      v.spin *= Math.exp(-0.7 * dt);
      v.braking = true;
      return;
    }
    const want = v.want * tuning.trafficSpeed;
    const { gap, speed } = this.gapAhead(v, v.lane, rider);
    // Intelligent Driver Model: smooth following with a 1.2 s headway.
    const safe = 3 + v.v * 1.2 + (v.v * (v.v - speed)) / (2 * Math.sqrt(1.6 * 2.6));
    const a = 1.6 * (1 - (v.v / want) ** 4 - (Math.max(0, safe) / gap) ** 2);
    v.accel = approach(v.accel, clamp(a, -8, 1.6), 14 * dt);
    v.v = Math.max(0, v.v + v.accel * dt);
    v.braking = v.accel < -0.9;
    v.s += v.v * dt;

    v.think -= dt;
    if (v.signal === 0 && v.think <= 0) {
      v.think = 2 + this.rnd() * 5;
      const stuck = gap < 45 && speed < want - 1.5;
      if ((stuck || this.rnd() < 0.09) && v.kind.name !== 'motorbike') {
        const options = [-1, 1].filter((d) => {
          const l = v.lane + d;
          return l >= (v.kind.name === 'truck' ? 1 : 0) && l < LANES && this.clear(v, l, rider) && this.gapAhead(v, l, rider).gap > gap;
        });
        if (options.length) { v.signal = options[Math.floor(this.rnd() * options.length)]; v.signalTime = 0; }
      }
    }
    if (v.signal !== 0) {
      v.signalTime += dt;
      if (!v.moving && v.signalTime > 1.4) {
        if (this.clear(v, v.lane + v.signal, rider)) { v.lane += v.signal; v.moving = true; } else { v.signal = 0; v.think = 3; }
      }
      if (v.moving && Math.abs(v.t - laneCentre(v.lane)) < 0.05) { v.signal = 0; v.moving = false; }
    }
    v.startled = Math.max(0, v.startled - dt);
    if (v.startled > 1.1) v.braking = true; // a dab on the brakes
    const aim = laneCentre(v.lane) + (v.startled > 0 ? v.shy * 0.4 : 0);
    if (v.moving && this.squeezes(v, rider)) {
      // Swerves back if it has only just set off, otherwise holds its line until the bike is past.
      if (Math.abs(v.t - laneCentre(v.lane)) > 2.1) { v.lane -= v.signal; v.signal = 0; v.moving = false; v.think = 3; }
      return;
    }
    v.t = approach(v.t, aim, clamp(Math.abs(aim - v.t) * (v.startled > 0 ? 3 : 1.3), 0.1, 1.5) * dt);
  }

  /** The vehicle the bike is touching, if any. */
  collide(rider: Rider, lean: number) {
    const half = 0.33 + Math.abs(Math.sin(lean)) * 0.16;
    for (const v of this.ours) {
      if (Math.abs(v.s - rider.s) < v.kind.length / 2 + 0.95 && Math.abs(v.t - rider.t) < v.kind.width / 2 + half) return v;
    }
    return null;
  }
}
