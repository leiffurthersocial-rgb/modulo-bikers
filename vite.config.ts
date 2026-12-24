import { cpSync } from 'node:fs';
import { defineConfig } from 'vite';

// KTX2Loader fetches its transcoder by URL at runtime, so it must be a plain static file.
cpSync('node_modules/three/examples/jsm/libs/basis', 'public/basis', { recursive: true });

export default defineConfig({
  base: './', // also works when hosted in a subfolder
  build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
  optimizeDeps: { exclude: ['@dimforge/rapier3d'] },
});
