import { describe, it, expect } from 'vitest';
import { saleShip, swapPrice, tradeInValue } from '../src/ship/forSale';
import { shipStats, validate, defaultShip } from '../src/ship/blueprint';

describe('ships for sale', () => {
  it('every offer is a valid, flyable ship with a sane price', () => {
    for (let seed = 0; seed < 120; seed++) {
      const o = saleShip(seed, seed % 4);
      expect(validate(o.bp), `${o.cls} ${seed}`).toEqual([]);
      expect(shipStats(o.bp).valid).toBe(true);
      expect(o.price).toBeGreaterThan(0);
      expect(o.bp.name.length).toBeGreaterThan(3);
    }
  });

  it('is deterministic per seed', () => {
    expect(saleShip(42, 1)).toEqual(saleShip(42, 1));
  });

  it('trade-in lowers the price', () => {
    const o = saleShip(7);
    const cur = defaultShip();
    expect(tradeInValue(cur)).toBeGreaterThan(0);
    expect(swapPrice(cur, o)).toBe(o.price - tradeInValue(cur));
  });
});

describe('corvette part exchange', () => {
  it('a corvette goes into storage, so it is worth nothing as a trade-in', async () => {
    const { corvetteBlueprint, STARTER_MODULES } = await import('../src/ship/corvette');
    const bp = corvetteBlueprint({ name: 'Test Wren', seed: 1, modules: [...STARTER_MODULES] });
    expect(tradeInValue(bp)).toBe(0);
    expect(tradeInValue(defaultShip())).toBeGreaterThan(0);
  });
});
