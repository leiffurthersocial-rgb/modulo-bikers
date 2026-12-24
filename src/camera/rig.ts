import * as THREE from 'three/webgpu';
import { clamp, damp, lerp, noise, smoothstep } from '../core/math';
import { groundY } from '../world/layout';
import type { Bike } from '../bike/bike';
import type { Road } from '../world/road';
import { tuning } from '../tuning';

export type View = 'rider' | 'chase' | 'cinematic';
export const VIEWS: View[] = ['rider', 'chase', 'cinematic'];

export class CameraRig {
  view: View = 'rider';
  /** -1 left, 1 right. */ look = 0;
  /** Wide-angle bend applied afterwards; the lens is widened to make up for what it crops. */ bend = 0;
  /** Kicked by impacts and close passes. */ jolt = 0;
  /** Set to the lens strength when the film look is on. */ wide = 0;
  private lookNow = 0;
  private surge = 0;
  private lag = 0;
  private tilt = 0;
  private spot = { s: -1e9, t: 0, y: 0 };
  private rot = new THREE.Euler(0, 0, 0, 'YXZ');
  constructor(readonly camera: THREE.PerspectiveCamera, private road: Road) {}

  update(dt: number, bike: Bike, origin: THREE.Vector3, time: number, mount: THREE.Object3D) {
    const cam = this.camera;
    const fast = smoothstep(10, 85, bike.v);
    this.lookNow = damp(this.lookNow, this.look, 9, dt);
    this.surge = damp(this.surge, clamp(bike.accel, -13, 9), 5, dt);
    this.tilt = damp(this.tilt, bike.show, 9, dt); // the head follows the bike a moment later
    this.jolt = damp(this.jolt, 0, 4, dt);
    const shake = tuning.shake;
    const f = this.road.at(bike.s);
    let fov = tuning.fov + tuning.fovSpeed * fast;

    if (this.view === 'rider') {
      // The rider moves with the bike, but the head stays more level: only part of the lean and wheelie reaches the horizon.
      const p = new THREE.Vector3(this.lookNow * 0.05, 1.385 - fast * 0.04, 0.06 - this.surge * 0.004);
      p.x += noise(time * 1.7, 11) * 0.012 * fast * shake;
      p.y += noise(time * 2.3, 12) * 0.011 * fast * shake;
      cam.position.copy(mount.localToWorld(p));
      const buzz = (bike.rpm / 14000) ** 2 * 0.0011 * shake;
      const gust = fast * fast * 0.006 * shake + this.jolt * 0.03 + bike.offroad * bike.v * 0.0006 + bike.slide * 0.01;
      this.rot.set(
        Math.atan(f.slope) - 0.235 + bike.pitch * 0.7 + this.surge * 0.0028 + noise(time * 47, 13) * buzz + noise(time * 5.1, 14) * gust,
        -(f.h + bike.psi) - this.lookNow * 1.25 + noise(time * 4.3, 15) * gust,
        -this.tilt * tuning.cameraLean + noise(time * 41, 16) * buzz + noise(time * 3.7, 17) * gust * 1.4,
      );
      cam.quaternion.setFromEuler(this.rot);
    } else if (this.view === 'chase') {
      this.lag = damp(this.lag, bike.psi, 4, dt);
      const back = 4.3 + fast * 1.1 - this.surge * 0.05;
      const p = this.point(bike.s - back, bike.t - Math.sin(this.lag) * back, 1.75 + noise(time * 3, 18) * 0.03 * fast, origin);
      const q = this.point(bike.s + 7, bike.t + this.lookNow * 8, 0.95, origin);
      cam.position.copy(p);
      cam.up.set(0, 1, 0);
      cam.lookAt(q);
      cam.rotateZ(-this.tilt * 0.16 + noise(time * 5, 19) * (0.006 * fast + this.jolt * 0.03) * shake);
      fov = 58 + 16 * fast;
    } else {
      // Trackside: waits ahead, pans as the bike goes by, then jumps on.
      if (bike.s > this.spot.s + 45 || bike.s < this.spot.s - 320) {
        const side = noise(bike.s * 0.731, 20) > 0 ? 1 : -1;
        const t = side > 0 ? 19 + noise(bike.s * 0.37, 21) * 1.2 : 1.5;
        this.spot = { s: bike.s + Math.max(60, bike.v * 2.4), t, y: 0.5 + Math.abs(noise(bike.s * 0.53, 22)) * 2.6 };
      }
      cam.position.copy(this.point(this.spot.s, this.spot.t, this.spot.y + Math.max(0, groundY(this.spot.t)), origin));
      const q = this.point(bike.s, bike.t, 0.95, origin);
      cam.up.set(0, 1, 0);
      cam.lookAt(q);
      fov = clamp(560 / Math.max(6, cam.position.distanceTo(q)), 9, 62);
    }
    this.bend = damp(this.bend, this.wide * (this.view === 'rider' ? 0.34 : this.view === 'chase' ? 0.12 : 0.04), 8, dt);
    fov = Math.atan(Math.tan((fov * Math.PI) / 360) * (1 + this.bend)) * (360 / Math.PI);
    if (Math.abs(cam.fov - fov) > 0.02) { cam.fov = this.view === 'cinematic' ? fov : lerp(cam.fov, fov, 1 - Math.exp(-6 * dt)); cam.updateProjectionMatrix(); }
  }

  private point(s: number, t: number, y: number, origin: THREE.Vector3) {
    const f = this.road.at(s);
    return new THREE.Vector3(f.x + Math.cos(f.h) * t - origin.x, f.y + y - origin.y, f.z + Math.sin(f.h) * t - origin.z);
  }
}
