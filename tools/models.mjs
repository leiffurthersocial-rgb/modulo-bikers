// Compresses the GLBs built by tools/models/*.py into public/assets/.
// Usage: node tools/models.mjs bike [vehicles ...]
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
for (const name of process.argv.slice(2)) {
  const doc = await io.readBinary(new Uint8Array(readFileSync(`.assets-src/models/${name}.glb`)));
  // 14 bits keep positions within about 0.1 mm; colours and finishes are bytes already.
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 14, quantizeColor: 8, quantizeGeneric: 12 }));
  const out = `public/assets/${name}.glb`;
  writeFileSync(out, await io.writeBinary(doc));
  console.log(out, `${statSync(out).size >> 10} KB`);
}
