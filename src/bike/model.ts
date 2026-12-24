import * as THREE from 'three/webgpu';
import { approach, clamp, damp, DEG, smoothstep } from '../core/math';
import type { Assets } from '../render/assets';
import { LAYER } from '../render/layers';
import { modelMaterial, pull } from '../render/model';
import { REDLINE, type Bike } from './bike';

export interface DashInfo { mph: boolean }
type Joint = { pivot: number[]; axis: number[] };

/** The Modulo RR and its rider, built by tools/models/bike.py. Origin is on the ground between the wheels. Forward is -Z. */
export class BikeModel {
  /** Tilts with lean. */ root = new THREE.Group();
  /** Also pitches with wheelies and stoppies. */ readonly chassis = new THREE.Group();
  private bars: THREE.Group; private brake: THREE.Group; private clutch: THREE.Group;
  private hand: THREE.Group;
  private wheels: THREE.Group[];
  private axes = new Map<THREE.Object3D, THREE.Vector3>();
  private rider: THREE.Mesh; private lowRider: THREE.Mesh;
  private solid: THREE.Material;
  private tail = new THREE.MeshStandardMaterial({ color: 0x7a0a08, roughness: 0.25, emissive: 0xff1a0c });
  private squeeze = { brake: pull(), clutch: pull(), throttle: pull(), still: pull() };
  private body = { lean: pull(), tuck: pull() };
  private outside = false;
  private disengage = 0;
  private canvas = document.createElement('canvas');
  private texture: THREE.CanvasTexture;
  private drawn = '';

