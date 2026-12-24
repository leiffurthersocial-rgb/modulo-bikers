/** Everything downloaded from third parties. CREDITS.md is generated from this list. */

/** Lighting scenarios. Each becomes sky_<name>.hdr + .json; how it is exposed and graded is in src/scenarios.ts. */
export const skies = [
  { name: 'dusk', id: 'qwantani_sunrise_puresky', res: '2k', sunLeftOfRoadDeg: 75 },
  { name: 'lowsun', id: 'syferfontein_6d_clear_puresky', res: '2k', sunLeftOfRoadDeg: 50 },
];

/** size = output pixels. Metres per tile are set where the material is used. */
export const textures = [
  { out: 'asphalt', from: 'ambientcg', id: 'Asphalt031', size: 2048 },
  { out: 'asphalt_macro', from: 'polyhaven', id: 'aerial_asphalt_01', size: 1024, only: ['color'] },
  { out: 'grass', from: 'ambientcg', id: 'Grass004', size: 1024 },
  { out: 'dirt', from: 'polyhaven', id: 'park_dirt', size: 1024 },
  { out: 'shoulder', from: 'polyhaven', id: 'grass_path_3', size: 1024 },
  { out: 'concrete', from: 'ambientcg', id: 'Concrete034', size: 1024 },
  { out: 'galvanised', from: 'ambientcg', id: 'Metal038', size: 1024 },
  { out: 'leather', from: 'polyhaven', id: 'brown_leather', size: 1024, only: ['normal'] },
];

/** Leaves are real geometry in these scans. LODs drop leaves and enlarge the rest to keep the volume. */
export const plants = [
  { id: 'searsia_lucida', nodes: ['a', 'b', 'c', 'd'].map((v) => `searsia_lucida_${v}_LOD0`) },
  { id: 'searsia_burchellii', nodes: ['large', 'medium'].map((v) => `searsia_burchellii_${v}_LOD0`) },
  { id: 'wild_rooibos_bush', detail: 0.5, nodes: ['a', 'b', 'c'].map((v) => `wild_rooibos_bush_${v}`) },
];
export const plantLods = [
  { leaves: 3600, wood: 900 },
  { leaves: 480, wood: 130 },
  { leaves: 110, wood: 24 },
];
export const grassScan = 'grass_medium_02';
