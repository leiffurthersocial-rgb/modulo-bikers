// Downloads scans to .assets-src/ and writes web-ready files to public/assets/ (committed).
// Usage: node tools/assets.mjs [sky|textures|plants|credits ...]   (default: all)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { createRequire } from 'node:module';
import { encodeToKTX2 } from 'ktx2-encoder';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { grassScan, plantLods, plants, skies, textures } from './assets.config.mjs';
import { readHdr, writeHdr } from './hdr.mjs';

const SRC = '.assets-src';
const OUT = 'public/assets';
const headers = { 'User-Agent': 'ModuloBikers-asset-fetch/0.1' };
mkdirSync(OUT, { recursive: true });

async function download(url, file) {
  if (existsSync(file)) return file;
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return file;
}
const json = async (url, file) => JSON.parse(readFileSync(await download(url, file), 'utf8'));
const phFiles = (id) => json(`https://api.polyhaven.com/files/${id}`, join(SRC, 'meta', `${id}.files.json`));
const kb = (n) => `${Math.round(n / 1024)} KB`;

// ---------------------------------------------------------------- textures

const decoder = async (buffer) => {
  const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};

/** Colour uses small ETC1S; normals and data maps use UASTC, which does not smear them. */
async function ktx2(png, name, kind) {
  const data = await encodeToKTX2(new Uint8Array(png), {
    imageDecoder: decoder,
    generateMipmap: true,
    enableDebug: false,
    isPerceptual: kind === 'color',
    isSetKTX2SRGBTransferFunc: kind === 'color',
    isNormalMap: kind === 'normal',
    isUASTC: kind !== 'color',
    ...(kind === 'color'
      ? { qualityLevel: 220, compressionLevel: 2 }
      : { needSupercompression: true, enableRDO: true, rdoQualityLevel: kind === 'normal' ? 1 : 2 }),
  });
  writeFileSync(join(OUT, `${name}.ktx2`), data);
  console.log(`  ${name}.ktx2 ${kb(data.length)}`);
}

async function textureSources({ from, id }) {
  if (from === 'polyhaven') {
    const files = await phFiles(id);
    const get = (map) => {
      const f = files[map]?.['2k']?.jpg;
      return f && download(f.url, join(SRC, id, f.url.split('/').pop()));
    };
    return { color: await get('Diffuse'), normal: await get('nor_gl'), rough: await get('Rough'), ao: await get('AO'), height: await get('Displacement') };
  }
  const dir = join(SRC, id);
  const zip = await download(`https://ambientcg.com/get?file=${id}_2K-JPG.zip`, join(dir, 'set.zip'));
  execFileSync('unzip', ['-qo', zip, '-d', dir]);
  const get = (map) => [join(dir, `${id}_2K-JPG_${map}.jpg`)].find((f) => existsSync(f));
  return { color: get('Color'), normal: get('NormalGL'), rough: get('Roughness'), ao: get('AmbientOcclusion'), height: get('Displacement') };
}

async function buildTexture(entry) {
  const s = await textureSources(entry);
  const only = entry.only ?? ['color', 'normal', 'orh'];
  const at = (file) => sharp(file).resize(entry.size, entry.size, { fit: 'fill' });
  if (only.includes('color')) await ktx2(await at(s.color).png().toBuffer(), `${entry.out}_color`, 'color');
  if (only.includes('normal')) await ktx2(await at(s.normal).png().toBuffer(), `${entry.out}_normal`, 'normal');
  if (only.includes('orh')) {
    // Occlusion, roughness and height share one texture: one fetch instead of three.
    const px = entry.size ** 2;
    const channel = async (file, fallback) =>
      file ? at(file).toColourspace('b-w').extractChannel(0).raw().toBuffer() : Buffer.alloc(px, fallback);
    const [o, r, h] = await Promise.all([channel(s.ao, 255), channel(s.rough, 200), channel(s.height, 128)]);
    const rgb = Buffer.alloc(px * 3);
    for (let i = 0; i < px; i++) { rgb[i * 3] = o[i]; rgb[i * 3 + 1] = r[i]; rgb[i * 3 + 2] = h[i]; }
    await ktx2(await sharp(rgb, { raw: { width: entry.size, height: entry.size, channels: 3 } }).png().toBuffer(), `${entry.out}_orh`, 'data');
  }
}

