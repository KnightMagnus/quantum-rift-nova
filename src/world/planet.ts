import { Rng, hash32, hashFloat } from '../core/rng';
import { B } from '../core/blocks';

// Planet description: pure data, derived only from the planet seed.
// Shared by the main thread (rendering/sky/fauna) and the chunk worker (terrain).

export type FloraKind =
  | 'none'
  | 'tree'
  | 'shroom'
  | 'spire'
  | 'coral'
  | 'bulb'
  | 'flattop' // wide flat canopy (savanna)
  | 'stalk' // clusters of tall jointed stalks with glowing bulbs
  | 'giantshroom' // towering caps with glowing gills
  | 'mangrove' // stilt roots, canopy and hanging vines
  | 'crystal' // geode crystal clusters
  | 'ribs' // small bone arches
  | 'column' // basalt column clusters
  | 'kelp' // underwater strands
  | 'shrub' // low clumps
  | 'boulder' // mossy boulders
  | 'saltpillar'
  | 'shard' // glass spikes
  | 'snag'; // dead branching stumps

/** Terrain shaping styles blended by biome weight. */
export type TerrainStyle = 'normal' | 'terrace' | 'flat' | 'dunes' | 'basin' | 'spiky' | 'isles';
export const STYLES: readonly TerrainStyle[] = ['normal', 'terrace', 'flat', 'dunes', 'basin', 'spiky', 'isles'];

export interface Biome {
  name: string;
  top: number; // block id for the surface
  filler: number;
  heightScale: number; // multiplies terrain amplitude
  heightBias: number;
  flora: FloraKind;
  floraBlock: 0 | 1; // which trunk/canopy pair
  floraDensity: number; // 0..1 per column chance (scaled)
  roughness: number;
  style: TerrainStyle;
  aquatic: boolean; // sea-floor biome: only chosen below sea level
  temp: number; // climate preference 0..1 (cold..hot)
  wet: number; // 0..1 (dry..wet)
  canopy?: number; // foliage block override (e.g. CANOPY2)
  pool?: 'tar' | 'liquid' | 'magma'; // surface pools in low spots
}

export interface PlanetParams {
  seed: number;
  kind: 'planet';
  archetype: string;
  special?: 'ringworld' | 'glitch';
  wrapChunks: number; // circumference in chunks (both axes wrap)
  seaLevel: number;
  baseHeight: number;
  amplitude: number;
  mountainAmp: number;
  liquid: 'water' | 'lava' | 'acid' | 'none' | 'ice';
  gravity: number; // m/s^2
  biomes: Biome[];
  riftDensity: number; // how common quantum rift zones are
  oreRichness: number;
  floatIslands: boolean;
  caves: number;
  /** Continental bias: negative = ocean world, positive = mostly land. */
  landBias: number;
  /** How deep the open ocean gets below sea level (blocks). */
  oceanDepth: number;
  /** 0..1: how far polar ice caps reach toward the equator. */
  iceCap: number;
  /** 0..1: how common giant landmarks are. */
  landmarks: number;
  /** Level that underground lakes fill to. */
  lakeLevel: number;
  // look
  palette: PlanetPalette;
  dayLength: number; // seconds
  faunaDensity: number;
  hazard: string;
}

export interface PlanetPalette {
  sky: [number, number, number];
  horizon: [number, number, number];
  fog: [number, number, number];
  liquid: [number, number, number];
  stone: [number, number, number];
  soil: [number, number, number];
  sand: [number, number, number];
  tops: [number, number, number][]; // 4
  trunks: [number, number, number][]; // 2
  canopies: [number, number, number][]; // 2
  ore: [number, number, number];
  lumite: [number, number, number];
  quantium: [number, number, number];
  rift: [number, number, number];
  sun: [number, number, number];
  // Natural-worlds expansion (optional so other palette builders stay valid)
  strata?: [number, number, number][]; // 3 bands
  salt?: [number, number, number];
  snow?: [number, number, number];
  moss?: [number, number, number];
  mud?: [number, number, number];
  clay?: [number, number, number];
  bone?: [number, number, number];
  crystal?: [number, number, number];
  coral?: [number, number, number][]; // 2
  canopy2?: [number, number, number];
  dry?: [number, number, number];
  glassand?: [number, number, number];
  auric?: [number, number, number];
}

