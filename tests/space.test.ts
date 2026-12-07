import { describe, it, expect } from 'vitest';
import { GALAXY_SYSTEMS, galaxy, nebulae, systemDetail, type AsteroidBelt, type StarSystem } from '../src/core/universe';
import { asteroidVoxels, voxelMesh, asteroidsNear, beltDensityAt, cellAsteroids, mineYield, VOX, CELL } from '../src/space/asteroidField';
import { skyPixels, SKY_W, SKY_H } from '../src/space/nebulaSky';

const SEED = 1337;
const PAL = { [VOX.ROCK]: [120, 110, 100], [VOX.DARK]: [70, 64, 60], [VOX.ORE]: [196, 110, 70] } as Record<number, [number, number, number]>;

function beltSystem(kind: AsteroidBelt['kind']): [StarSystem, AsteroidBelt] {
  for (let id = 0; id < GALAXY_SYSTEMS; id++) {
    const s = systemDetail(SEED, id);
    const b = s.asteroidBelts.find((x) => x.kind === kind);
    if (b) return [s, b];
  }
  throw new Error('no ' + kind + ' belt in the galaxy');
}

describe('asteroids', () => {
  it('voxel rock generator and mesher are deterministic and non-empty', () => {
    for (const seed of [1, 99, 123456]) {
      const a = asteroidVoxels(seed, 9);
      const b = asteroidVoxels(seed, 9);
      expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
      const solid = a.filter((v) => v !== VOX.EMPTY).length;
      expect(solid).toBeGreaterThan(50);
      expect(solid).toBeLessThan(9 * 9 * 9);
      expect(a.some((v) => v === VOX.ORE)).toBe(true);
      const m1 = voxelMesh(a, 9, PAL, seed),
        m2 = voxelMesh(b, 9, PAL, seed);
      expect(m1.positions.length).toBeGreaterThan(0);
      expect(m1.positions.length % 9).toBe(0); // whole triangles
      expect(Buffer.from(m1.positions.buffer).equals(Buffer.from(m2.positions.buffer))).toBe(true);
      expect(Buffer.from(m1.colors.buffer).equals(Buffer.from(m2.colors.buffer))).toBe(true);
      for (const p of m1.positions) expect(Math.abs(p)).toBeLessThanOrEqual(1 + 1e-6);
    }
    expect(Buffer.from(asteroidVoxels(1)).equals(Buffer.from(asteroidVoxels(2)))).toBe(false);
  });

  it('belt cells are deterministic and rocks lie inside their belt', () => {
    for (const kind of ['ring', 'field'] as const) {
      const [, belt] = beltSystem(kind);
      // a point on the belt centre line
      const px = kind === 'ring' ? belt.radius : 0;
      const a = asteroidsNear(belt, px, 0, 0, 900);
      const b = asteroidsNear(belt, px, 0, 0, 900);
      expect(a.map((r) => r.key)).toEqual(b.map((r) => r.key));
      expect(a.length).toBeGreaterThan(5);
      for (const r of a) {
        expect(beltDensityAt(belt, r.x, r.y, r.z)).toBeGreaterThan(0);
        expect(r.scale).toBeGreaterThan(2);
        expect(mineYield(r.scale, r.ore)).toBeGreaterThanOrEqual(1);
      }
      // far outside: nothing
      expect(asteroidsNear(belt, px + belt.width * 4 + 5000, 0, 0, 900).length).toBe(0);
      expect(cellAsteroids(belt, 9999, 0, 9999)).toEqual([]);
      expect(CELL).toBeGreaterThan(0);
    }
  });
});

describe('nebula sky', () => {
  it('is deterministic and tinted inside nebulae', () => {
    const nebs = nebulae(SEED);
    const sys = galaxy(SEED);
    const inside = sys.find((s) => s.nebula >= 0 && s.nebulaDepth > 0.3)!;
    const open = sys.find((s) => s.nebula < 0)!;
    const a = skyPixels(inside, nebs);
    const b = skyPixels(inside, nebs);
    expect(a.pixels.length).toBe(SKY_W * SKY_H * 4);
    expect(Buffer.from(a.pixels).equals(Buffer.from(b.pixels))).toBe(true);
    expect(a.fog).not.toBeNull();
    expect(skyPixels(open, nebs).fog).toBeNull();
  });
});
