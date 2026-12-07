import { describe, it, expect } from 'vitest';
import { B, BLOCKS, NUM_TILES, LAST_TILE, tileFor, TOGGLE, orientBlock, isOpaque, itemOf, LIGHT_R } from '../src/core/blocks';
import { computeLight, LIGHT_PAD } from '../src/world/light';
import { greedyMesh, padChunk } from '../src/world/mesher';
import { toggleDoor, sealedRoom, findBases, baseAt, type BlockAccess } from '../src/world/building';
import { RECIPES, craft, craftable } from '../src/economy/crafting';
import { EditStore } from '../src/save/edits';
import { CHUNK, HEIGHT, makePlanet } from '../src/world/planet';
import { TerrainGen, idx } from '../src/world/terrain';
import { GOODS } from '../src/economy/goods';

describe('building blocks', () => {
  it('new ids are registered with valid, decoupled tiles', () => {
    for (let id = 56; id <= B.BASE_COMPUTER; id++) {
      const d = BLOCKS[id];
      expect(d, `block ${id}`).toBeDefined();
      for (let f = 0; f < 6; f++) {
        const t = tileFor(id, f);
        expect(t).toBeLessThan(NUM_TILES);
        expect(t).toBeLessThanOrEqual(LAST_TILE);
        // never the legacy side-face tiles 56..63
        expect(t >= 56 && t < 64).toBe(false);
      }
    }
    expect(LAST_TILE).toBeLessThan(NUM_TILES);
    // legacy ids keep their meaning
    expect(B.LAMP).toBe(21);
    expect(B.GILL).toBe(55);
    expect(BLOCKS[B.TOP0].tileSide).toBe(56);
  });
  it('every toggle pair round-trips and variants fold back to an inventory item', () => {
    for (const k of Object.keys(TOGGLE)) expect(TOGGLE[TOGGLE[+k]]).toBe(+k);
    for (const d of BLOCKS) if (d?.variantOf !== undefined) expect(BLOCKS[d.variantOf].placeable).toBe(true);
    expect(itemOf(B.DOOR_Z_HI_OPEN)).toBe(B.DOOR);
  });
  it('orients directional blocks from facing and clicked face', () => {
    expect(orientBlock(B.STAIRS, 2, [0, 1, 0])).toBe(B.STAIRS_S);
    expect(orientBlock(B.LADDER, 0, [1, 0, 0])).toBe(B.LADDER_W);
    expect(orientBlock(B.DOOR, 1, [0, 1, 0])).toBe(B.DOOR_Z_LO);
    expect(orientBlock(B.PIPE, 0, [1, 0, 0])).toBe(B.PIPE_X);
    expect(orientBlock(B.CONCRETE, 3, [0, 1, 0])).toBe(B.CONCRETE);
  });
  it('building blocks are buyable at stations', () => {
    for (const id of [B.CONCRETE, B.HULL_RED, B.LAMP_CYAN, B.DOOR, B.BASE_COMPUTER]) expect(GOODS.some((g) => g.id === id && g.kind === 'build')).toBe(true);
  });
});

// synthetic volume helpers
const vol3 = (PX: number, SY: number, PZ: number) => {
  const v = new Uint8Array(PX * SY * PZ);
  const at = (x: number, y: number, z: number) => (y * PZ + z) * PX + x;
  return { v, at, set: (x: number, y: number, z: number, b: number) => (v[at(x, y, z)] = b) };
};

