import { clamp, noise } from '../core/math';

const STEP = 4;
export interface Frame { x: number; y: number; z: number; h: number; k: number; slope: number }

/**
 * The endless centre line. `s` is distance along it, `t` metres to the right of it.
 * Heading 0 faces -Z; positive heading and curvature `k` turn right.
 */
export class Road {
  private px = [0];
  private pz = [0];

  heading(s: number) {
    const start = clamp((s - 150) / 600, 0, 1); // begins straight
    return start * (0.75 * noise(s / 1500, 1) + 0.16 * noise(s / 520, 2));
  }
  height(s: number) { return 13 * noise(s / 1300, 3) + 2.6 * noise(s / 420, 4); }

  private extend(n: number) {
    while (this.px.length <= n) {
      const i = this.px.length - 1;
      const h = this.heading((i + 0.5) * STEP);
      this.px.push(this.px[i] + Math.sin(h) * STEP);
      this.pz.push(this.pz[i] - Math.cos(h) * STEP);
    }
  }
  at(s: number, out: Frame = {} as Frame): Frame {
    const h = this.heading(s);
    if (s <= 0) { out.x = 0; out.z = -s; } else {
      const i = Math.floor(s / STEP);
      this.extend(i + 1);
      const f = s / STEP - i;
      out.x = this.px[i] + (this.px[i + 1] - this.px[i]) * f;
      out.z = this.pz[i] + (this.pz[i + 1] - this.pz[i]) * f;
    }
    out.y = this.height(s);
    out.h = h;
    out.k = (this.heading(s + 2) - this.heading(s - 2)) / 4;
    out.slope = (this.height(s + 2) - this.height(s - 2)) / 4;
    return out;
  }
  /** World position to road coordinates, starting from a nearby guess. */
  project(x: number, z: number, guess: number) {
    let s = guess;
    let t = 0;
    for (let i = 0; i < 4; i++) {
      const f = this.at(s, scratch);
      const dx = x - f.x, dz = z - f.z;
      t = dx * Math.cos(f.h) + dz * Math.sin(f.h);
      s += (dx * Math.sin(f.h) - dz * Math.cos(f.h)) / Math.max(0.3, 1 - f.k * t);
    }
    return { s, t };
  }
}
const scratch = {} as Frame;
