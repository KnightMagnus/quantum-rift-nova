import { describe, it, expect } from 'vitest';
import { makePlanet, CHUNK, HEIGHT, BIOME_TEMPLATES } from '../src/world/planet';
import { TerrainGen, idx, type Landmark } from '../src/world/terrain';
import { BLOCKS, NUM_TILES, tileFor } from '../src/core/blocks';

const fnv = (a: Uint8Array) => {
  let h = 2166136261;
  for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 16777619);
  return h >>> 0;
};

describe('worlds: biomes', () => {
  it('every biome template is reachable across seeds', () => {
    const seen = new Set<string>();
    for (let s = 1; s <= 400 && seen.size < BIOME_TEMPLATES.length; s++) for (const b of makePlanet(s).biomes) seen.add(b.name);
    const missing = BIOME_TEMPLATES.map((t) => t.name).filter((n) => !seen.has(n));
    expect(missing).toEqual([]);
    expect(BIOME_TEMPLATES.length).toBeGreaterThanOrEqual(18);
  });

  it('each planet biome actually appears on the surface of some planet', () => {
    const seen = new Set<string>();
    for (let s = 1; s <= 60 && seen.size < BIOME_TEMPLATES.length; s++) {
      const p = makePlanet(s);
      const g = new TerrainGen(p);
      const Wb = p.wrapChunks * CHUNK;
      for (let z = 0; z < Wb; z += 12) for (let x = 0; x < Wb; x += 12) seen.add(p.biomes[g.column(x, z).biome].name);
    }
    expect(BIOME_TEMPLATES.map((t) => t.name).filter((n) => !seen.has(n))).toEqual([]);
  });

  it('column() keeps the orbital-texture API and shows oceans on wet worlds', () => {
    let oceanWorlds = 0;
    for (let s = 1; s <= 12; s++) {
      const p = makePlanet(s);
      const g = new TerrainGen(p);
      const Wb = p.wrapChunks * CHUNK;
      let ocean = 0, n = 0;
      const biomes = new Set<number>();
      for (let z = 0; z < Wb; z += 16) for (let x = 0; x < Wb; x += 16) {
        const c = g.column(x, z);
        expect(typeof c.height).toBe('number');
        expect(c.height).toBeGreaterThan(0);
        expect(c.height).toBeLessThan(HEIGHT - 1);
        expect(c.rift).toBeGreaterThanOrEqual(0);
        biomes.add(c.biome);
        if (c.ocean) ocean++;
        n++;
      }
      expect(biomes.size).toBeGreaterThan(1);
      if (ocean / n > 0.1) oceanWorlds++;
    }
    expect(oceanWorlds).toBeGreaterThan(2);
  });
});