describe('light propagation', () => {
  it('spreads from a lamp, attenuating by one per block', () => {
    const { v, at, set } = vol3(31, 31, 31);
    set(15, 15, 15, B.LAMP_WHITE);
    const L = computeLight(v, 31, 31, 31, false);
    const src = LIGHT_R[B.LAMP_WHITE];
    expect(L.r[at(15, 15, 15)]).toBe(src);
    for (let d = 1; d <= 6; d++) expect(L.r[at(15 + d, 15, 15)]).toBe(src - d);
    expect(L.r[at(16, 16, 15)]).toBe(src - 2); // manhattan
    expect(L.r[at(15 + src, 15, 15)]).toBe(0);
    expect(L.sky[at(0, 0, 0)]).toBe(15); // sky disabled = full ambient
  });
  it('keeps colour channels separate', () => {
    const { v, at, set } = vol3(21, 5, 21);
    set(10, 2, 10, B.LAMP_RED);
    const L = computeLight(v, 21, 5, 21, false);
    expect(L.r[at(12, 2, 10)]).toBeGreaterThan(L.b[at(12, 2, 10)]);
  });
  it('is blocked by opaque walls but passes glass', () => {
    const { v, at, set } = vol3(31, 9, 31);
    set(10, 4, 15, B.LAMP_WHITE);
    for (let y = 0; y < 9; y++) for (let z = 0; z < 31; z++) set(13, y, z, B.STONE); // full wall at x=13
    let L = computeLight(v, 31, 9, 31, false);
    expect(L.r[at(12, 4, 15)]).toBe(11);
    expect(L.r[at(13, 4, 15)]).toBe(0);
    expect(L.r[at(14, 4, 15)]).toBe(0);
    set(13, 4, 15, B.GLASS);
    L = computeLight(v, 31, 9, 31, false);
    expect(L.r[at(14, 4, 15)]).toBe(9);
  });
  it('sky light is full outdoors, dark in sealed caves, fades in from a cave mouth', () => {
    const { v, at, set } = vol3(40, 32, 8);
    for (let x = 0; x < 40; x++) for (let z = 0; z < 8; z++) for (let y = 0; y < 20; y++) set(x, y, z, B.STONE);
    // horizontal tunnel at y=10 from x=5..35, with a vertical shaft to the surface at x=5
    for (let x = 5; x <= 35; x++) set(x, 10, 4, 0);
    for (let y = 10; y < 20; y++) set(5, y, 4, 0);
    // separate sealed pocket
    set(20, 5, 4, 0);
    const L = computeLight(v, 40, 32, 8, true);
    expect(L.sky[at(0, 25, 0)]).toBe(15);
    expect(L.sky[at(5, 10, 4)]).toBe(15); // straight under the shaft
    expect(L.sky[at(8, 10, 4)]).toBe(12);
    expect(L.sky[at(30, 10, 4)]).toBe(0);
    expect(L.sky[at(20, 5, 4)]).toBe(0);
  });
  it('crosses chunk borders through the padded volume consistently', () => {
    // global strip of 4 chunks along x; lamp sits 2 blocks into chunk 2, next to the border with chunk 1
    const GW = CHUNK * 4,
      SY = 8,
      GZ = CHUNK;
    const g = new Uint8Array(GW * SY * GZ);
    const gi = (x: number, y: number, z: number) => (y * GZ + z) * GW + x;
    g[gi(2 * CHUNK + 2, 4, 8)] = B.LAMP_WHITE;
    const P = LIGHT_PAD,
      PX = CHUNK + 2 * P;
    const padded = (cx: number) => {
      const out = new Uint8Array(PX * SY * GZ);
      for (let y = 0; y < SY; y++)
        for (let z = 0; z < GZ; z++)
          for (let px = 0; px < PX; px++) {
            const x = cx * CHUNK + px - P;
            if (x >= 0 && x < GW) out[(y * GZ + z) * PX + px] = g[gi(x, y, z)];
          }
      return out;
    };
    const A = computeLight(padded(1), PX, SY, GZ, false);
    const Bf = computeLight(padded(2), PX, SY, GZ, false);
    const la = (x: number) => A.r[(4 * GZ + 8) * PX + (x - CHUNK + P)];
    const lb = (x: number) => Bf.r[(4 * GZ + 8) * PX + (x - 2 * CHUNK + P)];
    const src = LIGHT_R[B.LAMP_WHITE];
    // a cell inside chunk 1, 5 blocks from the lamp
    expect(la(2 * CHUNK - 3)).toBe(src - 5);
    for (let x = 2 * CHUNK - 10; x < 2 * CHUNK + 6; x++) expect(la(x)).toBe(lb(x));
  });
  it('lit faces carry block light into the mesh, unlit cave faces stay dark', () => {
    const sx = 8,
      sy = 8,
      sz = 8;
    // a closed stone box with a lamp inside: faces around it are lit, sky is 0
    const fill = (x: number, y: number, z: number) => (x === 4 && y === 4 && z === 4 ? B.LAMP_AMBER : x > 1 && x < 7 && y > 1 && y < 7 && z > 1 && z < 7 ? 0 : B.STONE);
    const P = 2;
    const PX = sx + 2 * P,
      PZ = sz + 2 * P;
    const v = new Uint8Array(PX * PZ * sy);
    for (let y = 0; y < sy; y++) for (let z = -P; z < sz + P; z++) for (let x = -P; x < sx + P; x++) v[(y * PZ + z + P) * PX + x + P] = x < 0 || z < 0 || x >= sx || z >= sz ? B.STONE : fill(x, y, z);
    // close the top so no sky enters
    const L = computeLight(v, PX, sy, PZ, true);
    const m = greedyMesh(v, sx, sy, sz, { pad: P, light: L });
    let maxR = 0,
      maxSky = 0;
    for (let i = 0; i < m.opaque.light.length; i += 4) {
      maxR = Math.max(maxR, m.opaque.light[i]);
      maxSky = Math.max(maxSky, m.opaque.light[i + 3]);
    }
    expect(maxR).toBeGreaterThan(100);
    // top faces of the roof see the sky; inner faces don't. Check the inner floor (y=2 top face) has sky 0
    let innerFloorSky = -1;
    for (let k = 0; k < m.opaque.positions.length / 3; k++) {
      const x = m.opaque.positions[k * 3],
        y = m.opaque.positions[k * 3 + 1],
        z = m.opaque.positions[k * 3 + 2];
      if (y === 2 && x >= 2 && x <= 7 && z >= 2 && z <= 7) innerFloorSky = Math.max(innerFloorSky, m.opaque.light[k * 4 + 3]);
    }
    expect(innerFloorSky).toBe(0);
    expect(maxSky).toBe(255);
  });
});

