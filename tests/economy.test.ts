import { describe, it, expect } from 'vitest';
import type { GameState } from '../src/core/state';
import { ITEM } from '../src/core/state';
import { systemDetail, BELT_ORES } from '../src/core/universe';
import { GOODS, TG, cargoUsed } from '../src/economy/goods';
import { buy, marketSite, quote, sell, RECOVERY_SECONDS, basePrice, type MarketSite } from '../src/economy/market';
import { B } from '../src/core/blocks';

function mkState(): GameState {
  return {
    version: 1, galaxySeed: 1, systemId: 0, time: 1000, credits: 100000, inventory: {}, ship: { name: 't', blocks: [] },
    shipFuel: 0, shipHull: 1, warpCells: 0, suit: { energy: 1, shield: 1, jet: 1, upgrades: 0 }, reputation: [0, 0, 0, 0],
    discoveries: {}, visitedSystems: [], market: {}, location: { mode: 'space', pos: [0, 0, 0], quat: [0, 0, 0, 1] },
    stats: { mined: 0, placed: 0, jumps: 0, scans: 0, kills: 0 },
  };
}
const site: MarketSite = { key: 's0:st0', seed: 1234, economy: 'Mining', faction: 1, name: 'Test Hub' };

describe('market', () => {
  it('all prices positive', () => {
    const st = mkState();
    for (const sys of [0, 1, 2, 3].map((i) => systemDetail(5, i)))
      for (let s = 0; s < sys.stations.length; s++)
        for (const g of GOODS) {
          const q = quote(st, marketSite(sys, s), g.id);
          expect(q.buy).toBeGreaterThan(0);
          expect(q.sell).toBeGreaterThan(0);
          expect(q.buy).toBeGreaterThanOrEqual(q.sell);
        }
  });

  it('producers sell cheap, consumers pay more', () => {
    const consumer: MarketSite = { ...site, economy: 'Industrial' };
    expect(basePrice(site, B.FERROX)).toBeLessThan(basePrice(consumer, B.FERROX));
  });

  it('selling lowers price and it recovers over time', () => {
    const st = mkState();
    st.inventory[B.FERROX] = 200;
    const before = quote(st, site, B.FERROX).sell;
    const r = sell(st, site, B.FERROX, 100);
    expect(r.ok).toBe(true);
    expect(st.inventory[B.FERROX]).toBe(100);
    const after = quote(st, site, B.FERROX).sell;
    expect(after).toBeLessThan(before);
    st.time += RECOVERY_SECONDS * 6;
    const recovered = quote(st, site, B.FERROX).sell;
    expect(recovered).toBeGreaterThan(after);
    expect(Math.abs(recovered - before)).toBeLessThanOrEqual(1);
  });

  it('buying raises price and respects cargo', () => {
    const st = mkState();
    const p0 = quote(st, site, TG.ALLOY).buy;
    const r = buy(st, site, TG.ALLOY, 1000, 30);
    expect(r.qty).toBeLessThanOrEqual(30);
    expect(cargoUsed(st.inventory)).toBe(r.qty);
    if (r.qty > 10) expect(quote(st, site, TG.ALLOY).buy).toBeGreaterThan(p0);
  });

  it('reputation affects price; hostile refuses trade', () => {
    const st = mkState();
    st.reputation[1] = 80;
    const good = quote(st, site, TG.MED_GEL);
    st.reputation[1] = -30;
    const bad = quote(st, site, TG.MED_GEL);
    expect(good.buy).toBeLessThan(bad.buy);
    expect(good.sell).toBeGreaterThan(bad.sell);
    st.reputation[1] = -60;
    const q = quote(st, site, TG.MED_GEL);
    expect(q.canBuy).toBe(false);
    expect(q.canSell).toBe(false);
    st.inventory[TG.MED_GEL] = 5;
    expect(sell(st, site, TG.MED_GEL, 5).ok).toBe(false);
    expect(buy(st, site, ITEM.FUEL_CELL, 1).ok).toBe(false);
  });

  it('warp cells everywhere, pricier outside rift research', () => {
    const st = mkState();
    const rift: MarketSite = { ...site, economy: 'Rift Research' };
    expect(quote(st, site, ITEM.WARP_CELL).buy).toBeGreaterThan(quote(st, rift, ITEM.WARP_CELL).buy);
    const r = buy(st, site, ITEM.WARP_CELL, 2);
    expect(r.qty).toBe(2);
    expect(st.warpCells).toBe(2);
  });
});

describe('asteroid ores', () => {
  it('every ore a belt can yield is a sellable good', () => {
    for (const id of BELT_ORES) expect(GOODS.some((g) => g.id === id)).toBe(true);
  });
});

describe('delivery job cargo', () => {
  it('cannot be sold while the job is active', () => {
    const st = mkState();
    const item = GOODS.find((g) => g.kind === 'trade')!.id;
    st.inventory[item] = 5;
    st.missions = [{ id: 'j', kind: 'deliver', system: 0, giver: 'x', rep: 3, title: 't', count: 3, item, targetStation: 1, reward: 100 }];
    const cr = st.credits;
    const r = sell(st, site, item, 1e6);
    expect(r.qty).toBe(2);
    expect(st.inventory[item]).toBe(3);
    expect(sell(st, site, item, 1).ok).toBe(false);
    st.missions = [];
    expect(sell(st, site, item, 1).ok).toBe(true);
    expect(st.credits).toBeGreaterThan(cr);
  });
});
