import { describe, it, expect } from 'vitest';
import { corvetteBlueprint, corvetteLayout, buildCorvette, corvetteActive, MAX_MODULES, type CorvetteState } from '../src/ship/corvette';
import { validate, shipStats } from '../src/ship/blueprint';
import { CHUNK, HEIGHT } from '../src/world/planet';
import { B } from '../src/core/blocks';

const base: CorvetteState = { name: 'Test Wren', seed: 5, modules: ['quarters', 'cargo'] };

describe('corvette', () => {
  it('blueprint flies with any module mix up to the cap', () => {
    for (const modules of [[], ['cargo'], ['quarters', 'cargo'], ['guns', 'shield', 'fuel', 'lab', 'warp', 'cargo']] as CorvetteState['modules'][]) {
      expect(modules.length).toBeLessThanOrEqual(MAX_MODULES);
      const bp = corvetteBlueprint({ ...base, modules });
      expect(validate(bp)).toEqual([]);
      const s = shipStats(bp);
      expect(s.valid).toBe(true);
      expect(s.topSpeed).toBeGreaterThan(15);
      expect(s.warpRange).toBeGreaterThan(0);
    }
  });
  it('modules change the stats', () => {
    const a = shipStats(corvetteBlueprint(base));
    const b = shipStats(corvetteBlueprint({ ...base, modules: [...base.modules, 'cargo'] }));
    expect(b.cargo).toBeGreaterThan(a.cargo);
  });
  it('interior has a helm in a sealed bridge and one room per module', () => {
    const L = corvetteLayout(base);
    expect(L.rooms.map((r) => r.kind)).toEqual(['bridge', 'quarters', 'cargo', 'engine']);
    const vox = buildCorvette(base);
    const W = L.sizeChunks * CHUNK;
    expect(vox.length).toBe(W * W * HEIGHT);
    const at = (x: number, y: number, z: number) => vox[(Math.floor(y) * W + Math.floor(z)) * W + Math.floor(x)];
    // spawn and helm stand on floor in open air
    for (const p of [L.spawn, L.helm]) {
      expect(at(p[0], p[1] - 1, p[2])).not.toBe(0);
      expect(at(p[0], p[1], p[2])).toBe(0);
      expect(at(p[0], p[1] + 1, p[2])).toBe(0);
    }
    expect(at(L.bay[0], L.bay[1], L.bay[2])).toBe(B.TERMINAL);
  });
  it('knows when it is the active ship', () => {
    expect(corvetteActive(corvetteBlueprint(base), base)).toBe(true);
    expect(corvetteActive({ name: 'Other', blocks: [] }, base)).toBe(false);
    expect(corvetteActive(corvetteBlueprint(base), undefined)).toBe(false);
  });
});