// ---------------------------------------------------------------- sky

/**
 * Splits the sun from the sky. The disc's energy becomes a directional light (which can cast shadows)
 * and is clamped out of the image, so it is not counted twice. The lower half becomes flat ground bounce.
 */
async function buildSky(hdri) {
  const entry = (await phFiles(hdri.id)).hdri[hdri.res].hdr;
  const { width: w, height: h, data } = readHdr(readFileSync(await download(entry.url, join(SRC, hdri.id, `${hdri.res}.hdr`))));
  const lum = (i) => 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  let peak = 0;
  for (let i = 0; i < data.length; i += 3) if (lum(i) > lum(peak)) peak = i;
  const sunX = (peak / 3) % w;
  const sunY = Math.floor(peak / 3 / w);

  const dir = (x, y) => {
    const phi = ((x + 0.5) / w - 0.5) * 2 * Math.PI;
    const el = (0.5 - (y + 0.5) / h) * Math.PI;
    return [Math.cos(el) * Math.cos(phi), Math.sin(el), Math.cos(el) * Math.sin(phi)];
  };
  const sun = dir(sunX, sunY);
  const near = [];
  for (let y = 0; y < h / 2; y++) for (let x = 0; x < w; x++) {
    const d = dir(x, y);
    const angle = (Math.acos(Math.min(1, d[0] * sun[0] + d[1] * sun[1] + d[2] * sun[2])) * 180) / Math.PI;
    if (angle < 12) near.push([(y * w + x) * 3, angle, d[1]]);
  }
  const ring = near.filter(([, a]) => a > 3 && a < 5).map(([i]) => lum(i)).sort((a, b) => a - b);
  const cap = ring[Math.floor(ring.length / 2)] * 1.5;
  const sunE = [0, 0, 0];
  for (const [i, , sinEl] of near) {
    const l = lum(i);
    if (l <= cap) continue;
    const omega = ((2 * Math.PI) / w) * (Math.PI / h) * Math.sqrt(1 - sinEl ** 2);
    for (let c = 0; c < 3; c++) { sunE[c] += data[i + c] * (1 - cap / l) * omega; data[i + c] *= cap / l; }
  }
  // Irradiance on flat ground from the remaining sky, then its bounce as the lower hemisphere.
  const skyE = [0, 0, 0];
  for (let y = 0; y < h / 2; y++) {
    const el = (0.5 - (y + 0.5) / h) * Math.PI;
    const weight = Math.sin(el) * Math.cos(el) * ((2 * Math.PI) / w) * (Math.PI / h);
    for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) skyE[c] += data[(y * w + x) * 3 + c] * weight;
  }
  const albedo = [0.13, 0.12, 0.09];
  // Turn the panorama so the sun sits left of the road, which runs towards -Z (u = 0.25).
  const targetU = (0.25 - hdri.sunLeftOfRoadDeg / 360 + 1) % 1;
  const shift = Math.round(targetU * w) - sunX;
  const out = new Float32Array(data.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + ((x + shift + w) % w)) * 3;
    for (let c = 0; c < 3; c++) out[o + c] = y < h / 2 ? data[(y * w + x) * 3 + c] : (albedo[c] * skyE[c]) / Math.PI;
  }
  writeFileSync(join(OUT, `sky_${hdri.name}.hdr`), writeHdr(w, h, out));
  const meta = {
    sunDirection: dir((sunX + shift + w) % w, sunY),
    sunIrradiance: sunE,
    skyIrradiance: skyE,
    sunElevationDeg: (Math.asin(sun[1]) * 180) / Math.PI,
  };
  writeFileSync(join(OUT, `sky_${hdri.name}.json`), JSON.stringify(meta, null, 2));
  console.log(`  ${hdri.name}`, JSON.stringify(meta));
}

// ---------------------------------------------------------------- plants

