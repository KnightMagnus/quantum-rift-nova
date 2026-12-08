import { describe, it, expect } from 'vitest';
import { newSettlement, accrued, incomePerHour, openRequest, applyChoice, projectPlan, MAX_STORE_HOURS, REQUEST_EVERY } from '../src/surface/settlement';

describe('outpost settlements', () => {
  it('earn over time up to the strongbox cap', () => {
    const s = newSettlement('Test', 0);
    expect(accrued(s, 0)).toBe(0);
    expect(accrued(s, 3600)).toBe(incomePerHour(s));
    expect(accrued(s, 3600 * 100)).toBe(incomePerHour(s) * MAX_STORE_HOURS);
  });
  it('raise a request each slot, and answering clears it', () => {
    const s = newSettlement('Test', 0);
    expect(openRequest(s, 'k', 10)).toBeNull();
    const r = openRequest(s, 'k', REQUEST_EVERY + 5)!;
    expect(r).not.toBeNull();
    applyChoice(s, r.req.a, r.slot);
    expect(openRequest(s, 'k', REQUEST_EVERY + 6)).toBeNull();
    expect(s.answered).toBe(r.slot);
  });
  it('building plans stay inside the apron and clear of the hut and pad', () => {
    for (let lv = 2; lv <= 5; lv++) {
      const plan = projectPlan(lv);
      expect(plan.length).toBeGreaterThan(5);
      for (const [x, , z] of plan) {
        expect(Math.hypot(x, z)).toBeLessThanOrEqual(11);
        expect(x >= -7 && x <= -1 && z >= -3 && z <= 3).toBe(false);
        expect(x >= 3 && x <= 7 && z >= -2 && z <= 2).toBe(false);
      }
    }
  });
});
