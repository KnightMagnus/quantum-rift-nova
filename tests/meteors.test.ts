import { describe, it, expect } from 'vitest';
import { B } from '../src/core/blocks';
import { Meteors, craterOre } from '../src/surface/meteors';
import type { VoxelWorld } from '../src/world/world';

// flat stone ground up to y=20, held in a map
function stubWorld() {
  const m = new Map<string, number>();
  const k = (x: number, y: number, z: number) => `${x},${y},${z}`;
  return {
    m,
    getBlock: (x: number, y: number, z: number) => m.get(k(x, y, z)) ?? (y <= 20 ? B.STONE : B.AIR),
    setBlock: (x: number, y: number, z: number, b: number) => (m.set(k(x, y, z), b), true),
  };
}

describe('meteors', () => {
  it('ore mix favours common ores', () => {
    expect(craterOre(0.05)).toBe(B.QUANTIUM);
    expect(craterOre(0.2)).toBe(B.RIFT);
    expect(craterOre(0.5)).toBe(B.LUMITE);
    expect(craterOre(0.9)).toBe(B.FERROX);
  });

  it('blasts a hollow crater lined with ore', () => {
    const w = stubWorld();
    let i = 0;
    const rnd = () => ((i = (i * 9301 + 49297) % 233280) / 233280);
    const ore = Meteors.blast(w as unknown as VoxelWorld, 0, 20, 0, rnd);
    expect(w.getBlock(0, 20, 0)).toBe(B.AIR);
    expect(w.getBlock(0, 18, 0)).toBe(B.AIR);
    expect(ore).toBeGreaterThan(3);
    const vals = [...w.m.values()];
    expect(vals).toContain(B.BASALT);
  });
});
