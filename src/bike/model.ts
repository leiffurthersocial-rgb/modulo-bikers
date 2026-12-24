import * as THREE from 'three/webgpu';
import { clamp, DEG } from '../core/math';
import { ball, box, clay, finish, finishOf, loft, merge, rod } from '../world/clay';
import { REDLINE, type Bike } from './bike';

const BODY = 0x1f4fae, BLACK = 0x17181a, METAL = 0x9b9ea2, GOLD = 0xb98a2e, GLOVE = 0xc9c9c4, LEATHER = 0x1b1c1f;

finish([BODY], 0.35, 0.2, 1); finish([BLACK], 0.42); finish([METAL], 0.32, 0.9); finish([GOLD], 0.26, 0.95); finish([LEATHER], 0.55); finish([GLOVE], 0.62);

export interface DashInfo { mph: boolean }

/** Origin is on the ground between the wheels. Forward is -Z. */
export class BikeModel {
  /** Tilts with lean. */ root = new THREE.Group();
  private chassis = new THREE.Group();
  private bars = new THREE.Group();
  private wheels: THREE.Mesh[] = [];
  private helmet: THREE.Mesh;
  private brakeLight: THREE.Mesh;
  private fingers: THREE.Mesh;
  private hand: THREE.Group;
  private torso: THREE.Mesh;
  private canvas = document.createElement('canvas');
  private texture: THREE.CanvasTexture;
  private drawn = '';

