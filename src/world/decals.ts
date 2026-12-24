import { LANE, LANES } from './layout';

/** Metres covered by one repeat of the damage map: one carriageway wide, 50 m long. Painted by tools/road-damage.js with these sizes. */
export const DAMAGE = { width: LANE * LANES, length: 50 };
