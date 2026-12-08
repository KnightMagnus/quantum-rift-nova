import { B, BLOCKS } from '../core/blocks';
import { ITEM } from '../core/state';
import type { Economy } from '../core/universe';

// Commodity catalogue. Ids: mined/placed blocks keep their block id, items are 200+, trade goods are 300+.
// Economies produce some goods (cheap there) and consume others (expensive there).

export type GoodKind = 'ore' | 'organic' | 'build' | 'trade' | 'item';

export interface Good {
  id: number;
  name: string;
  base: number; // base credit price
  kind: GoodKind;
  produced: Economy[];
  consumed: Economy[];
  /** Trade goods take ship cargo space. Blocks ride in the suit pack, items in their own racks. */
  cargo: boolean;
  /** Every station stocks it for sale (otherwise only stations that produce it, plus a seeded few). */
  everywhere?: boolean;
  desc?: string;
}

export const TG = {
  NANO_WEAVE: 300,
  SPORE_WINE: 301,
  COOLANT: 302,
  RIFT_GLASS: 303,
  MED_GEL: 304,
  ION_CELLS: 305,
  HYDRO_SEEDS: 306,
  ALLOY: 307,
  DATA_CORES: 308,
  VOID_SILK: 309,
  SALVAGE: 310,
  SILVERFIN: 311,
  GLASSFIN: 312,
  ACID_EEL: 313,
  EMBER_CARP: 314,
  STORM_CRYSTAL: 315,
} as const;

const g = (id: number, name: string, base: number, kind: GoodKind, produced: Economy[], consumed: Economy[], extra: Partial<Good> = {}): Good => ({
  id,
  name,
  base,
  kind,
  produced,
  consumed,
  cargo: kind === 'trade',
  ...extra,
});

const BUILD_STOCK: [number, number, Economy][] = [
  ...[B.HULL_WHITE, B.HULL_DARK, B.HULL_RED, B.HULL_ORANGE, B.HULL_YELLOW, B.HULL_GREEN, B.HULL_BLUE, B.HULL_VIOLET].map((id): [number, number, Economy] => [id, 11, 'Industrial']),
  [B.CONCRETE, 4, 'Industrial'],
  [B.PLASTER, 4, 'Agrarian'],
  [B.BRICK, 5, 'Agrarian'],
  [B.GRATING, 6, 'Industrial'],
  [B.GLASS_FRAMED, 8, 'High Tech'],
  [B.GLASS_TINTED, 8, 'High Tech'],
  [B.PLANKS, 3, 'Agrarian'],
  [B.PILLAR, 5, 'Industrial'],
  [B.BEAM, 6, 'Industrial'],
  [B.STAIRS, 6, 'Industrial'],
  [B.SLAB_CONCRETE, 3, 'Industrial'],
  [B.SLAB_DECK, 4, 'Industrial'],
  [B.LADDER, 4, 'Frontier'],
  [B.RAILING, 4, 'Industrial'],
  [B.PIPE, 4, 'Industrial'],
  [B.CRATE, 5, 'Agrarian'],
  [B.CRATE_METAL, 7, 'Industrial'],
  [B.SCREEN, 18, 'High Tech'],
  [B.SIGN, 5, 'Industrial'],
  [B.PLANT_POT, 6, 'Agrarian'],
  ...[B.LAMP_WHITE, B.LAMP_AMBER, B.LAMP_RED, B.LAMP_GREEN, B.LAMP_BLUE, B.LAMP_VIOLET, B.LAMP_CYAN].map((id): [number, number, Economy] => [id, 15, 'High Tech']),
  [B.STRIP_CYAN, 8, 'High Tech'],
  [B.STRIP_AMBER, 8, 'High Tech'],
  [B.GLOW_PINK, 10, 'High Tech'],
  [B.GLOW_LIME, 10, 'High Tech'],
  [B.DOOR, 14, 'Industrial'],
  [B.AIRLOCK, 22, 'High Tech'],
  [B.HATCH, 14, 'Industrial'],
  [B.BASE_COMPUTER, 120, 'High Tech'],
];

