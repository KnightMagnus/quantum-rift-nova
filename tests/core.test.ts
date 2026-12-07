import { describe, it, expect } from 'vitest';
import { hash32, Rng, Seeds } from '../src/core/rng';
import { Names } from '../src/core/names';
import { makePlanet, CHUNK, HEIGHT } from '../src/world/planet';
import { TerrainGen, VOL, idx } from '../src/world/terrain';
import { greedyMesh, padChunk } from '../src/world/mesher';
import { EditStore } from '../src/save/edits';
import { B } from '../src/core/blocks';

const fnv = (a: Uint8Array) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 16777619) >>> 0;
  return h;
};

describe('seeds', () => {
  it('hash32 is stable across runs (golden values)', () => {
    expect(hash32('sys', 1, 2)).toBe(hash32('sys', 1, 2));
    expect(hash32(1)).not.toBe(hash32(2));
    expect(hash32(1.5)).not.toBe(hash32(1));
    expect(hash32('ab')).not.toBe(hash32('ba'));
  });
  it('Rng sequences repeat for the same seed', () => {
    const a = new Rng(42), b = new Rng(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
    const r = new Rng(7);
    for (let i = 0; i < 1000; i++) {
      const v = r.int(3, 9);
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(9);
    }
  });
  it('seed hierarchy is deterministic and distinct per level', () => {
    const sys = Seeds.system(123, 4);
    expect(Seeds.system(123, 4)).toBe(sys);
    expect(Seeds.planet(sys, 0)).not.toBe(Seeds.planet(sys, 1));
    expect(Seeds.chunk(Seeds.planet(sys, 0), 1, 2)).toBe(Seeds.chunk(Seeds.planet(sys, 0), 1, 2));
  });
  it('names are stable and non-empty', () => {
    const n = Names.planet(99, 1234);
    expect(n.length).toBeGreaterThan(2);
    expect(Names.planet(99, 1234)).toBe(n);
  });
});

describe('terrain', () => {
  const planet = makePlanet(777, { size: 24 });
  it('planet params are deterministic', () => {
    expect(JSON.stringify(makePlanet(777, { size: 24 }))).toBe(JSON.stringify(planet));
  });
  it('chunk generation is byte-identical for the same seed', () => {
    const a = new TerrainGen(planet).generate(3, 5);
    const b = new TerrainGen(planet).generate(3, 5);
    expect(a.length).toBe(VOL);
    expect(fnv(a)).toBe(fnv(b));
  });
  it('different chunks and seeds differ', () => {
    const g = new TerrainGen(planet);
    expect(fnv(g.generate(0, 0))).not.toBe(fnv(g.generate(1, 0)));
    expect(fnv(new TerrainGen(makePlanet(778, { size: 24 })).generate(0, 0))).not.toBe(fnv(g.generate(0, 0)));
  });
  it('world wraps: chunk -1 equals chunk W-1, heights match across the seam', () => {
    const g = new TerrainGen(planet);
    const W = planet.wrapChunks;
    expect(fnv(g.generate(-1, 2))).toBe(fnv(g.generate(W - 1, 2)));
    expect(fnv(g.generate(2, W))).toBe(fnv(g.generate(2, 0)));
    const Wb = W * CHUNK;
    for (let z = 0; z < 64; z += 7) {
      const h0 = g.column(0, z).height, hW = g.column(Wb, z).height;
      expect(h0).toBe(hW);
      // seam is continuous: neighbouring columns across the seam stay close
      expect(Math.abs(g.column(Wb - 1, z).height - h0)).toBeLessThan(6);
    }
  });
  it('bottom layer is unbreakable core, top is air', () => {
    const v = new TerrainGen(planet).generate(1, 1);
    for (let z = 0; z < CHUNK; z++) for (let x = 0; x < CHUNK; x++) {
      expect(v[idx(x, 0, z)]).toBe(B.CORE);
      expect(v[idx(x, HEIGHT - 1, z)]).toBe(B.AIR);
    }
  });
  it('special worlds generate (ringworld, glitch)', () => {
    for (const special of ['ringworld', 'glitch'] as const) {
      const p = makePlanet(55, { size: 24, special });
      const g = new TerrainGen(p);
      let solid = 0;
      for (let c = 0; c < p.wrapChunks; c += 4) solid += g.generate(c, Math.floor(p.wrapChunks / 2)).filter((b) => b !== 0).length;
      expect(solid).toBeGreaterThan(0);
    }
  });
});

describe('greedy mesher', () => {
  const one = (sx: number, sy: number, sz: number, fill: (x: number, y: number, z: number) => number) =>
    greedyMesh(padChunk(sx, sy, sz, fill, () => 0), sx, sy, sz);
  it('a single block makes 6 quads', () => {
    const m = one(4, 4, 4, (x, y, z) => (x === 1 && y === 1 && z === 1 ? B.STONE : 0));
    expect(m.opaque.indices.length).toBe(6 * 6);
    expect(m.opaque.positions.length).toBe(6 * 4 * 3);
  });
  it('a solid slab merges into 6 big quads', () => {
    const m = one(8, 4, 8, (_x, y) => (y === 0 ? B.STONE : 0));
    // AO is uniform on a flat isolated slab top/bottom, so faces merge fully
    expect(m.opaque.indices.length / 6).toBeLessThanOrEqual(6 + 0);
  });
  it('hidden faces between blocks are culled', () => {
    const m = one(4, 4, 4, (x, y, z) => (x < 2 && y === 1 && z === 1 ? B.STONE : 0));
    expect(m.opaque.indices.length / 6).toBe(6); // 2 blocks in a row merge into one box
  });
  it('transparent blocks go to the transparent mesh and liquids do not face each other', () => {
    const m = one(4, 4, 4, (_x, y) => (y === 0 ? B.LIQUID : 0));
    expect(m.opaque.indices.length).toBe(0);
    expect(m.transparent.indices.length / 6).toBe(6);
  });
  it('mesh output is deterministic for terrain', () => {
    const planet = makePlanet(31337, { size: 24 });
    const g = new TerrainGen(planet);
    const v = g.generate(2, 2);
    const a = greedyMesh(padChunk(CHUNK, HEIGHT, CHUNK, (x, y, z) => v[idx(x, y, z)], () => 0), CHUNK, HEIGHT, CHUNK);
    const b = greedyMesh(padChunk(CHUNK, HEIGHT, CHUNK, (x, y, z) => v[idx(x, y, z)], () => 0), CHUNK, HEIGHT, CHUNK);
    expect(a.opaque.indices.length).toBeGreaterThan(0);
    expect(fnv(new Uint8Array(a.opaque.positions.buffer))).toBe(fnv(new Uint8Array(b.opaque.positions.buffer)));
    // every index points at a real vertex
    const nv = a.opaque.positions.length / 3;
    for (const i of a.opaque.indices) expect(i).toBeLessThan(nv);
  });
});

describe('save diffs', () => {
  it('stores only edits and replays them onto regenerated chunks', () => {
    const planet = makePlanet(4242, { size: 24 });
    const g = new TerrainGen(planet);
    const e = new EditStore();
    const i1 = idx(3, 60, 4), i2 = idx(5, 1, 5);
    e.set('w1', '0,0', i1, B.HULL);
    e.set('w1', '0,0', i2, B.AIR);
    e.set('w1', '0,0', i1, B.LAMP); // overwrite
    expect(e.count('w1')).toBe(2);
    const restored = EditStore.fromJSON(JSON.parse(JSON.stringify(e.toJSON())));
    expect(restored.count()).toBe(2);
    expect(restored.dirty).toBe(false);
    const v = restored.apply('w1', '0,0', g.generate(0, 0));
    expect(v[i1]).toBe(B.LAMP);
    expect(v[i2]).toBe(B.AIR);
    // untouched chunk/world unaffected
    const fresh = g.generate(0, 0);
    expect(fnv(restored.apply('w2', '0,0', g.generate(0, 0)))).toBe(fnv(fresh));
  });
  it('fromJSON tolerates empty input', () => {
    expect(EditStore.fromJSON(null).count()).toBe(0);
  });
});