describe('shape mesh pass', () => {
  const one = (fill: (x: number, y: number, z: number) => number) => greedyMesh(padChunk(4, 4, 4, fill, () => 0), 4, 4, 4);
  it('shapes are not opaque and draw boxes', () => {
    expect(isOpaque(B.STAIRS)).toBe(false);
    expect(isOpaque(B.GRATING)).toBe(false);
    const slab = one((x, y, z) => (x === 1 && y === 1 && z === 1 ? B.SLAB_CONCRETE : 0));
    expect(slab.opaque.indices.length / 6).toBe(6);
    let maxY = 0;
    for (let i = 1; i < slab.opaque.positions.length; i += 3) maxY = Math.max(maxY, slab.opaque.positions[i]);
    expect(maxY).toBe(1.5);
    const stairs = one((x, y, z) => (x === 1 && y === 1 && z === 1 ? B.STAIRS_E : 0));
    expect(stairs.opaque.indices.length / 6).toBe(12);
  });
  it('shape faces against opaque neighbours are culled; neighbours keep their faces', () => {
    const m = one((x, y, z) => (z === 1 && y === 1 && (x === 1 || x === 2) ? (x === 1 ? B.SLAB_DECK : B.STONE) : 0));
    // slab: 5 faces (one against stone culled); stone: 6 faces (slab does not hide it)
    expect(m.opaque.indices.length / 6).toBe(11);
  });
  it('mesher stays deterministic with light', () => {
    const planet = makePlanet(777, { size: 24 });
    const g = new TerrainGen(planet);
    const v = g.generate(1, 1);
    const P = LIGHT_PAD;
    const PX = CHUNK + 2 * P;
    const big = new Uint8Array(PX * PX * HEIGHT);
    for (let y = 0; y < HEIGHT; y++) for (let z = 0; z < CHUNK; z++) for (let x = 0; x < CHUNK; x++) big[(y * PX + z + P) * PX + x + P] = v[idx(x, y, z)];
    const a = greedyMesh(big, CHUNK, HEIGHT, CHUNK, { pad: P, light: computeLight(big, PX, HEIGHT, PX) });
    const b = greedyMesh(big, CHUNK, HEIGHT, CHUNK, { pad: P, light: computeLight(big, PX, HEIGHT, PX) });
    expect(a.opaque.indices.length).toBeGreaterThan(0);
    expect(Array.from(a.opaque.light)).toEqual(Array.from(b.opaque.light));
    expect(Array.from(a.opaque.positions)).toEqual(Array.from(b.opaque.positions));
  });
});

/** Tiny world over an EditStore for door tests. */
class FakeWorld implements BlockAccess {
  voxels = new Uint8Array(CHUNK * CHUNK * HEIGHT);
  constructor(public edits: EditStore) {}
  getBlock(x: number, y: number, z: number) {
    if (x < 0 || z < 0 || x >= CHUNK || z >= CHUNK || y < 0 || y >= HEIGHT) return 0;
    return this.voxels[idx(x, y, z)];
  }
  setBlock(x: number, y: number, z: number, id: number) {
    this.voxels[idx(x, y, z)] = id;
    this.edits.set('w', '0,0', idx(x, y, z), id);
    return true;
  }
}

