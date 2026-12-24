import * as THREE from 'three/webgpu';

export type Backend = 'WebGPU' | 'WebGL2';

/** WebGPU where available, WebGL2 otherwise. `?backend=webgl` forces the fallback for testing. */
export async function createRenderer(canvas: HTMLCanvasElement, filmLook: boolean) {
  const forceWebGL = new URLSearchParams(location.search).get('backend') === 'webgl';
  // The film look smooths edges over time; without it, plain MSAA does the job.
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: !filmLook, forceWebGL });
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.info.autoReset = false;
  await renderer.init();
  renderer.onDeviceLost = (info) => {
    throw new Error(`Graphics device lost: ${info.message}`);
  };
  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  return { renderer, backend: (isWebGPU ? 'WebGPU' : 'WebGL2') as Backend };
}
