/**
 * What each view and shadow map draws. Detailed models cast only into the closest shadow map; the further
 * ones, whose texels are centimetres wide, draw a coarse stand-in that no camera ever sees.
 */
export const LAYER = { /** Everything ordinary. */ world: 0, /** Detailed, drawn by the camera and the closest shadow map. */ near: 4, /** Stand-ins for the further shadow maps. */ far: 5, /** Stand-ins for parts hidden from the camera, in the closest shadow map. */ hidden: 6 };
export const mask = (...layers: number[]) => layers.reduce((m, l) => m | (1 << l), 0);