describe('worlds: generation', () => {
  it('is deterministic for fresh generators, across several seeds', () => {
    for (const s of [3, 10, 16, 42]) {
      const p = makePlanet(s);
      expect(fnv(new TerrainGen(p).generate(5, 7))).toBe(fnv(new TerrainGen(makePlanet(s)).generate(5, 7)));
    }
  });

  it('generation order does not change output (caches are pure)', () => {
    const p = makePlanet(16);
    const a = new TerrainGen(p);
    const ref = fnv(a.generate(4, 4));
    const b = new TerrainGen(p);
    for (let i = 0; i < 6; i++) b.generate(i * 3, 9 - i);
    expect(fnv(b.generate(4, 4))).toBe(ref);
  });

  it('every generated id is registered and maps to a valid atlas tile', () => {
    const bad = new Set<number>();
    const opts = [{}, { special: 'glitch' as const }, { special: 'ringworld' as const }];
    for (let s = 1; s <= 10; s++)
      for (const o of opts) {
        if (s > 2 && o !== opts[0]) continue;
        const p = makePlanet(s, o);
        const g = new TerrainGen(p);
        for (let k = 0; k < 4; k++) {
          const v = g.generate(k * 5, k * 3 + s);
          for (let i = 0; i < v.length; i++) if (!BLOCKS[v[i]]) bad.add(v[i]);
        }
      }
    expect([...bad]).toEqual([]);
    for (const d of BLOCKS) if (d) for (let f = 0; f < 6; f++) expect(tileFor(d.id, f)).toBeLessThan(NUM_TILES);
  });

  it('chunks wrap seamlessly on both axes, landmarks included', () => {
    for (const s of [1, 10, 16]) {
      const p = makePlanet(s);
      const g = new TerrainGen(p);
      const W = p.wrapChunks;
      const Wb = W * CHUNK;
      expect(fnv(g.generate(-1, 3))).toBe(fnv(g.generate(W - 1, 3)));
      expect(fnv(g.generate(3, -1))).toBe(fnv(g.generate(3, W - 1)));
      // landmarks seen across the seam are the same objects as their wrapped cells
      const near = g.landmarksNear(-80, -80, 80, 80);
      const far = g.landmarksNear(Wb - 80, Wb - 80, Wb + 80, Wb + 80);
      const key = (l: Landmark) => `${l.kind}@${l.x},${l.z}`;
      expect(near.map(key).sort()).toEqual(far.map(key).sort());
      for (const l of near) {
        expect(l.x).toBeGreaterThanOrEqual(0);
        expect(l.x).toBeLessThan(Wb);
      }
      // seam columns line up voxel-for-voxel between chunk W-1 and chunk 0
      const a = g.generate(W - 1, 0), b = g.generate(0, 0);
      let diff = 0;
      for (let y = 1; y < HEIGHT; y++) for (let z = 0; z < CHUNK; z++) if ((a[idx(CHUNK - 1, y, z)] !== 0) !== (b[idx(0, y, z)] !== 0)) diff++;
      // terrain is continuous: only slopes/caves/flora differ, never wholesale
      expect(diff).toBeLessThan(CHUNK * HEIGHT * 0.25);
    }
  });

  it('landmark stamps depend only on world position (seam-safe across chunks)', () => {
    // Stamp each landmark into empty buffers at two origins 8 blocks apart: the 8 overlapping columns must match.
    let checked = 0;
    for (let s = 1; s <= 12; s++) {
      const p = makePlanet(s);
      const g = new TerrainGen(p);
      const Wb = p.wrapChunks * CHUNK;
      const stamp = (g as unknown as { stamp(o: Uint8Array, ox: number, oz: number, l: Landmark): void }).stamp.bind(g);
      for (const lm of g.landmarksNear(0, 0, Wb - 1, Wb - 1)) {
        for (const [dx, dz] of [[-12, -6], [-4, -10], [2, 0], [-20, -3]]) {
          const ox = g.wrap(lm.x + dx), oz = g.wrap(lm.z + dz);
          const A = new Uint8Array(CHUNK * CHUNK * HEIGHT), Bv = new Uint8Array(CHUNK * CHUNK * HEIGHT);
          stamp(A, ox, oz, lm);
          stamp(Bv, g.wrap(ox + 8), oz, lm);
          let solid = 0;
          for (let y = 1; y < HEIGHT; y++)
            for (let z = 0; z < CHUNK; z++)
              for (let x = 0; x < 8; x++) {
                const va = A[idx(x + 8, y, z)], vb = Bv[idx(x, y, z)];
                if (va !== vb) throw new Error(`seed ${s} ${lm.kind}@${lm.x},${lm.z} differs at ${ox + x + 8},${y},${oz + z}`);
                if (va) solid++;
              }
          if (solid) checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(20);
  }, 20_000); // stamps every landmark kind into many chunks: about 2 s locally, slower on shared CI runners

  it('places varied landmarks across seeds', () => {
    const kinds = new Set<string>();
    for (let s = 1; s <= 30; s++) {
      const p = makePlanet(s);
      const g = new TerrainGen(p);
      const Wb = p.wrapChunks * CHUNK;
      for (const l of g.landmarksNear(0, 0, Wb - 1, Wb - 1)) kinds.add(l.kind);
    }
    expect(kinds.size).toBeGreaterThanOrEqual(7);
  });

  it('carves caves and places ores underground', () => {
    const p = makePlanet(9);
    const g = new TerrainGen(p);
    let air = 0, ore = 0;
    for (let k = 0; k < 4; k++) {
      const v = g.generate(k * 2, k);
      for (let z = 0; z < CHUNK; z++) for (let x = 0; x < CHUNK; x++) {
        const h = g.column(k * 2 * CHUNK + x, k * CHUNK + z).height;
        for (let y = 3; y < h - 8; y++) {
          const b = v[idx(x, y, z)];
          if (b === 0) air++;
          else if (BLOCKS[b].value >= 8 && b !== 0) ore++;
        }
      }
    }
    expect(air).toBeGreaterThan(50);
    expect(ore).toBeGreaterThan(20);
  });

  it('stays inside a lenient performance budget', () => {
    let total = 0, n = 0;
    for (const s of [1, 6, 10, 16]) {
      const g = new TerrainGen(makePlanet(s));
      g.generate(0, 0); // warm-up
      const t0 = performance.now();
      for (let i = 1; i <= 8; i++) g.generate(i, i * 3);
      total += performance.now() - t0;
      n += 8;
    }
    // target is ~15 ms per column on a desktop; CI machines get a wide margin
    expect(total / n).toBeLessThan(60);
  });
});

import { TerrainGen as TG2 } from '../src/world/terrain';
import { makePlanet as mp2 } from '../src/world/planet';
describe('trading outposts', () => {
  it('appear on some planets, on dry land', () => {
    let found = 0;
    for (const seed of [4242, 77, 1234, 9001, 31337]) {
      const p = mp2(seed);
      const gen = new TG2(p);
      for (const lm of gen.landmarksNear(0, 0, gen.W, gen.W)) {
        if (lm.kind !== 'outpost') continue;
        found++;
        expect(lm.y).toBeGreaterThan(p.seaLevel + 1);
      }
    }
    expect(found).toBeGreaterThan(0);
  });
});
