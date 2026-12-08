import { describe, it, expect } from 'vitest';
import { foodFor, rideable } from '../src/fauna/fauna';
import { B } from '../src/core/blocks';
import type { Species } from '../src/fauna/species';

const sp = (o: Partial<Species>) => ({ diet: 'herbivore', height: 1, length: 1, flyer: false, burrower: false, ...o }) as Species;

describe('taming', () => {
  it('rock-eaters want ferrox, the rest caps', () => {
    expect(foodFor(sp({ diet: 'lithovore' }))).toBe(B.FERROX);
    expect(foodFor(sp({ diet: 'carnivore' }))).toBe(B.SHROOM);
    expect(foodFor(sp({ diet: 'herbivore' }))).toBe(B.SHROOM);
  });
  it('only big ground walkers can be ridden', () => {
    expect(rideable(sp({ height: 1.6, length: 2.4 }))).toBe(true);
    expect(rideable(sp({ height: 0.8, length: 1.2 }))).toBe(false);
    expect(rideable(sp({ height: 2, length: 3, flyer: true }))).toBe(false);
    expect(rideable(sp({ height: 2, length: 3, burrower: true }))).toBe(false);
  });
});
