import { describe, it, expect } from 'vitest';
import { expeditionReward, expeditionDone, EXPEDITIONS, crewCost, type Expedition } from '../src/economy/expeditions';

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
