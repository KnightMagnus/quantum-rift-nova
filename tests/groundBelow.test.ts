import { describe, it, expect } from 'vitest';
import { B } from '../src/core/blocks';
import { VoxelWorld } from '../src/world/world';

// ground up to y=20, a floating isle at y=40..44
const fake = {
  locate: () => [{ voxels: true }],
  getBlock: (_x: number, y: number) => (y <= 20 || (y >= 40 && y <= 44) ? B.STONE : B.AIR),
};
const below = (fromY: number) => VoxelWorld.prototype.groundBelow.call(fake as unknown as VoxelWorld, 0, 0, fromY);

describe('groundBelow', () => {
  it('finds the ground under a floating isle', () => {
    expect(VoxelWorld.prototype.surfaceY.call(fake as unknown as VoxelWorld, 0, 0)).toBe(44);
    expect(below(30)).toBe(20);
    expect(below(39.5)).toBe(20);
  });
  it('finds the isle top from above it', () => {
    expect(below(60)).toBe(44);
    expect(below(1000)).toBe(44);
  });
});
