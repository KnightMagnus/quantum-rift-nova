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
  // ---- natural worlds expansion (append only) ----
  MUD: 30,
  CLAY: 31,
  STRATA_A: 32,
  STRATA_B: 33,
  SALT: 34,
  GRAVEL: 35,
  MOSS: 36,
  VINE: 37,
  BONE: 38,
  OBSIDIAN: 39,
  TAR: 40,
  CORAL: 41,
  KELP: 42,
  SNOW: 43,
  PERMAFROST: 44,
  GLASSAND: 45,
  BULB: 46,
  CANOPY2: 47,
  ROOT: 48,
  CRYSTAL: 49,
  METEORITE: 50,
  RUIN: 51,
  MAGMA: 52,
  AURIC: 53,
  DRYGRASS: 54,
  GILL: 55,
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
  tileBottom?: number;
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
// Tiles 56..63 are side faces (atlas row 7); block ids must stay below 56 to keep tile = id.
export const TILE_SIDE = { TOP0: 56, TOP1: 57, TOP2: 58, TOP3: 59, MOSS: 60, SNOW: 61, DRYGRASS: 62, BASALT_TOP: 63 } as const;
def({ id: B.TOP0, name: 'Turf', hardness: 0.3, drops: B.SOIL, tileSide: TILE_SIDE.TOP0, tileBottom: B.SOIL });
def({ id: B.TOP1, name: 'Turf', hardness: 0.3, drops: B.SOIL, tileSide: TILE_SIDE.TOP1, tileBottom: B.SOIL });
def({ id: B.TOP2, name: 'Turf', hardness: 0.3, drops: B.SOIL, tileSide: TILE_SIDE.TOP2, tileBottom: B.SOIL });
def({ id: B.TOP3, name: 'Turf', hardness: 0.3, drops: B.SOIL, tileSide: TILE_SIDE.TOP3, tileBottom: B.SOIL });
def({ id: B.SAND, name: 'Dust', hardness: 0.25 });
def({ id: B.ICE, name: 'Ice', hardness: 0.35, value: 2 });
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
def({ id: B.BASALT, name: 'Basalt', hardness: 0.7, tileTop: TILE_SIDE.BASALT_TOP, tileBottom: TILE_SIDE.BASALT_TOP });
def({ id: B.SHROOM, name: 'Cap', hardness: 0.2, value: 2 });
def({ id: B.PAD, name: 'Landing Pad', hardness: 1.2, value: 10, emissive: true });
def({ id: B.TERMINAL, name: 'Trade Terminal', hardness: Infinity, placeable: false, emissive: true, value: 0 });
def({ id: B.SHIPYARD, name: 'Shipyard Console', hardness: Infinity, placeable: false, emissive: true, value: 0 });
def({ id: B.MUD, name: 'Mud', hardness: 0.3 });
def({ id: B.CLAY, name: 'Clay', hardness: 0.35, value: 2 });
def({ id: B.STRATA_A, name: 'Banded Stone', hardness: 0.6, drops: B.STONE });
def({ id: B.STRATA_B, name: 'Ochre Stone', hardness: 0.6, drops: B.STONE });
def({ id: B.SALT, name: 'Salt Crust', hardness: 0.3, value: 3 });
def({ id: B.GRAVEL, name: 'Gravel', hardness: 0.3 });
def({ id: B.MOSS, name: 'Moss', hardness: 0.3, drops: B.SOIL, tileSide: TILE_SIDE.MOSS, tileBottom: B.SOIL });
def({ id: B.VINE, name: 'Vine', hardness: 0.1, transparent: true, value: 2 });
def({ id: B.BONE, name: 'Fossil Bone', hardness: 0.7, value: 5 });
def({ id: B.OBSIDIAN, name: 'Obsidian', hardness: 1.6, value: 4 });
def({ id: B.TAR, name: 'Tar', solid: false, liquid: true, hardness: Infinity, placeable: false, value: 0 });
def({ id: B.CORAL, name: 'Coral', hardness: 0.3, value: 3 });
def({ id: B.KELP, name: 'Kelp', hardness: 0.1, transparent: true, value: 2 });
def({ id: B.SNOW, name: 'Snow', hardness: 0.2, drops: B.ICE, tileSide: TILE_SIDE.SNOW, tileBottom: B.PERMAFROST });
def({ id: B.PERMAFROST, name: 'Permafrost', hardness: 0.5 });
def({ id: B.GLASSAND, name: 'Shard Sand', hardness: 0.3, value: 2 });
def({ id: B.BULB, name: 'Glow Bulb', hardness: 0.15, emissive: true, value: 4 });
def({ id: B.CANOPY2, name: 'Frond', hardness: 0.15, value: 1 });
def({ id: B.ROOT, name: 'Root', hardness: 0.45, value: 2 });
def({ id: B.CRYSTAL, name: 'Geode Crystal', hardness: 0.8, transparent: true, emissive: true, value: 9 });
def({ id: B.METEORITE, name: 'Meteoric Iron', hardness: 1.5, value: 30 });
def({ id: B.RUIN, name: 'Ancient Stone', hardness: 1.0, value: 5 });
def({ id: B.MAGMA, name: 'Magma Rock', hardness: 0.8, emissive: true, value: 3 });
def({ id: B.AURIC, name: 'Auric Ore', hardness: 1.2, value: 22, emissive: true });
def({ id: B.DRYGRASS, name: 'Dry Turf', hardness: 0.3, drops: B.SOIL, tileSide: TILE_SIDE.DRYGRASS, tileBottom: B.SOIL });
def({ id: B.GILL, name: 'Glow Gill', hardness: 0.2, emissive: true, value: 3 });

/** Plant-like blocks (scanner logs these as flora). */
export const FLORA_BLOCKS: ReadonlySet<number> = new Set<number>([B.TRUNK0, B.TRUNK1, B.CANOPY0, B.CANOPY1, B.SHROOM, B.VINE, B.KELP, B.BULB, B.CANOPY2, B.ROOT, B.GILL, B.CORAL]);

export const BLOCKS: readonly BlockDef[] = defs;
export const NUM_TILES = 64; // 8 x 8 atlas of 8x8 tiles
export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 8;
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
  if (face === 3) return d.tileBottom ?? d.tile;
  return d.tileSide ?? d.tile;
}