type RGB = [number, number, number];

export function hsl(h: number, s: number, l: number): RGB {
  h = ((h % 1) + 1) % 1;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

interface Archetype {
  name: string;
  liquid: PlanetParams['liquid'];
  hue: number;
  sat: number;
  temp: number;
  wet: number;
  land: number; // landBias centre
}

const ARCHETYPES: readonly Archetype[] = [
  { name: 'Verdant', liquid: 'water', hue: 0.3, sat: 0.5, temp: 0.5, wet: 0.7, land: 0.05 },
  { name: 'Ochre Desert', liquid: 'none', hue: 0.08, sat: 0.55, temp: 0.9, wet: 0.1, land: 0.45 },
  { name: 'Frozen', liquid: 'ice', hue: 0.55, sat: 0.3, temp: 0.05, wet: 0.5, land: 0.05 },
  { name: 'Fungal', liquid: 'acid', hue: 0.8, sat: 0.55, temp: 0.6, wet: 0.8, land: 0.12 },
  { name: 'Volcanic', liquid: 'lava', hue: 0.02, sat: 0.3, temp: 1.0, wet: 0.15, land: 0.12 },
  { name: 'Crystal', liquid: 'water', hue: 0.6, sat: 0.6, temp: 0.35, wet: 0.4, land: 0.12 },
  { name: 'Coral', liquid: 'water', hue: 0.95, sat: 0.6, temp: 0.7, wet: 0.9, land: -0.12 },
  { name: 'Rift-Torn', liquid: 'acid', hue: 0.72, sat: 0.7, temp: 0.5, wet: 0.5, land: 0.15 },
  { name: 'Oceanic', liquid: 'water', hue: 0.5, sat: 0.55, temp: 0.6, wet: 0.95, land: -0.3 },
  { name: 'Badlands', liquid: 'water', hue: 0.04, sat: 0.6, temp: 0.8, wet: 0.2, land: 0.35 },
  { name: 'Ossuary', liquid: 'acid', hue: 0.14, sat: 0.3, temp: 0.65, wet: 0.15, land: 0.38 },
];
const RINGWORLD: Archetype = { name: 'Ringworld Fragment', liquid: 'water', hue: 0.58, sat: 0.25, temp: 0.5, wet: 0.5, land: 0.2 };
const GLITCH: Archetype = { name: 'Glitch', liquid: 'acid', hue: 0.45, sat: 1.0, temp: 0.5, wet: 0.5, land: 0.2 };

type Template = Omit<Biome, 'top'> & { top: number | 'turf'; tags?: string[] };
const T = (o: Partial<Template> & Pick<Template, 'name' | 'top' | 'filler' | 'flora' | 'temp' | 'wet'>): Template => ({
  heightScale: 0.8,
  heightBias: 0,
  floraBlock: 0,
  floraDensity: 0,
  roughness: 0.5,
  style: 'normal',
  aquatic: false,
  ...o,
});

export const BIOME_TEMPLATES: readonly Template[] = [
  T({ name: 'Meadow', top: 'turf', filler: B.SOIL, heightScale: 0.6, flora: 'tree', floraDensity: 0.012, roughness: 0.4, temp: 0.5, wet: 0.6 }),
  T({ name: 'Highlands', top: 'turf', filler: B.STONE, heightScale: 1.6, heightBias: 8, flora: 'spire', floraBlock: 1, floraDensity: 0.004, roughness: 1.0, temp: 0.4, wet: 0.4 }),
  T({ name: 'Dunes', top: B.SAND, filler: B.SAND, heightScale: 0.5, heightBias: -1, flora: 'none', roughness: 0.2, style: 'dunes', temp: 0.85, wet: 0.1 }),
  T({ name: 'Grove', top: 'turf', filler: B.SOIL, heightBias: 2, flora: 'tree', floraDensity: 0.05, temp: 0.55, wet: 0.75 }),
  T({ name: 'Capwood', top: 'turf', filler: B.SOIL, heightScale: 0.7, heightBias: 1, flora: 'shroom', floraBlock: 1, floraDensity: 0.03, temp: 0.6, wet: 0.8 }),
  T({ name: 'Reef Flats', top: B.SAND, filler: B.SAND, heightScale: 0.4, flora: 'coral', floraBlock: 1, floraDensity: 0.07, roughness: 0.3, aquatic: true, temp: 0.75, wet: 0.9 }),
  T({ name: 'Bulb Marsh', top: 'turf', filler: B.MUD, heightScale: 0.3, heightBias: -1, flora: 'bulb', floraDensity: 0.03, roughness: 0.2, style: 'basin', pool: 'liquid', temp: 0.6, wet: 0.9 }),
  T({ name: 'Shard Plains', top: 'turf', filler: B.STONE, heightScale: 0.7, flora: 'spire', floraBlock: 1, floraDensity: 0.015, roughness: 0.7, temp: 0.4, wet: 0.3 }),
  T({ name: 'Ashfields', top: B.BASALT, filler: B.BASALT, heightScale: 1.2, heightBias: 3, flora: 'snag', floraDensity: 0.003, roughness: 0.9, temp: 0.95, wet: 0.1 }),
  T({ name: 'Salt Flats', top: B.SALT, filler: B.SALT, heightScale: 0.1, flora: 'saltpillar', floraDensity: 0.004, roughness: 0.05, style: 'flat', temp: 0.8, wet: 0.05 }),
  T({ name: 'Glass Dunes', top: B.GLASSAND, filler: B.GLASSAND, heightScale: 0.5, flora: 'shard', floraDensity: 0.006, roughness: 0.2, style: 'dunes', temp: 0.9, wet: 0.15 }),
  T({ name: 'Red Mesas', top: B.CLAY, filler: B.STRATA_B, heightScale: 1.5, heightBias: 6, flora: 'snag', floraDensity: 0.002, roughness: 0.6, style: 'terrace', temp: 0.8, wet: 0.2 }),
  T({ name: 'Tundra', top: B.SNOW, filler: B.PERMAFROST, heightScale: 0.6, heightBias: 2, flora: 'shrub', floraBlock: 1, floraDensity: 0.01, roughness: 0.4, temp: 0.05, wet: 0.4 }),
  T({ name: 'Stalk Forest', top: 'turf', filler: B.SOIL, heightBias: 2, flora: 'stalk', floraBlock: 1, floraDensity: 0.05, temp: 0.6, wet: 0.7 }),
  T({ name: 'Gloomcap Forest', top: B.MOSS, filler: B.SOIL, heightScale: 0.7, heightBias: 1, flora: 'giantshroom', floraBlock: 1, floraDensity: 0.012, temp: 0.5, wet: 0.85 }),
  T({ name: 'Crystal Fields', top: B.GRAVEL, filler: B.STONE, heightScale: 0.9, heightBias: 2, flora: 'crystal', floraDensity: 0.03, roughness: 0.8, temp: 0.3, wet: 0.3 }),
  T({ name: 'Tar Pits', top: B.MUD, filler: B.MUD, heightScale: 0.35, flora: 'snag', floraDensity: 0.008, roughness: 0.3, style: 'basin', pool: 'tar', temp: 0.75, wet: 0.3 }),
  T({ name: 'Lava Fields', top: B.BASALT, filler: B.BASALT, heightScale: 1.0, heightBias: 2, flora: 'column', floraDensity: 0.02, roughness: 0.8, style: 'spiky', pool: 'magma', temp: 1.0, wet: 0.0 }),
  T({ name: 'Kelp Deeps', top: B.GRAVEL, filler: B.SAND, heightScale: 0.6, flora: 'kelp', floraDensity: 0.09, roughness: 0.5, aquatic: true, temp: 0.5, wet: 1.0 }),
  T({ name: 'Mangrove Swamp', top: B.MUD, filler: B.MUD, heightScale: 0.3, heightBias: -1, flora: 'mangrove', floraDensity: 0.03, roughness: 0.2, style: 'basin', pool: 'liquid', canopy: B.CANOPY2, temp: 0.7, wet: 0.95 }),
  T({ name: 'Savanna', top: B.DRYGRASS, filler: B.SOIL, heightScale: 0.5, heightBias: 1, flora: 'flattop', floraDensity: 0.006, roughness: 0.3, canopy: B.CANOPY2, temp: 0.8, wet: 0.35 }),
  T({ name: 'Bone Plains', top: B.GRAVEL, filler: B.CLAY, heightScale: 0.5, flora: 'ribs', floraDensity: 0.005, roughness: 0.3, temp: 0.6, wet: 0.15 }),
  T({ name: 'Moss Highlands', top: B.MOSS, filler: B.STONE, heightScale: 1.4, heightBias: 6, flora: 'boulder', floraDensity: 0.02, roughness: 0.9, temp: 0.3, wet: 0.7 }),
  T({ name: 'Skyreach Isles', top: 'turf', filler: B.SOIL, heightScale: 0.5, heightBias: -4, flora: 'tree', floraDensity: 0.02, roughness: 0.4, style: 'isles', temp: 0.5, wet: 0.6 }),
];

/** Per-archetype nudges on top of climate affinity. */
const FAVOURS: Record<string, string[]> = {
  'Ochre Desert': ['Dunes', 'Salt Flats', 'Glass Dunes', 'Red Mesas', 'Bone Plains'],
  Frozen: ['Tundra', 'Moss Highlands', 'Crystal Fields', 'Highlands'],
  Fungal: ['Capwood', 'Gloomcap Forest', 'Bulb Marsh', 'Mangrove Swamp'],
  Volcanic: ['Ashfields', 'Lava Fields', 'Tar Pits', 'Glass Dunes'],
  Crystal: ['Crystal Fields', 'Shard Plains', 'Skyreach Isles', 'Highlands'],
  Coral: ['Reef Flats', 'Kelp Deeps', 'Mangrove Swamp'],
  'Rift-Torn': ['Skyreach Isles', 'Crystal Fields', 'Shard Plains'],
  Oceanic: ['Reef Flats', 'Kelp Deeps', 'Skyreach Isles', 'Mangrove Swamp'],
  Badlands: ['Red Mesas', 'Savanna', 'Salt Flats', 'Tar Pits'],
  Ossuary: ['Bone Plains', 'Salt Flats', 'Glass Dunes', 'Tar Pits'],
  Verdant: ['Meadow', 'Grove', 'Stalk Forest', 'Savanna', 'Moss Highlands'],
};

const HAZARDS: Record<string, string> = {
  Verdant: 'None',
  'Ochre Desert': 'Heat',
  Frozen: 'Cold',
  Fungal: 'Spores',
  Volcanic: 'Extreme heat',
  Crystal: 'None',
  Coral: 'Humidity',
  'Rift-Torn': 'Quantum flux',
  Oceanic: 'Humidity',
  Badlands: 'Heat',
  Ossuary: 'Toxic dust',
  'Ringworld Fragment': 'Vacuum edge',
  Glitch: 'Reality errors',
};

function pickTemplates(r: Rng, arch: Archetype, n: number, aquatic: boolean): Template[] {
  const pool = BIOME_TEMPLATES.filter((t) => t.aquatic === aquatic);
  const fav = FAVOURS[arch.name] ?? [];
  const weights = pool.map((t) => {
    const d2 = (t.temp - arch.temp) ** 2 + (t.wet - arch.wet) ** 2;
    let w = Math.exp(-d2 / 0.12) + 0.06;
    if (fav.includes(t.name)) w += 1.2;
    if (arch.liquid === 'lava' && (t.name === 'Tundra')) w *= 0.1;
    if (arch.liquid === 'ice' && (t.name === 'Lava Fields' || t.name === 'Savanna')) w *= 0.15;
    return w;
  });
  const out: Template[] = [];
  for (let k = 0; k < n && pool.length; k++) {
    const t = r.weighted(pool, weights);
    const i = pool.indexOf(t);
    pool.splice(i, 1);
    weights.splice(i, 1);
    out.push(t);
  }
  return out;
}

/** Cave-network worlds: big connected tunnels and galleries with sinkhole entrances. Seeded apart from the
 *  rest of the planet roll so adding the trait left every other parameter where it was. */
export const CAVERNOUS_CHANCE = 0.3;
export function cavernous(p: Pick<PlanetParams, 'seed' | 'special'>): boolean {
  return !p.special && hashFloat('cavernous', p.seed) < CAVERNOUS_CHANCE;
}

export function makePlanet(seed: number, opts: { size?: number; special?: 'ringworld' | 'glitch' } = {}): PlanetParams {
  const r = new Rng(hash32('planet-params', seed));
  const arch = opts.special === 'ringworld' ? RINGWORLD : opts.special === 'glitch' ? GLITCH : r.pick(ARCHETYPES);
  const hue = arch.hue + r.range(-0.08, 0.08);
  const sat = Math.min(1, arch.sat + r.range(-0.15, 0.2));

  // Wrap circumference: small moons to big worlds. Multiples of 4 chunks keep the 64-block landmark grid exact.
  const wrapChunks = opts.size ?? r.pick([24, 32, 40, 48, 64]);

  // Biomes: 4-6 land templates weighted toward the archetype's climate, plus 0-2 sea-floor templates on wet worlds.
  const nLand = r.int(4, 6);
  const land = pickTemplates(r, arch, nLand, false);
  const hasSea = arch.liquid !== 'none';
  const nSea = hasSea ? (arch.land < 0 ? 2 : r.chance(0.7) ? 1 : 0) : 0;
  const sea = nSea ? pickTemplates(r, arch, nSea, true) : [];
  const biomes: Biome[] = [];
  let turf = 0;
  for (const t of [...land, ...sea]) {
    let top: number;
    if (t.top === 'turf') top = [B.TOP0, B.TOP1, B.TOP2, B.TOP3][turf++ % 4];
    else top = t.top;
    if (arch.name === 'Frozen' && t.top === 'turf' && r.chance(0.35)) top = B.SNOW;
    const { tags: _tags, ...rest } = t;
    void _tags;
    biomes.push({ ...rest, top, floraDensity: t.floraDensity * r.range(0.5, 1.7) });
  }

  // Palette: wider lightness spread between biome tops for more contrast between regions.
  const tops: RGB[] = [];
  const topL = r.shuffle([0.26, 0.36, 0.46, 0.58]);
  for (let i = 0; i < 4; i++) tops.push(hsl(hue + r.range(-0.14, 0.14) + i * 0.05, Math.min(1, sat + r.range(-0.1, 0.15)), topL[i] + r.range(-0.04, 0.04)));
  const skyHue = arch.name === 'Volcanic' ? r.range(0.0, 0.08) : hue + r.range(0.3, 0.7);
  const sky = hsl(skyHue, r.range(0.35, 0.75), r.range(0.55, 0.75));
  const horizon = hsl(skyHue + r.range(-0.08, 0.08), 0.5, 0.82);
  const liquidColor: RGB =
    arch.liquid === 'lava' ? [255, 110, 20] : arch.liquid === 'acid' ? hsl(r.range(0.2, 0.4), 0.85, 0.5) : arch.liquid === 'ice' ? [180, 220, 240] : hsl(r.range(0.5, 0.65), 0.6, 0.45);
  const warm = r.range(0.0, 0.1);

  const palette: PlanetPalette = {
    sky,
    horizon,
    fog: horizon,
    liquid: liquidColor,
    stone: hsl(hue + 0.5, 0.08, r.range(0.35, 0.5)),
    soil: hsl(hue + r.range(-0.1, 0.1) + 0.05, 0.35, 0.3),
    sand: hsl(0.1 + r.range(-0.05, 0.05), 0.45, 0.65),
    tops,
    trunks: [hsl(hue + 0.55, 0.3, 0.3), hsl(hue + 0.3, 0.35, 0.65)],
    canopies: [hsl(hue + r.range(-0.15, 0.15), sat, 0.45), hsl(hue + r.range(0.3, 0.6), 0.65, 0.55)],
    ore: hsl(r.range(0, 1), 0.3, 0.6),
    lumite: hsl(r.range(0.1, 0.18), 0.9, 0.6),
    quantium: hsl(r.range(0.75, 0.85), 0.95, 0.7),
    rift: hsl(r.range(0.7, 0.9), 0.9, 0.65),
    sun: hsl(r.range(0.05, 0.15), 0.6, 0.85),
    strata: [hsl(warm + r.range(-0.03, 0.05), r.range(0.4, 0.65), r.range(0.38, 0.48)), hsl(warm + 0.06 + r.range(-0.03, 0.03), r.range(0.25, 0.45), r.range(0.6, 0.72)), hsl(hue + r.range(-0.1, 0.1), r.range(0.2, 0.45), r.range(0.28, 0.4))],
    salt: hsl(hue, 0.1, 0.9),
    snow: hsl(skyHue, 0.25, 0.93),
    moss: hsl(hue + r.range(-0.08, 0.12), Math.min(1, sat + 0.1), r.range(0.3, 0.42)),
    mud: hsl(0.07 + r.range(-0.03, 0.03), 0.35, 0.2),
    clay: hsl(warm + r.range(-0.02, 0.05), r.range(0.5, 0.7), r.range(0.45, 0.55)),
    bone: hsl(0.12 + r.range(-0.03, 0.03), 0.22, 0.82),
    crystal: hsl(hue + 0.5 + r.range(-0.12, 0.12), 0.8, 0.66),
    coral: [hsl(r.range(0.9, 1.05), 0.75, 0.6), hsl(r.range(0.08, 0.18), 0.85, 0.6)],
    canopy2: hsl(hue + r.range(0.08, 0.25), 0.5, 0.42),
    dry: hsl(0.11 + r.range(-0.03, 0.03), 0.5, 0.55),
    glassand: hsl(hue + 0.5, 0.3, 0.72),
    auric: hsl(0.13, 0.85, 0.6),
  };

  const seaLevel = r.int(36, 46);
  const landBias = arch.land + r.range(-0.1, 0.1);
  return {
    seed,
    kind: 'planet',
    archetype: arch.name,
    special: opts.special,
    wrapChunks,
    seaLevel,
    baseHeight: seaLevel + 4 + r.int(-4, 6),
    amplitude: r.range(10, 22),
    mountainAmp: r.range(12, 38),
    liquid: arch.liquid,
    gravity: Math.round(r.range(12, 30)), // blocks/s^2, ~ Earth-ish game gravity is ~25
    biomes,
    riftDensity: arch.name === 'Rift-Torn' ? 0.6 : r.range(0.08, 0.25),
    oreRichness: r.range(0.6, 1.4),
    floatIslands: arch.name === 'Rift-Torn' || r.chance(0.3),
    caves: r.range(0.4, 1),
    landBias,
    oceanDepth: r.range(18, 30),
    iceCap: arch.liquid === 'lava' ? 0 : arch.name === 'Frozen' ? r.range(0.5, 0.8) : arch.temp > 0.75 ? r.range(0, 0.06) : r.range(0.06, 0.2),
    landmarks: r.range(0.35, 0.7),
    lakeLevel: r.int(9, 16),
    palette,
    dayLength: r.range(240, 600),
    faunaDensity: arch.name === 'Volcanic' ? 0.3 : r.range(0.6, 1.2),
    hazard: HAZARDS[arch.name] ?? 'None',
  };
}

export const CHUNK = 16;
export const HEIGHT = 128;

/**
 * Representative RGB of a surface block on this planet (for orbit textures, maps, scanners).
 * Covers the natural-worlds blocks so salt flats, mesas, snow, moss etc. read with contrast from orbit.
 */
export function surfaceColor(p: PlanetParams, block: number): RGB {
  const pal = p.palette;
  switch (block) {
    case B.TOP0: return pal.tops[0];
    case B.TOP1: return pal.tops[1];
    case B.TOP2: return pal.tops[2];
    case B.TOP3: return pal.tops[3];
    case B.SAND: return pal.sand;
    case B.ICE: return [220, 236, 248];
    case B.BASALT: return [58, 52, 56];
    case B.STONE: return pal.stone;
    case B.MUD: return pal.mud ?? pal.soil;
    case B.CLAY: return pal.clay ?? pal.soil;
    case B.STRATA_A: return pal.strata?.[0] ?? pal.stone;
    case B.STRATA_B: return pal.strata?.[1] ?? pal.stone;
    case B.SALT: return pal.salt ?? [236, 232, 222];
    case B.GRAVEL: return [120, 115, 110];
    case B.MOSS: return pal.moss ?? pal.tops[0];
    case B.SNOW: return pal.snow ?? [240, 244, 250];
    case B.PERMAFROST: return [150, 140, 150];
    case B.GLASSAND: return pal.glassand ?? pal.sand;
    case B.DRYGRASS: return pal.dry ?? pal.tops[1];
    case B.BONE: return pal.bone ?? [226, 218, 196];
    case B.OBSIDIAN: return [30, 20, 40];
    case B.TAR: return [20, 16, 24];
    case B.MAGMA: return [255, 120, 30];
    case B.CRYSTAL: return pal.crystal ?? pal.lumite;
    case B.CORAL: return pal.coral?.[0] ?? pal.sand;
    default: return pal.soil;
  }
}
