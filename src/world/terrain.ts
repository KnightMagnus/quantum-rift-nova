import { createNoise3D, createNoise4D, type NoiseFunction3D, type NoiseFunction4D } from 'simplex-noise';
import { Rng, hash32, hashFloat } from '../core/rng';
import { B, BLOCKS } from '../core/blocks';
import { CHUNK, HEIGHT, STYLES, cavernous, type PlanetParams, type Biome } from './planet';

// Terrain generation for a "fake" planet: a flat world that wraps on both axes.
// Wrapping is seamless because 2D fields are sampled on a 4D torus, and every
// structure (flora, landmarks, chambers) is placed from world-space hashes so it
// lands identically in every chunk it touches, including across the wrap seam.

export const VOL = CHUNK * CHUNK * HEIGHT;
export const idx = (x: number, y: number, z: number) => (y * CHUNK + z) * CHUNK + x;

export interface ColumnInfo {
  height: number;
  biome: number;
  rift: number; // 0..1, >0.5 means inside a rift zone
  /** Surface block at `height` (biome top, beach, sea floor, snow...). */
  top: number;
  /** Column floor is below the sea surface (and the planet has a liquid). */
  ocean: boolean;
  /** Sea surface over this column is frozen (polar caps, ice worlds). */
  frozen: boolean;
  /** Floating island span, 0 when none. */
  isleTop: number;
  isleBot: number;
  /** Surface pool (tar, water, magma) filling up to poolLevel; 0 when none. */
  pool: number;
  poolLevel: number;
}

export type LandmarkKind = 'arch' | 'spire' | 'butte' | 'falls' | 'hoodoos' | 'ruins' | 'fossil' | 'crater' | 'outpost';
export const LANDMARK_NAMES: Record<LandmarkKind, string> = {
  arch: 'Stone Arch',
  spire: 'Crystal Spire',
  butte: 'Butte',
  falls: 'Cascade Butte',
  hoodoos: 'Hoodoo Cluster',
  ruins: 'Ancient Ruins',
  outpost: 'Trading Outpost',
  fossil: 'Giant Fossil',
  crater: 'Impact Crater',
};

export interface Landmark {
  kind: LandmarkKind;
  name: string;
  x: number; // anchor, wrapped world coords
  z: number;
  y: number; // ground height at the anchor
  r: number; // footprint radius
  seed: number;
  /** extra ground sample (waterfall foot) */
  gx?: number;
  gz?: number;
  gy?: number;
}

interface Chamber {
  x: number;
  z: number;
  y: number;
  rx: number;
  ry: number;
  rz: number;
  seed: number;
}

