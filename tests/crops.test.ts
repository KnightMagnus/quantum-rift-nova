import { describe, it, expect } from 'vitest';
import { cropGrowth, CROP_TIME } from '../src/surface/crops';

describe('planters', () => {
  it('ripen after CROP_TIME, twice as fast in a base', () => {
    expect(cropGrowth(0, false)).toBe(0);
    expect(cropGrowth(CROP_TIME / 2, false)).toBeCloseTo(0.5);
    expect(cropGrowth(CROP_TIME / 2, true)).toBe(1);
    expect(cropGrowth(CROP_TIME * 9, false)).toBe(1);
    expect(cropGrowth(-5, false)).toBe(0);
  });
});