describe('doors', () => {
  it('toggle both halves and survive an EditStore round trip', () => {
    const e = new EditStore();
    const w = new FakeWorld(e);
    w.setBlock(3, 10, 3, B.DOOR_Z_LO);
    w.setBlock(3, 11, 3, B.DOOR_Z_HI);
    expect(toggleDoor(w, 3, 11, 3)).toBe(2);
    expect(w.getBlock(3, 10, 3)).toBe(B.DOOR_Z_LO_OPEN);
    expect(w.getBlock(3, 11, 3)).toBe(B.DOOR_Z_HI_OPEN);
    expect(BLOCKS[B.DOOR_Z_LO_OPEN].solid).toBe(false);
    const restored = EditStore.fromJSON(JSON.parse(JSON.stringify(e.toJSON())));
    const v = restored.apply('w', '0,0', new Uint8Array(CHUNK * CHUNK * HEIGHT));
    expect(v[idx(3, 10, 3)]).toBe(B.DOOR_Z_LO_OPEN);
    expect(v[idx(3, 11, 3)]).toBe(B.DOOR_Z_HI_OPEN);
    expect(toggleDoor(w, 3, 10, 3)).toBe(2);
    expect(w.getBlock(3, 11, 3)).toBe(B.DOOR_Z_HI);
  });
  it('airlocks toggle a whole stack, other blocks do nothing', () => {
    const w = new FakeWorld(new EditStore());
    for (let y = 5; y < 8; y++) w.setBlock(1, y, 1, B.AIRLOCK);
    expect(toggleDoor(w, 1, 6, 1)).toBe(3);
    expect(w.getBlock(1, 7, 1)).toBe(B.AIRLOCK_OPEN);
    w.setBlock(2, 5, 2, B.STONE);
    expect(toggleDoor(w, 2, 5, 2)).toBe(0);
  });
});

describe('pressurisation', () => {
  const room = (leak: 'none' | 'roof' | 'door' | 'grating') => {
    const m = new Map<string, number>();
    const k = (x: number, y: number, z: number) => x + ',' + y + ',' + z;
    // 5x4x5 hollow box (walls 0..6, floor y=10, roof y=15)
    for (let x = 0; x <= 6; x++)
      for (let z = 0; z <= 6; z++)
        for (let y = 10; y <= 15; y++) {
          const shell = x === 0 || x === 6 || z === 0 || z === 6 || y === 10 || y === 15;
          if (shell) m.set(k(x, y, z), B.HULL);
        }
    m.set(k(3, 11, 0), B.DOOR);
    m.set(k(3, 12, 0), B.DOOR_X_HI);
    if (leak === 'roof') m.delete(k(2, 15, 2));
    if (leak === 'door') {
      m.set(k(3, 11, 0), B.DOOR_X_LO_OPEN);
      m.set(k(3, 12, 0), B.DOOR_X_HI_OPEN);
    }
    if (leak === 'grating') m.set(k(6, 12, 3), B.GRATING);
    return (x: number, y: number, z: number) => (y < 0 || y >= 64 ? 0 : (m.get(k(x, y, z)) ?? (y < 5 ? B.STONE : 0)));
  };
  it('a closed room is sealed', () => {
    const r = sealedRoom(room('none'), 3, 11, 3, 2000, 64);
    expect(r.sealed).toBe(true);
    expect(r.cells).toBe(5 * 4 * 5);
  });
  it('a hole in the roof, an open door or a grating leaks', () => {
    expect(sealedRoom(room('roof'), 3, 11, 3, 2000, 64).sealed).toBe(false);
    expect(sealedRoom(room('door'), 3, 11, 3, 2000, 64).sealed).toBe(false);
    expect(sealedRoom(room('grating'), 3, 11, 3, 2000, 64).sealed).toBe(false);
  });
  it('bases are found in the edit store and claim a radius (with wrap)', () => {
    const e = new EditStore();
    e.set('planetA', '2,3', idx(5, 40, 6), B.BASE_COMPUTER);
    e.set('planetA', '2,3', idx(1, 40, 1), B.STONE);
    const bases = findBases(EditStore.fromJSON(e.toJSON()), 'planetA');
    expect(bases.length).toBe(1);
    expect([bases[0].x, bases[0].y, bases[0].z]).toEqual([2 * CHUNK + 5, 40, 3 * CHUNK + 6]);
    expect(baseAt(bases, 2 * CHUNK + 20, 3 * CHUNK + 6)).not.toBeNull();
    expect(baseAt(bases, 2 * CHUNK + 60, 3 * CHUNK + 6)).toBeNull();
    // wrapped: same spot one world-width away
    expect(baseAt(bases, 2 * CHUNK + 20 + 512, 3 * CHUNK + 6, 512)).not.toBeNull();
  });
});