  constructor() {
    const mesh = (parts: THREE.BufferGeometry[], parent: THREE.Object3D = this.chassis) => {
      const m = new THREE.Mesh(merge(parts), clay);
      m.castShadow = m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    this.root.rotation.order = 'YXZ';
    this.root.add(this.chassis);
    // Bodywork
    mesh([
      loft([[-0.98, 0.07, 0.72, 0.86], [-0.86, 0.17, 0.62, 0.98], [-0.62, 0.25, 0.5, 1.02], [-0.42, 0.25, 0.36, 0.93], [-0.1, 0.22, 0.3, 0.8], [0.28, 0.17, 0.3, 0.7]], BODY, 0.82),
      loft([[-0.36, 0.12, 0.78, 0.94], [-0.24, 0.17, 0.74, 1.02], [-0.02, 0.18, 0.7, 1.03], [0.18, 0.12, 0.7, 0.92], [0.28, 0.1, 0.7, 0.82]], BODY, 0.62, 0.35),
      loft([[0.24, 0.13, 0.72, 0.81], [0.5, 0.14, 0.76, 0.85], [0.62, 0.12, 0.82, 0.98], [0.98, 0.05, 0.94, 1.03]], BLACK, 0.8),
      box(0.16, 0.012, 0.26, -0.3, 0.84, -0.74, BODY, 0.1, 0, 0.3), box(0.16, 0.012, 0.26, 0.3, 0.84, -0.74, BODY, 0.1, 0, -0.3),
      rod([-0.09, 0.33, 0.68], [-0.08, 0.45, 0.1], 0.03, 0.04, METAL), rod([0.09, 0.33, 0.68], [0.08, 0.45, 0.1], 0.03, 0.04, METAL),
      rod([0.16, 0.42, 0.25], [0.2, 0.52, 0.7], 0.05, 0.055, METAL, 14),
    ]);
    for (const [z, w] of [[-0.72, 0.12], [0.7, 0.19]]) {
      const tyre = new THREE.TorusGeometry(0.255, 0.065, 10, 28).rotateY(Math.PI / 2).scale(w / 0.13, 1, 1);
      const rim = rod([-0.02, 0, 0], [0.02, 0, 0], 0.08, 0.08, METAL, 12);
      const parts = [ball(0, 0, 0, 0, BLACK), rim];
      parts[0] = merge([paintTyre(tyre)]);
      for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; parts.push(rod([0, 0, 0], [0, Math.cos(a) * 0.22, Math.sin(a) * 0.22], 0.022, 0.016, METAL, 6)); }
      const m = mesh(parts);
      m.position.set(0, 0.32, z);
      this.wheels.push(m);
    }
    // Steering assembly, turning about the headstock.
    this.bars.position.set(0, 0.98, -0.42);
    this.chassis.add(this.bars);
    const forks = [-1, 1].flatMap((d) => [
      rod([d * 0.105, 0.035, 0.02], [d * 0.105, -0.66, -0.3], 0.028, 0.024, GOLD, 12),
      rod([d * 0.105, 0.028, 0.02], [d * 0.105, 0.052, 0.03], 0.03, 0.03, GOLD, 6),
      rod([d * 0.1, 0.0, 0.03], [d * 0.21, -0.01, 0.06], 0.018, 0.017, BLACK), // clip-on
      rod([d * 0.21, -0.01, 0.06], [d * 0.36, -0.045, 0.14], 0.019, 0.019, BLACK, 12), // grip
      rod([d * 0.2, 0.012, 0.01], [d * 0.35, -0.02, 0.075], 0.007, 0.006, METAL, 6), // lever
      box(0.05, 0.045, 0.05, d * 0.19, 0.008, 0.045, BLACK, 0, d * -0.4),
      box(0.018, 0.012, 0.018, d * 0.185, 0.036, 0.05, 0xa3202a),
    ]);
    mesh([
      ...forks,
      box(0.25, 0.022, 0.09, 0, 0.018, 0.035, BLACK), box(0.09, 0.022, 0.13, 0, 0.018, 0.07, BLACK),
      rod([0, 0.028, 0.095], [0, 0.046, 0.1], 0.024, 0.024, METAL, 6), rod([0, 0.028, 0.0], [0, 0.05, 0.0], 0.019, 0.019, METAL, 12),
      rod([0.155, 0.02, -0.035], [0.155, 0.075, -0.045], 0.03, 0.032, 0x4d3a22, 14), rod([0.155, 0.075, -0.045], [0.155, 0.092, -0.048], 0.035, 0.035, BLACK, 14),
    ], this.bars);
    // Dash with a live screen
    const dash = new THREE.Group();
    dash.position.set(0, 1.03, -0.58);
    dash.rotation.x = -0.62;
    this.chassis.add(dash);
    mesh([box(0.215, 0.135, 0.03, 0, 0, -0.018, BLACK)], dash);
    this.canvas.width = 512; this.canvas.height = 300;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.195, 0.114), new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false }));
    screen.position.z = 0.001;
    dash.add(screen);
    this.windscreen();
    // Rider: hands and forearms stay visible in first person.
    const arm = (d: number) => [
      ball(0.05, d * 0.29, -0.012, 0.115, GLOVE, 1.15, 0.8, 1), rod([d * 0.3, -0.01, 0.14], [d * 0.33, 0.0, 0.25], 0.043, 0.052, GLOVE),
      rod([d * 0.325, -0.003, 0.22], [d * 0.36, 0.0, 0.5], 0.045, 0.062, LEATHER, 12),
    ];
    mesh(arm(-1), this.bars);
    this.hand = new THREE.Group();
    this.bars.add(this.hand);
    mesh(arm(1), this.hand);
    this.fingers = mesh([0, 1, 2, 3].map((i) => rod([0.245 + i * 0.024, 0.012, 0.09], [0.25 + i * 0.024, 0.006, 0.035], 0.013, 0.011, GLOVE, 7)), this.bars);
    mesh([0, 1, 2, 3].map((i) => rod([-0.245 - i * 0.024, 0.02, 0.1], [-0.25 - i * 0.024, -0.02, 0.05], 0.013, 0.011, GLOVE, 7)), this.bars);
    mesh([-1, 1].flatMap((d) => [
      rod([d * 0.12, 0.88, 0.42], [d * 0.24, 0.74, -0.06], 0.095, 0.07, LEATHER), ball(0.075, d * 0.24, 0.74, -0.06, LEATHER),
      rod([d * 0.24, 0.74, -0.06], [d * 0.19, 0.42, 0.34], 0.068, 0.05, LEATHER), box(0.09, 0.09, 0.27, d * 0.2, 0.36, 0.28, BLACK),
    ]));
    this.torso = mesh([
      rod([0, 0.95, 0.45], [0, 1.3, 0.05], 0.17, 0.2, LEATHER, 14), ball(0.19, 0, 0.94, 0.45, LEATHER),
      ...[-1, 1].flatMap((d) => [ball(0.085, d * 0.2, 1.3, 0.04, LEATHER), rod([d * 0.21, 1.3, 0.04], [d * 0.36, 0.98, 0.08], 0.07, 0.06, LEATHER)]),
    ]);
    this.helmet = mesh([ball(0.15, 0, 1.46, -0.1, GLOVE, 0.92, 1, 1.12, 18), ball(0.13, 0, 1.455, -0.135, BLACK, 0.98, 0.62, 1.12, 18)]);
    this.brakeLight = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.03, 0.02), new THREE.MeshBasicMaterial({ color: 0xff2a16 }));
    this.brakeLight.position.set(0, 0.98, 0.99);
    this.chassis.add(this.brakeLight);
  }

  private windscreen() {
    const p: number[] = [], idx: number[] = [], U = 16, V = 8;
    for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) {
      const a = (i / U - 0.5) * Math.PI, v = j / V, half = 0.22 * Math.sqrt(1 - (v * 0.94) ** 2.4) + 0.012;
      p.push(Math.sin(a) * half, 1.0 + v * 0.17, -0.7 - Math.cos(a) * 0.14 * (1 - v * 0.35) + v * 0.13);
    }
    for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) { const a = j * (U + 1) + i; idx.push(a, a + 1, a + U + 1, a + 1, a + U + 2, a + U + 1); }
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.chassis.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0x11151a, roughness: 0.15, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false })));
  }

  /** The head and body would block a first-person camera. */
  setFirstPerson(on: boolean) { this.helmet.visible = this.torso.visible = !on; }

  update(bike: Bike, dt: number, info: DashInfo) {
    this.wheels[0].rotation.x -= (bike.v / 0.32) * dt * (bike.pitch > 0.05 ? 0.7 : 1);
    this.wheels[1].rotation.x -= (bike.v / 0.32) * dt * (bike.pitch < -0.05 ? 0.3 : 1);
    // The bars flick the wrong way first, as countersteering does.
    this.bars.rotation.y = clamp(bike.showRate * 0.035 - bike.show * 0.05 * (1 - clamp(bike.v / 40, 0, 0.8)), -0.2, 0.2);
    this.hand.rotation.x = bike.throttle * 0.22;
    this.fingers.rotation.x = -bike.brake * 0.05;
    this.fingers.position.set(0, bike.brake * 0.004, bike.brake * 0.018);
    this.brakeLight.visible = bike.brake > 0.05;
    // Pivot about whichever wheel is still on the ground.
    const pivot = bike.pitch > 0 ? 0.7 : -0.72;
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
function paintTyre(g: THREE.BufferGeometry) {
  const n = g.attributes.position.count, a = new Float32Array(n * 3).fill(0.012);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  finishOf(g, [0.82, 0, 0]);
  g.deleteAttribute('uv');
  return g.toNonIndexed();
}
