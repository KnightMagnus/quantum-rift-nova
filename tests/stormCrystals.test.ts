import { describe, it, expect } from 'vitest';
import { StormCrystals, isSevere, MAX_CRYSTALS, LINGER } from '../src/surface/stormCrystals';

describe('storm crystals', () => {
  it('grow only in severe weather, cap out, and fade after', () => {
    expect(isSevere('storm', 0.9)).toBe(true);
    expect(isSevere('storm', 0.3)).toBe(false);
    expect(isSevere('rain', 1)).toBe(false);
    const c = new StormCrystals([200, 100, 50]);
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let t = 0; t < 10; t += 0.5) c.update(0.5, t, false, 0, 0, () => 40, rand);
    expect(c.list.length).toBe(0);
    for (let t = 0; t < 200; t += 0.5) c.update(0.5, t, true, 0, 0, () => 40, rand);
    expect(c.list.length).toBe(MAX_CRYSTALS);
    const i = c.near(c.list[0].x, 41, c.list[0].z);
    expect(i).toBe(0);
    for (let t = 0; t < LINGER + 2; t += 0.5) c.update(0.5, t, false, 0, 0, () => 40, rand);
    expect(c.list.length).toBe(0);
  });
});
