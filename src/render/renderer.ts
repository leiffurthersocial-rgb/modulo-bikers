import * as THREE from 'three/webgpu';

export type Backend = 'WebGPU' | 'WebGL2';

/** WebGPU where available, WebGL2 otherwise. `?backend=webgl` forces the fallback for testing. */
export async function createRenderer(canvas: HTMLCanvasElement) {
  const forceWebGL = new URLSearchParams(location.search).get('backend') === 'webgl';
  // Anti-aliasing is temporal (TRAA) in the post stack, so MSAA stays off.
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL });
  renderer.toneMapping = THREE.AgXToneMapping;
  await renderer.init();
  renderer.onDeviceLost = (info) => {
    throw new Error(`Graphics device lost: ${info.message}`);
  };
  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  return { renderer, backend: (isWebGPU ? 'WebGPU' : 'WebGL2') as Backend };
}
