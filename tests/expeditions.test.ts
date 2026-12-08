import { describe, it, expect } from 'vitest';
import { expeditionReward, expeditionDone, stowReward, EXPEDITIONS, crewCost, type Expedition } from '../src/economy/expeditions';
import { TG } from '../src/economy/goods';
import { ITEM } from '../src/core/state';

describe('carrier expeditions', () => {
  it('finish after their time and pay out deterministically', () => {
    const e: Expedition = { kind: 'trade', start: 100, seed: 42, crew: 2 };
    expect(expeditionDone(e, 100 + EXPEDITIONS.trade.minutes * 60 - 1)).toBe(false);
    expect(expeditionDone(e, 100 + EXPEDITIONS.trade.minutes * 60)).toBe(true);
    expect(expeditionReward(e)).toEqual(expeditionReward(e));
  });
  it('more crew means bigger hauls on average and runs usually pay more than they cost', () => {
    for (const kind of Object.keys(EXPEDITIONS) as Expedition['kind'][]) {
      let small = 0,
        big = 0,
        okRuns = 0;
      for (let s = 1; s <= 300; s++) {
        const a = expeditionReward({ kind, start: 0, seed: s, crew: 1 });
        const b = expeditionReward({ kind, start: 0, seed: s, crew: 6 });
        small += a.credits + a.goods.reduce((t, [, n]) => t + n * 20, 0);
        big += b.credits + b.goods.reduce((t, [, n]) => t + n * 20, 0);
        if (a.ok) okRuns++;
      }
      expect(big).toBeGreaterThan(small);
      expect(okRuns).toBeGreaterThan(200);
    }
    expect(crewCost(1)).toBeLessThan(crewCost(3));
  });
});

describe('stowReward', () => {
  it('sells trade goods that do not fit the hold, keeps items', () => {
    const r = { ok: true, credits: 100, goods: [[TG.SALVAGE, 5], [ITEM.FUEL_CELL, 2]] as [number, number][], note: '' };
    const full = stowReward(r, 2);
    expect(full.goods).toEqual([[TG.SALVAGE, 2], [ITEM.FUEL_CELL, 2]]);
    expect(full.soldUnits).toBe(3);
    expect(full.sold).toBeGreaterThan(0);
    const roomy = stowReward(r, 50);
    expect(roomy.goods).toEqual(r.goods);
    expect(roomy.sold).toBe(0);
    expect(stowReward(r, -3).goods).toEqual([[ITEM.FUEL_CELL, 2]]);
  });
});
