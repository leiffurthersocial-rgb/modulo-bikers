import { clamp } from '../core/math';
import type { Controls } from '../bike/bike';

export type Action = 'pause' | 'camera' | 'gearbox' | 'units' | 'reset' | 'tuning' | 'confirm' | 'debug' | 'test' | 'test-done' | 'credits';
const KEYS: Record<string, Action> = { Escape: 'pause', KeyP: 'pause', KeyC: 'camera', KeyG: 'gearbox', KeyU: 'units', KeyR: 'reset', KeyT: 'tuning', Enter: 'confirm', F3: 'debug' };
const PAD: [number, Action][] = [[9, 'pause'], [3, 'camera'], [8, 'reset'], [0, 'confirm']];
const USED = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'F3']);

/** Ctrl is never used: Ctrl+W would close the tab. */
export class Input {
  look = 0;
  private down = new Set<string>();
  private pressed = new Set<number>();
  private shift = 0;
  constructor(private act: (a: Action) => void) {
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return;
      if (USED.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.down.add(e.code);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.shift = 1;
      if (e.code === 'KeyX') this.shift = -1;
      const a = KEYS[e.code];
      if (a) act(a);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }
  private any(...codes: string[]) { return codes.some((c) => this.down.has(c)); }

  read(): Controls {
    const c: Controls = {
      throttle: +this.any('KeyW', 'ArrowUp'), brake: +this.any('KeyS', 'ArrowDown'), rear: +this.any('Space'),
      steer: +this.any('KeyD', 'ArrowRight') - +this.any('KeyA', 'ArrowLeft'), pull: this.any('KeyF'), shift: this.shift,
    };
    this.look = +this.any('KeyE') - +this.any('KeyQ');
    this.shift = 0;
    const pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
    if (pad) {
      const dead = (x: number, d: number) => (Math.abs(x) < d ? 0 : ((Math.abs(x) - d) / (1 - d)) * Math.sign(x));
      const x = dead(pad.axes[0], 0.08);
      c.throttle = Math.max(c.throttle, pad.buttons[7].value);
      c.brake = Math.max(c.brake, pad.buttons[6].value);
      c.rear = Math.max(c.rear, pad.buttons[1].value);
      c.steer = clamp(c.steer + Math.sign(x) * Math.abs(x) ** 1.4, -1, 1);
      c.pull ||= pad.buttons[2].pressed;
      this.look = clamp(this.look + dead(pad.axes[2], 0.15), -1, 1);
      const edge = (i: number) => { const on = pad.buttons[i].pressed, was = this.pressed.has(i); if (on) this.pressed.add(i); else this.pressed.delete(i); return on && !was; };
      if (edge(5)) c.shift = 1;
      if (edge(4)) c.shift = -1;
      for (const [i, a] of PAD) if (edge(i)) this.act(a);
    }
    return c;
  }
  rumble(strong: number, weak: number, ms: number) {
    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) }).catch(() => {});
  }
}