describe('crafting', () => {
  it('consumes inputs and produces outputs', () => {
    const inv: Record<number, number> = { [B.STONE]: 5, [B.LUMITE]: 1, [B.GLASS]: 3 };
    const concrete = RECIPES.find((r) => r.out === B.CONCRETE)!;
    expect(craftable(inv, concrete)).toBe(2);
    expect(craft(inv, concrete, 10)).toBe(2);
    expect(inv[B.STONE]).toBe(1);
    expect(inv[B.CONCRETE]).toBe(2);
    const lamp = RECIPES.find((r) => r.out === B.LAMP_CYAN)!;
    expect(craft(inv, lamp)).toBe(1);
    expect(inv[B.LUMITE]).toBeUndefined();
    expect(inv[B.GLASS]).toBe(2);
    expect(inv[B.LAMP_CYAN]).toBe(2);
    expect(craft(inv, lamp)).toBe(0);
    expect(inv[B.LAMP_CYAN]).toBe(2);
  });
  it('every recipe outputs a placeable block from registered inputs', () => {
    for (const r of RECIPES) {
      expect(BLOCKS[r.out]?.placeable, `recipe ${r.id}`).toBe(true);
      for (const [id] of r.inputs) expect(BLOCKS[id]).toBeDefined();
    }
  });
});

describe('perf', () => {
  it('chunk gen + light + mesh stays fast', () => {
    const planet = makePlanet(4242, { size: 32 });
    const g = new TerrainGen(planet);
    const P = LIGHT_PAD,
      PX = CHUNK + 2 * P;
    const chunks = new Map<string, Uint8Array>();
    const get = (cx: number, cz: number) => {
      const k = cx + ',' + cz;
      let c = chunks.get(k);
      if (!c) chunks.set(k, (c = g.generate(cx, cz)));
      return c;
    };
    let tGen = 0,
      tLight = 0,
      tMesh = 0,
      tBase = 0,
      n = 0;
    for (let cz = 2; cz < 5; cz++)
      for (let cx = 2; cx < 5; cx++) {
        let t0 = performance.now();
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) get(cx + dx, cz + dz);
        tGen += performance.now() - t0;
        const big = new Uint8Array(PX * PX * HEIGHT);
        for (let y = 0; y < HEIGHT; y++)
          for (let pz = 0; pz < PX; pz++)
            for (let px = 0; px < PX; px++) {
              const wx = px - P,
                wz = pz - P;
              const ox = Math.floor(wx / CHUNK),
                oz = Math.floor(wz / CHUNK);
              big[(y * PX + pz) * PX + px] = get(cx + ox, cz + oz)[idx(wx - ox * CHUNK, y, wz - oz * CHUNK)];
            }
        t0 = performance.now();
        const L = computeLight(big, PX, HEIGHT, PX, true);
        tLight += performance.now() - t0;
        t0 = performance.now();
        greedyMesh(big, CHUNK, HEIGHT, CHUNK, { pad: P, light: L });
        tMesh += performance.now() - t0;
        const c = get(cx, cz);
        const small = padChunk(CHUNK, HEIGHT, CHUNK, (x, y, z) => c[idx(x, y, z)], () => 0);
        t0 = performance.now();
        greedyMesh(small, CHUNK, HEIGHT, CHUNK);
        tBase += performance.now() - t0;
        n++;
      }
    const genPer = tGen / chunks.size;
    console.log(`perf: gen ${genPer.toFixed(1)} ms/chunk, light ${(tLight / n).toFixed(1)} ms/chunk, mesh ${(tMesh / n).toFixed(1)} ms/chunk (unlit mesh ${(tBase / n).toFixed(1)} ms)`);
    expect(tLight / n).toBeLessThan(150);
  });
});
