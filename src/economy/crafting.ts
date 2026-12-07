import { B } from '../core/blocks';

// Suit fabricator: turn mined materials into building blocks. Pure functions over an inventory record.

export interface Recipe {
  id: string;
  out: number;
  qty: number;
  inputs: [number, number][]; // [block/item id, count]
}

const r = (out: number, qty: number, ...inputs: [number, number][]): Recipe => ({ id: `${out}`, out, qty, inputs });

export const RECIPES: Recipe[] = [
  r(B.CONCRETE, 1, [B.STONE, 2]),
  r(B.SLAB_CONCRETE, 2, [B.CONCRETE, 1]),
  r(B.PILLAR, 2, [B.CONCRETE, 2]),
  r(B.PLASTER, 2, [B.STONE, 1], [B.SAND, 1]),
  r(B.BRICK, 2, [B.CLAY, 2]),
  r(B.GLASS, 1, [B.SAND, 2]),
  r(B.GLASS_FRAMED, 2, [B.GLASS, 2], [B.FERROX, 1]),
  r(B.GLASS_TINTED, 2, [B.GLASS, 2], [B.BASALT, 1]),
  r(B.PLANKS, 4, [B.TRUNK0, 1]),
  r(B.CRATE, 1, [B.PLANKS, 3]),
  r(B.HULL, 2, [B.FERROX, 1]),
  r(B.HULL_WHITE, 2, [B.FERROX, 1], [B.SALT, 1]),
  r(B.HULL_DARK, 2, [B.FERROX, 1], [B.BASALT, 1]),
  r(B.HULL_RED, 2, [B.FERROX, 1], [B.CLAY, 1]),
  r(B.HULL_ORANGE, 2, [B.FERROX, 1], [B.SAND, 1]),
  r(B.HULL_YELLOW, 2, [B.FERROX, 1], [B.SHROOM, 1]),
  r(B.HULL_GREEN, 2, [B.FERROX, 1], [B.MOSS, 1]),
  r(B.HULL_BLUE, 2, [B.FERROX, 1], [B.ICE, 1]),
  r(B.HULL_VIOLET, 2, [B.FERROX, 1], [B.RIFT, 1]),
  r(B.FLOOR, 2, [B.FERROX, 1]),
  r(B.PANEL, 2, [B.FERROX, 1]),
  r(B.TRIM, 2, [B.FERROX, 1]),
  r(B.SLAB_DECK, 2, [B.FLOOR, 1]),
  r(B.STAIRS, 2, [B.FLOOR, 2]),
  r(B.BEAM, 2, [B.FERROX, 1]),
  r(B.GRATING, 3, [B.FERROX, 1]),
  r(B.RAILING, 3, [B.FERROX, 1]),
  r(B.PIPE, 3, [B.FERROX, 1]),
  r(B.LADDER, 3, [B.PLANKS, 2]),
  r(B.CRATE_METAL, 1, [B.FERROX, 2]),
  r(B.SIGN, 2, [B.FERROX, 1]),
  r(B.PLANT_POT, 1, [B.CLAY, 1], [B.SOIL, 1]),
  r(B.LAMP, 2, [B.LUMITE, 1], [B.GLASS, 1]),
  r(B.LAMP_WHITE, 2, [B.LUMITE, 1], [B.GLASS, 1]),
  r(B.LAMP_AMBER, 2, [B.LUMITE, 1], [B.GLASS, 1]),
  r(B.LAMP_RED, 2, [B.LUMITE, 1], [B.GLASS, 1]),
  r(B.LAMP_GREEN, 2, [B.LUMITE, 1], [B.GLASS, 1]),
  r(B.LAMP_BLUE, 2, [B.LUMITE, 1], [B.GLASS, 1]),
  r(B.LAMP_VIOLET, 2, [B.LUMITE, 1], [B.GLASS, 1]),
  r(B.LAMP_CYAN, 2, [B.LUMITE, 1], [B.GLASS, 1]),
  r(B.STRIP_CYAN, 4, [B.LUMITE, 1], [B.FERROX, 1]),
  r(B.STRIP_AMBER, 4, [B.LUMITE, 1], [B.FERROX, 1]),
  r(B.GLOW_PINK, 2, [B.LUMITE, 1], [B.STONE, 1]),
  r(B.GLOW_LIME, 2, [B.LUMITE, 1], [B.STONE, 1]),
  r(B.SCREEN, 1, [B.LUMITE, 1], [B.GLASS, 1], [B.FERROX, 1]),
  r(B.DOOR, 1, [B.FERROX, 2]),
  r(B.AIRLOCK, 2, [B.FERROX, 3], [B.GLASS, 1]),
  r(B.HATCH, 1, [B.FERROX, 2]),
  r(B.BASE_COMPUTER, 1, [B.FERROX, 4], [B.LUMITE, 2], [B.GLASS, 2]),
];
// alternative stalk for planks (both tree kinds work)
RECIPES.splice(RECIPES.findIndex((x) => x.out === B.PLANKS) + 1, 0, { id: `${B.PLANKS}b`, out: B.PLANKS, qty: 4, inputs: [[B.TRUNK1, 1]] });

/** How many times the recipe can run with this inventory. */
export function craftable(inv: Record<number, number>, rec: Recipe): number {
  let n = Infinity;
  for (const [id, c] of rec.inputs) n = Math.min(n, Math.floor((inv[id] ?? 0) / c));
  return n === Infinity ? 0 : n;
}

/** Run a recipe up to `times`. Consumes inputs, adds outputs; returns the number of runs done. */
export function craft(inv: Record<number, number>, rec: Recipe, times = 1): number {
  const n = Math.min(Math.max(0, Math.floor(times)), craftable(inv, rec));
  if (n <= 0) return 0;
  for (const [id, c] of rec.inputs) {
    inv[id] -= c * n;
    if (inv[id] <= 0) delete inv[id];
  }
  inv[rec.out] = (inv[rec.out] ?? 0) + rec.qty * n;
  return n;
}
