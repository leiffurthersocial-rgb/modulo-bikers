import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, exp, float, floor, fract, fwidth, max, min, mix, normalLocal, normalMap, positionGeometry, positionLocal,
  positionWorld, sin, smoothstep, step, texture, time, transformNormalToView, uv, vec2, vec3,
} from 'three/tsl';
import type { Assets, Plant } from '../render/assets';
import { DAMAGE, damageMap } from './decals';
import { EDGE, LANE, LANES, ROAD_END, YELLOW } from './layout';

type N = any; // TSL's own types do not follow swizzles through these expressions
/** Compressed images are stored top row first, which turns the normal maps' vertical axis round. */
const bumps = (map: N, strength: N): N => normalMap(map, vec2(strength, float(strength).negate()));
const luma = (c: N): N => c.dot(vec3(0.2126, 0.7152, 0.0722));

/**
 * All ground surfaces share one mapping: uv.x = metres right of the median, uv.y = metres along the road
 * (repeating every 1600 m, which every tile size below divides).
 */
export function createMaterials({ surfaces: S, plants, macro, grassCard }: Assets) {
  const damage = damageMap();
  const p: N = uv(), t: N = p.x, s: N = p.y, at: N = abs(t);
  const scales = new Map<number, N>();
  /** Large-scale brightness variation around 1. Each scale is read from the texture only once per pixel. */
  const big = (metres: number): N => { let n = scales.get(metres); if (!n) scales.set(metres, (n = texture(macro, p.div(metres).add(metres * 0.137)).g.div(0.123).toVar())); return n; };
  /** Large soft variation around 0.5 that hides tiling. */
  const patchy: N = smoothstep(0.7, 1.3, big(64).mul(0.6).add(big(20).mul(0.4)));
  const gauss = (x: N, c: number, w: number): N => { const d = x.sub(c).div(w); return exp(d.mul(d).negate()); };

  // ------------------------------------------------------------- asphalt
  const asphalt = new THREE.MeshStandardNodeMaterial();
  {
    const inLanes: N = step(YELLOW, at).mul(step(at, EDGE));
    const lanePos: N = fract(at.sub(YELLOW).div(LANE));
    const tracks: N = gauss(lanePos, 0.27, 0.1).add(gauss(lanePos, 0.73, 0.1)).mul(inLanes);
    const drip: N = gauss(lanePos, 0.5, 0.085).mul(inLanes);
    const fine: N = texture(S.asphalt.color, p.div(2.5));
    const orh: N = texture(S.asphalt.orh!, p.div(2.5));
    const d: N = texture(damage, vec2(at.sub(YELLOW).div(DAMAGE.width), s.add(step(t, 0).mul(17)).div(DAMAGE.length)));
    const where: N = smoothstep(0.35, 0.65, patchy).mul(0.55).add(0.45);
    const tar: N = smoothstep(0.35, 0.65, d.r).mul(inLanes), crack: N = d.g.mul(inLanes).mul(where), stain: N = d.b.mul(inLanes).mul(where);

    // Paint, drawn in the shader so it stays sharp up close and thins out cleanly far away.
    const aa: N = max(fwidth(at), 0.004), as: N = max(fwidth(s), 0.01);
    const line = (centre: number, half: number): N => { const e = abs(at.sub(centre)); return min(float(half).div(aa.mul(0.5)), 1).mul(float(1).sub(smoothstep(float(half).sub(aa.mul(0.5)), float(half).add(aa), e))); };
    const along: N = fract(s.div(12.5)).mul(12.5);
    const dash: N = smoothstep(0, as, along).mul(float(1).sub(smoothstep(3.4, as.add(3.4), along)));
    const nearest: N = floor(at.sub(YELLOW).div(LANE).add(0.5)).clamp(1, LANES - 1).mul(LANE).add(YELLOW);
    const e: N = abs(at.sub(nearest));
    const dashes: N = min(float(0.065).div(aa.mul(0.5)), 1).mul(float(1).sub(smoothstep(float(0.065).sub(aa.mul(0.5)), aa.add(0.065), e))).mul(dash);
    // Paint survives on the stone tops and wears off in patches.
    const wear: N = smoothstep(0.0, 0.42, orh.b.sub(0.36).add(big(20).sub(0.94).mul(0.9)).add(0.24)).mul(0.62).add(0.3).mul(crack.oneMinus()).mul(tar.oneMinus());
    const white: N = max(dashes, line(EDGE, 0.075)).mul(wear), amber: N = line(YELLOW, 0.075).mul(wear);
    const painted: N = max(white, amber);

    // Dust and gravel creep in from the verge and along the median.
    const gravel: N = texture(S.shoulder.color, p.div(2));
    const edge: N = smoothstep(ROAD_END - 0.75, ROAD_END - 0.05, at.add(big(6.25).sub(1).mul(1.6)));
    const grime: N = smoothstep(1.5, 0.35, at).mul(0.45);

    let c: N = fine.rgb.mul(0.42).mul(vec3(1.0, 0.985, 0.965)).mul(big(12.5).mul(0.45).add(0.55)).mul(patchy.mul(0.22).add(0.86));
    c = c.mul(tracks.mul(big(20)).mul(0.17).oneMinus()).mul(drip.mul(0.24).oneMinus()).mul(stain.mul(0.6).oneMinus());
    c = c.mul(smoothstep(EDGE, EDGE + 0.4, at).mul(0.12).add(1)); // the shoulder is less worn, so paler
    c = mix(c, vec3(0.012), tar.mul(0.86));
    c = mix(c, vec3(0.008), crack.mul(0.8));
    c = mix(c, vec3(0.56, 0.55, 0.51), white);
    c = mix(c, vec3(0.5, 0.27, 0.035), amber);
    c = mix(c, vec3(0.1, 0.082, 0.056), grime.mul(big(6.25).mul(0.8)));
    asphalt.colorNode = mix(c, gravel.rgb.mul(0.72), edge);

    let r: N = orh.g.mul(0.5).add(0.42).sub(tracks.mul(0.13)).sub(drip.mul(0.05)).sub(stain.mul(0.14));
    r = mix(mix(r, 0.36, tar.mul(0.8)), 0.55, painted.mul(0.7));
    asphalt.roughnessNode = mix(r, 0.95, max(edge, grime)).clamp(0.2, 1);
    asphalt.aoNode = orh.r;
    asphalt.normalNode = bumps(mix(texture(S.asphalt.normal, p.div(2.5)), texture(S.shoulder.normal, p.div(2)), edge), tar.mul(0.75).oneMinus().mul(painted.mul(0.45).oneMinus()).mul(0.9));
  }

  // ------------------------------------------------------------- verge and fields
  const ground = new THREE.MeshStandardNodeMaterial();
  {
    const d: N = at.sub(ROAD_END);
    const far: N = smoothstep(8, 40, positionWorld.distance(cameraPosition));
    const both = (map: THREE.Texture, near: number, wide: number): N => mix(texture(map, p.div(near)), texture(map, p.div(wide).add(0.31)), far.mul(0.75));
    const wobble: N = big(12.5).sub(1).mul(4).add(big(6.25).sub(1).mul(1.5));
    const toDirt: N = smoothstep(0.1, 1.1, d.add(wobble.mul(0.3)));
    const toGrass: N = smoothstep(0.5, 2.6, d.add(wobble)).mul(smoothstep(0.55, 0.9, big(20).add(patchy.mul(0.3))).mul(0.55).add(0.45));
    const g: N = both(S.grass.color, 2, 6.25).rgb;
    // Late summer: pull the green towards straw, in patches.
    const straw: N = vec3(luma(g)).mul(vec3(1.32, 1.06, 0.56));
    const dry: N = mix(g.mul(vec3(1, 0.86, 0.9)), straw, patchy.mul(0.4).add(0.5));
    const dirt: N = both(S.dirt.color, 2.5, 8).rgb, gravel: N = texture(S.shoulder.color, p.div(2)).rgb;
    ground.colorNode = mix(mix(gravel.mul(0.75), dirt.mul(0.5), toDirt), dry.mul(0.5), toGrass).mul(big(100).mul(0.5).add(0.5));
    ground.roughnessNode = float(0.96);
    const o: N = mix(texture(S.dirt.orh!, p.div(2.5)).r, texture(S.grass.orh!, p.div(2)).r, toGrass);
    ground.aoNode = o;
    ground.normalNode = bumps(mix(texture(S.dirt.normal, p.div(2.5)), texture(S.grass.normal, p.div(2)), toGrass), 1.1);
  }

  // ------------------------------------------------------------- concrete: uv.x is metres up the profile
  const concrete = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  {
    const h: N = p.x, streak: N = texture(macro, vec2(s.div(4), h.div(40))).g.div(0.123);
    const joint: N = smoothstep(0.03, 0.012, abs(fract(s.div(6.25)).sub(0.5)).mul(6.25));
    const low: N = smoothstep(0.55, 0.0, h).mul(0.45);
    concrete.colorNode = texture(S.concrete.color, p.div(2)).rgb.mul(vec3(0.6, 0.575, 0.53)).mul(streak.mul(0.55).add(0.42)).mul(big(12.5).mul(0.5).add(0.5)).mul(low.oneMinus()).mul(joint.mul(0.75).oneMinus());
    concrete.roughnessNode = texture(S.concrete.orh!, p.div(2)).g.mul(0.4).add(0.55);
    concrete.normalNode = bumps(texture(S.concrete.normal, p.div(2)), 0.8);
  }

  const steel = new THREE.MeshStandardNodeMaterial({ metalness: 0.8, side: THREE.DoubleSide });
  {
    const m: N = texture(S.galvanised.color, p.div(1.25));
    steel.colorNode = m.rgb.mul(0.8).mul(big(6.25).mul(0.4).add(0.55));
    steel.roughnessNode = texture(S.galvanised.orh!, p.div(1.25)).g.mul(0.4).add(0.34);
    steel.normalNode = bumps(texture(S.galvanised.normal, p.div(1.25)), 0.5);
  }

  // ------------------------------------------------------------- plants
  /** Gusts travel across the landscape; `height` is how far up the plant this point is. */
  const sway = (height: N, strength: number): N => {
    const w: N = positionLocal;
    const gust: N = sin(time.mul(1.6).add(w.x.mul(0.21)).add(w.z.mul(0.17))).add(sin(time.mul(4.7).add(w.x.mul(1.3)).add(w.z.mul(0.9))).mul(0.35));
    return vec3(gust, 0, gust.mul(0.6)).mul(height.mul(height)).mul(strength);
  };
  const foliage = ({ color }: Plant, tint: number[]) => {
    const m = new THREE.MeshSSSNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.4, roughness: 0.92 });
    const map: N = texture(color), leaf: N = attribute('leaf', 'float');
    const c: N = map.rgb.mul(mix(vec3(0.8), vec3(tint[0], tint[1], tint[2]), leaf));
    m.colorNode = c;
    m.opacityNode = map.a; // twigs are cut-outs too; bark is solid in the scan
    // Not flipped on back faces, so both sides of a leaf match.
    m.normalNode = transformNormalToView(normalLocal).normalize();
    m.specularIntensity = 0.35;
    // Sunlight bleeding through leaves seen from their shaded side.
    m.thicknessColorNode = c.mul(vec3(1.1, 1.0, 0.45)).mul(leaf);
    m.thicknessDistortionNode = float(0.35);
    m.thicknessAmbientNode = float(0.02);
    m.thicknessAttenuationNode = float(0.55);
    m.thicknessPowerNode = float(3.5);
    m.thicknessScaleNode = float(1.6);
    m.positionNode = positionLocal.add(sway(positionGeometry.y, 0.006));
    return m;
  };
  const grass = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, alphaTest: 0.5, roughness: 0.95 });
  {
    const map: N = texture(grassCard, vec2(uv().x, uv().y.oneMinus()));
    grass.colorNode = map.rgb.mul(mix(vec3(0.1, 0.085, 0.06), vec3(0.8, 0.74, 0.6), smoothstep(0, 0.7, uv().y)));
    grass.opacityNode = map.a;
    grass.normalNode = transformNormalToView(vec3(0, 1, 0)); // lit like the ground it stands on
    grass.positionNode = positionLocal.add(sway(positionGeometry.y, 0.09));
  }
  return {
    asphalt, ground, concrete, steel, grass,
    plants: {
      searsia_burchellii: foliage(plants.searsia_burchellii, [0.44, 0.52, 0.32]),
      searsia_lucida: foliage(plants.searsia_lucida, [0.42, 0.5, 0.3]),
      wild_rooibos_bush: foliage(plants.wild_rooibos_bush, [0.95, 0.85, 0.5]),
    },
  };
}
export type Materials = ReturnType<typeof createMaterials>;