/** Groups triangles into connected pieces: one per leaf, twig or stem. */
function pieces(position, index) {
  const ids = new Map();
  const weld = new Uint32Array(position.length / 3);
  for (let v = 0; v < weld.length; v++) {
    const key = `${position[v * 3].toFixed(5)},${position[v * 3 + 1].toFixed(5)},${position[v * 3 + 2].toFixed(5)}`;
    if (!ids.has(key)) ids.set(key, ids.size);
    weld[v] = ids.get(key);
  }
  const parent = Uint32Array.from({ length: ids.size }, (_, i) => i);
  const find = (a) => { while (parent[a] !== a) a = parent[a] = parent[parent[a]]; return a; };
  for (let i = 0; i < index.length; i += 3) {
    const a = find(weld[index[i]]);
    parent[find(weld[index[i + 1]])] = a;
    parent[find(weld[index[i + 2]])] = a;
  }
  const groups = new Map();
  for (let i = 0; i < index.length; i += 3) {
    const root = find(weld[index[i]]);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(index[i], index[i + 1], index[i + 2]);
  }
  return [...groups.values()];
}

const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

function reduce(prim, budget, isLeaf) {
  const position = prim.getAttribute('POSITION').getArray().slice();
  let index = Uint32Array.from(prim.getIndices().getArray());
  if (isLeaf) {
    const rnd = random(7);
    const all = pieces(position, index).map((g) => [rnd(), g]).sort((a, b) => a[0] - b[0]).map(([, g]) => g);
    const perLeaf = index.length / 3 / all.length;
    // Simplify each leaf first, then drop whole leaves and enlarge the survivors.
    if (perLeaf > 4) {
      const target = Math.max(2 * all.length, budget) * 3;
      index = MeshoptSimplifier.simplifySloppy(index, position, 3, null, Math.min(target, index.length), 1)[0];
    }
    const left = pieces(position, index).map((g) => [rnd(), g]).sort((a, b) => a[0] - b[0]).map(([, g]) => g);
    const kept = [];
    let count = 0;
    for (let g of left) {
      if (count >= budget) break;
      // Some scans have most of their leaves in one connected piece.
      if (g.length / 3 > budget / 3) g = [...MeshoptSimplifier.simplifySloppy(Uint32Array.from(g), position, 3, null, Math.floor(budget / 3) * 3, 1)[0]];
      if (!g.length) continue;
      kept.push(g); count += g.length / 3;
    }
    const grow = Math.min(5, Math.sqrt(left.length / kept.length));
    const done = new Set();
    for (const g of kept) {
      const c = [0, 0, 0];
      for (const v of g) for (let k = 0; k < 3; k++) c[k] += position[v * 3 + k] / g.length;
      for (const v of g) if (!done.has(v)) { done.add(v); for (let k = 0; k < 3; k++) position[v * 3 + k] = c[k] + (position[v * 3 + k] - c[k]) * grow; }
    }
    index = Uint32Array.from(kept.flat());
  } else {
    index = MeshoptSimplifier.simplify(index, position, 3, Math.min(budget * 3, index.length), 0.05, ['Prune'])[0];
    if (index.length / 3 > budget * 1.3) index = MeshoptSimplifier.simplifySloppy(index, position, 3, null, budget * 3, 1)[0];
  }
  return { position, normal: prim.getAttribute('NORMAL').getArray(), uv: prim.getAttribute('TEXCOORD_0').getArray(), index };
}