const TAU = Math.PI * 2;
const SHAFT_T = 0.62; // sinkhole noise threshold on cave-network worlds
const CELL = 64; // landmark / chamber grid, in blocks (planet sizes are multiples of 4 chunks)
const LM_MAX_R = 34; // no landmark reaches further than this from its anchor
const FLORA_M = 8; // flora may reach this far into neighbouring chunks
const smooth = (a: number, b: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const S_TERRACE = STYLES.indexOf('terrace'),
  S_FLAT = STYLES.indexOf('flat'),
  S_DUNES = STYLES.indexOf('dunes'),
  S_BASIN = STYLES.indexOf('basin'),
  S_SPIKY = STYLES.indexOf('spiky'),
  S_ISLES = STYLES.indexOf('isles');

export class TerrainGen {
  readonly p: PlanetParams;
  readonly W: number; // circumference in blocks
  private n4a: NoiseFunction4D;
  private n4b: NoiseFunction4D;
  private n4c: NoiseFunction4D;
  private n3: NoiseFunction3D;
  private n3b: NoiseFunction3D;
  private n3c: NoiseFunction3D;
  private n3o: NoiseFunction3D;
  private n3o2: NoiseFunction3D;
  private biomeCenters: [number, number][];
  private landIdx: number[];
  private reefIdx: number;
  private deepIdx: number;
  private styleOf: number[];
  private styleW = new Float64Array(STYLES.length);
  private bandsSoft: Uint8Array;
  private bandsVivid: Uint8Array;
  private nCells: number;
  private cellSize: number;
  private lmCache = new Map<number, Landmark | null>();
  private chCache = new Map<number, Chamber | null>();
  private oreMix: [number, number, number];
  private liquidBlock: number;
  private hasSea: boolean;
  private maxFlora: number;
  /** big cave networks with sinkhole entrances (planet trait) */
  readonly cavernous: boolean;
  private n3g: NoiseFunction3D;

  constructor(p: PlanetParams) {
    this.p = p;
    this.W = p.wrapChunks * CHUNK;
    const mk = (salt: string) => {
      const r = new Rng(hash32(salt, p.seed));
      return () => r.next();
    };
    this.n4a = createNoise4D(mk('n4a'));
    this.n4b = createNoise4D(mk('n4b'));
    this.n4c = createNoise4D(mk('n4c'));
    this.n3 = createNoise3D(mk('n3'));
    this.n3b = createNoise3D(mk('n3b'));
    this.n3c = createNoise3D(mk('n3c'));
    this.n3o = createNoise3D(mk('n3o'));
    this.n3o2 = createNoise3D(mk('n3o2'));
    this.n3g = createNoise3D(mk('n3g'));
    this.cavernous = cavernous(p);
    const r = new Rng(hash32('biome-centers', p.seed));
    // Land biome centres in (temperature, moisture) space follow each template's climate,
    // re-centred and spread so every biome gets a share of the planet.
    this.landIdx = [];
    this.reefIdx = -1;
    this.deepIdx = -1;
    p.biomes.forEach((b, i) => {
      if (!b.aquatic) this.landIdx.push(i);
      else if (b.flora === 'kelp') this.deepIdx = i;
      else this.reefIdx = i;
    });
    if (this.reefIdx < 0) this.reefIdx = this.deepIdx;
    if (this.deepIdx < 0) this.deepIdx = this.reefIdx;
    const raw = p.biomes.map((b) => [b.temp ?? 0.5, b.wet ?? 0.5] as [number, number]);
    let mx = 0,
      my = 0;
    for (const i of this.landIdx) {
      mx += raw[i][0];
      my += raw[i][1];
    }
    mx /= Math.max(1, this.landIdx.length);
    my /= Math.max(1, this.landIdx.length);
    let maxR = 0.0001;
    for (const i of this.landIdx) maxR = Math.max(maxR, Math.hypot(raw[i][0] - mx, raw[i][1] - my));
    this.biomeCenters = p.biomes.map((_, i) => {
      const a = (i / p.biomes.length) * TAU + r.range(-0.4, 0.4);
      const jx = Math.cos(a) * 0.22,
        jy = Math.sin(a) * 0.22;
      return [((raw[i][0] - mx) / maxR) * 0.4 + jx, ((raw[i][1] - my) / maxR) * 0.4 + jy];
    });
    this.styleOf = p.biomes.map((b) => Math.max(0, STYLES.indexOf(b.style ?? 'normal')));
    this.maxFlora = Math.max(0.0001, ...p.biomes.map((b) => b.floraDensity), 0.03);

    // Strata band tables: soft (occasional coloured bands in stone) and vivid (mesa country).
    const br = new Rng(hash32('bands', p.seed));
    this.bandsSoft = new Uint8Array(256);
    this.bandsVivid = new Uint8Array(256);
    for (let y = 0; y < 256; ) {
      const th = br.int(1, 4);
      const roll = br.next();
      const b = roll < 0.62 ? B.STONE : roll < 0.8 ? B.STRATA_A : roll < 0.93 ? B.STRATA_B : B.CLAY;
      for (let k = 0; k < th && y < 256; k++, y++) this.bandsSoft[y] = b;
    }
    for (let y = 0; y < 256; ) {
      const th = br.int(1, 3);
      const b = br.pick([B.STRATA_A, B.STRATA_B, B.CLAY, B.STRATA_B, B.SAND, B.STRATA_A, B.STONE]);
      for (let k = 0; k < th && y < 256; k++, y++) this.bandsVivid[y] = b;
    }

    this.nCells = Math.max(1, Math.round(this.W / CELL));
    this.cellSize = this.W / this.nCells;
    const orr = new Rng(hash32('ore-mix', p.seed));
    this.oreMix = [orr.range(0.6, 1.5), orr.range(0.4, 1.6), orr.range(0.2, 1.6)];
    this.hasSea = p.liquid !== 'none';
    this.liquidBlock = this.hasSea ? B.LIQUID : B.AIR;
  }

  /** Wrap a world coordinate into [0, W) */
  wrap(v: number): number {
    return ((v % this.W) + this.W) % this.W;
  }
  /** Shortest signed distance a - b on the wrapped axis. */
  private dw(a: number, b: number): number {
    const W = this.W;
    return ((((a - b) % W) + W + W / 2) % W) - W / 2;
  }

  /** Tileable 2D noise. period = W, so features repeat exactly once around the planet. */
  private t2(n: NoiseFunction4D, x: number, z: number, scale: number): number {
    const a = (x / this.W) * TAU;
    const b = (z / this.W) * TAU;
    const r = this.W / TAU / scale;
    return n(Math.cos(a) * r, Math.sin(a) * r, Math.cos(b) * r, Math.sin(b) * r);
  }

  private fbm(n: NoiseFunction4D, x: number, z: number, scale: number, oct: number): number {
    let s = 0,
      amp = 1,
      tot = 0,
      sc = scale;
    for (let i = 0; i < oct; i++) {
      s += this.t2(n, x, z, sc) * amp;
      tot += amp;
      amp *= 0.5;
      sc *= 0.5;
    }
    return s / tot;
  }

  /** Column description: height, biome, surface block, sea / pools / floating isles. Pure function of (x, z). */
  column(x: number, z: number): ColumnInfo {
    x = this.wrap(Math.floor(x));
    z = this.wrap(Math.floor(z));
    const p = this.p;
    const sea = p.seaLevel;
    const t = this.fbm(this.n4b, x, z, 160, 2);
    const m = this.fbm(this.n4b, x + 1000, z - 777, 140, 2);

    // ---- land biome weights ----
    const sw = this.styleW;
    sw.fill(0);
    let wsum = 0,
      hs = 0,
      hb = 0,
      rough = 0,
      best = this.landIdx[0] ?? 0,
      bestW = -1,
      second = best,
      secondW = -1;
    for (const i of this.landIdx) {
      const c = this.biomeCenters[i];
      const d2 = (t - c[0]) ** 2 + (m - c[1]) ** 2;
      const w = 1 / (d2 * d2 + 0.0004);
      const b = p.biomes[i];
      wsum += w;
      hs += b.heightScale * w;
      hb += b.heightBias * w;
      rough += b.roughness * w;
      sw[this.styleOf[i]] += w;
      if (w > bestW) {
        second = best;
        secondW = bestW;
        bestW = w;
        best = i;
      } else if (w > secondW) {
        secondW = w;
        second = i;
      }
    }
    hs /= wsum;
    hb /= wsum;
    rough /= wsum;
    for (let k = 0; k < sw.length; k++) sw[k] /= wsum;
    // dithered biome edges: near a border the runner-up biome wins some columns
    if (secondW > 0 && second !== best) {
      const ratio = secondW / bestW;
      if (ratio > 0.35 && hashFloat('bd', p.seed, x, z) < ((ratio - 0.35) / 0.65) * 0.5) best = second;
    }

    // ---- continents and oceans ----
    const cont = this.fbm(this.n4a, x, z, 260, 4);
    const c = cont * 1.25 + p.landBias;
    const detail = this.fbm(this.n4a, x + 333, z + 999, 28, 3);
    let h: number;
    if (c >= 0) {
      const inland = smooth(0, 0.12, c);
      const ridgeRaw = 1 - Math.abs(this.fbm(this.n4c, x, z, 90, 3));
      const ridge = ridgeRaw * ridgeRaw * smooth(0.02, 0.3, c);
      h = sea + 1 + c * p.amplitude * 2 * hs + hb * inland + detail * 6 * rough * (0.35 + 0.65 * inland) + ridge * p.mountainAmp * hs;
      // style shaping (weights are blended so biome borders stay continuous)
      if (sw[S_TERRACE] > 0.01) {
        const step = 7;
        const rel = h - sea;
        const tf = Math.floor(rel / step) * step;
        const th = sea + tf + step * smooth(0.6, 0.85, (rel - tf) / step);
        h += (th - h) * sw[S_TERRACE];
      }
      if (sw[S_FLAT] > 0.01) h += (sea + 2 + detail * 0.8 - h) * sw[S_FLAT] * inland;
      if (sw[S_BASIN] > 0.01) h += (sea + 1 + detail * 2.5 - h) * sw[S_BASIN] * inland;
      if (sw[S_DUNES] > 0.01) {
        const du = 1 - Math.abs(Math.sin((x * 0.8 + z * 0.35) / 7 + detail * 3));
        h += du * du * 7 * sw[S_DUNES] * inland;
      }
      if (sw[S_SPIKY] > 0.01) h += Math.abs(detail) * Math.abs(detail) * 40 * sw[S_SPIKY];
    } else {
      const d = -c;
      let depth = d < 0.07 ? (d / 0.07) * 4 : 4 + Math.min(1, (d - 0.07) / 0.28) * p.oceanDepth;
      if (d > 0.15) {
        const tr = 1 - Math.abs(this.t2(this.n4c, x - 7000, z + 7000, 110));
        depth += tr ** 10 * 24 * smooth(0.15, 0.35, d);
      }
      h = sea - 1 - depth + detail * 3;
    }

    // ---- rift zones: sharp, rare scars where quantum crystals grow and gravity thins ----
    const rn = this.t2(this.n4c, x + 5000, z + 5000, 120);
    const rift = Math.max(0, Math.min(1, (rn - (1 - p.riftDensity * 1.4)) * 4));
    if (rift > 0) h -= rift * 6;

    // ---- ravines and sinkholes (land only) ----
    if (h > sea + 3) {
      const mask = this.t2(this.n4b, x - 3000, z + 500, 220);
      if (mask > 0.2) {
        const rv = Math.abs(this.t2(this.n4c, x + 9000, z - 2000, 80));
        const w = 0.028;
        if (rv < w) h -= Math.sqrt(1 - rv / w) * (12 + 22 * (mask - 0.2)) * Math.min(1, (mask - 0.2) * 8);
      }
      const sk = this.sinkhole(x, z);
      if (sk > 0) h -= sk;
    }

    if (p.special === 'glitch') {
      // reality errors: terraced, tiled, misaligned
      const cell = hash32('glitch-cell', p.seed, x >> 3, z >> 3);
      h = Math.round(h / 4) * 4 + ((cell & 7) === 0 ? (cell >> 3) % 12 : 0);
    }
    h = Math.max(5, Math.min(HEIGHT - 20, Math.floor(h)));

    // ---- surface ----
    const ocean = this.hasSea && h < sea;
    const depth = sea - h;
    let biome = best;
    if (ocean && depth > 2 && this.reefIdx >= 0) biome = depth > 9 ? this.deepIdx : this.reefIdx;
    const bd = p.biomes[biome];
    let top = bd.top;
    const lava = p.liquid === 'lava';
    if (ocean && !bd.aquatic) {
      top = lava ? (hashFloat('ob', p.seed, x, z) < 0.5 ? B.OBSIDIAN : B.BASALT) : depth > 12 ? (detail > 0 ? B.CLAY : B.GRAVEL) : depth > 6 && detail > 0.15 ? B.GRAVEL : B.SAND;
    } else if (this.hasSea && h <= sea + 1 && h >= sea - 2 && !bd.pool) {
      top = lava ? B.OBSIDIAN : detail > 0.3 ? B.GRAVEL : B.SAND; // beaches and shores
    }
    const lat = Math.cos((z / this.W) * TAU); // 1 at the poles (z = 0 / W), -1 at the equator
    const polar = (lat + 1) / 2;
    const frozenZone = p.iceCap > 0 && polar > 1 - p.iceCap + detail * 0.04;
    if (frozenZone && !ocean && rift < 0.5 && top !== B.MAGMA) top = B.SNOW;
    if (!lava && h > sea + 50 - p.iceCap * 25 + detail * 4) top = B.SNOW;

    // surface pools: tar pits, marsh water, magma
    let pool = 0,
      poolLevel = 0;
    if (bd.pool && !ocean && h <= sea + 4 && h >= sea - 1) {
      const pn = this.t2(this.n4c, x - 1777, z + 2333, 11) + detail * 0.4;
      if (pn > 0.25) {
        pool = bd.pool === 'tar' ? B.TAR : bd.pool === 'magma' ? (lava ? B.LIQUID : B.MAGMA) : this.hasSea ? B.LIQUID : B.MUD;
        poolLevel = h;
        h = Math.max(4, h - 1 - Math.floor((pn - 0.25) * 5));
        top = bd.pool === 'tar' ? B.MUD : bd.filler;
      }
    }
    if (bd.pool === 'magma' && !pool && !ocean && Math.abs(this.t2(this.n4c, x + 1500, z, 14)) < 0.045) top = B.MAGMA;

    // floating islands: rift-borne chunks, plus whole archipelagos in isle biomes
    let isleTop = 0,
      isleBot = 0;
    if (sw[S_ISLES] > 0.25) {
      const mk = this.t2(this.n4c, x + 1234, z - 4321, 30) + this.t2(this.n4b, x - 99, z + 99, 9) * 0.25;
      const thick = (mk - 0.3) * 40 * Math.min(1, (sw[S_ISLES] - 0.25) * 4);
      if (thick > 1.5) {
        isleTop = 84 + Math.floor(this.t2(this.n4a, x + 77, z + 77, 60) * 10);
        isleBot = isleTop - Math.min(16, Math.floor(thick));
      }
    }
    if (!isleTop && p.floatIslands && rift > 0.2) {
      const cy = 86 + Math.floor(this.t2(this.n4a, x + 77, z + 77, 40) * 6);
      const thick = (rift - 0.2) * 14 + this.t2(this.n4b, x + 9, z + 9, 12) * 4;
      if (thick > 1) {
        isleTop = cy;
        isleBot = Math.floor(cy - thick);
      }
    }

    return { height: h, biome, rift, top, ocean, frozen: ocean && (p.liquid === 'ice' || frozenZone), isleTop, isleBot, pool, poolLevel };
  }

  // ---------- cell-grid features (sinkholes, chambers, landmarks) ----------
  private cellOrigin(ci: number): number {
    return Math.floor(ci * this.cellSize);
  }
  private cellIndex(v: number): number {
    return Math.floor(this.wrap(v) / this.cellSize) % this.nCells;
  }

  /** Depth a sinkhole lowers this column by (0 = none). Each cell holds at most one, well inside its borders. */
  private sinkhole(x: number, z: number): number {
    const p = this.p;
    const ci = this.cellIndex(x),
      cj = this.cellIndex(z);
    const h = hash32('sink', p.seed, ci, cj);
    if ((h & 1023) / 1024 > 0.3 * p.caves) return 0;
    const span = Math.floor(this.cellSize) - 24;
    const sx = this.cellOrigin(ci) + 12 + ((h >>> 10) % span),
      sz = this.cellOrigin(cj) + 12 + ((h >>> 18) % span);
    const r = 3 + ((h >>> 26) & 3);
    const d = Math.hypot(this.dw(x, sx), this.dw(z, sz));
    if (d > r) return 0;
    const depth = 18 + ((h >>> 5) & 15);
    return depth * (1 - (d / r) ** 4);
  }

  private chamber(ci: number, cj: number): Chamber | null {
    const key = ci * 4096 + cj;
    if (this.chCache.has(key)) return this.chCache.get(key)!;
    const p = this.p;
    const r = new Rng(hash32('chamber', p.seed, ci, cj));
    let ch: Chamber | null = null;
    if (p.special !== 'ringworld' && r.next() < 0.4 * p.caves) {
      const span = this.cellSize - 44;
      const x = this.cellOrigin(ci) + 22 + Math.floor(r.next() * span);
      const z = this.cellOrigin(cj) + 22 + Math.floor(r.next() * span);
      const rx = r.int(10, 18),
        rz = r.int(10, 18),
        ry = r.int(6, 9);
      let y = r.int(14, 26);
      const gh = this.column(x, z).height;
      if (y + ry > gh - 7) y = gh - 7 - ry;
      if (y - ry >= 3) ch = { x, z, y, rx, ry, rz, seed: r.int(0, 1 << 30) };
    }
    this.chCache.set(key, ch);
    return ch;
  }

  /** Floor of the sinkhole shaft through this column (open from there to the surface), or HEIGHT for none. */
  private shaftFloor(wx: number, wz: number, h: number): number {
    const p = this.p;
    if (!this.cavernous || h <= p.seaLevel + 3 || this.n3g(wx / 70, 17.1, wz / 70) <= SHAFT_T) return HEIGHT;
    return Math.max(8, Math.min(h - 6, Math.max(18, p.lakeLevel + 8) - 2));
  }

  /** Whether a sinkhole shaft opens within r blocks of (x, z): spots to keep ships, gates and wrecks off. */
  caveShaft(x: number, z: number, r = 0): boolean {
    if (!this.cavernous) return false;
    const pts = r > 0 ? [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]] : [[0, 0]];
    return pts.some(([dx, dz]) => this.n3g((x + dx) / 70, 17.1, (z + dz) / 70) > SHAFT_T - 0.04);
  }

  /** The landmark of a grid cell, if any. Pure function of the cell. */
  landmark(ci: number, cj: number): Landmark | null {
    ci = ((ci % this.nCells) + this.nCells) % this.nCells;
    cj = ((cj % this.nCells) + this.nCells) % this.nCells;
    const key = ci * 4096 + cj;
    if (this.lmCache.has(key)) return this.lmCache.get(key)!;
    const p = this.p;
    const r = new Rng(hash32('landmark', p.seed, ci, cj));
    let lm: Landmark | null = null;
    if (p.special !== 'ringworld' && r.next() < p.landmarks * 0.6) {
      const span = this.cellSize - 20;
      const x = this.cellOrigin(ci) + 10 + Math.floor(r.next() * span);
      const z = this.cellOrigin(cj) + 10 + Math.floor(r.next() * span);
      const col = this.column(x, z);
      const bname = p.biomes[col.biome].name;
      const arch = p.archetype;
      const dry = ['Ochre Desert', 'Badlands', 'Ossuary'].includes(arch) || ['Red Mesas', 'Dunes', 'Salt Flats', 'Glass Dunes', 'Bone Plains', 'Savanna'].includes(bname);
      const kinds: LandmarkKind[] = ['arch', 'spire', 'butte', 'falls', 'hoodoos', 'ruins', 'fossil', 'crater'];
      const w = col.ocean
        ? [0, 1.2, 0, 0, 0, 1.5, 0.3, 0]
        : [
            1.2,
            0.8 + (arch === 'Crystal' || arch === 'Rift-Torn' ? 3 : 0) + (bname === 'Crystal Fields' ? 3 : 0) + col.rift * 3,
            0.7 + (dry ? 2.5 : 0) + (bname === 'Red Mesas' ? 3 : 0),
            this.hasSea ? 1.3 : 0,
            0.3 + (dry ? 2 : 0),
            1.1,
            0.4 + (bname === 'Bone Plains' || arch === 'Ossuary' ? 4 : 0) + (dry ? 0.8 : 0),
            0.8,
          ];
      let kind = r.weighted(kinds, w);
      // trading outposts come from their own roll, so adding them left every other landmark where it was
      if (!col.ocean && p.special !== 'glitch' && col.height > p.seaLevel + 1 && hashFloat('outpost', p.seed, ci, cj) < 0.2) kind = 'outpost';
      lm = { kind, name: LANDMARK_NAMES[kind], x, z, y: col.height, r: 0, seed: r.int(0, 1 << 30) };
      lm.r = { arch: 22, spire: 26, butte: 26, falls: 28, hoodoos: 18, ruins: 22, fossil: 34, crater: 34, outpost: 13 }[kind];
      if (kind === 'falls') {
        // where the cascade lands: pick the side of the butte and sample the ground there once
        const rr = new Rng(lm.seed);
        const a = rr.range(0, TAU);
        const rad = 9 + rr.int(0, 7);
        lm.gx = this.wrap(Math.round(x + Math.cos(a) * (rad + 1.5)));
        lm.gz = this.wrap(Math.round(z + Math.sin(a) * (rad + 1.5)));
        lm.gy = Math.min(col.height, this.column(lm.gx, lm.gz).height);
      }
    }
    this.lmCache.set(key, lm);
    return lm;
  }

  /** Landmarks whose footprint may touch the box [x0, x1] x [z0, z1] (unwrapped coords allowed). */
  landmarksNear(x0: number, z0: number, x1: number, z1: number): Landmark[] {
    const out: Landmark[] = [];
    const cs = this.cellSize;
    const ci0 = Math.floor((x0 - LM_MAX_R) / cs),
      ci1 = Math.floor((x1 + LM_MAX_R) / cs);
    const cj0 = Math.floor((z0 - LM_MAX_R) / cs),
      cj1 = Math.floor((z1 + LM_MAX_R) / cs);
    const seen = new Set<number>();
    for (let cj = cj0; cj <= cj1; cj++)
      for (let ci = ci0; ci <= ci1; ci++) {
        const wi = ((ci % this.nCells) + this.nCells) % this.nCells,
          wj = ((cj % this.nCells) + this.nCells) % this.nCells;
        const k = wi * 4096 + wj;
        if (seen.has(k)) continue;
        seen.add(k);
        const lm = this.landmark(wi, wj);
        if (lm) out.push(lm);
      }
    return out;
  }

  /** Nearest landmark to a point within maxDist blocks (for HUD hints). */
  nearestLandmark(x: number, z: number, maxDist = 160): { lm: Landmark; dist: number } | null {
    let best: { lm: Landmark; dist: number } | null = null;
    for (const lm of this.landmarksNear(x - maxDist, z - maxDist, x + maxDist, z + maxDist)) {
      const d = Math.hypot(this.dw(lm.x, x), this.dw(lm.z, z));
      if (d <= maxDist && (!best || d < best.dist)) best = { lm, dist: d };
    }
    return best;
  }

  // ---------- chunk generation ----------
  /** Generate a full chunk column (wrapped coordinates). */
  generate(cx: number, cz: number): Uint8Array {
    const p = this.p;
    const W = p.wrapChunks;
    cx = ((cx % W) + W) % W;
    cz = ((cz % W) + W) % W;
    if (p.special === 'ringworld') return this.ringChunk(cx, cz);
    const out = new Uint8Array(VOL);
    const ox = cx * CHUNK,
      oz = cz * CHUNK;
    // columns with a 1-block ring (for slope detection), flora margin columns are fetched lazily
    const S = CHUNK + 2;
    const cols: ColumnInfo[] = new Array(S * S);
    for (let lz = 0; lz < S; lz++) for (let lx = 0; lx < S; lx++) cols[lz * S + lx] = this.column(ox + lx - 1, oz + lz - 1);

    const sea = p.seaLevel;
    const liquidBlock = this.liquidBlock;
    const lakeBlock = this.hasSea ? B.LIQUID : B.AIR;
    const caves = p.caves;
    const spw = 0.045 * caves + 0.025; // spaghetti tunnel width
    const cheeseThr = 0.78 - 0.18 * caves;
    const rich = p.oreRichness;
    const [mFe, mLu, mAu] = this.oreMix;
    const cav = this.cavernous;
    const galleryY = Math.max(18, p.lakeLevel + 8);

    for (let lz = 0; lz < CHUNK; lz++) {
      for (let lx = 0; lx < CHUNK; lx++) {
        const col = cols[(lz + 1) * S + lx + 1];
        const biome = p.biomes[col.biome];
        const wx = ox + lx,
          wz = oz + lz;
        const h = col.height;
        // slope: max drop to the 4 neighbours
        const steep = Math.max(
          Math.abs(cols[(lz + 1) * S + lx].height - h),
          Math.abs(cols[(lz + 1) * S + lx + 2].height - h),
          Math.abs(cols[lz * S + lx + 1].height - h),
          Math.abs(cols[(lz + 2) * S + lx + 1].height - h),
        );
        const fillerDepth = steep >= 3 ? 1 : biome.filler === B.STONE ? 2 : 4;
        const filler = col.ocean && !biome.aquatic ? (col.top === B.CLAY ? B.CLAY : col.top === B.OBSIDIAN ? B.BASALT : B.SAND) : biome.filler;
        let top = col.top;
        if (steep >= 4 && (top === B.TOP0 || top === B.TOP1 || top === B.TOP2 || top === B.TOP3 || top === B.MOSS || top === B.DRYGRASS)) top = B.STONE;
        const vivid = biome.style === 'terrace' || biome.name === 'Bone Plains' || p.archetype === 'Badlands';
        const bands = vivid ? this.bandsVivid : this.bandsSoft;
        const warp = Math.floor(this.n3(wx / 60, 7.7, wz / 60) * 3) + 8;
        const mouth = h > sea + 3 && this.n3c(wx / 40, 91.3, wz / 40) > (cav ? 0.35 : 0.5);
        const crust = mouth ? -1 : h < sea + 3 ? 6 : 3;
        // sinkholes: round shafts from the surface straight down into the network
        const shaftFloor = this.shaftFloor(wx, wz, h);
        const deepB = 4 + (hash32('deep', p.seed, wx, wz) & 3);
        const top_y = Math.max(h, sea, col.poolLevel);
        for (let y = 0; y <= top_y; y++) {
          let b: number = B.AIR;
          if (y === 0) b = B.CORE;
          else if (y < h - fillerDepth + 1 && y < h) b = y < deepB ? B.BASALT : B.STONE;
          else if (y < h) b = filler;
          else if (y === h) b = top;
          else if (col.pool && y <= col.poolLevel) b = col.pool;
          else if (y <= sea) b = col.frozen && y === sea ? B.ICE : liquidBlock;

          if ((y < h || (y === h && shaftFloor < HEIGHT)) && y > 2 && b !== B.CORE) {
            // ---- caves: spaghetti tunnels + cheese caverns, flooded below the lake level ----
            let carve = y >= shaftFloor;
            if (!carve && cav && y > 6 && y < h - 4) {
              // galleries: wide winding tunnels in a band around galleryY, plus tall halls where two sheets cross
              const g1 = this.n3g(wx / 44, y / 16, wz / 44);
              const band = 1 - Math.abs(y - galleryY) / 16;
              if (band > 0 && Math.abs(g1) < 0.09 * band + 0.02) carve = true;
              else if (band > 0.3) {
                const g2 = this.n3b(wx / 70, y / 26, wz / 70);
                if (g2 > 0.55 - 0.15 * band) carve = true;
              }
            }
            if (!carve && y < h - crust) {
              const a = this.n3(wx / 26, y / 14, wz / 26);
              if (a < spw && a > -spw) {
                const a2 = this.n3b(wx / 26, y / 14, wz / 26);
                if (a2 < spw && a2 > -spw) carve = true;
              }
              if (!carve && y > 5 && y < h - 8) {
                const cv = this.n3c(wx / 52, y / 20, wz / 52) - Math.abs(y - 22) / 45;
                if (cv > cheeseThr) carve = true;
              }
            }
            if (carve) b = y <= p.lakeLevel ? lakeBlock : B.AIR;
            else if (b === B.STONE) {
              // ---- ores: ribbons along 3D noise sheets, depth bands per ore ----
              const dd = h - y;
              let ore = 0;
              if (col.rift > 0.3 && dd < 12 && hashFloat('qz', p.seed, wx, y, wz) < 0.03 * rich * col.rift) ore = B.QUANTIUM;
              else if (steep >= 3 && dd <= 6 && hashFloat('gl', p.seed, wx, y, wz) < 0.05 * rich) ore = y < 30 && mAu > 1 ? B.AURIC : y < 46 && dd > 2 ? B.LUMITE : B.FERROX;
              else {
                const v1 = this.n3o(wx / 10, y / 7, wz / 10);
                const vw = 0.034 * rich;
                if (v1 < vw && v1 > -vw) {
                  const v2 = this.n3o2(wx / 30, y / 18, wz / 30);
                  if (y < 26 && v2 > 0.62 - 0.12 * mAu) ore = B.AURIC;
                  else if (y < 44 && dd > 6 && v2 > 0.42 - 0.1 * mLu) ore = B.LUMITE;
                  else if (dd > 2 && v2 > 0.25 - 0.15 * mFe) ore = B.FERROX;
                }
              }
              if (ore) b = ore;
              else if (y > 18) b = bands[(y + warp) & 255];
            }
          }
          if (b) out[idx(lx, y, lz)] = b;
        }
        // Rift surface crystals
        if (col.rift > 0.5 && h > sea && hashFloat('rc', p.seed, wx, wz) < 0.05) {
          const ch = 1 + (hash32('rch', wx, wz) % 4);
          for (let k = 1; k <= ch && h + k < HEIGHT; k++) out[idx(lx, h + k, lz)] = B.RIFT;
        }
        // Floating islands
        if (col.isleTop) {
          const itop = col.isleTop;
          const isleSurf = biome.top === B.SAND || biome.top === B.GLASSAND ? biome.top : biome.top === B.SNOW || biome.top === B.MOSS ? biome.top : B.TOP0;
          for (let y = Math.max(1, col.isleBot); y <= itop && y < HEIGHT; y++) {
            out[idx(lx, y, lz)] = y === itop ? isleSurf : y > itop - 3 ? B.SOIL : hashFloat('fq', wx, y, wz) < 0.06 ? B.QUANTIUM : hashFloat('fl', wx, y, wz) < 0.04 ? B.LUMITE : B.STONE;
          }
          // hanging vines under the isles
          if (hashFloat('iv', p.seed, wx, wz) < 0.12) {
            const len = 2 + (hash32('ivl', p.seed, wx, wz) % 6);
            for (let k = 1; k <= len; k++) {
              const y = col.isleBot - k;
              if (y < 1 || out[idx(lx, y, lz)] !== B.AIR) break;
              out[idx(lx, y, lz)] = B.VINE;
            }
          }
        }
      }
    }

    if (cav) this.lightCaves(out, cols, ox, oz);
    this.carveChambers(out, ox, oz);

    if (p.special === 'glitch') {
      // floating error cubes
      for (let k = 0; k < 3; k++) {
        const hh = hash32('err', p.seed, cx, cz, k);
        if ((hh & 3) !== 0) continue;
        const ex = (hh >> 2) & 15,
          ez = (hh >> 6) & 15,
          ey = 60 + ((hh >> 10) & 31),
          es = 1 + ((hh >> 15) & 3);
        const blk = [B.RIFT, B.TRIM, B.LAMP, B.GLASS, B.QUANTIUM][(hh >> 18) % 5];
        for (let y = ey; y < ey + es; y++) for (let z = ez; z < Math.min(CHUNK, ez + es); z++) for (let x = ex; x < Math.min(CHUNK, ex + es); x++) out[idx(x, y, z)] = blk;
      }
    }

    // Flora (structures may straddle chunk borders: iterate a margin, fetching margin columns only when a plant is due)
    const M = FLORA_M;
    const maxD = this.maxFlora;
    for (let lz = -M; lz < CHUNK + M; lz++) {
      for (let lx = -M; lx < CHUNK + M; lx++) {
        const wx = this.wrap(ox + lx),
          wz = this.wrap(oz + lz);
        const roll = hashFloat('flora', p.seed, wx, wz);
        const irol = hashFloat('isle-flora', p.seed, wx, wz);
        if (roll >= maxD && irol >= 0.04) continue;
        const inner = lx >= -1 && lz >= -1 && lx <= CHUNK && lz <= CHUNK;
        const col = inner ? cols[(lz + 1) * S + lx + 1] : this.column(wx, wz);
        const biome = p.biomes[col.biome];
        // trees on floating isles
        if (col.isleTop && irol < 0.04 && col.isleTop + 1 < HEIGHT - 12) {
          this.plant(out, lx, col.isleTop + 1, lz, biome.flora === 'tree' || biome.flora === 'none' || biome.aquatic ? { ...biome, flora: 'tree' } : biome, hash32('iplant', p.seed, wx, wz));
        }
        if (roll >= biome.floraDensity || biome.flora === 'none' || col.rift > 0.5) continue;
        const aquaticFlora = biome.flora === 'coral' || biome.flora === 'kelp';
        if (aquaticFlora) {
          if (!col.ocean || p.liquid === 'lava' || col.height > p.seaLevel - 2) continue;
        } else {
          if (col.height < p.seaLevel || col.ocean) continue;
          if (col.pool && biome.flora !== 'mangrove' && biome.flora !== 'snag') continue;
        }
        if (this.shaftFloor(wx, wz, col.height) < HEIGHT) continue; // nothing grows on thin air over a sinkhole
        this.plant(out, lx, col.height + 1, lz, biome, hash32('plant', p.seed, wx, wz));
      }
    }

    // Giant landmarks, stamped last so they read clearly from afar
    const lms = this.landmarksNear(ox, oz, ox + CHUNK - 1, oz + CHUNK - 1);
    for (const lm of lms) this.stamp(out, ox, oz, lm);
    return out;
  }

  // ---------- underground chambers ----------
  /** Glow bulbs on cave floors and geode crystals in the ceilings, so the networks aren't pitch black. */
  private lightCaves(out: Uint8Array, cols: ColumnInfo[], ox: number, oz: number) {
    const S = CHUNK + 2;
    const p = this.p;
    for (let lz = 0; lz < CHUNK; lz++)
      for (let lx = 0; lx < CHUNK; lx++) {
        const h = cols[(lz + 1) * S + lx + 1].height;
        const wx = ox + lx,
          wz = oz + lz;
        for (let y = 3; y < h - 4 && y < HEIGHT - 1; y++) {
          if (out[idx(lx, y, lz)] !== B.AIR) continue;
          const below = out[idx(lx, y - 1, lz)],
            above = out[idx(lx, y + 1, lz)];
          const solid = (b: number) => b !== B.AIR && b !== B.LIQUID && !BLOCKS[b]?.liquid;
          if (solid(below) && hashFloat('cbulb', p.seed, wx, y, wz) < 0.03) out[idx(lx, y, lz)] = B.BULB;
          else if (solid(above) && hashFloat('cgeo', p.seed, wx, y, wz) < 0.025) out[idx(lx, y + 1, lz)] = hashFloat('cgl', p.seed, wx, y, wz) < 0.25 ? B.LUMITE : B.CRYSTAL;
        }
      }
  }

  private carveChambers(out: Uint8Array, ox: number, oz: number) {
    const p = this.p;
    const cs = this.cellSize;
    const R = 20;
    const ci0 = Math.floor((ox - R) / cs),
      ci1 = Math.floor((ox + CHUNK + R) / cs);
    const cj0 = Math.floor((oz - R) / cs),
      cj1 = Math.floor((oz + CHUNK + R) / cs);
    const seen = new Set<number>();
    for (let cj = cj0; cj <= cj1; cj++)
      for (let ci = ci0; ci <= ci1; ci++) {
        const wi = ((ci % this.nCells) + this.nCells) % this.nCells,
          wj = ((cj % this.nCells) + this.nCells) % this.nCells;
        if (seen.has(wi * 4096 + wj)) continue;
        seen.add(wi * 4096 + wj);
        const ch = this.chamber(wi, wj);
        if (!ch) continue;
        const ax = this.dw(ch.x, ox),
          az = this.dw(ch.z, oz);
        if (ax + ch.rx + 2 < 0 || ax - ch.rx - 2 > CHUNK - 1 || az + ch.rz + 2 < 0 || az - ch.rz - 2 > CHUNK - 1) continue;
        const rr = new Rng(ch.seed);
        const ph = rr.range(0, TAU);
        const la = rr.range(0, TAU);
        const lakeOn = this.hasSea && rr.chance(0.7);
        const floorY = Math.floor(ch.y - ch.ry * 0.55);
        const lakeBlock = B.LIQUID;
        const x0 = Math.max(0, Math.floor(ax - ch.rx - 2)),
          x1 = Math.min(CHUNK - 1, Math.ceil(ax + ch.rx + 2));
        const z0 = Math.max(0, Math.floor(az - ch.rz - 2)),
          z1 = Math.min(CHUNK - 1, Math.ceil(az + ch.rz + 2));
        for (let lz = z0; lz <= z1; lz++)
          for (let lx = x0; lx <= x1; lx++) {
            const dx = lx - ax,
              dz = lz - az;
            const wob = 1 + 0.14 * Math.sin(dx * 0.5 + ph) * Math.sin(dz * 0.45 - ph);
            const lake = lakeOn && dx * Math.cos(la) + dz * Math.sin(la) > -2;
            for (let y = Math.max(2, ch.y - ch.ry - 2); y <= ch.y + ch.ry + 2; y++) {
              const dy = y - ch.y;
              const e = (dx / ch.rx) ** 2 + (dy / ch.ry) ** 2 + (dz / ch.rz) ** 2;
              const i = idx(lx, y, lz);
              if (e < wob && y > floorY) {
                out[i] = lake && y <= floorY + 2 ? lakeBlock : B.AIR;
              } else if (e < wob * 1.3 && out[i] !== B.AIR && out[i] !== B.LIQUID && out[i] !== B.CORE) {
                if (hashFloat('chw', p.seed, lx + ox, y, lz + oz) < 0.07) out[i] = B.LUMITE;
                else if (y === floorY && e < wob) out[i] = B.GRAVEL;
              }
            }
          }
        // crystal growths on floor and ceiling (world-space positions, so they line up across chunks)
        const n = rr.int(12, 20);
        const glow = [B.CRYSTAL, B.CRYSTAL, B.LUMITE, p.riftDensity > 0.3 ? B.QUANTIUM : B.CRYSTAL];
        for (let k = 0; k < n; k++) {
          const u = rr.range(-0.8, 0.8),
            v = rr.range(-0.8, 0.8);
          const len = rr.int(2, 6);
          const blk = rr.pick(glow);
          const up = rr.chance(0.5);
          if (u * u + v * v > 0.7) continue;
          const sx = Math.round(ax + u * ch.rx),
            sz = Math.round(az + v * ch.rz);
          if (sx < 0 || sz < 0 || sx >= CHUNK || sz >= CHUNK) continue;
          const ceil = Math.floor(ch.y + ch.ry * Math.sqrt(Math.max(0, 1 - u * u - v * v)) * 0.9);
          for (let s = 0; s < len; s++) {
            const y = up ? floorY + 1 + s : ceil - s;
            if (y < 2 || y >= HEIGHT) continue;
            const i = idx(sx, y, sz);
            if (out[i] === B.AIR || out[i] === B.LIQUID || (s === 0 && !up)) out[i] = blk;
          }
        }
      }
  }

  // ---------- landmarks ----------
  private stamp(out: Uint8Array, ox: number, oz: number, lm: Landmark) {
    const ax = this.dw(lm.x, ox),
      az = this.dw(lm.z, oz);
    if (ax + lm.r < 0 || ax - lm.r > CHUNK - 1 || az + lm.r < 0 || az - lm.r > CHUNK - 1) return;
    const r = new Rng(lm.seed);
    const put = (x: number, y: number, z: number, b: number) => {
      if (x < 0 || z < 0 || x >= CHUNK || z >= CHUNK || y < 1 || y >= HEIGHT - 1) return;
      out[idx(x, y, z)] = b;
    };
    const putAir = (x: number, y: number, z: number, b: number) => {
      if (x < 0 || z < 0 || x >= CHUNK || z >= CHUNK || y < 1 || y >= HEIGHT - 1) return;
      const i = idx(x, y, z);
      if (out[i] === B.AIR) out[i] = b;
    };
    const x0 = Math.max(0, Math.floor(ax - lm.r)),
      x1 = Math.min(CHUNK - 1, Math.ceil(ax + lm.r));
    const z0 = Math.max(0, Math.floor(az - lm.r)),
      z1 = Math.min(CHUNK - 1, Math.ceil(az + lm.r));
    const base = lm.y;
    const vivid = this.bandsVivid;
    switch (lm.kind) {
      case 'arch': {
        const a = r.range(0, Math.PI);
        const R = r.int(9, 15);
        const th = r.range(2.2, 3.2);
        const dT = r.range(1.8, 3.2);
        const lift = Math.round(R * r.range(0.2, 0.5));
        const cy = base + lift;
        const ca = Math.cos(a),
          sa = Math.sin(a);
        for (let lz = z0; lz <= z1; lz++)
          for (let lx = x0; lx <= x1; lx++) {
            const dx = lx - ax,
              dz = lz - az;
            const s = dx * ca + dz * sa,
              t = -dx * sa + dz * ca;
            if (Math.abs(t) > dT || Math.abs(s) > R + th + 1) continue;
            for (let y = base - 12; y <= Math.min(HEIGHT - 3, cy + R + th); y++) {
              const dy = y - cy;
              const thick = th * (0.75 + 0.25 * Math.min(1, Math.abs(s) / R));
              const inArc = dy >= 0 && Math.abs(Math.hypot(s, dy) - R) < thick;
              const leg = dy < 0 && Math.abs(Math.abs(s) - R) < th * (1 + Math.max(0, -dy) * 0.04);
              if (inArc || leg) put(lx, y, lz, vivid[(y + 3) & 255]);
            }
          }
        break;
      }
      case 'spire': {
        const n = r.int(3, 7);
        const tipBlock = this.p.riftDensity > 0.3 || this.p.archetype === 'Rift-Torn' ? B.QUANTIUM : B.RIFT;
        for (let k = 0; k < n; k++) {
          const main = k === 0;
          const offx = main ? 0 : r.range(-5, 5),
            offz = main ? 0 : r.range(-5, 5);
          const tx = main ? r.range(-0.08, 0.08) : r.range(-0.32, 0.32),
            tz = main ? r.range(-0.08, 0.08) : r.range(-0.32, 0.32);
          const H = Math.min(HEIGHT - 4 - base, main ? r.int(34, 58) : r.int(12, 32));
          const r0 = main ? r.range(3, 4.5) : r.range(1.4, 3);
          const body = r.chance(0.25) ? B.RIFT : B.CRYSTAL;
          for (let y = base - 4; y <= base + H; y++) {
            const kk = Math.max(0, (y - base) / H);
            const rad = r0 * (1 - kk) + 0.45;
            const ccx = ax + offx + tx * Math.max(0, y - base),
              ccz = az + offz + tz * Math.max(0, y - base);
            for (let lz = Math.max(0, Math.floor(ccz - rad)); lz <= Math.min(CHUNK - 1, Math.ceil(ccz + rad)); lz++)
              for (let lx = Math.max(0, Math.floor(ccx - rad)); lx <= Math.min(CHUNK - 1, Math.ceil(ccx + rad)); lx++) {
                if ((lx - ccx) ** 2 + (lz - ccz) ** 2 <= rad * rad) put(lx, y, lz, kk > 0.82 ? tipBlock : body);
              }
          }
        }
        break;
      }
      case 'butte':
      case 'falls': {
        const falls = lm.kind === 'falls';
        const rr = new Rng(lm.seed); // falls geometry must match landmark() sampling
        const fa = rr.range(0, TAU);
        const frad = 9 + rr.int(0, 7);
        const rad = falls ? frad : r.int(8, 18);
        const H = Math.min(108 - base, r.int(14, 32));
        const p1 = r.range(0, TAU),
          p2 = r.range(0, TAU);
        const top = base + H;
        const capBlock = falls ? B.TOP0 : this.p.biomes[this.column(lm.x, lm.z).biome].top;
        const surf = capBlock === B.SAND || capBlock === B.GRAVEL || capBlock === B.SALT || capBlock === B.GLASSAND || capBlock === B.SNOW || capBlock === B.MOSS || capBlock === B.DRYGRASS || capBlock === B.CLAY || (capBlock >= B.TOP0 && capBlock <= B.TOP3) ? capBlock : B.CLAY;
        for (let lz = z0; lz <= z1; lz++)
          for (let lx = x0; lx <= x1; lx++) {
            const dx = lx - ax,
              dz = lz - az;
            const d = Math.hypot(dx, dz);
            const th = Math.atan2(dz, dx);
            const rr2 = falls ? rad : rad * (1 + 0.18 * Math.sin(3 * th + p1) + 0.09 * Math.sin(7 * th + p2));
            if (d > rr2 + 9) continue;
            for (let y = base - 10; y <= top; y++) {
              const k = (y - base) / H;
              const ry = rr2 * (1 - 0.1 * Math.max(0, k)) + (y < base + 4 ? (base + 4 - y) * 0.8 : 0);
              if (d <= ry) put(lx, y, lz, y === top ? surf : y >= top - 1 ? B.SOIL : vivid[(y + 5) & 255]);
            }
          }
        if (falls && lm.gx !== undefined && lm.gy !== undefined && lm.gz !== undefined) {
          const ca = Math.cos(fa),
            sa = Math.sin(fa);
          // spring pool and channel on top
          for (let lz = z0; lz <= z1; lz++)
            for (let lx = x0; lx <= x1; lx++) {
              const dx = lx - ax,
                dz = lz - az;
              const s = dx * ca + dz * sa,
                t = -dx * sa + dz * ca;
              if ((Math.hypot(dx, dz) < 2.5 || (Math.abs(t) <= 1 && s >= 0 && s <= rad + 0.5)) && Math.hypot(dx, dz) <= rad) put(lx, top, lz, B.LIQUID);
            }
          // plunge pool first, then a 3-wide liquid curtain down the cliff face into it
          const fx = this.dw(lm.gx, ox),
            fz = this.dw(lm.gz, oz);
          for (let lz = Math.floor(fz - 4); lz <= fz + 4; lz++)
            for (let lx = Math.floor(fx - 4); lx <= fx + 4; lx++) {
              const d = Math.hypot(lx - fx, lz - fz);
              if (d < 3.6) {
                for (let y = lm.gy + 1; y < lm.gy + 4; y++) put(lx, y, lz, B.AIR);
                put(lx, lm.gy, lz, B.LIQUID);
                if (d < 2.4) put(lx, lm.gy - 1, lz, B.LIQUID);
              }
            }
          for (let w = -1; w <= 1; w++) {
            const cx = Math.round(fx - sa * w),
              cz = Math.round(fz + ca * w);
            if (cx < 0 || cz < 0 || cx >= CHUNK || cz >= CHUNK) continue;
            for (let y = top; y > lm.gy; y--) {
              const i = idx(cx, y, cz);
              if (out[i] !== B.AIR && out[i] !== B.LIQUID && y < top - 1) break;
              out[i] = B.LIQUID;
            }
          }
        }
        break;
      }
      case 'hoodoos': {
        const n = r.int(4, 9);
        const capB = r.chance(0.5) ? B.BASALT : B.STRATA_A;
        for (let k = 0; k < n; k++) {
          const a = r.range(0, TAU),
            dist = k === 0 ? 0 : r.range(4, 13);
          const px = ax + Math.cos(a) * dist,
            pz = az + Math.sin(a) * dist;
          const pr = r.range(1, 2.3);
          const H = r.int(8, 22);
          const capR = pr + r.range(0.8, 1.6);
          for (let y = base - 6; y <= base + H + 1; y++) {
            const cap = y >= base + H;
            const neck = y > base + H - 3 && !cap ? 0.7 : 1;
            const rad = cap ? capR : pr * neck + (y < base + 2 ? 1.2 : 0);
            for (let lz = Math.max(0, Math.floor(pz - rad)); lz <= Math.min(CHUNK - 1, Math.ceil(pz + rad)); lz++)
              for (let lx = Math.max(0, Math.floor(px - rad)); lx <= Math.min(CHUNK - 1, Math.ceil(px + rad)); lx++)
                if ((lx - px) ** 2 + (lz - pz) ** 2 <= rad * rad) put(lx, y, lz, cap ? capB : vivid[(y + 2) & 255]);
          }
        }
        break;
      }
      case 'ruins': {
        const Rr = r.int(9, 15);
        const np = r.int(8, 12);
        const a0 = r.range(0, TAU);
        // cracked floor
        for (let lz = z0; lz <= z1; lz++)
          for (let lx = x0; lx <= x1; lx++) {
            const d = Math.hypot(lx - ax, lz - az);
            if (d <= Rr + 2 && hashFloat('rf', lm.seed, this.wrap(lx + ox), this.wrap(lz + oz)) > 0.18) {
              put(lx, base, lz, d < 4 ? B.FLOOR : B.RUIN);
              for (let y = base + 1; y <= base + 3; y++) {
                const i = (lx >= 0 && lz >= 0 && lx < CHUNK && lz < CHUNK) ? idx(lx, y, lz) : -1;
                if (i >= 0 && out[i] !== B.AIR && out[i] !== B.LIQUID) out[i] = B.AIR; // clear rubble/turf over the floor
              }
            }
          }
        const tops: number[] = [];
        const pts: [number, number][] = [];
        for (let k = 0; k < np; k++) {
          const a = a0 + (k / np) * TAU;
          const px = Math.round(ax + Math.cos(a) * Rr),
            pz = Math.round(az + Math.sin(a) * Rr);
          const intact = r.chance(0.55);
          const H = intact ? r.int(10, 15) : r.int(2, 8);
          tops.push(intact ? base + H : -1);
          pts.push([px, pz]);
          for (let y = base - 3; y <= base + H; y++)
            for (let ddz = 0; ddz < 2; ddz++)
              for (let ddx = 0; ddx < 2; ddx++) put(px + ddx, y, pz + ddz, y === base + H && intact ? B.LAMP : (y - base) % 4 === 0 ? B.TRIM : B.HULL);
          if (!intact && r.chance(0.5)) {
            // fallen drum lying outward
            const len = r.int(4, 7);
            const ca = Math.cos(a),
              sa = Math.sin(a);
            for (let s = 2; s < 2 + len; s++) put(Math.round(px + ca * s), base + 1, Math.round(pz + sa * s), B.HULL);
          }
        }
        // lintels between neighbouring intact pillars
        for (let k = 0; k < np; k++) {
          const k2 = (k + 1) % np;
          if (tops[k] < 0 || tops[k2] < 0) continue;
          const y = Math.min(tops[k], tops[k2]) + 1;
          const [xa, za] = pts[k],
            [xb, zb] = pts[k2];
          const steps = Math.ceil(Math.hypot(xb - xa, zb - za)) * 2;
          for (let s = 0; s <= steps; s++) {
            const f = s / steps;
            put(Math.round(xa + (xb - xa) * f), y, Math.round(za + (zb - za) * f), B.TRIM);
          }
        }
        // broken monolith with glowing glyphs
        const ma = r.range(0, Math.PI);
        const Hm = r.int(14, 24);
        const ca = Math.cos(ma),
          sa = Math.sin(ma);
        for (let lz = z0; lz <= z1; lz++)
          for (let lx = x0; lx <= x1; lx++) {
            const dx = lx - ax,
              dz = lz - az;
            const s = dx * ca + dz * sa,
              t = -dx * sa + dz * ca;
            if (Math.abs(s) > 2.5 || Math.abs(t) > 1) continue;
            const topY = base + Hm - Math.round((s + 2.5) * 1.6);
            for (let y = base - 2; y <= topY; y++) {
              const glyph = Math.abs(t) > 0.5 && (y * 3 + Math.round(s) * 5) % 7 === 0 && y > base + 2;
              put(lx, y, lz, glyph ? B.LAMP : B.RUIN);
            }
          }
        break;
      }
      case 'fossil': {
        const a = r.range(0, TAU);
        const L = r.int(36, 52);
        const ca = Math.cos(a),
          sa = Math.sin(a);
        const half = L / 2;
        const ribStart = -half + 6,
          ribEnd = half - 9;
        const yb = base - 1;
        for (let lz = z0; lz <= z1; lz++)
          for (let lx = x0; lx <= x1; lx++) {
            const dx = lx - ax,
              dz = lz - az;
            const s = dx * ca + dz * sa,
              t = -dx * sa + dz * ca;
            if (Math.abs(s) > half + 7 || Math.abs(t) > 16) continue;
            for (let y = yb - 3; y <= yb + 16; y++) {
              const dy = y - yb;
              let bone = false;
              // spine, tapering into a tail
              const sr = s < -half + 12 ? 0.8 + ((s + half) / 12) * 0.9 : 1.7;
              if (s >= -half && s <= half && Math.hypot(t, dy - 1) < sr) bone = true;
              // ribs
              if (!bone && s >= ribStart && s <= ribEnd) {
                const sk = Math.round((s - ribStart) / 4) * 4 + ribStart;
                if (Math.abs(s - sk) < 0.8) {
                  const Rk = 5 + 8 * Math.sin((Math.PI * (sk + half)) / L);
                  const d = Math.hypot(t, dy - 1);
                  if (dy >= -2 && Math.abs(d - Rk) < 0.95) bone = true;
                }
              }
              // skull
              if (!bone) {
                const ex = (s - half - 3) / 5,
                  ey = (dy - 2.5) / 3.6,
                  ez = t / 3.4;
                if (ex * ex + ey * ey + ez * ez < 1) {
                  const eye = Math.hypot(s - half - 5, dy - 3.5, Math.abs(t) - 1.8) < 1.2;
                  if (!eye) bone = true;
                }
              }
              if (bone) put(lx, y, lz, B.BONE);
            }
          }
        break;
      }
      case 'outpost': {
        // a levelled concrete apron, a small trading hut with a terminal, a lit landing pad and a beacon mast
        for (let lz = z0; lz <= z1; lz++)
          for (let lx = x0; lx <= x1; lx++) {
            const d = Math.hypot(lx - ax, lz - az);
            if (d > 11) continue;
            for (let y = base + 1; y <= base + 10; y++) put(lx, y, lz, B.AIR);
            for (let y = base - 8; y < base; y++) {
              const i = idx(lx, y, lz);
              if (y >= 1 && (out[i] === B.AIR || out[i] === B.LIQUID)) out[i] = B.STONE;
            }
            put(lx, base, lz, d > 10 ? B.GRAVEL : B.CONCRETE);
          }
        const hx0 = ax - 7,
          hx1 = ax - 1,
          hz0 = az - 3,
          hz1 = az + 3;
        for (let lz = hz0; lz <= hz1; lz++)
          for (let lx = hx0; lx <= hx1; lx++) {
            const wall = lx === hx0 || lx === hx1 || lz === hz0 || lz === hz1;
            put(lx, base, lz, B.FLOOR);
            put(lx, base + 5, lz, wall ? B.TRIM : B.HULL_DARK);
            if (!wall) continue;
            for (let y = base + 1; y <= base + 4; y++) {
              const corner = (lx === hx0 || lx === hx1) && (lz === hz0 || lz === hz1);
              const window = !corner && (y === base + 2 || y === base + 3) && (lx + lz) % 2 === 0;
              put(lx, y, lz, corner ? B.PILLAR : window ? B.GLASS_FRAMED : B.HULL_WHITE);
            }
          }
        // doorway facing the pad
        for (let y = base + 1; y <= base + 3; y++) {
          put(hx1, y, az, B.AIR);
          put(hx1, y, az - 1, y === base + 3 ? B.HULL_WHITE : B.AIR);
        }
        put(hx0 + 1, base + 1, az, B.TERMINAL);
        put(hx0 + 1, base + 1, az - 2, B.CRATE);
        put(hx0 + 1, base + 1, az + 2, B.CRATE);
        put(hx0 + 2, base + 1, az + 2, B.CRATE);
        put(ax - 4, base + 4, az, B.LAMP);
        // landing pad
        for (let lz = az - 2; lz <= az + 2; lz++) for (let lx = ax + 3; lx <= ax + 7; lx++) put(lx, base, lz, B.PAD);
        for (const [cx, cz] of [[ax + 2, az - 3], [ax + 8, az - 3], [ax + 2, az + 3], [ax + 8, az + 3]]) put(cx, base + 1, cz, B.LAMP_AMBER);
        // beacon mast
        for (let y = base + 6; y <= base + 11; y++) put(hx0, y, hz0, B.PILLAR);
        put(hx0, base + 12, hz0, B.LAMP_AMBER);
        break;
      }
      case 'crater': {
        const rad = r.int(12, 24);
        let D = Math.round(rad * 0.45);
        if (this.hasSea && base - D < this.p.seaLevel + 1) D = Math.max(3, base - this.p.seaLevel - 1);
        const rimH = Math.round(rad * 0.16) + 1;
        const coreR = r.range(2.5, 4);
        for (let lz = z0; lz <= z1; lz++)
          for (let lx = x0; lx <= x1; lx++) {
            const d = Math.hypot(lx - ax, lz - az);
            if (d > rad * 1.45) continue;
            if (d < rad) {
              const sy = Math.round(base - D * (1 - (d / rad) ** 2) + rimH * (d / rad) ** 6);
              for (let y = sy + 1; y < HEIGHT - 1; y++) put(lx, y, lz, B.AIR);
              const hh = hashFloat('cr', lm.seed, this.wrap(lx + ox), this.wrap(lz + oz));
              put(lx, sy, lz, d < rad * 0.3 && hh < 0.25 ? B.METEORITE : hh < 0.45 ? B.OBSIDIAN : B.GLASSAND);
              put(lx, sy - 1, lz, hh < 0.5 ? B.GRAVEL : B.BASALT);
            } else {
              const sy = Math.round(base + rimH * Math.max(0, 1 - (d - rad) / (0.45 * rad)) ** 2);
              for (let y = base - 3; y < sy; y++) putAir(lx, y, lz, B.GRAVEL);
              putAir(lx, sy, lz, B.GRAVEL);
            }
          }
        // meteorite core, half buried, with molten glints
        const cyy = base - D + 1;
        for (let lz = Math.floor(az - coreR); lz <= az + coreR; lz++)
          for (let lx = Math.floor(ax - coreR); lx <= ax + coreR; lx++)
            for (let y = Math.floor(cyy - coreR); y <= cyy + coreR; y++)
              if ((lx - ax) ** 2 + (lz - az) ** 2 + (y - cyy) ** 2 <= coreR * coreR) put(lx, y, lz, hashFloat('mc', lm.seed, this.wrap(lx + ox), y, this.wrap(lz + oz)) < 0.15 ? B.MAGMA : B.METEORITE);
        break;
      }
    }
  }

  /** Ringworld fragment: a habitat band of engineered plates across a void. */
  private ringChunk(cx: number, cz: number): Uint8Array {
    const out = new Uint8Array(VOL);
    const p = this.p;
    const ox = cx * CHUNK,
      oz = cz * CHUNK;
    const lo = this.W * 0.3,
      hi = this.W * 0.7;
    const deck = 40;
    for (let lz = 0; lz < CHUNK; lz++)
      for (let lx = 0; lx < CHUNK; lx++) {
        const wx = ox + lx,
          wz = oz + lz;
        // broken, eroded edges
        const erosion = this.t2(this.n4a, wx, wz, 18) * 10;
        if (wz < lo + erosion || wz > hi - erosion) continue;
        const edgeWall = wz < lo + 14 || wz > hi - 14;
        for (let y = deck - 6; y <= deck; y++) out[idx(lx, y, lz)] = y === deck - 6 ? B.HULL : y < deck - 1 ? B.TRIM : B.FLOOR;
        if (edgeWall) {
          const wh = 6 + Math.floor(this.t2(this.n4b, wx, 0, 30) * 4);
          if (wz < lo + 6 || wz > hi - 6) for (let y = deck + 1; y <= deck + wh; y++) out[idx(lx, y, lz)] = y % 5 === 0 ? B.LAMP : B.PANEL;
          continue;
        }
        // habitat soil: gentle hills grown on the deck
        const hill = Math.floor(3 + this.fbm(this.n4c, wx, wz, 40, 3) * 6);
        for (let y = deck + 1; y <= deck + hill; y++) out[idx(lx, y, lz)] = y === deck + hill ? B.TOP0 : B.SOIL;
        const b0 = p.biomes.find((b) => !b.aquatic) ?? p.biomes[0];
        if (hashFloat('ringtree', p.seed, wx, wz) < 0.02) this.plant(out, lx, deck + hill + 1, lz, b0.flora === 'none' || b0.flora === 'kelp' || b0.flora === 'coral' ? { ...b0, flora: 'tree' } : b0, hash32('rt', wx, wz));
        // pylons on a grid
        if (((wx % 48) + 48) % 48 < 2 && ((wz % 48) + 48) % 48 < 2) for (let y = deck + 1; y < deck + 24; y++) out[idx(lx, y, lz)] = y > deck + 21 ? B.LAMP : B.HULL;
      }
    return out;
  }

  private plant(out: Uint8Array, x: number, y: number, z: number, biome: Biome, seed: number) {
    const r = new Rng(seed);
    const p = this.p;
    const trunk = biome.floraBlock === 0 ? B.TRUNK0 : B.TRUNK1;
    const canopy = biome.canopy ?? (biome.floraBlock === 0 ? B.CANOPY0 : B.CANOPY1);
    const inChunk = (sx: number, sz: number) => sx >= 0 && sz >= 0 && sx < CHUNK && sz < CHUNK;
    const set = (sx: number, sy: number, sz: number, b: number, replace = false) => {
      if (!inChunk(sx, sz) || sy < 1 || sy >= HEIGHT) return;
      const i = idx(sx, sy, sz);
      if (replace || out[i] === B.AIR || out[i] === B.LIQUID) out[i] = b;
    };
    const blob = (cx: number, cy: number, cz: number, rad: number, b: number, squash = 1) => {
      const R = Math.ceil(rad);
      for (let dy = -R; dy <= R; dy++)
        for (let dx = -R; dx <= R; dx++)
          for (let dz = -R; dz <= R; dz++) if (dx * dx + dz * dz + (dy * dy) / (squash * squash) <= rad * rad) set(cx + dx, cy + dy, cz + dz, b);
    };
    switch (biome.flora) {
      case 'tree': {
        const th = r.int(3, 6);
        for (let k = 0; k < th; k++) set(x, y + k, z, trunk, true);
        const rad = r.int(1, 3);
        const top = y + th;
        for (let dy = -1; dy <= rad; dy++)
          for (let dx = -rad; dx <= rad; dx++)
            for (let dz = -rad; dz <= rad; dz++) {
              if (dx * dx + dz * dz + dy * dy * 2 <= rad * rad + 1) set(x + dx, top + dy, z + dz, canopy);
            }
        break;
      }
      case 'shroom': {
        const th = r.int(4, 9);
        for (let k = 0; k < th; k++) set(x, y + k, z, trunk, true);
        const rad = r.int(2, 4);
        for (let dx = -rad; dx <= rad; dx++)
          for (let dz = -rad; dz <= rad; dz++) {
            const d = dx * dx + dz * dz;
            if (d <= rad * rad) set(x + dx, y + th, z + dz, B.SHROOM);
            if (d <= rad * rad && d > (rad - 1) * (rad - 1)) set(x + dx, y + th - 1, z + dz, B.SHROOM);
          }
        break;
      }
      case 'spire': {
        const th = r.int(4, 12);
        for (let k = 0; k < th; k++) {
          set(x, y + k, z, k > th - 3 ? canopy : trunk, true);
          if (k < th / 3) {
            set(x + 1, y + k, z, trunk);
            set(x, y + k, z + 1, trunk);
          }
        }
        break;
      }
      case 'coral': {
        // branching fans and brain mounds in two coral colours
        const kind = r.int(0, 2);
        if (kind === 2) {
          blob(x, y, z, r.range(1.2, 2.2), B.CORAL, 0.7);
          break;
        }
        const n = r.int(2, 4);
        for (let b = 0; b < n; b++) {
          let bx = x,
            bz = z;
          const len = r.int(3, 7);
          for (let k = 0; k < len; k++) {
            set(bx, y + k, bz, k % 2 ? canopy : B.CORAL, true);
            if (r.chance(0.5)) bx += r.pick([-1, 1]);
            else bz += r.pick([-1, 1]);
            if (y + k < p.seaLevel - 1) set(bx, y + k, bz, B.CORAL);
          }
        }
        break;
      }
      case 'bulb': {
        const th = r.int(1, 3);
        for (let k = 0; k < th; k++) set(x, y + k, z, trunk, true);
        set(x, y + th, z, canopy, true);
        if (r.chance(0.5)) set(x, y + th + 1, z, B.BULB);
        break;
      }
      case 'flattop': {
        const th = r.int(5, 8);
        let tx = x,
          tz = z;
        for (let k = 0; k < th; k++) {
          set(tx, y + k, tz, B.TRUNK0, true);
          if (k === Math.floor(th / 2) && r.chance(0.6)) {
            tx += r.pick([-1, 1]);
            set(tx, y + k, tz, B.TRUNK0, true);
          }
        }
        const rad = r.int(3, 5);
        const top = y + th;
        for (let dx = -rad; dx <= rad; dx++)
          for (let dz = -rad; dz <= rad; dz++) {
            const d = dx * dx + dz * dz;
            if (d <= rad * rad - r.int(0, 2)) set(tx + dx, top, tz + dz, canopy);
            if (d <= (rad - 2) * (rad - 2)) set(tx + dx, top + 1, tz + dz, canopy);
          }
        break;
      }
      case 'stalk': {
        const n = r.int(3, 6);
        for (let s = 0; s < n; s++) {
          const sx = x + r.int(-2, 2),
            sz = z + r.int(-2, 2);
          const th = r.int(6, 15);
          for (let k = 0; k < th; k++) {
            set(sx, y + k, sz, k % 4 === 3 ? canopy : B.TRUNK1, true);
            if (k % 4 === 3 && k > 3 && r.chance(0.5)) set(sx + r.pick([-1, 1]), y + k, sz, canopy);
          }
          if (r.chance(0.6)) set(sx, y + th, sz, B.BULB);
        }
        break;
      }
      case 'giantshroom': {
        const th = r.int(9, 16);
        for (let k = 0; k < th; k++) {
          set(x, y + k, z, B.TRUNK1, true);
          if (k < th * 0.4) {
            set(x + 1, y + k, z, B.TRUNK1, true);
            set(x - 1, y + k, z, B.TRUNK1, true);
            set(x, y + k, z + 1, B.TRUNK1, true);
            set(x, y + k, z - 1, B.TRUNK1, true);
          }
        }
        const rad = r.int(5, 8);
        const top = y + th;
        for (let dx = -rad; dx <= rad; dx++)
          for (let dz = -rad; dz <= rad; dz++) {
            const d = Math.sqrt(dx * dx + dz * dz);
            if (d > rad) continue;
            const capY = top + Math.round((1 - (d / rad) ** 2) * 3);
            set(x + dx, capY, z + dz, B.SHROOM, true);
            if (capY > top) set(x + dx, capY - 1, z + dz, B.SHROOM);
            if (d > rad - 1.5) set(x + dx, top - 1, z + dz, B.SHROOM);
            else set(x + dx, top - 1 + (d < rad - 2.5 ? 0 : 0), z + dz, B.GILL);
          }
        break;
      }
      case 'mangrove': {
        const th = r.int(5, 8);
        const lift = 2;
        for (let k = lift; k < th + lift; k++) set(x, y + k, z, B.TRUNK0, true);
        for (const [dx, dz] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          for (let k = 0; k <= 3; k++) set(x + dx * k, y + lift + 1 - k, z + dz * k, B.ROOT, true);
          set(x + dx * 3, y - 2, z + dz * 3, B.ROOT, true);
        }
        const top = y + lift + th;
        const rad = r.int(3, 4);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -rad; dx <= rad; dx++)
            for (let dz = -rad; dz <= rad; dz++) {
              if (dx * dx + dz * dz + dy * dy * 4 <= rad * rad + 1) set(x + dx, top + dy, z + dz, canopy);
            }
        for (let v = 0; v < 6; v++) {
          const vx = x + r.int(-rad, rad),
            vz = z + r.int(-rad, rad);
          const len = r.int(2, 6);
          for (let k = 2; k < 2 + len; k++) set(vx, top - k, vz, B.VINE);
        }
        break;
      }
      case 'crystal': {
        const n = r.int(3, 6);
        for (let s = 0; s < n; s++) {
          let sx = x + r.int(-1, 1),
            sz = z + r.int(-1, 1);
          const len = r.int(2, 7);
          const lean: [number, number] = [r.int(-1, 1), r.int(-1, 1)];
          for (let k = 0; k < len; k++) {
            set(sx, y + k, sz, k === len - 1 && p.riftDensity > 0.3 ? B.RIFT : B.CRYSTAL, true);
            if (k % 3 === 2) {
              sx += lean[0];
              sz += lean[1];
            }
          }
        }
        break;
      }
      case 'ribs': {
        const R = r.int(3, 5);
        const alongX = r.chance(0.5);
        const n = r.int(2, 4);
        for (let k = 0; k < n; k++) {
          const off = k * 2 - n;
          for (let a = 0; a <= 16; a++) {
            const ang = (a / 16) * Math.PI;
            const u = Math.round(Math.cos(ang) * R),
              v = Math.round(Math.sin(ang) * R * 1.2);
            if (alongX) set(x + off, y - 1 + v, z + u, B.BONE, true);
            else set(x + u, y - 1 + v, z + off, B.BONE, true);
          }
        }
        break;
      }
      case 'column': {
        const n = r.int(5, 12);
        const hBase = r.int(3, 8);
        for (let k = 0; k < n; k++) {
          const dx = r.int(-2, 2),
            dz = r.int(-2, 2);
          const hh = Math.max(1, hBase - Math.abs(dx) - Math.abs(dz) + r.int(-1, 2));
          for (let s = -2; s < hh; s++) set(x + dx, y + s, z + dz, s === hh - 1 && r.chance(0.2) ? B.MAGMA : B.BASALT, true);
        }
        break;
      }
      case 'kelp': {
        const maxH = p.seaLevel - y - 1;
        if (maxH < 2) break;
        const n = r.int(1, 3);
        for (let s = 0; s < n; s++) {
          const sx = x + (s ? r.int(-1, 1) : 0),
            sz = z + (s ? r.int(-1, 1) : 0);
          const lo = Math.min(3, maxH);
          const th = r.int(lo, Math.max(lo, maxH - r.int(1, Math.max(1, maxH >> 1)))); // most fronds stop short of the surface
          for (let k = 0; k < th; k++) set(sx, y + k, sz, B.KELP);
          if (r.chance(0.3)) set(sx, y + th, sz, B.BULB);
        }
        break;
      }
      case 'shrub': {
        set(x, y, z, canopy, true);
        if (r.chance(0.6)) set(x + r.pick([-1, 1]), y, z, canopy);
        if (r.chance(0.6)) set(x, y, z + r.pick([-1, 1]), canopy);
        if (r.chance(0.4)) set(x, y + 1, z, canopy);
        break;
      }
      case 'boulder': {
        const rad = r.range(1.2, 2.6);
        blob(x, y, z, rad, B.STONE, 0.8);
        const R = Math.ceil(rad);
        for (let dx = -R; dx <= R; dx++)
          for (let dz = -R; dz <= R; dz++) {
            // moss on the top layer of the boulder
            for (let dy = R; dy >= -1; dy--) {
              const sx = x + dx,
                sz = z + dz,
                sy = y + dy;
              if (!inChunk(sx, sz) || sy < 1 || sy >= HEIGHT) break;
              if (out[idx(sx, sy, sz)] === B.STONE && (sy + 1 >= HEIGHT || out[idx(sx, sy + 1, sz)] === B.AIR)) {
                out[idx(sx, sy, sz)] = B.MOSS;
                break;
              }
            }
          }
        break;
      }
      case 'saltpillar': {
        const th = r.int(2, 6);
        const wide = r.chance(0.4);
        for (let k = 0; k < th; k++) {
          set(x, y + k, z, B.SALT, true);
          if (wide && k < th - 1) {
            set(x + 1, y + k, z, B.SALT, true);
            set(x, y + k, z + 1, B.SALT, true);
            set(x + 1, y + k, z + 1, B.SALT, true);
          }
        }
        if (r.chance(0.3)) set(x, y + th, z, B.CRYSTAL);
        break;
      }
      case 'shard': {
        const n = r.int(1, 3);
        for (let s = 0; s < n; s++) {
          let sx = x + r.int(-1, 1),
            sz = z + r.int(-1, 1);
          const len = r.int(2, 6);
          const lx = r.int(-1, 1),
            lz = r.int(-1, 1);
          for (let k = 0; k < len; k++) {
            set(sx, y + k, sz, B.GLASS, true);
            if (k % 2 === 1) {
              sx += lx;
              sz += lz;
            }
          }
        }
        break;
      }
      case 'snag': {
        const th = r.int(3, 6);
        for (let k = 0; k < th; k++) set(x, y + k, z, B.TRUNK0, true);
        const nb = r.int(1, 3);
        for (let b = 0; b < nb; b++) {
          const by = y + r.int(1, th - 1);
          const [dx, dz] = r.pick([
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ]);
          set(x + dx, by, z + dz, B.TRUNK0);
          set(x + dx * 2, by + 1, z + dz * 2, B.TRUNK0);
        }
        break;
      }
    }
  }
}
