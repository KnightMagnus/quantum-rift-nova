import { describe, it, expect } from 'vitest';
import { catchFor, biteDelay } from '../src/surface/fishing';
import { TG } from '../src/economy/goods';

describe('fishing', () => {
  it('each liquid has its own catch, mostly fish', () => {
    const count = (l: 'water' | 'acid' | 'lava', id: number) => Array.from({ length: 500 }, (_, i) => catchFor(l, i)).filter((c) => c.id === id).length;
    expect(count('water', TG.SILVERFIN)).toBeGreaterThan(250);
    expect(count('acid', TG.ACID_EEL)).toBeGreaterThan(250);
    expect(count('lava', TG.EMBER_CARP)).toBeGreaterThan(180);
    expect(count('water', TG.EMBER_CARP)).toBe(0);
    expect(catchFor('water', 7)).toEqual(catchFor('water', 7));
  });
  it('bites come within a few seconds, faster at night', () => {
    for (let s = 0; s < 50; s++) {
      expect(biteDelay(s, false)).toBeGreaterThanOrEqual(3);
      expect(biteDelay(s, false)).toBeLessThanOrEqual(9);
      expect(biteDelay(s, true)).toBeLessThan(biteDelay(s, false));
    }
  });
});
