// Global block registry. IDs are stable (saves depend on them).
// Colours are NOT fixed here: every planet repaints the atlas with its own palette.

export const B = {
  AIR: 0,
  STONE: 1,
  SOIL: 2,
  TOP0: 3,
  TOP1: 4,
  TOP2: 5,
  TOP3: 6,
  SAND: 7,
  ICE: 8,
  LIQUID: 9,
  TRUNK0: 10,
  CANOPY0: 11,
  TRUNK1: 12,
  CANOPY1: 13,
  FERROX: 14, // common metal ore
  LUMITE: 15, // glowing fuel ore
  QUANTIUM: 16, // rare rift ore, warp fuel
  CORE: 17, // unbreakable bottom
  RIFT: 18, // rift crystal (decor, drops quantium shards sometimes)
  HULL: 19,
  GLASS: 20,
  LAMP: 21,
  FLOOR: 22,
  PANEL: 23,
  TRIM: 24,
  BASALT: 25,
  SHROOM: 26,
  PAD: 27, // landing / docking pad
  TERMINAL: 28, // station interaction block (market, shipyard)
  SHIPYARD: 29,
} as const;
export type BlockId = number;

export interface BlockDef {
  id: number;
  name: string;
  solid: boolean;
  transparent: boolean; // rendered in the second (alpha) pass, doesn't cull neighbours
  liquid?: boolean;
  emissive?: boolean;
  hardness: number; // seconds to mine; Infinity = unbreakable
  tile: number; // atlas tile index (all faces)
  tileTop?: number;
  tileSide?: number;
  value: number; // base credit value
  drops?: number; // block id dropped (default self)
  placeable: boolean;
}

const defs: BlockDef[] = [];
function def(d: Partial<BlockDef> & { id: number; name: string }) {
  defs[d.id] = {
    solid: true,
    transparent: false,
    hardness: 0.4,
    tile: d.id,
    value: 1,
    placeable: true,
    ...d,
  } as BlockDef;
}

def({ id: B.AIR, name: 'Void', solid: false, transparent: true, hardness: 0, placeable: false, value: 0 });
def({ id: B.STONE, name: 'Stone', hardness: 0.6 });
def({ id: B.SOIL, name: 'Regolith', hardness: 0.3 });
def({ id: B.TOP0, name: 'Turf', hardness: 0.3, drops: B.SOIL, tileSide: 30 });
def({ id: B.TOP1, name: 'Turf', hardness: 0.3, drops: B.SOIL, tileSide: 31 });
def({ id: B.TOP2, name: 'Turf', hardness: 0.3, drops: B.SOIL });
def({ id: B.TOP3, name: 'Turf', hardness: 0.3, drops: B.SOIL });
def({ id: B.SAND, name: 'Dust', hardness: 0.25 });
def({ id: B.ICE, name: 'Frost', hardness: 0.35, value: 2 });
def({ id: B.LIQUID, name: 'Liquid', solid: false, transparent: true, liquid: true, hardness: Infinity, placeable: false, value: 0 });
def({ id: B.TRUNK0, name: 'Stalk', hardness: 0.45, value: 2 });
def({ id: B.CANOPY0, name: 'Frond', hardness: 0.15, transparent: false, value: 1 });
def({ id: B.TRUNK1, name: 'Stalk', hardness: 0.45, value: 2 });
def({ id: B.CANOPY1, name: 'Frond', hardness: 0.15, value: 1 });
def({ id: B.FERROX, name: 'Ferrox Ore', hardness: 0.9, value: 6 });
def({ id: B.LUMITE, name: 'Lumite Ore', hardness: 1.0, value: 12, emissive: true });
def({ id: B.QUANTIUM, name: 'Quantium', hardness: 1.4, value: 40, emissive: true });
def({ id: B.CORE, name: 'Planet Core', hardness: Infinity, placeable: false, value: 0 });
def({ id: B.RIFT, name: 'Rift Crystal', hardness: 0.8, value: 18, emissive: true, transparent: true });
def({ id: B.HULL, name: 'Hull Plate', hardness: 0.8, value: 8 });
def({ id: B.GLASS, name: 'Glass', hardness: 0.3, transparent: true, value: 4 });
def({ id: B.LAMP, name: 'Lamp', hardness: 0.3, emissive: true, value: 10 });
def({ id: B.FLOOR, name: 'Deck Plate', hardness: 0.8, value: 6 });
def({ id: B.PANEL, name: 'Wall Panel', hardness: 0.8, value: 6 });
def({ id: B.TRIM, name: 'Trim', hardness: 0.8, value: 6 });
def({ id: B.BASALT, name: 'Basalt', hardness: 0.7 });
def({ id: B.SHROOM, name: 'Cap', hardness: 0.2, value: 2 });
def({ id: B.PAD, name: 'Landing Pad', hardness: 1.2, value: 10, emissive: true });
def({ id: B.TERMINAL, name: 'Trade Terminal', hardness: Infinity, placeable: false, emissive: true, value: 0 });
def({ id: B.SHIPYARD, name: 'Shipyard Console', hardness: Infinity, placeable: false, emissive: true, value: 0 });

export const BLOCKS: readonly BlockDef[] = defs;
export const NUM_TILES = 32; // 8 x 4 atlas of 8x8 tiles
export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 4;
export const TILE_PX = 8;

export function isSolid(id: number): boolean {
  return id !== 0 && defs[id] !== undefined && defs[id].solid;
}
export function isOpaque(id: number): boolean {
  return id !== 0 && defs[id] !== undefined && !defs[id].transparent;
}
export function tileFor(id: number, face: number): number {
  // face: 0 +x,1 -x,2 +y,3 -y,4 +z,5 -z
  const d = defs[id];
  if (!d) return 0;
  if (face === 2) return d.tileTop ?? d.tile;
  if (face === 3) return d.tileTop !== undefined || d.tileSide !== undefined ? (id >= B.TOP0 && id <= B.TOP3 ? B.SOIL : d.tile) : d.tile;
  return d.tileSide ?? d.tile;
}
