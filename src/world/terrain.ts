import { createNoise3D, createNoise4D, type NoiseFunction3D, type NoiseFunction4D } from 'simplex-noise';
import { Rng, hash32, hashFloat } from '../core/rng';
import { B } from '../core/blocks';
import { CHUNK, HEIGHT, type PlanetParams, type Biome } from './planet';

// Terrain generation for a "fake" planet: a flat world that wraps on both axes.
// Wrapping is seamless because 2D fields are sampled on a 4D torus.

export const VOL = CHUNK * CHUNK * HEIGHT;
export const idx = (x: number, y: number, z: number) => (y * CHUNK + z) * CHUNK + x;

export interface ColumnInfo {
  height: number;
  biome: number;
  rift: number; // 0..1, >0.5 means inside a rift zone
}

const TAU = Math.PI * 2;

export class TerrainGen {
  readonly p: PlanetParams;
  readonly W: number; // circumference in blocks
  private n4a: NoiseFunction4D;
  private n4b: NoiseFunction4D;
  private n4c: NoiseFunction4D;
  private n3: NoiseFunction3D;
  private n3b: NoiseFunction3D;
  private biomeCenters: [number, number][];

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
    const r = new Rng(hash32('biome-centers', p.seed));
    // Spread biome centres in (temperature, moisture) space
    this.biomeCenters = p.biomes.map((_, i) => {
      const a = (i / p.biomes.length) * TAU + r.range(-0.4, 0.4);
      return [Math.cos(a) * 0.5, Math.sin(a) * 0.5];
    });
  }

  /** Wrap a world coordinate into [0, W) */
  wrap(v: number): number {
    return ((v % this.W) + this.W) % this.W;
  }

  /** Tileable 2D noise. period = W, so features repeat exactly once around the planet. */
  private t2(n: NoiseFunction4D, x: number, z: number, scale: number): number {
    const a = (x / this.W) * TAU;
    const b = (z / this.W) * TAU;
    const r = (this.W / TAU) / scale;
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

  /** Biome weights at a column. Returns index of dominant biome and a blended height parameter set. */
  column(x: number, z: number): ColumnInfo {
    x = this.wrap(Math.floor(x));
    z = this.wrap(Math.floor(z));
    const p = this.p;
    const t = this.fbm(this.n4b, x, z, 160, 2);
    const m = this.fbm(this.n4b, x + 1000, z - 777, 140, 2);
    let wsum = 0,
      hs = 0,
      hb = 0,
      rough = 0,
      best = 0,
      bestW = -1;
    for (let i = 0; i < p.biomes.length; i++) {
      const c = this.biomeCenters[i];
      const d2 = (t - c[0]) ** 2 + (m - c[1]) ** 2;
      const w = 1 / (d2 * d2 + 0.0004);
      wsum += w;
      hs += p.biomes[i].heightScale * w;
      hb += p.biomes[i].heightBias * w;
      rough += p.biomes[i].roughness * w;
      if (w > bestW) {
        bestW = w;
        best = i;
      }
    }
    hs /= wsum;
    hb /= wsum;
    rough /= wsum;

    const cont = this.fbm(this.n4a, x, z, 220, 3); // -1..1 continents
    const detail = this.fbm(this.n4a, x + 333, z + 999, 28, 3) * rough;
    const ridgeRaw = 1 - Math.abs(this.fbm(this.n4c, x, z, 90, 3));
    const ridge = ridgeRaw * ridgeRaw * Math.max(0, cont + 0.2);
    let h = p.baseHeight + hb + cont * p.amplitude * hs + detail * 6 + ridge * p.mountainAmp * hs;

    // Rift zones: sharp, rare scars where quantum crystals grow and gravity thins
    const rn = this.t2(this.n4c, x + 5000, z + 5000, 120);
    const rift = Math.max(0, Math.min(1, (rn - (1 - p.riftDensity * 1.4)) * 4));
    if (rift > 0) h -= rift * 6; // scars are sunken

    if (p.special === 'glitch') {
      // reality errors: terraced, tiled, misaligned
      const cell = hash32('glitch-cell', p.seed, x >> 3, z >> 3);
      h = Math.round(h / 4) * 4 + ((cell & 7) === 0 ? (cell >> 3) % 12 : 0);
    }
    h = Math.max(4, Math.min(HEIGHT - 20, Math.floor(h)));
    return { height: h, biome: best, rift };
  }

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
    const M = 4; // structure margin
    const S = CHUNK + M * 2;
    const cols: ColumnInfo[] = new Array(S * S);
    for (let lz = 0; lz < S; lz++)
      for (let lx = 0; lx < S; lx++) cols[lz * S + lx] = this.column(ox + lx - M, oz + lz - M);

    const sea = p.seaLevel;
    const liquidBlock = p.liquid === 'none' ? B.AIR : B.LIQUID;

    for (let lz = 0; lz < CHUNK; lz++) {
      for (let lx = 0; lx < CHUNK; lx++) {
        const col = cols[(lz + M) * S + lx + M];
        const biome = p.biomes[col.biome];
        const wx = ox + lx,
          wz = oz + lz;
        const h = col.height;
        const beach = h <= sea + 1 && h >= sea - 2 && p.liquid !== 'none' && p.liquid !== 'lava';
        for (let y = 0; y <= Math.max(h, sea); y++) {
          let b: number = B.AIR;
          if (y === 0) b = B.CORE;
          else if (y < h - 4) b = B.STONE;
          else if (y < h) b = beach ? B.SAND : biome.filler;
          else if (y === h) b = beach ? B.SAND : h < sea - 1 ? biome.filler : biome.top;
          else if (y <= sea) b = liquidBlock;
          if (p.liquid === 'ice' && y === sea && y > h) b = B.ICE;

          if (b === B.STONE || b === B.BASALT || b === biome.filler) {
            // caves
            if (y > 2 && y < h - 1 && p.caves > 0) {
              const c1 = this.n3(wx / 24, y / 16, wz / 24);
              const c2 = this.n3b(wx / 24, y / 16, wz / 24);
              if (Math.abs(c1) < 0.07 * p.caves && Math.abs(c2) < 0.07 * p.caves) b = y < 10 && p.liquid === 'lava' ? B.LIQUID : B.AIR;
            }
            if (b === B.STONE) b = this.ore(wx, y, wz, h, col.rift);
          }
          if (b) out[idx(lx, y, lz)] = b;
        }
        // Rift surface crystals
        if (col.rift > 0.5 && h > sea && hashFloat('rc', p.seed, wx, wz) < 0.05) {
          const ch = 1 + (hash32('rch', wx, wz) % 4);
          for (let k = 1; k <= ch && h + k < HEIGHT; k++) out[idx(lx, h + k, lz)] = B.RIFT;
        }
        // Floating islands above rift zones
        if (p.floatIslands && col.rift > 0.2) {
          const cy = 86 + Math.floor(this.t2(this.n4a, wx + 77, wz + 77, 40) * 6);
          const thick = (col.rift - 0.2) * 14 + this.t2(this.n4b, wx + 9, wz + 9, 12) * 4;
          if (thick > 1) {
            for (let y = Math.floor(cy - thick); y <= cy; y++) {
              if (y < 1 || y >= HEIGHT) continue;
              out[idx(lx, y, lz)] = y === cy ? biome.top === B.SAND ? B.SAND : B.TOP0 : y > cy - 2 ? B.SOIL : hashFloat('fq', wx, y, wz) < 0.06 ? B.QUANTIUM : B.STONE;
            }
          }
        }
      }
    }

    if (p.special === 'glitch') {
      // floating error cubes
      for (let k = 0; k < 3; k++) {
        const hh = hash32('err', p.seed, cx, cz, k);
        if ((hh & 3) !== 0) continue;
        const ex = (hh >> 2) & 15, ez = (hh >> 6) & 15, ey = 60 + ((hh >> 10) & 31), es = 1 + ((hh >> 15) & 3);
        const blk = [B.RIFT, B.TRIM, B.LAMP, B.GLASS, B.QUANTIUM][(hh >> 18) % 5];
        for (let y = ey; y < ey + es; y++) for (let z = ez; z < Math.min(CHUNK, ez + es); z++) for (let x = ex; x < Math.min(CHUNK, ex + es); x++) out[idx(x, y, z)] = blk;
      }
    }
    // Flora (structures may straddle chunk borders: iterate the margin too)
    for (let lz = 0; lz < S; lz++) {
      for (let lx = 0; lx < S; lx++) {
        const col = cols[lz * S + lx];
        if (col.height <= sea) continue;
        const biome = p.biomes[col.biome];
        if (biome.flora === 'none' || col.rift > 0.5) continue;
        const wx = this.wrap(ox + lx - M),
          wz = this.wrap(oz + lz - M);
        if (hashFloat('flora', p.seed, wx, wz) >= biome.floraDensity) continue;
        this.plant(out, lx - M, col.height + 1, lz - M, biome, hash32('plant', p.seed, wx, wz));
      }
    }
    return out;
  }

  /** Ringworld fragment: a habitat band of engineered plates across a void. */
  private ringChunk(cx: number, cz: number): Uint8Array {
    const out = new Uint8Array(VOL);
    const p = this.p;
    const ox = cx * CHUNK, oz = cz * CHUNK;
    const lo = this.W * 0.3, hi = this.W * 0.7;
    const deck = 40;
    for (let lz = 0; lz < CHUNK; lz++) for (let lx = 0; lx < CHUNK; lx++) {
      const wx = ox + lx, wz = oz + lz;
      // broken, eroded edges
      const erosion = this.t2(this.n4a, wx, wz, 18) * 10;
      if (wz < lo + erosion || wz > hi - erosion) continue;
      const edgeWall = wz < lo + 14 || wz > hi - 14;
      for (let y = deck - 6; y <= deck; y++) out[idx(lx, y, lz)] = y === deck - 6 ? B.HULL : y < deck - 1 ? B.TRIM : B.FLOOR;
      if (edgeWall) {
        const wh = 6 + Math.floor(this.t2(this.n4b, wx, 0, 30) * 4);
        if ((wz < lo + 6 || wz > hi - 6)) for (let y = deck + 1; y <= deck + wh; y++) out[idx(lx, y, lz)] = y % 5 === 0 ? B.LAMP : B.PANEL;
        continue;
      }
      // habitat soil: gentle hills grown on the deck
      const hill = Math.floor(3 + this.fbm(this.n4c, wx, wz, 40, 3) * 6);
      for (let y = deck + 1; y <= deck + hill; y++) out[idx(lx, y, lz)] = y === deck + hill ? B.TOP0 : B.SOIL;
      if (hashFloat('ringtree', p.seed, wx, wz) < 0.02) this.plant(out, lx, deck + hill + 1, lz, p.biomes[0].flora === 'none' ? { ...p.biomes[0], flora: 'tree' } : p.biomes[0], hash32('rt', wx, wz));
      // pylons on a grid
      if (((wx % 48) + 48) % 48 < 2 && ((wz % 48) + 48) % 48 < 2) for (let y = deck + 1; y < deck + 24; y++) out[idx(lx, y, lz)] = y > deck + 21 ? B.LAMP : B.HULL;
    }
    return out;
  }

  private ore(x: number, y: number, z: number, h: number, rift: number): number {
    const p = this.p;
    const r = hashFloat('ore', p.seed, x, y, z);
    const rich = p.oreRichness;
    if (rift > 0.3 && y > h - 12 && r < 0.03 * rich * rift) return B.QUANTIUM;
    if (y < h - 8 && y < 40 && r < 0.012 * rich) return B.LUMITE;
    if (r < 0.03 * rich) {
      // cluster ferrox using noise so it shows up in veins
      if (this.n3(x / 6, y / 6, z / 6) > 0.35) return B.FERROX;
    }
    return B.STONE;
  }

  private plant(out: Uint8Array, x: number, y: number, z: number, biome: Biome, seed: number) {
    const r = new Rng(seed);
    const trunk = biome.floraBlock === 0 ? B.TRUNK0 : B.TRUNK1;
    const canopy = biome.floraBlock === 0 ? B.CANOPY0 : B.CANOPY1;
    const set = (sx: number, sy: number, sz: number, b: number, replace = false) => {
      if (sx < 0 || sz < 0 || sx >= CHUNK || sz >= CHUNK || sy < 1 || sy >= HEIGHT) return;
      const i = idx(sx, sy, sz);
      if (replace || out[i] === B.AIR || out[i] === B.LIQUID) out[i] = b;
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
        // branching L-system-ish fan
        let bx = x,
          bz = z;
        const n = r.int(3, 6);
        for (let k = 0; k < n; k++) {
          set(bx, y + k, bz, k % 2 ? canopy : trunk, true);
          if (r.chance(0.5)) bx += r.pick([-1, 1]);
          else bz += r.pick([-1, 1]);
          set(bx, y + k, bz, canopy);
        }
        break;
      }
      case 'bulb': {
        const th = r.int(1, 3);
        for (let k = 0; k < th; k++) set(x, y + k, z, trunk, true);
        set(x, y + th, z, canopy, true);
        if (r.chance(0.5)) set(x, y + th + 1, z, B.LAMP);
        break;
      }
    }
  }
}
