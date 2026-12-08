import { describe, it, expect } from 'vitest';
import { derelictLayout, buildDerelict, derelictFor, derelictLoot, DERELICT_CHANCE } from '../src/station/derelict';
import { systemDetail } from '../src/core/universe';
import { B } from '../src/core/blocks';

describe('derelict freighters', () => {
  it('show up in roughly a third of systems', () => {
    let n = 0;
    for (let id = 0; id < 200; id++) if (derelictFor(99, systemDetail(99, id))) n++;
    expect(n / 200).toBeGreaterThan(DERELICT_CHANCE * 0.6);
    expect(n / 200).toBeLessThan(DERELICT_CHANCE * 1.4);
  });
  it('have reachable caches, a clear spawn and a vault at the end', () => {
    for (const seed of [1, 22, 333, 4444, 55555]) {
      const L = derelictLayout(seed);
      const W = L.sizeChunks * 16;
      const vox = buildDerelict(seed);
      const at = (x: number, y: number, z: number) => vox[(y * W + z) * W + Math.floor(x)];
      expect(L.rooms[L.rooms.length - 1].kind).toBe('vault');
      expect(L.caches.length).toBeGreaterThanOrEqual(2);
      for (const [x, y, z] of L.caches) {
        expect(at(x, y, z)).toBe(B.CRATE_METAL);
        expect(at(x, y + 1, z)).toBe(0);
      }
      const [sx, sy, sz] = L.spawn;
      expect(at(sx, sy, Math.floor(sz))).toBe(0);
      expect(at(sx, sy + 1, Math.floor(sz))).toBe(0);
      expect(at(sx, sy - 1, Math.floor(sz))).not.toBe(0);
    }
  });
  it('the vault pays more than a cache', () => {
    const v = derelictLoot(5, 9, true),
      c = derelictLoot(5, 0, false);
    expect(v.credits).toBeGreaterThan(c.credits);
  });
});
