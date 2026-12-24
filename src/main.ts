import * as THREE from 'three/webgpu';
import { pass } from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { createRenderer } from './render/renderer';
import { loadRapier } from './physics/rapier';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;

async function start() {
  const { renderer, backend } = await createRenderer(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 5000);
  camera.position.set(0, 1.35, 0);

  // PLACEHOLDER (milestone 1 only): analytic sky so the empty scene is not black.
  // Milestone 2 replaces it with a photographed golden-hour HDRI.
  const sky = new SkyMesh();
  sky.scale.setScalar(4000);
  sky.rayleigh.value = 1.6;
  sky.mieCoefficient.value = 0.012; // includes haze (turbidity 6 / 2)
  sky.mieDirectionalG.value = 0.86;
  sky.sunPosition.value.setFromSphericalCoords(1, THREE.MathUtils.degToRad(86), THREE.MathUtils.degToRad(168));
  scene.add(sky);
  renderer.toneMappingExposure = 0.35;

  const pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputNode = pass(scene, camera);

  const resize = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  const RAPIER = await loadRapier();
  new RAPIER.World({ x: 0, y: -9.81, z: 0 }).step(); // proves the WASM is served and runs
  status.textContent = `three r${THREE.REVISION} ${backend}\nRapier ${RAPIER.version()}`;

  let frames = 0;
  renderer.setAnimationLoop(() => {
    pipeline.render();
    if (++frames === 3) document.documentElement.dataset.ready = backend;
  });
}

start().catch((error: unknown) => {
  console.error(error);
  status.textContent = `Could not start: ${error instanceof Error ? error.message : String(error)}`;
});