async function buildPlants() {
  await MeshoptSimplifier.ready;
  await MeshoptEncoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  for (const plant of plants) {
    if (only.length && !only.includes(plant.id)) continue;
    const { gltf } = (await phFiles(plant.id)).gltf['1k'];
    const file = await download(gltf.url, join(SRC, plant.id, `${plant.id}.gltf`));
    await Promise.all(Object.entries(gltf.include).map(([path, f]) => download(f.url, join(SRC, plant.id, path))));
    const source = await io.read(file);
    const doc = new Document();
    const buffer = doc.createBuffer();
    const scene = doc.createScene();
    for (const name of plant.nodes) {
      const node = source.getRoot().listNodes().find((n) => n.getName() === name);
      if (!node) throw new Error(`${name} is missing`);
      plantLods.forEach((lod, level) => {
        const parts = node.getMesh().listPrimitives().map((prim) => {
          const material = prim.getMaterial().getName();
          const leaf = material.endsWith('_leaves');
          const budget = leaf ? lod.leaves : material.endsWith('_twigs') ? lod.wood * 0.4 : lod.wood;
          return { leaf, ...reduce(prim, Math.round(budget * (plant.detail ?? 1)), leaf || material.endsWith('_twigs')) };
        });
        // One mesh per plant and LOD. The vertex colour's red channel marks leaves, for light bleeding through.
        const P = [], N = [], U = [], C = [], I = [];
        for (const part of parts) {
          const map = new Map();
          for (const v of part.index) {
            if (!map.has(v)) {
              map.set(v, P.length / 3);
              P.push(...part.position.slice(v * 3, v * 3 + 3));
              N.push(...part.normal.slice(v * 3, v * 3 + 3));
              U.push(...part.uv.slice(v * 2, v * 2 + 2));
              C.push(part.leaf ? 255 : 0, 0, 0, 255);
            }
            I.push(map.get(v));
          }
        }
        const attribute = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
        const prim = doc.createPrimitive()
          .setAttribute('POSITION', attribute('VEC3', new Float32Array(P)))
          .setAttribute('NORMAL', attribute('VEC3', new Float32Array(N)))
          .setAttribute('TEXCOORD_0', attribute('VEC2', new Float32Array(U)))
          .setAttribute('COLOR_0', attribute('VEC4', new Uint8Array(C)).setNormalized(true))
          .setIndices(attribute('SCALAR', new Uint32Array(I)));
        const id = `${name.replace('_LOD0', '')}_lod${level}`;
        scene.addChild(doc.createNode(id).setMesh(doc.createMesh(id).addPrimitive(prim)));
        console.log(`  ${id}: ${I.length / 3} triangles`);
      });
    }
    await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
    const glb = await io.writeBinary(doc);
    writeFileSync(join(OUT, `${plant.id}.glb`), glb);
    console.log(`  ${plant.id}.glb ${kb(glb.length)}`);
    const map = (kind) => join(SRC, plant.id, 'textures', `${plant.id}_${kind}_1k.jpg`);
    await ktx2(await cutout(map('diff'), await alphaMap(plant.id)), `${plant.id}_color`, 'color');
  }
}

/** Poly Haven ships leaf outlines as a separate map that its glTF does not reference. */
async function alphaMap(id) {
  const { url } = (await phFiles(id)).Alpha['1k'].png;
  return download(url, join(SRC, id, 'textures', `${id}_alpha_1k.png`));
}
/** Colour plus alpha, with the colour bled outwards so smaller mip levels do not get dark edges. */
async function cutout(color, alpha) {
  const { data: rgb, info } = await sharp(color).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const raw = { width: info.width, height: info.height, channels: 4 };
  const a = await sharp(alpha).resize(info.width, info.height).toColourspace('b-w').extractChannel(0).raw().toBuffer();
  const out = Buffer.alloc(a.length * 4), pre = Buffer.alloc(a.length * 4);
  for (let i = 0; i < a.length; i++) {
    for (let c = 0; c < 3; c++) { out[i * 4 + c] = rgb[i * 3 + c]; pre[i * 4 + c] = (rgb[i * 3 + c] * a[i]) / 255; }
    out[i * 4 + 3] = pre[i * 4 + 3] = a[i];
  }
  for (const radius of [2, 8, 40]) {
    const blur = await sharp(pre, { raw }).blur(radius).raw().toBuffer();
    for (let i = 0; i < a.length; i++) if (pre[i * 4 + 3] < 128 && blur[i * 4 + 3] > 4) {
      for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.min(255, (blur[i * 4 + c] * 255) / blur[i * 4 + 3]);
      if (radius < 40) { for (let c = 0; c < 3; c++) pre[i * 4 + c] = out[i * 4 + c]; pre[i * 4 + 3] = 255; }
    }
  }
  return sharp(out, { raw }).png().toBuffer();
}

