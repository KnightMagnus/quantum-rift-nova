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
  // ---- building expansion (append only). Tiles are decoupled from ids from here on. ----
  HULL_WHITE: 56,
  HULL_DARK: 57,
  HULL_RED: 58,
  HULL_ORANGE: 59,
  HULL_YELLOW: 60,
  HULL_GREEN: 61,
  HULL_BLUE: 62,
  HULL_VIOLET: 63,
  CONCRETE: 64,
  PLASTER: 65,
  BRICK: 66,
  GRATING: 67,
  GLASS_FRAMED: 68,
  GLASS_TINTED: 69,
  PLANKS: 70,
  PILLAR: 71,
  BEAM: 72,
  STAIRS: 73, // facing N (item); 74..76 = E,S,W variants
  STAIRS_E: 74,
  STAIRS_S: 75,
  STAIRS_W: 76,
  SLAB_CONCRETE: 77,
  SLAB_DECK: 78,
  LADDER: 79, // hugs the N wall (item); 80..82 = E,S,W
  LADDER_E: 80,
  LADDER_S: 81,
  LADDER_W: 82,
  RAILING: 83, // runs along X (item); 84 runs along Z
  RAILING_Z: 84,
  PIPE: 85, // vertical (item); 86 along X, 87 along Z
  PIPE_X: 86,
  PIPE_Z: 87,
  CRATE: 88,
  CRATE_METAL: 89,
  SCREEN: 90,
  SIGN: 91,
  PLANT_POT: 92,
  LAMP_WHITE: 93,
  LAMP_AMBER: 94,
  LAMP_RED: 95,
  LAMP_GREEN: 96,
  LAMP_BLUE: 97,
  LAMP_VIOLET: 98,
  LAMP_CYAN: 99,
  STRIP_CYAN: 100,
  STRIP_AMBER: 101,
  GLOW_PINK: 102,
  GLOW_LIME: 103,
  DOOR: 104, // closed, plane along X, lower half (item)
  DOOR_X_HI: 105,
  DOOR_Z_LO: 106,
  DOOR_Z_HI: 107,
  DOOR_X_LO_OPEN: 108,
  DOOR_X_HI_OPEN: 109,
  DOOR_Z_LO_OPEN: 110,
  DOOR_Z_HI_OPEN: 111,
  AIRLOCK: 112, // sliding airlock door (closed, item)
  AIRLOCK_OPEN: 113,
  HATCH: 114, // floor/ceiling hatch (closed, item)
  HATCH_OPEN: 115,
  BASE_COMPUTER: 116,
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
  /** Block light emitted, 0..15 per channel (flood-filled in the chunk worker). */
  light?: [number, number, number];
  /** Non-cube shape (drawn by the mesher's shape pass; never culls neighbours). */
  shape?: ShapeKind;
  /** 0..3 = N,E,S,W for directional shapes. */
  facing?: number;
  /** Alpha-tested but drawn in the opaque pass (gratings). */
  cutout?: boolean;
  /** Collision height (default 1) for solid shapes like slabs. */
  colH?: number;
  /** Lets air through for the pressurisation check even though it is solid. */
  leaky?: boolean;
  /** Can't be auto-stepped over (railings). */
  noStep?: boolean;
  climbable?: boolean;
  /** Variant of an inventory item (orientation / open state); hidden from menus, drops the item. */
  variantOf?: number;
  /** Build-menu category. */
  cat?: BuildCat;
}

export type ShapeKind = 'stairs' | 'slab' | 'ladder' | 'railing' | 'pipe' | 'pot' | 'strip' | 'door' | 'doorOpen' | 'airlockOpen' | 'hatch' | 'hatchOpen';
export type BuildCat = 'Structure' | 'Hull' | 'Glass' | 'Lights' | 'Doors' | 'Fixtures' | 'Natural';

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

let nextTile = 64;
/** Allocate a fresh atlas tile (row 8+). Tiles 0..55 = legacy block ids, 56..63 = legacy side faces. */
function T(): number {
  return nextTile++;
}

