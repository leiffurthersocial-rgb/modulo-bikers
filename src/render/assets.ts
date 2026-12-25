import * as THREE from 'three/webgpu';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { retry } from '../core/retry';
import { takeApart, type Model } from './model';

const SURFACES = ['asphalt', 'grass', 'dirt', 'shoulder', 'concrete', 'galvanised'] as const;
const PLANTS = ['searsia_burchellii', 'searsia_lucida', 'wild_rooibos_bush'] as const;
export interface Surface { color: THREE.Texture; normal: THREE.Texture; /** occlusion, roughness, height */ orh?: THREE.Texture }
export interface Plant { color: THREE.Texture; parts: Map<string, THREE.BufferGeometry> }
export type Assets = Awaited<ReturnType<typeof loadAssets>>;

/** Loads the scanned materials and plants listed in CREDITS.md. */
export async function loadAssets(renderer: THREE.WebGPURenderer, anisotropy: number, onProgress: (share: number) => void) {
  const ktx = new KTX2Loader().setTranscoderPath('basis/');
  ktx.detectSupport(renderer as unknown as THREE.WebGPURenderer);
  const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let done = 0, all = 0;
  const count = <T>(p: Promise<T>) => { all++; return p.then((v) => { onProgress(++done / all); return v; }); };
  const tex = (name: string, clamp = false) => count(retry(() => ktx.loadAsync(`assets/${name}.ktx2`)).then((t) => {
    t.wrapS = t.wrapT = clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    return t as THREE.Texture;
  }));
  const surface = async (n: string): Promise<Surface> => {
    const [color, normal, orh] = await Promise.all([tex(`${n}_color`), tex(`${n}_normal`), n === 'shoulder' ? undefined : tex(`${n}_orh`)]);
    return { color, normal, orh };
  };
  const plant = async (n: string): Promise<Plant> => {
    const [color, file] = await Promise.all([tex(`${n}_color`), count(retry(() => gltf.loadAsync(`assets/${n}.glb`)))]);
    const parts = new Map<string, THREE.BufferGeometry>();
    file.scene.updateMatrixWorld(true);
    file.scene.traverse((o) => { if (o instanceof THREE.Mesh) parts.set(o.name, unpack(o)); });
    return { color, parts };
  };
  const model = (n: string): Promise<Model> => count(retry(() => gltf.loadAsync(`assets/${n}.glb`))).then((f) => takeApart(f.scene));
  const [surfaces, plants, macro, grassCard, bike, leather, gloveColor, gloveNormal, damage, vehicles] = await Promise.all([
    Promise.all(SURFACES.map(surface)), Promise.all(PLANTS.map(plant)), tex('asphalt_macro_color'), tex('grass_card', true),
    model('bike'), tex('leather_normal'), tex('glove_color'), tex('glove_normal'), tex('road_damage'), model('vehicles'),
  ]);
  ktx.dispose();
  const byName = <K extends string, V>(keys: readonly K[], values: V[]) => Object.fromEntries(keys.map((k, i) => [k, values[i]])) as Record<K, V>;
  return { surfaces: byName(SURFACES, surfaces), plants: byName(PLANTS, plants), macro, grassCard, damage, bike, vehicles, leather, glove: { color: gloveColor, normal: gloveNormal } };
}

/** Compressed meshes store small integers plus a node transform; turn both into plain floats. */
function unpack(mesh: THREE.Mesh) {
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(mesh.geometry.attributes)) {
    const n = name === 'color' ? 1 : a.itemSize; // only the red channel is used: 1 on leaves
    const out = new Float32Array(a.count * n);
    for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) out[i * n + c] = a.getComponent(i, c);
    g.setAttribute(name === 'color' ? 'leaf' : name, new THREE.BufferAttribute(out, n));
  }
  g.setIndex(mesh.geometry.index);
  g.applyMatrix4(mesh.matrixWorld);
  // Leaves are lit as one rounded crown; hundreds of separate leaf angles only glitter at a distance.
  const { position, normal, leaf } = g.attributes;
  g.computeBoundingBox();
  const c = g.boundingBox!.getCenter(new THREE.Vector3()), n = new THREE.Vector3(), out = new THREE.Vector3();
  c.y = g.boundingBox!.max.y * 0.35;
  for (let i = 0; leaf && i < leaf.count; i++) if (leaf.getX(i) > 0.5) {
    n.fromBufferAttribute(normal, i);
    out.fromBufferAttribute(position, i).sub(c).normalize();
    if (n.dot(out) < 0) n.negate();
    n.multiplyScalar(0.45).add(out).normalize();
    normal.setXYZ(i, n.x, n.y, n.z);
  }
  return g;
}
