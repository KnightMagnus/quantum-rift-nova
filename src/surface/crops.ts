// Planters: a plant pot the player places grows a crop of caps over time.

/** Seconds for a planter to ripen; a base doubles the speed. */
export const CROP_TIME = 300;
export function cropGrowth(elapsed: number, inBase: boolean) {
  return Math.min(1, Math.max(0, elapsed / (inBase ? CROP_TIME / 2 : CROP_TIME)));
}
