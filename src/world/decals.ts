import * as THREE from 'three/webgpu';
import { rng } from '../core/math';
import { LANE, LANES } from './layout';

/** Metres covered by one repeat of the damage map: one carriageway wide, 50 m long. */
export const DAMAGE = { width: LANE * LANES, length: 50 };

/** Hand-drawn road damage: red = tar repairs, green = open cracks, blue = oil and rubber stains. */
export function damageMap() {
  const W = 1024, H = 4096, sx = W / DAMAGE.width, sy = H / DAMAGE.length;
  const layer = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true })!; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = g.fillStyle = '#fff'; return g; };
  const [tar, crack, stain] = [layer(), layer(), layer()];
  const rnd = rng(77);
  /** A wandering line in metres, drawn three times so it wraps along the road. */
  const wander = (g: CanvasRenderingContext2D, x: number, y: number, dx: number, dy: number, n: number, rough: number, width: number, alpha: number) => {
    const pts: number[][] = [[x, y]];
    let a = 0;
    for (let i = 0; i < n; i++) { a = a * 0.7 + (rnd() - 0.5) * rough; x += dx + (dx === 0 ? a : 0); y += dy + (dy === 0 ? a : 0); pts.push([x, y]); }
    g.globalAlpha = alpha;
    for (const off of [-1, 0, 1]) for (let i = 1; i < pts.length; i++) {
      g.lineWidth = width * sx * (0.6 + rnd() * 0.8);
      g.beginPath();
      g.moveTo(pts[i - 1][0] * sx, pts[i - 1][1] * sy + off * H);
      g.lineTo(pts[i][0] * sx, pts[i][1] * sy + off * H);
      g.stroke();
    }
    return pts;
  };
  // Lengthwise cracks near lane joints, most of them sealed with tar.
  for (let i = 0; i < 9; i++) {
    const x = LANE * (1 + Math.floor(rnd() * 3)) + (rnd() - 0.5) * 0.7, y = rnd() * 50, n = 16 + Math.floor(rnd() * 50);
    wander(crack, x, y, 0, 0.3, n, 0.07, 0.012, 0.8);
    if (rnd() < 0.6) wander(tar, x, y, 0, 0.3, n, 0.07, 0.06, 0.85);
  }
  // Crosswise cracks and repairs.
  for (let i = 0; i < 11; i++) {
    const lane = Math.floor(rnd() * 4), y = rnd() * 50, n = Math.round(LANE / 0.2) * (rnd() < 0.35 ? 2 : 1);
    wander(rnd() < 0.55 ? tar : crack, lane * LANE, y, 0.2, 0, n, 0.12, 0.05, 0.85);
  }
  // Fine alligator cracking.
  for (let i = 0; i < 5; i++) {
    const cx = rnd() * 14, cy = 3 + rnd() * 44;
    for (let k = 0; k < 34; k++) wander(crack, cx + (rnd() - 0.5) * 1.2, cy + (rnd() - 0.5) * 3.4, (rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.12, 4, 0.05, 0.008, 0.6);
  }
  // A few old rectangular patches, slightly darker.
  for (let i = 0; i < 3; i++) { stain.globalAlpha = 0.28; stain.fillRect((Math.floor(rnd() * 4) * LANE + 0.35) * sx, (4 + rnd() * 38) * sy, 2.7 * sx, (2 + rnd() * 5) * sy); }
  // Drips down the middle of the lane.
  for (let i = 0; i < 260; i++) {
    const x = (Math.floor(rnd() * 4) + 0.5) * LANE + (rnd() + rnd() - 1) * 0.35, y = rnd() * 50, r = 0.015 + rnd() ** 4 * 0.3;
    stain.globalAlpha = 0.12 + rnd() * 0.4;
    stain.beginPath(); stain.ellipse(x * sx, y * sy, r * sx, r * sy * (1 + rnd() * 1.2), 0, 0, 7); stain.fill();
  }
  // Skid marks in the wheel paths.
  for (let i = 0; i < 4; i++) {
    const lane = Math.floor(rnd() * 4) * LANE, y = rnd() * 30, len = 9 + rnd() * 16, drift = (rnd() - 0.5) * 0.5;
    for (const x of [0.95, 2.6]) {
      const fade = stain.createLinearGradient(0, y * sy, 0, (y + len) * sy);
      fade.addColorStop(0, 'rgba(255,255,255,0)'); fade.addColorStop(0.6, 'rgba(255,255,255,.5)'); fade.addColorStop(1, 'rgba(255,255,255,.1)');
      stain.globalAlpha = 1; stain.strokeStyle = fade; stain.lineCap = 'butt'; stain.lineWidth = 0.2 * sx;
      stain.beginPath(); stain.moveTo((lane + x) * sx, y * sy); stain.lineTo((lane + x + drift) * sx, (y + len) * sy); stain.stroke();
    }
  }
  const out = layer(), px = [tar, crack, stain].map((g) => g.getImageData(0, 0, W, H).data);
  const img = out.createImageData(W, H);
  for (let i = 0; i < img.data.length; i += 4) { for (let c = 0; c < 3; c++) img.data[i + c] = px[c][i + 3]; img.data[i + 3] = 255; }
  out.putImageData(img, 0, 0);
  const map = new THREE.CanvasTexture(out.canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 12;
  return map;
}
