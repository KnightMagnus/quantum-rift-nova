import { Rng, hash32 } from '../core/rng';
import { B } from '../core/blocks';

// Planet description: pure data, derived only from the planet seed.
// Shared by the main thread (rendering/sky/fauna) and the chunk worker (terrain).

export type FloraKind = 'none' | 'tree' | 'shroom' | 'spire' | 'coral' | 'bulb';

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
}

type RGB = [number, number, number];

function hsl(h: number, s: number, l: number): RGB {
  h = ((h % 1) + 1) % 1;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

const ARCHETYPES = [
  { name: 'Verdant', liquid: 'water', hue: 0.3, sat: 0.5, temp: 0.5, wet: 0.7 },
  { name: 'Ochre Desert', liquid: 'none', hue: 0.08, sat: 0.55, temp: 0.9, wet: 0.1 },
  { name: 'Frozen', liquid: 'ice', hue: 0.55, sat: 0.3, temp: 0.05, wet: 0.5 },
  { name: 'Fungal', liquid: 'acid', hue: 0.8, sat: 0.55, temp: 0.6, wet: 0.8 },
  { name: 'Volcanic', liquid: 'lava', hue: 0.02, sat: 0.3, temp: 1.0, wet: 0.2 },
  { name: 'Crystal', liquid: 'water', hue: 0.6, sat: 0.6, temp: 0.4, wet: 0.4 },
  { name: 'Coral', liquid: 'water', hue: 0.95, sat: 0.6, temp: 0.7, wet: 0.9 },
  { name: 'Rift-Torn', liquid: 'acid', hue: 0.72, sat: 0.7, temp: 0.5, wet: 0.5 },
] as const;
const RINGWORLD = { name: 'Ringworld Fragment', liquid: 'water', hue: 0.58, sat: 0.25, temp: 0.5, wet: 0.5 } as const;
const GLITCH = { name: 'Glitch', liquid: 'acid', hue: 0.45, sat: 1.0, temp: 0.5, wet: 0.5 } as const;

const BIOME_TEMPLATES: Omit<Biome, 'top'>[] = [
  { name: 'Meadow', filler: B.SOIL, heightScale: 0.6, heightBias: 0, flora: 'tree', floraBlock: 0, floraDensity: 0.012, roughness: 0.4 },
  { name: 'Highlands', filler: B.STONE, heightScale: 1.6, heightBias: 8, flora: 'spire', floraBlock: 1, floraDensity: 0.004, roughness: 1.0 },
  { name: 'Dunes', filler: B.SAND, heightScale: 0.5, heightBias: -1, flora: 'none', floraBlock: 0, floraDensity: 0, roughness: 0.2 },
  { name: 'Grove', filler: B.SOIL, heightScale: 0.8, heightBias: 2, flora: 'tree', floraBlock: 0, floraDensity: 0.05, roughness: 0.5 },
  { name: 'Capwood', filler: B.SOIL, heightScale: 0.7, heightBias: 1, flora: 'shroom', floraBlock: 1, floraDensity: 0.03, roughness: 0.5 },
  { name: 'Reef Flats', filler: B.SAND, heightScale: 0.4, heightBias: -2, flora: 'coral', floraBlock: 1, floraDensity: 0.04, roughness: 0.3 },
  { name: 'Bulb Marsh', filler: B.SOIL, heightScale: 0.3, heightBias: -3, flora: 'bulb', floraBlock: 0, floraDensity: 0.03, roughness: 0.2 },
  { name: 'Shard Plains', filler: B.STONE, heightScale: 0.7, heightBias: 0, flora: 'spire', floraBlock: 1, floraDensity: 0.015, roughness: 0.7 },
  { name: 'Ashfields', filler: B.BASALT, heightScale: 1.2, heightBias: 3, flora: 'none', floraBlock: 0, floraDensity: 0, roughness: 0.9 },
];

export function makePlanet(seed: number, opts: { size?: number; special?: 'ringworld' | 'glitch' } = {}): PlanetParams {
  const r = new Rng(hash32('planet-params', seed));
  const arch = opts.special === 'ringworld' ? RINGWORLD : opts.special === 'glitch' ? GLITCH : r.pick(ARCHETYPES);
  const hue = arch.hue + r.range(-0.08, 0.08);
  const sat = Math.min(1, arch.sat + r.range(-0.15, 0.2));

  // Wrap circumference: small moons to big worlds. Must be a power of two-ish for clean seams? No: any int.
  const wrapChunks = opts.size ?? r.pick([24, 32, 40, 48, 64]);

  // Biomes: 3-4 per planet, each gets a TOP slot
  const pool = r.shuffle(BIOME_TEMPLATES.slice());
  const nb = r.int(3, 4);
  const biomes: Biome[] = [];
  for (let i = 0; i < nb; i++) {
    const t = pool[i];
    let top: number = [B.TOP0, B.TOP1, B.TOP2, B.TOP3][i];
    if (t.name === 'Dunes') top = B.SAND;
    if (t.name === 'Ashfields') top = B.BASALT;
    if (arch.name === 'Frozen' && r.chance(0.5)) top = i === 0 ? B.ICE : top;
    biomes.push({ ...t, top, floraDensity: t.floraDensity * r.range(0.5, 1.6) });
  }

  const tops: RGB[] = [];
  for (let i = 0; i < 4; i++) tops.push(hsl(hue + r.range(-0.12, 0.12) + i * 0.04, sat, r.range(0.32, 0.55)));
  const skyHue = arch.name === 'Volcanic' ? r.range(0.0, 0.08) : hue + r.range(0.3, 0.7);
  const sky = hsl(skyHue, r.range(0.35, 0.75), r.range(0.55, 0.75));
  const horizon = hsl(skyHue + r.range(-0.08, 0.08), 0.5, 0.82);
  const liquidColor: RGB =
    arch.liquid === 'lava' ? [255, 110, 20] : arch.liquid === 'acid' ? hsl(r.range(0.2, 0.4), 0.85, 0.5) : arch.liquid === 'ice' ? [180, 220, 240] : hsl(r.range(0.5, 0.65), 0.6, 0.45);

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
  };

  return {
    seed,
    kind: 'planet',
    archetype: arch.name,
    special: opts.special,
    wrapChunks,
    seaLevel: 40,
    baseHeight: 44 + r.int(-4, 6),
    amplitude: r.range(8, 18),
    mountainAmp: r.range(10, 34),
    liquid: arch.liquid as PlanetParams['liquid'],
    gravity: Math.round(r.range(12, 30)) , // blocks/s^2, ~ Earth-ish game gravity is ~25
    biomes,
    riftDensity: arch.name === 'Rift-Torn' ? 0.6 : r.range(0.08, 0.25),
    oreRichness: r.range(0.6, 1.4),
    floatIslands: arch.name === 'Rift-Torn' || r.chance(0.3),
    caves: r.range(0.4, 1),
    palette,
    dayLength: r.range(240, 600),
    faunaDensity: arch.name === 'Volcanic' ? 0.3 : r.range(0.6, 1.2),
    hazard: { Verdant: 'None', 'Ochre Desert': 'Heat', Frozen: 'Cold', Fungal: 'Spores', Volcanic: 'Extreme heat', Crystal: 'None', Coral: 'Humidity', 'Rift-Torn': 'Quantum flux', 'Ringworld Fragment': 'Vacuum edge', Glitch: 'Reality errors' }[arch.name] ?? 'None',
  };
}

export const CHUNK = 16;
export const HEIGHT = 128;