def({ id: B.AIR, name: 'Void', solid: false, transparent: true, hardness: 0, placeable: false, value: 0 });
def({ id: B.STONE, name: 'Stone', hardness: 0.6 });
def({ id: B.SOIL, name: 'Regolith', hardness: 0.3 });
// Tiles 56..63 are legacy side faces. Blocks with id >= 56 get explicit tiles from T().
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
def({ id: B.LUMITE, name: 'Lumite Ore', hardness: 1.0, value: 12, emissive: true , light: [7, 6, 3] });
def({ id: B.QUANTIUM, name: 'Quantium', hardness: 1.4, value: 40, emissive: true , light: [5, 3, 8] });
def({ id: B.CORE, name: 'Planet Core', hardness: Infinity, placeable: false, value: 0 });
def({ id: B.RIFT, name: 'Rift Crystal', hardness: 0.8, value: 18, emissive: true, transparent: true , light: [6, 3, 8] });
def({ id: B.HULL, name: 'Hull Plate', hardness: 0.8, value: 8 });
def({ id: B.GLASS, name: 'Glass', hardness: 0.3, transparent: true, value: 4 });
def({ id: B.LAMP, name: 'Lamp', hardness: 0.3, emissive: true, value: 10 , light: [13, 12, 9] });
def({ id: B.FLOOR, name: 'Deck Plate', hardness: 0.8, value: 6 });
def({ id: B.PANEL, name: 'Wall Panel', hardness: 0.8, value: 6 });
def({ id: B.TRIM, name: 'Trim', hardness: 0.8, value: 6 });
def({ id: B.BASALT, name: 'Basalt', hardness: 0.7, tileTop: TILE_SIDE.BASALT_TOP, tileBottom: TILE_SIDE.BASALT_TOP });
def({ id: B.SHROOM, name: 'Cap', hardness: 0.2, value: 2 });
def({ id: B.PAD, name: 'Landing Pad', hardness: 1.2, value: 10, emissive: true , light: [6, 4, 1] });
def({ id: B.TERMINAL, name: 'Trade Terminal', hardness: Infinity, placeable: false, emissive: true, value: 0 , light: [2, 8, 5] });
def({ id: B.SHIPYARD, name: 'Shipyard Console', hardness: Infinity, placeable: false, emissive: true, value: 0 , light: [2, 5, 8] });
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
def({ id: B.BULB, name: 'Glow Bulb', hardness: 0.15, emissive: true, value: 4 , light: [8, 8, 5] });
def({ id: B.CANOPY2, name: 'Frond', hardness: 0.15, value: 1 });
def({ id: B.ROOT, name: 'Root', hardness: 0.45, value: 2 });
def({ id: B.CRYSTAL, name: 'Geode Crystal', hardness: 0.8, transparent: true, emissive: true, value: 9 , light: [5, 5, 8] });
def({ id: B.METEORITE, name: 'Meteoric Iron', hardness: 1.5, value: 30 });
def({ id: B.RUIN, name: 'Ancient Stone', hardness: 1.0, value: 5 });
def({ id: B.MAGMA, name: 'Magma Rock', hardness: 0.8, emissive: true, value: 3 , light: [10, 5, 1] });
def({ id: B.AURIC, name: 'Auric Ore', hardness: 1.2, value: 22, emissive: true , light: [6, 5, 1] });
def({ id: B.DRYGRASS, name: 'Dry Turf', hardness: 0.3, drops: B.SOIL, tileSide: TILE_SIDE.DRYGRASS, tileBottom: B.SOIL });
def({ id: B.GILL, name: 'Glow Gill', hardness: 0.2, emissive: true, value: 3 , light: [5, 6, 3] });