  constructor({ bike, leather, glove }: Assets) {
    this.root.rotation.order = 'YXZ';
    this.root.add(this.chassis);
    this.solid = modelMaterial(leather);
    const pivots = new Map<string, THREE.Vector3>();
    /** A group that turns about the joint stored with the part. Parts inside keep their built position. */
    const joint = (name: string, parent: THREE.Object3D = this.chassis, inside?: string) => {
      const { pivot, axis } = bike.extras.get(name) as unknown as Joint, g = new THREE.Group();
      g.position.fromArray(pivot);
      pivots.set(name, g.position.clone());
      if (inside) g.position.sub(pivots.get(inside)!);
      if (axis) this.axes.set(g, new THREE.Vector3().fromArray(axis).normalize());
      parent.add(g);
      return g;
    };
    const place = (name: string, parent: THREE.Object3D = this.chassis, material = this.solid, about = name) => {
      const mesh = bike.parts.get(name)!, p = parent === this.chassis ? undefined : pivots.get(about);
      if (p) mesh.position.sub(p);
      mesh.material = material;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.layers.set(LAYER.near);
      parent.add(mesh);
      return mesh;
    };
    place('body');
    this.bars = joint('bars'); place('bars', this.bars);
    this.brake = joint('brake', this.bars, 'bars'); place('brake', this.brake);
    this.clutch = joint('clutch', this.bars, 'bars'); place('clutch', this.clutch);
    this.wheels = [joint('wheelF', this.bars, 'bars'), joint('wheelR')];
    place('wheelF', this.wheels[0]); place('wheelR', this.wheels[1]);
    this.hand = joint('gloveR', this.bars, 'bars');
    place('gloveR', this.hand, modelMaterial(leather, { pull: this.squeeze.brake, skin: glove }));
    place('gloveL', this.bars, modelMaterial(leather, { pull: this.squeeze.clutch, skin: glove }), 'bars');
    const sway = (name: string) => { const m = bike.parts.get(name)!; return { ...this.body, from: { scale: m.scale.clone(), position: m.position.clone() } }; };
    place('armR', this.bars, modelMaterial(leather, { pull: this.squeeze.throttle, sway: sway('armR') }), 'bars');
    place('armL', this.bars, modelMaterial(leather, { pull: this.squeeze.still, sway: sway('armL') }), 'bars');
    this.rider = place('rider', this.chassis, modelMaterial(leather, { sway: sway('rider') }));
    place('lowbike').layers.set(LAYER.far);
    this.lowRider = place('lowrider');
    this.lowRider.layers.set(LAYER.far);
    place('taillamp', this.chassis, this.tail).castShadow = false;
    place('headlamp', this.chassis, new THREE.MeshStandardMaterial({ color: 0xdfe6ee, roughness: 0.15, emissive: 0xdfe9ff, emissiveIntensity: 5 })).castShadow = false;
    const glass = place('glass', this.chassis, new THREE.MeshPhysicalMaterial({ color: 0x07090b, roughness: 0.06, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
    glass.castShadow = false; glass.renderOrder = 5;
    // The dash is glass over a live screen, so it glows and still catches the sky.
    this.canvas.width = 768; this.canvas.height = 450;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    const { at, normal, size } = (bike.extras.get('body') as { dash: { at: number[]; normal: number[]; size: number[] } }).dash;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(size[0], size[1]), new THREE.MeshPhysicalMaterial({ color: 0x030405, roughness: 0.16, emissive: 0xffffff, emissiveMap: this.texture, emissiveIntensity: 1.1 }));
    screen.position.fromArray(at);
    screen.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3().fromArray(normal));
    screen.receiveShadow = true; screen.layers.set(LAYER.near);
    this.chassis.add(screen);
  }

  /** The head and body would block a first-person camera, but their shadow stays. */
  setFirstPerson(on: boolean) {
    this.rider.visible = this.outside = !on;
    for (const w of this.wheels) w.visible = !on; // out of sight below the fairing
    if (on) this.lowRider.layers.enable(LAYER.hidden); else this.lowRider.layers.disable(LAYER.hidden);
  }

  private turn(o: THREE.Object3D, angle: number) { o.quaternion.setFromAxisAngle(this.axes.get(o)!, angle); }

  update(bike: Bike, dt: number, info: DashInfo) {
    this.wheels[0].rotation.x -= (bike.v / 0.305) * dt * (bike.pitch > 0.05 ? 0.7 : 1);
    this.wheels[1].rotation.x -= (bike.v / 0.32) * dt * (bike.pitch < -0.05 ? 0.3 : 1);
    // The bars flick the wrong way first, as countersteering does.
    this.turn(this.bars, clamp(bike.showRate * 0.035 - bike.show * 0.05 * (1 - clamp(bike.v / 40, 0, 0.8)), -0.2, 0.2));
    const grip = damp(this.squeeze.brake.value, bike.brake, 18, dt);
    this.disengage = approach(this.disengage, bike.v < 1.5 && bike.throttle < 0.1 ? 1 : 0, dt * 5);
    this.squeeze.brake.value = grip; this.squeeze.clutch.value = this.disengage; this.squeeze.throttle.value = bike.throttle;
    this.turn(this.hand, bike.throttle * 11 * DEG); // same angle as THROTTLE in bike.py
    this.turn(this.brake, grip * 0.2); this.turn(this.clutch, this.disengage * -0.2);
    const lean = this.outside ? clamp(bike.show * 1.5, -1, 1) : 0, tuck = this.outside ? smoothstep(38, 62, bike.v) * (1 - bike.brake) : 0;
    this.body.lean.value = damp(this.body.lean.value, lean, 5, dt); this.body.tuck.value = damp(this.body.tuck.value, tuck, 3, dt);
    this.tail.emissiveIntensity = bike.brake > 0.05 ? 14 : 1.6;
    // Pivot about whichever wheel is still on the ground.
    const pivot = bike.pitch > 0 ? 0.7 : -0.735;
    this.chassis.position.set(0, 0.32 - 0.32 * Math.cos(bike.pitch) + Math.sin(bike.pitch) * pivot, pivot - pivot * Math.cos(bike.pitch) + Math.sin(bike.pitch) * -0.32);
    this.chassis.rotation.x = bike.pitch;
    this.dash(bike, info);
  }

  private dash(bike: Bike, { mph }: DashInfo) {
    const speed = Math.round(bike.v * (mph ? 2.23694 : 3.6));
    const rpm = Math.round((bike.rpm / REDLINE) * 60) / 60;
    const now = new Date();
    const clock = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
    const lean = Math.round(Math.abs(bike.show) / DEG / 2) * 2;
    const key = [speed, rpm, bike.gear, clock, lean, mph, bike.auto].join();
    if (key === this.drawn) return;
    this.drawn = key;
    const g = this.canvas.getContext('2d')!;
    g.setTransform(1.5, 0, 0, 1.5, 0, 0);
    g.fillStyle = '#07090c'; g.fillRect(0, 0, 512, 300);
    g.textBaseline = 'alphabetic';
    for (let i = 0; i < 46; i++) { // rising rev curve
      const x = i / 46, on = x < rpm, h = 16 + 44 * x * x;
      g.fillStyle = x > 0.88 ? (on ? '#ff3b2f' : '#4a1512') : on ? '#4fc3f0' : '#18262e';
      g.fillRect(24 + i * 10.2, 84 - h, 7.6, h);
    }
    g.fillStyle = '#f3f6f8'; g.textAlign = 'right';
    g.font = 'italic 800 134px Helvetica, Arial, sans-serif'; g.fillText(String(speed), 282, 222);
    g.textAlign = 'left'; g.font = '600 28px Helvetica, Arial, sans-serif'; g.fillStyle = '#93a3ad';
    g.fillText(mph ? 'mph' : 'km/h', 294, 220);
    g.fillStyle = rpm > 0.93 ? '#ff3b2f' : '#4fc3f0'; g.textAlign = 'center';
    g.font = 'italic 800 112px Helvetica, Arial, sans-serif'; g.fillText(String(bike.gear + 1), 440, 212);
    g.fillStyle = '#93a3ad'; g.font = '600 24px Helvetica, Arial, sans-serif';
    g.textAlign = 'left'; g.fillText(`ROAD  ${bike.auto ? 'AUTO' : 'MANUAL'}`, 26, 276);
    g.textAlign = 'center'; g.fillText(`${lean}°`, 300, 276);
    g.textAlign = 'right'; g.fillText(clock, 488, 276);
    this.texture.needsUpdate = true;
  }
}
