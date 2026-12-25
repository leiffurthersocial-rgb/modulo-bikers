import * as THREE from 'three/webgpu';
import {
  convertToTexture, packNormalToRGB, float, Fn, fract, If, interleavedGradientNoise, Loop, max, min, mix, mrt, normalView, output, pass, projectionDepth,
  renderOutput, sample, screenCoordinate, smoothstep, time, uniform, unpackRGBToNormal, uv, vec2, vec3, vec4, velocity,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';

type N = any;
/** Full-screen passes have no use for a depth buffer. */
const flat = { depthBuffer: false } as never;

/** The action-camera look: temporal smoothing, motion blur, bloom, wide lens, grade and sensor noise. */
export class Post {
  private pipeline: THREE.RenderPipeline;
  private shutter = uniform(0.5);
  private barrel = uniform(0.16);
  private saturation = uniform(1);
  private contrast = uniform(1);
  private warmth = uniform(0);
  private frame = uniform(0);
  private scenePass;

  constructor(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, occlusion: boolean) {
    this.scenePass = pass(scene, camera, { samples: 0 });
    this.scenePass.setMRT(occlusion ? mrt({ output, normal: packNormalToRGB(normalView), velocity }) : mrt({ output, velocity }));
    const colour: N = this.scenePass.getTextureNode('output'), depth: N = this.scenePass.getTextureNode('depth');
    const motion: N = this.scenePass.getTextureNode('velocity');

    // Ambient occlusion fades out with distance, where haze takes over.
    const shadeOf = (): N => {
    const normals: N = this.scenePass.getTextureNode('normal');
    this.scenePass.getTexture('normal').type = THREE.UnsignedByteType;
    const occlusion: N = ao(depth, sample((at: N) => unpackRGBToNormal(normals.sample(at).rgb)), camera);
    occlusion.resolutionScale = 0.5;
    occlusion.radius.value = 0.7;
    occlusion.scale.value = 1.4;
    occlusion.samples.value = 10;
    occlusion.useTemporalFiltering = true;
    const near: N = this.scenePass.getViewZNode().negate();
    return mix(occlusion.getTextureNode().r, 1, smoothstep(30, 130, near)).mul(0.85).add(0.15);
    };
    const lit: N = occlusion ? convertToTexture(vec4(colour.rgb.mul(shadeOf()), 1), null, null, flat) : colour;
    const smooth: N = traa(lit, depth, motion, camera);
    // The library assumes a world that stands still, so it threw away the smoothing of everything travelling with
    // the camera: the cockpit and the cars nearby. Private field, checked against three r188: look again when upgrading.
    const before: N = smooth._reprojection;
    before.getPreviousDepth = (at: N, range: N): N => projectionDepth(before.previousDepthNode.sample(at).r, range.x, range.y);
    const still: N = smooth.getTextureNode();

    // Motion blur along each pixel's own movement. Samples that move differently are skipped,
    // so the sharp cockpit does not smear into the road rushing by behind it.
    const blurred: N = Fn(() => {
      const at: N = uv();
      const raw: N = motion.sample(at).xy.mul(vec2(0.5, -0.5)).mul(this.shutter);
      const len: N = raw.length();
      const v: N = raw.mul(min(float(0.075).div(max(len, 1e-5)), 1)).toVar();
      const sum: N = vec4(still.sample(at).rgb, 1).toVar();
      const jitter: N = interleavedGradientNoise(screenCoordinate.xy.add(this.frame.mul(5.588238))).sub(0.5);
      const n = 9;
      // Still pixels skip the loop. Inside a branch the detail level has to be given.
      If(len.greaterThan(0.0004), () => Loop(n, ({ i }: N) => {
        const o: N = v.mul(float(i).add(0.5).add(jitter).div(n).sub(0.5));
        const q: N = at.add(o).clamp(0.001, 0.999);
        const other: N = motion.sample(q).level(0).xy.mul(vec2(0.5, -0.5)).mul(this.shutter).length();
        const w: N = smoothstep(0.25, 0.7, other.div(max(len, 1e-5))).mul(smoothstep(0.0004, 0.0012, len));
        sum.addAssign(vec4(still.sample(q).level(0).rgb, 1).mul(w));
      }));
      return vec4(sum.rgb.div(sum.a), 1);
    })();
    const moving: N = convertToTexture(blurred, null, null, flat);
    const glow: N = bloom(moving, 0.22, 0.75, 1.1);
    const glowMap: N = glow.getTextureNode();

    this.pipeline = new THREE.RenderPipeline(renderer);
    this.pipeline.outputColorTransform = false;
    this.pipeline.outputNode = Fn(() => {
      const p: N = uv().sub(0.5);
      const r2: N = p.dot(p).mul(2); // 1 in the corners
      const bend = (k: N): N => p.mul(float(1).add(k.mul(r2)).div(k.add(1))).add(0.5);
      // Red and blue bend slightly differently towards the edges, as cheap wide lenses do.
      const at: N = bend(this.barrel).toVar();
      const red: N = moving.sample(bend(this.barrel.add(0.0035))).r, blue: N = moving.sample(bend(this.barrel.sub(0.0035))).b;
      const c: N = vec3(red, moving.sample(at).g, blue).toVar();
      // Light in-camera sharpening.
      const px: N = vec2(1).div(vec2(moving.size(0)));
      const around: N = moving.sample(at.add(px.mul(vec2(1, 0)))).rgb.add(moving.sample(at.sub(px.mul(vec2(1, 0)))).rgb).add(moving.sample(at.add(px.mul(vec2(0, 1)))).rgb).add(moving.sample(at.sub(px.mul(vec2(0, 1)))).rgb).mul(0.25);
      c.addAssign(c.sub(around).mul(0.38).clamp(c.mul(-0.25), c.mul(0.25)));
      c.addAssign(glowMap.sample(at).rgb);
      c.mulAssign(smoothstep(1.5, 0.15, r2).mul(0.34).add(0.66)); // vignette
      c.mulAssign(vec3(1).add(vec3(0.09, 0.0, -0.12).mul(this.warmth)));
      const shown: N = renderOutput(vec4(c, 1), THREE.AgXToneMapping, THREE.SRGBColorSpace).rgb.toVar();
      // Grade in display space: contrast around middle grey, saturation, faintly blue-green shadows.
      const y: N = shown.dot(vec3(0.2126, 0.7152, 0.0722));
      shown.assign(mix(vec3(y), shown, this.saturation));
      const curve: N = shown.mul(shown).mul(vec3(3).sub(shown.mul(2)));
      shown.assign(mix(shown, curve, this.contrast));
      shown.addAssign(vec3(-0.008, 0.002, 0.01).mul(y.oneMinus().pow(4)));
      const noise: N = fract(interleavedGradientNoise(screenCoordinate.xy.add(fract(time.mul(7.13)).mul(977))).mul(43.7)).sub(0.5);
      shown.addAssign(noise.mul(0.034).mul(y.mul(0.7).oneMinus()));
      return vec4(shown.clamp(0, 1), 1);
    })();
  }

  grade({ saturation, contrast, warmth }: { saturation: number; contrast: number; warmth: number }) {
    this.saturation.value = saturation; this.contrast.value = contrast; this.warmth.value = warmth;
  }
  /** `dt` keeps the blur length the same at any frame rate: a 1/90 s exposure. */
  render(dt: number, blur: number, lens: number) {
    this.shutter.value = dt > 0 ? Math.min(3, (blur / 90) / dt) : 0;
    this.barrel.value = lens;
    this.frame.value = (this.frame.value + 1) % 64;
    this.pipeline.render();
  }
}
