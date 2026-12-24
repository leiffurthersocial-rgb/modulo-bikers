import * as THREE from 'three/webgpu';
import { abs, attribute, float, floor, fract, fwidth, max, mix, mod, modelScale, normalMap, normalView, positionLocal, smoothstep, step, texture, uniform, uv, vec2, vec3 } from 'three/tsl';

type N = any;
/** Matches KINDS in tools/models/kit.py. */
const LEATHER = 2, CARBON = 3, FLAKE = 6;

/**
 * The one material behind every built model. Colour, shading, roughness, metalness and clearcoat come with the
 * vertices, and the detail kind picks what the surface looks like up close. `close` adds that fine detail and is
 * only worth its cost for things right in front of the camera.
 */
export function modelMaterial(grain: THREE.Texture | null, options: { pull?: N; doubleSided?: boolean; skin?: { color: THREE.Texture; normal: THREE.Texture }; sway?: Sway } = {}) {
  const m = new THREE.MeshPhysicalNodeMaterial({ side: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide });
  const col: N = attribute('color', 'vec4'), fin: N = attribute('_finish', 'vec4');
  const shade: N = col.a, kind: N = fin.w.mul(16).round();
  const is = (k: number): N => step(abs(kind.sub(k)), 0.5);
  let c: N = col.rgb.mul(col.rgb); // stored as square roots
  let rough: N = fin.x;
  if (grain && options.skin) { // gloves have a texture of their own; the grain only shows up close
    c = texture(options.skin.color, uv()).rgb;
    const seams: N = texture(options.skin.normal, uv()), bump: N = texture(grain, (uv() as N).mul(2.4));
    m.normalNode = normalMap(vec3(seams.xy.add(bump.xy.sub(0.5).mul(0.45)), seams.z), vec2(1.2, -1.2));
    rough = rough.add(bump.x.sub(0.5).mul(0.3));
  } else if (grain) {
    const p: N = uv();
    // Twill weave: 2 mm tows going over two and under two, each catching the light its own way.
    const cell: N = p.div(0.0021), id: N = floor(cell), over: N = step(2, mod(id.x.add(id.y), 4));
    const across: N = mix(fract(cell.x), fract(cell.y), over).sub(0.5);
    const seen: N = smoothstep(0.9, 0.35, max(fwidth(cell.x), fwidth(cell.y))).mul(is(CARBON));
    c = c.mul(mix(float(1), mix(float(0.45), float(1.7), over).mul(float(1.15).sub(across.mul(across).mul(2.4))), seen));
    const tile: N = mix(float(0.13), float(0.3), is(LEATHER));
    const bump: N = texture(grain, p.div(tile));
    const strength: N = is(LEATHER).mul(0.75).add(is(1).mul(0.35)).add(is(4).mul(0.25)).add(is(5).mul(0.3));
    m.normalNode = normalMap(bump, vec2(strength, strength.negate()));
    rough = rough.add(bump.x.sub(0.5).mul(0.5).mul(strength)); // creases are duller
  }
  // Metallic paint: lighter facing you, deeper at the edges.
  c = c.mul(mix(float(1), normalView.z.clamp(0, 1).pow(1.5).mul(0.75).add(0.55), is(FLAKE)));
  m.colorNode = vec3(c).mul(shade.mul(0.45).add(0.55));
  m.roughnessNode = rough.clamp(0.08, 1);
  m.metalnessNode = fin.y.mul(shade.mul(0.35).add(0.65));
  m.clearcoatNode = fin.z.mul(shade);
  m.clearcoatRoughnessNode = float(0.05);
  m.aoNode = shade.mul(shade);
  let at: N = positionLocal;
  if (options.pull) at = at.add((attribute('_squeeze', 'vec3') as N).mul(options.pull).div((modelScale as N).x)); // positions are stored scaled
  if (options.sway) {
    const { lean, tuck, from } = options.sway, p: N = (positionLocal as N).mul(from.scale.x).add(vec3(from.position.x, from.position.y, from.position.z));
    // Nothing below the hips or near the hands; all of the head and shoulders.
    const w: N = smoothstep(0.98, 1.32, p.y).mul(max(smoothstep(-0.25, 0.1, p.z), smoothstep(1.25, 1.4, p.y)));
    at = at.add(vec3(lean.mul(0.2), abs(lean).mul(-0.05).sub(tuck.mul(0.13)), tuck.mul(-0.1)).mul(w).div(from.scale.x));
  }
  if (options.pull || options.sway) m.positionNode = at;
  return m;
}
export const pull = () => uniform(0);
/** Moves the rider's upper body: sideways into a bend, and down behind the screen. `from` is the mesh it is for, in bike space. */
export interface Sway { lean: N; tuck: N; from: { scale: THREE.Vector3; position: THREE.Vector3 } }

export interface Model { parts: Map<string, THREE.Mesh>; extras: Map<string, Record<string, unknown>> }
/** Takes a loaded file apart into named meshes, still in the compressed number formats the GPU reads directly. */
export function takeApart(scene: THREE.Object3D): Model {
  const parts = new Map<string, THREE.Mesh>(), extras = new Map<string, Record<string, unknown>>();
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const holder = o.parent && o.parent !== scene && !o.name.trim() ? o.parent : o;
    const mesh = new THREE.Mesh(o.geometry);
    mesh.applyMatrix4(o.matrixWorld);
    parts.set(holder.name, mesh);
    extras.set(holder.name, { ...holder.userData });
  });
  return { parts, extras };
}
