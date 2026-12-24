import { clamp } from '../core/math';
import { LANES, laneCentre } from '../world/layout';
import type { Traffic } from '../traffic/traffic';
import type { Bike, Controls } from './bike';

/** Rides for the title screen and the automated tests. */
export class Autopilot {
  private lane = 1;
  private timer = 0;
  constructor(private cruise: number) {}
  /** Full speed between two lanes, never slowing for traffic: the busiest view a player can get. */
  flatOut(bike: Bike): Controls {
    const aim = clamp(((laneCentre(1) + laneCentre(2)) / 2 - bike.t) * 0.55 / Math.max(bike.v, 12), -0.09, 0.09);
    return { throttle: 1, brake: 0, rear: 0, steer: clamp((aim - bike.psi) * 9, -0.7, 0.7), pull: false, shift: 0 };
  }
  controls(dt: number, bike: Bike, traffic: Traffic): Controls {
    this.timer -= dt;
    const gap = (lane: number) => {
      let best = 260;
      for (const v of traffic.ours) {
        const d = v.s - bike.s;
        if (Math.abs(v.t - laneCentre(lane)) < 2.3 && d > (lane === this.lane ? 0 : -14) && d < best) best = d < 12 && lane !== this.lane ? 0 : d - v.kind.length / 2;
      }
      return best;
    };
    if (this.timer <= 0) {
      let best = this.lane, score = gap(this.lane) + 30;
      for (const l of [this.lane - 1, this.lane + 1]) if (l >= 0 && l < LANES && gap(l) > score) { best = l; score = gap(l); }
      if (best !== this.lane) { this.lane = best; this.timer = 1.6; }
    }
    const ahead = Math.min(gap(this.lane), Math.abs(bike.t - laneCentre(this.lane)) > 1.2 ? gap(clamp(Math.floor((bike.t - 2.4) / 3.66), 0, 3)) : 999);
    // Settle in behind whatever is closest in the way, at its speed, about 12 m back.
    let lead = 24;
    for (const v of traffic.ours) {
      const d = v.s - bike.s - v.kind.length / 2;
      if (d > -4 && d <= ahead + 0.5 && Math.min(Math.abs(v.t - bike.t), Math.abs(v.t - laneCentre(this.lane))) < 2.3) lead = Math.min(lead, v.v);
    }
    const wanted = clamp(lead + (ahead - 14) * 0.5, 0, this.cruise);
    const error = laneCentre(this.lane) - bike.t;
    const aim = clamp((error * 0.55) / Math.max(bike.v, 12), -0.09, 0.09);
    return {
      throttle: clamp((wanted - bike.v) * 0.3 + 0.12, 0, 1), brake: clamp((bike.v - wanted - 1.5) * 0.13, 0, 0.75), rear: 0,
      steer: clamp((aim - bike.psi) * 9 * Math.min(1, bike.v / 30), -0.7, 0.7), pull: false, shift: 0,
    };
  }
}