const bn = (id: number) => BLOCKS[id]?.name ?? `Block ${id}`;

export const GOODS: Good[] = [
  // raw materials you mine
  g(B.STONE, bn(B.STONE), 1, 'ore', ['Mining'], []),
  g(B.SOIL, bn(B.SOIL), 1, 'ore', [], ['Agrarian']),
  g(B.SAND, bn(B.SAND), 1, 'ore', [], ['Industrial']),
  g(B.BASALT, bn(B.BASALT), 2, 'ore', ['Mining'], ['Industrial']),
  g(B.ICE, bn(B.ICE), 3, 'ore', ['Frontier', 'Mining'], ['Agrarian', 'High Tech']),
  g(B.FERROX, bn(B.FERROX), 8, 'ore', ['Mining'], ['Industrial', 'Frontier']),
  g(B.LUMITE, bn(B.LUMITE), 16, 'ore', ['Mining'], ['Industrial', 'High Tech']),
  g(B.QUANTIUM, bn(B.QUANTIUM), 55, 'ore', [], ['Rift Research', 'High Tech']),
  g(B.RIFT, bn(B.RIFT), 24, 'ore', [], ['Rift Research']),
  g(B.TRUNK0, bn(B.TRUNK0), 3, 'organic', ['Agrarian'], ['Industrial', 'Frontier']),
  g(B.TRUNK1, bn(B.TRUNK1) + ' (pale)', 3, 'organic', ['Agrarian'], ['Industrial', 'Frontier']),
  g(B.SHROOM, bn(B.SHROOM), 4, 'organic', ['Agrarian'], ['High Tech', 'Mining']),
  // building blocks: stocked everywhere so players can build in their hab
  g(B.HULL, bn(B.HULL), 10, 'build', ['Industrial'], [], { everywhere: true }),
  g(B.PANEL, bn(B.PANEL), 8, 'build', ['Industrial'], [], { everywhere: true }),
  g(B.FLOOR, bn(B.FLOOR), 8, 'build', ['Industrial'], [], { everywhere: true }),
  g(B.TRIM, bn(B.TRIM), 8, 'build', ['Industrial'], [], { everywhere: true }),
  g(B.GLASS, bn(B.GLASS), 6, 'build', ['High Tech'], [], { everywhere: true }),
  g(B.LAMP, bn(B.LAMP), 14, 'build', ['High Tech'], [], { everywhere: true }),
  g(B.PAD, bn(B.PAD), 16, 'build', ['Industrial'], [], { everywhere: true }),
  // building expansion: every placeable building block is sold at trade terminals
  ...BUILD_STOCK.map(([id, price, eco]) => g(id, bn(id), price, 'build', [eco], [], { everywhere: true })),
  // trade goods (cargo)
  g(TG.NANO_WEAVE, 'Nano Weave', 140, 'trade', ['High Tech'], ['Frontier', 'Agrarian'], { desc: 'Self-mending fabric spun by assembler swarms.' }),
  g(TG.SPORE_WINE, 'Spore Wine', 60, 'trade', ['Agrarian'], ['Mining', 'Industrial', 'Frontier'], { desc: 'Fermented cap spores. Fizzes in vacuum.' }),
  g(TG.COOLANT, 'Coolant Gel', 45, 'trade', ['Industrial'], ['Rift Research', 'Mining', 'High Tech'], { desc: 'Keeps reactors and drill heads from cooking.' }),
  g(TG.RIFT_GLASS, 'Rift Glass', 220, 'trade', ['Rift Research'], ['High Tech', 'Industrial'], { desc: 'Quantium fused into lenses that bend light sideways.' }),
  g(TG.MED_GEL, 'Med Gel', 90, 'trade', ['High Tech'], ['Mining', 'Frontier', 'Rift Research'], { desc: 'Seals wounds, suits and the occasional hull leak.' }),
  g(TG.ION_CELLS, 'Ion Cells', 70, 'trade', ['Industrial'], ['Agrarian', 'Frontier', 'Mining'], { desc: 'Rechargeable power bricks for colony gear.' }),
  g(TG.HYDRO_SEEDS, 'Hydro Seeds', 35, 'trade', ['Agrarian'], ['Mining', 'Industrial', 'Frontier'], { desc: 'Fast crops for tanks and domes.' }),
  g(TG.ALLOY, 'Alloy Ingots', 50, 'trade', ['Industrial', 'Mining'], ['High Tech', 'Agrarian', 'Frontier'], { desc: 'Ferrox-lumite bar stock.' }),
  g(TG.DATA_CORES, 'Data Cores', 180, 'trade', ['High Tech', 'Rift Research'], ['Frontier', 'Industrial'], { desc: 'Survey archives and star charts.' }),
  g(TG.VOID_SILK, 'Void Silk', 260, 'trade', ['Frontier'], ['High Tech', 'Agrarian'], { desc: 'Spun by things that live between stars. Nobody asks how it is caught.' }),
  g(TG.SALVAGE, 'Hull Salvage', 30, 'trade', [], ['Industrial', 'Mining'], { desc: 'Scrap from wrecks. Somebody wants it.' }),
  // fish (caught with the line, X)
  g(TG.SILVERFIN, 'Silverfin', 24, 'trade', [], ['Mining', 'Industrial', 'Frontier'], { desc: 'Common in any open water. Good grilled.' }),
  g(TG.GLASSFIN, 'Glassfin', 85, 'trade', [], ['High Tech', 'Agrarian'], { desc: 'You can see its heart beat through the scales.' }),
  g(TG.ACID_EEL, 'Acid Eel', 60, 'trade', [], ['Rift Research', 'High Tech'], { desc: 'Lives in acid pools. Its skin makes a fine solvent.' }),
  g(TG.STORM_CRYSTAL, 'Storm Crystal', 140, 'trade', [], ['Rift Research', 'High Tech', 'Industrial'], { desc: 'Grows in minutes where a severe storm earths itself. Gone soon after.' }),
  g(TG.EMBER_CARP, 'Ember Carp', 170, 'trade', [], ['Industrial', 'Frontier', 'Agrarian'], { desc: 'Swims in lava. Stays warm for a week.' }),
  // consumables
  g(ITEM.WARP_CELL, 'Warp Cell', 160, 'item', ['Rift Research'], [], { everywhere: true, desc: 'One jump between stars.' }),
  g(ITEM.FUEL_CELL, 'Fuel Cell', 25, 'item', ['Industrial', 'Mining'], [], { everywhere: true, desc: 'Refills 40% of the ship tank, loaded automatically when fuel drops below 15%.' }),
  g(ITEM.SHIELD_CELL, 'Shield Cell', 40, 'item', ['High Tech'], [], { everywhere: true, desc: 'Fully recharges your suit shield (press R).' }),
];

const byId = new Map<number, Good>(GOODS.map((x) => [x.id, x]));

export function goodById(id: number): Good | undefined {
  return byId.get(id);
}

export function goodName(id: number): string {
  return byId.get(id)?.name ?? BLOCKS[id]?.name ?? `#${id}`;
}

export function isTradeGood(id: number): boolean {
  return id >= 300 && byId.has(id);
}

/** Trade-good units currently aboard (inventory entries that take ship cargo space). */
export function cargoUsed(inventory: Record<number, number>): number {
  let n = 0;
  for (const k in inventory) {
    const id = Number(k);
    if (byId.get(id)?.cargo) n += inventory[id] || 0;
  }
  return n;
}

/** Units of trade goods per ship cargo slot (a cargo bay part gives 8 slots). */
export const UNITS_PER_CARGO_SLOT = 1;
/** Trade-good units a ship can carry. Ships without a bay still squeeze a few crates into the cabin. */
export function cargoCapacity(cargoSlots: number): number {
  return Math.max(4, Math.floor(cargoSlots) * UNITS_PER_CARGO_SLOT);
}