/** The grass scan is only fetched here; tools/bake-grass.mjs renders it to a card texture. */
async function fetchGrass() {
  const { gltf } = (await phFiles(grassScan)).gltf['1k'];
  await download(gltf.url, join(SRC, grassScan, `${grassScan}.gltf`));
  await Promise.all(Object.entries(gltf.include).map(([path, f]) => download(f.url, join(SRC, grassScan, path))));
  const color = join(SRC, grassScan, 'textures', `${grassScan}_diff_1k.jpg`);
  writeFileSync(join(SRC, 'grass_cutout.png'), await cutout(color, await alphaMap(grassScan)));
}

// ---------------------------------------------------------------- credits

async function buildCredits() {
  const rows = [];
  const polyhaven = async (id, use) => {
    const info = await json(`https://api.polyhaven.com/info/${id}`, join(SRC, 'meta', `${id}.info.json`));
    rows.push({ name: info.name, use, author: Object.keys(info.authors).join(', '), url: `https://polyhaven.com/a/${id}`, license: 'CC0' });
  };
  for (const s of skies) await polyhaven(s.id, `Sky and light: ${s.name}`);
  for (const t of textures) {
    if (t.from === 'polyhaven') await polyhaven(t.id, `Texture: ${t.out}`);
    else rows.push({ name: t.id, use: `Texture: ${t.out}`, author: 'Lennart Demes (ambientCG)', url: `https://ambientcg.com/a/${t.id}`, license: 'CC0' });
  }
  for (const p of plants) await polyhaven(p.id, 'Trees and scrub');
  await polyhaven(grassScan, 'Grass');
  rows.push({ name: 'Generic hand', use: "Rider's gloves (reshaped)", author: 'Amazon, WebXR Input Profiles', url: 'https://github.com/immersive-web/webxr-input-profiles', license: 'MIT' });
  writeFileSync('src/credits.json', JSON.stringify(rows, null, 2) + '\n');
  const table = rows.map((r) => `| ${r.name} | ${r.use} | ${r.author} | ${r.url} | ${r.license} |`).join('\n');
  const md = readFileSync('CREDITS.md', 'utf8');
  writeFileSync('CREDITS.md', md.replace(/## Third-party assets[\s\S]*?(?=\n## Libraries)/,
    `## Third-party assets\n\nGenerated by \`npm run assets\`. CC0 needs no attribution; it is given anyway.\n\n| Asset | Used for | Author | Source | License |\n|---|---|---|---|---|\n${table}\n`));
}

/** Painted by `tools/models/bike.py --gloves`. */
async function glove() {
  if (!existsSync(join(SRC, 'glove_color.png'))) return console.log('  gloves skipped: run tools/models/bike.py --gloves first');
  for (const kind of ['color', 'normal']) await ktx2(readFileSync(join(SRC, `glove_${kind}.png`)), `glove_${kind}`, kind);
}
/** Tar, cracks and stains, painted by a headless browser. Needs Playwright on NODE_PATH. */
async function damage() {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const [lane, lanes] = ['LANE', 'LANES'].map((n) => +readFileSync('src/world/layout.ts', 'utf8').match(new RegExp(`const ${n} = ([\\d.]+)`))[1]);
  const browser = await chromium.launch(), page = await browser.newPage();
  const code = readFileSync('tools/road-damage.js', 'utf8').replace('export ', '');
  const url = await page.evaluate(`${code}; paintDamage(${lane}, { width: ${lane * lanes}, length: 50 }).toDataURL()`);
  await browser.close();
  await ktx2(await sharp(Buffer.from(url.split(',')[1], 'base64')).flip().png().toBuffer(), 'road_damage', 'data');
}
const steps = {
  damage,
  glove,
  sky: async () => { for (const s of skies) await buildSky(s); },
  textures: async () => { for (const t of textures) if (!only.length || only.includes(t.out)) await buildTexture(t); },
  plants: async () => { await buildPlants(); if (!only.length || only.includes(grassScan)) await fetchGrass(); },
  credits: buildCredits,
};
// `textures:grass,dirt` limits the step to those outputs, so several can run side by side.
const wanted = process.argv.slice(2).map((a) => a.split(':')[0]);
const only = process.argv.slice(2).flatMap((a) => a.split(':')[1]?.split(',') ?? []);
for (const [name, run] of Object.entries(steps)) {
  if (wanted.length && !wanted.includes(name)) continue;
  console.log(name);
  await run();
}