// ---- building expansion ----
export const TILE = {} as Record<string, number>;
const S = 'Structure' as const;
const hullCols = ['WHITE', 'DARK', 'RED', 'ORANGE', 'YELLOW', 'GREEN', 'BLUE', 'VIOLET'] as const;
const hullNames = ['White', 'Graphite', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Violet'];
hullCols.forEach((c, i) => def({ id: B[`HULL_${c}`], name: `${hullNames[i]} Hull Plate`, hardness: 0.6, value: 9, tile: (TILE[`HULL_${c}`] = T()), cat: 'Hull' }));
for (const id of [B.HULL, B.PANEL, B.FLOOR, B.TRIM]) defs[id].cat = 'Hull';
def({ id: B.CONCRETE, name: 'Concrete', hardness: 0.6, value: 3, tile: (TILE.CONCRETE = T()), cat: S });
def({ id: B.PLASTER, name: 'Plaster', hardness: 0.4, value: 3, tile: (TILE.PLASTER = T()), cat: S });
def({ id: B.BRICK, name: 'Brick Panel', hardness: 0.6, value: 4, tile: (TILE.BRICK = T()), cat: S });
def({ id: B.GRATING, name: 'Metal Grating', hardness: 0.5, value: 5, tile: (TILE.GRATING = T()), cutout: true, leaky: true, cat: S });
def({ id: B.GLASS_FRAMED, name: 'Framed Glass', hardness: 0.4, value: 6, transparent: true, tile: (TILE.GLASS_FRAMED = T()), cat: 'Glass' });
def({ id: B.GLASS_TINTED, name: 'Tinted Glass', hardness: 0.4, value: 6, transparent: true, tile: (TILE.GLASS_TINTED = T()), cat: 'Glass' });
defs[B.GLASS].cat = 'Glass';
def({ id: B.PLANKS, name: 'Stalk Planks', hardness: 0.4, value: 2, tile: (TILE.PLANKS = T()), cat: S });
TILE.PILLAR_TOP = T();
def({ id: B.PILLAR, name: 'Pillar', hardness: 0.6, value: 4, tile: (TILE.PILLAR = T()), tileTop: TILE.PILLAR_TOP, tileBottom: TILE.PILLAR_TOP, cat: S });
def({ id: B.BEAM, name: 'Steel Beam', hardness: 0.7, value: 5, tile: (TILE.BEAM = T()), cat: S });
TILE.STAIRS = B.FLOOR;
['', '_E', '_S', '_W'].forEach((sfx, f) =>
  def({ id: B.STAIRS + f, name: 'Deck Stairs', hardness: 0.5, value: 5, tile: B.FLOOR, shape: 'stairs', facing: f, variantOf: f ? B.STAIRS : undefined, placeable: !f, cat: S }),
);
def({ id: B.SLAB_CONCRETE, name: 'Concrete Slab', hardness: 0.4, value: 2, tile: TILE.CONCRETE, shape: 'slab', colH: 0.5, cat: S });
def({ id: B.SLAB_DECK, name: 'Deck Slab', hardness: 0.4, value: 3, tile: B.FLOOR, shape: 'slab', colH: 0.5, cat: S });
TILE.LADDER = T();
[0, 1, 2, 3].forEach((f) =>
  def({ id: B.LADDER + f, name: 'Ladder', hardness: 0.3, value: 3, solid: false, tile: TILE.LADDER, shape: 'ladder', facing: f, climbable: true, variantOf: f ? B.LADDER : undefined, placeable: !f, cat: 'Fixtures' }),
);
TILE.RAILING = T();
def({ id: B.RAILING, name: 'Railing', hardness: 0.3, value: 3, tile: TILE.RAILING, shape: 'railing', facing: 0, leaky: true, noStep: true, cat: 'Fixtures' });
def({ id: B.RAILING_Z, name: 'Railing', hardness: 0.3, value: 3, tile: TILE.RAILING, shape: 'railing', facing: 1, leaky: true, noStep: true, variantOf: B.RAILING, placeable: false, cat: 'Fixtures' });
TILE.PIPE = T();
def({ id: B.PIPE, name: 'Conduit Pipe', hardness: 0.4, value: 3, tile: TILE.PIPE, shape: 'pipe', facing: 0, leaky: true, cat: 'Fixtures' });
def({ id: B.PIPE_X, name: 'Conduit Pipe', hardness: 0.4, value: 3, tile: TILE.PIPE, shape: 'pipe', facing: 1, leaky: true, variantOf: B.PIPE, placeable: false });
def({ id: B.PIPE_Z, name: 'Conduit Pipe', hardness: 0.4, value: 3, tile: TILE.PIPE, shape: 'pipe', facing: 2, leaky: true, variantOf: B.PIPE, placeable: false });
TILE.CRATE_TOP = T();
def({ id: B.CRATE, name: 'Stalk Crate', hardness: 0.4, value: 4, tile: (TILE.CRATE = T()), tileTop: TILE.CRATE_TOP, tileBottom: TILE.CRATE_TOP, cat: 'Fixtures' });
def({ id: B.CRATE_METAL, name: 'Cargo Crate', hardness: 0.6, value: 6, tile: (TILE.CRATE_METAL = T()), cat: 'Fixtures' });
def({ id: B.SCREEN, name: 'Display Screen', hardness: 0.4, value: 12, emissive: true, light: [3, 8, 9], tile: (TILE.SCREEN = T()), tileTop: B.PANEL, tileBottom: B.PANEL, cat: 'Fixtures' });
def({ id: B.SIGN, name: 'Hazard Sign', hardness: 0.4, value: 4, tile: (TILE.SIGN = T()), cat: 'Fixtures' });
TILE.PLANT = T();
def({ id: B.PLANT_POT, name: 'Plant Pot', hardness: 0.2, value: 5, tile: (TILE.POT = T()), shape: 'pot', colH: 0.5, leaky: true, cat: 'Fixtures' });
const lampCols: [string, string, [number, number, number]][] = [
  ['WHITE', 'White', [13, 13, 13]],
  ['AMBER', 'Amber', [13, 9, 3]],
  ['RED', 'Red', [13, 3, 2]],
  ['GREEN', 'Green', [3, 13, 4]],
  ['BLUE', 'Blue', [3, 6, 13]],
  ['VIOLET', 'Violet', [10, 4, 13]],
  ['CYAN', 'Cyan', [3, 12, 13]],
];
lampCols.forEach(([c, n, l]) => def({ id: B[`LAMP_${c}` as keyof typeof B], name: `${n} Lamp`, hardness: 0.3, value: 12, emissive: true, light: l, tile: (TILE[`LAMP_${c}`] = T()), cat: 'Lights' }));
defs[B.LAMP].cat = 'Lights';
def({ id: B.STRIP_CYAN, name: 'Cyan Light Strip', hardness: 0.2, value: 6, solid: false, emissive: true, light: [3, 10, 12], tile: (TILE.STRIP_CYAN = T()), shape: 'strip', cat: 'Lights' });
def({ id: B.STRIP_AMBER, name: 'Amber Light Strip', hardness: 0.2, value: 6, solid: false, emissive: true, light: [12, 8, 2], tile: (TILE.STRIP_AMBER = T()), shape: 'strip', cat: 'Lights' });
def({ id: B.GLOW_PINK, name: 'Rose Glow Block', hardness: 0.3, value: 8, emissive: true, light: [11, 5, 9], tile: (TILE.GLOW_PINK = T()), cat: 'Lights' });
def({ id: B.GLOW_LIME, name: 'Lime Glow Block', hardness: 0.3, value: 8, emissive: true, light: [7, 12, 4], tile: (TILE.GLOW_LIME = T()), cat: 'Lights' });
TILE.DOOR_LO = T();
TILE.DOOR_HI = T();
const D = 'Doors' as const;
def({ id: B.DOOR, name: 'Door', hardness: 0.4, value: 10, tile: TILE.DOOR_LO, shape: 'door', facing: 0, cat: D });
def({ id: B.DOOR_X_HI, name: 'Door', hardness: 0.4, value: 10, tile: TILE.DOOR_HI, shape: 'door', facing: 0, variantOf: B.DOOR, placeable: false });
def({ id: B.DOOR_Z_LO, name: 'Door', hardness: 0.4, value: 10, tile: TILE.DOOR_LO, shape: 'door', facing: 1, variantOf: B.DOOR, placeable: false });
def({ id: B.DOOR_Z_HI, name: 'Door', hardness: 0.4, value: 10, tile: TILE.DOOR_HI, shape: 'door', facing: 1, variantOf: B.DOOR, placeable: false });
def({ id: B.DOOR_X_LO_OPEN, name: 'Door (open)', hardness: 0.4, value: 10, solid: false, tile: TILE.DOOR_LO, shape: 'doorOpen', facing: 0, variantOf: B.DOOR, placeable: false });
def({ id: B.DOOR_X_HI_OPEN, name: 'Door (open)', hardness: 0.4, value: 10, solid: false, tile: TILE.DOOR_HI, shape: 'doorOpen', facing: 0, variantOf: B.DOOR, placeable: false });
def({ id: B.DOOR_Z_LO_OPEN, name: 'Door (open)', hardness: 0.4, value: 10, solid: false, tile: TILE.DOOR_LO, shape: 'doorOpen', facing: 1, variantOf: B.DOOR, placeable: false });
def({ id: B.DOOR_Z_HI_OPEN, name: 'Door (open)', hardness: 0.4, value: 10, solid: false, tile: TILE.DOOR_HI, shape: 'doorOpen', facing: 1, variantOf: B.DOOR, placeable: false });
TILE.AIRLOCK = T();
def({ id: B.AIRLOCK, name: 'Airlock Door', hardness: 0.7, value: 16, tile: TILE.AIRLOCK, tileTop: B.TRIM, tileBottom: B.TRIM, cat: D });
def({ id: B.AIRLOCK_OPEN, name: 'Airlock Door (open)', hardness: 0.7, value: 16, solid: false, tile: B.TRIM, shape: 'airlockOpen', variantOf: B.AIRLOCK, placeable: false });
TILE.HATCH = T();
def({ id: B.HATCH, name: 'Sliding Hatch', hardness: 0.5, value: 10, tile: TILE.HATCH, shape: 'hatch', cat: D });
def({ id: B.HATCH_OPEN, name: 'Sliding Hatch (open)', hardness: 0.5, value: 10, solid: false, tile: TILE.HATCH, shape: 'hatchOpen', variantOf: B.HATCH, placeable: false });
TILE.BASE_TOP = T();
def({ id: B.BASE_COMPUTER, name: 'Base Computer', hardness: 1.0, value: 60, emissive: true, light: [4, 10, 12], tile: (TILE.BASE = T()), tileTop: TILE.BASE_TOP, tileBottom: B.PANEL, cat: 'Fixtures' });
export const LAST_TILE = nextTile - 1;

/** Open/closed partner for doors, airlocks and hatches. */
export const TOGGLE: Readonly<Record<number, number>> = (() => {
  const m: Record<number, number> = {};
  const pair = (a: number, b: number) => ((m[a] = b), (m[b] = a));
  pair(B.DOOR, B.DOOR_X_LO_OPEN);
  pair(B.DOOR_X_HI, B.DOOR_X_HI_OPEN);
  pair(B.DOOR_Z_LO, B.DOOR_Z_LO_OPEN);
  pair(B.DOOR_Z_HI, B.DOOR_Z_HI_OPEN);
  pair(B.AIRLOCK, B.AIRLOCK_OPEN);
  pair(B.HATCH, B.HATCH_OPEN);
  return m;
})();
export function isToggleable(id: number): boolean {
  return TOGGLE[id] !== undefined;
}
/** The inventory item a block counts as (variants fold back to their item). */
export function itemOf(id: number): number {
  return defs[id]?.variantOf ?? id;
}

/**
 * Resolve an inventory item to the block variant to place.
 * facing: direction the player looks (0 N -z, 1 E +x, 2 S +z, 3 W -x); normal = face that was clicked.
 */
export function orientBlock(id: number, facing: number, normal: [number, number, number]): number {
  if (id === B.STAIRS) return B.STAIRS + facing;
  if (id === B.LADDER) {
    // hug the wall that was clicked; on floors/ceilings use the wall in front
    const [nx, , nz] = normal;
    if (nz === 1) return B.LADDER; // wall is at -z (north)
    if (nx === -1) return B.LADDER_E;
    if (nz === -1) return B.LADDER_S;
    if (nx === 1) return B.LADDER_W;
    return B.LADDER + facing;
  }
  if (id === B.RAILING) return facing % 2 === 0 ? B.RAILING : B.RAILING_Z; // runs across your view
  if (id === B.PIPE) return normal[1] !== 0 ? B.PIPE : normal[0] !== 0 ? B.PIPE_X : B.PIPE_Z;
  if (id === B.DOOR) return facing % 2 === 0 ? B.DOOR : B.DOOR_Z_LO;
  return id;
}
/** Upper half for a lower door block. */
export function doorUpper(lower: number): number {
  return lower === B.DOOR ? B.DOOR_X_HI : lower === B.DOOR_Z_LO ? B.DOOR_Z_HI : lower;
}
export function isDoorPart(id: number): boolean {
  return id >= B.DOOR && id <= B.DOOR_Z_HI_OPEN;
}
export function yawToFacing(yaw: number): number {
  const fx = -Math.sin(yaw),
    fz = -Math.cos(yaw);
  if (Math.abs(fx) > Math.abs(fz)) return fx > 0 ? 1 : 3;
  return fz < 0 ? 0 : 2;
}

/** Plant-like blocks (scanner logs these as flora). */
export const FLORA_BLOCKS: ReadonlySet<number> = new Set<number>([B.TRUNK0, B.TRUNK1, B.CANOPY0, B.CANOPY1, B.SHROOM, B.VINE, B.KELP, B.BULB, B.CANOPY2, B.ROOT, B.GILL, B.CORAL]);

export const BLOCKS: readonly BlockDef[] = defs;
export const ATLAS_COLS = 16;
export const ATLAS_ROWS = 16;
export const NUM_TILES = ATLAS_COLS * ATLAS_ROWS; // 16 x 16 atlas of 16x16 tiles (256 x 256 px)
/** Texels per tile edge. Tile painters still draw on an 8x8 design grid; the atlas renders each design cell as 2x2 texels with fine grain. */
export const TILE_PX = 16;
export const TILE_GRID = 8;

// Hot lookups for the mesher / light flood fill.
export const OPAQUE = new Uint8Array(256);
export const SOLID = new Uint8Array(256);
export const LIGHT_R = new Uint8Array(256);
export const LIGHT_G = new Uint8Array(256);
export const LIGHT_B = new Uint8Array(256);
for (const d of defs) {
  if (!d || d.id === 0) continue;
  OPAQUE[d.id] = !d.transparent && !d.shape && !d.cutout ? 1 : 0;
  SOLID[d.id] = d.solid ? 1 : 0;
  if (d.light) [LIGHT_R[d.id], LIGHT_G[d.id], LIGHT_B[d.id]] = d.light;
}

export function isSolid(id: number): boolean {
  return SOLID[id] === 1;
}
/** Fills its cell and hides neighbour faces (cubes that are not transparent / cutout / shaped). */
export function isOpaque(id: number): boolean {
  return OPAQUE[id] === 1;
}
/** Seals a room for the pressurisation check. */
export function isAirtight(id: number): boolean {
  const d = defs[id];
  return !!d && id !== 0 && (d.solid || !!d.liquid) && !d.leaky;
}
export function tileFor(id: number, face: number): number {
  // face: 0 +x,1 -x,2 +y,3 -y,4 +z,5 -z
  const d = defs[id];
  if (!d) return 0;
  if (face === 2) return d.tileTop ?? d.tile;
  if (face === 3) return d.tileBottom ?? d.tile;
  return d.tileSide ?? d.tile;
}
