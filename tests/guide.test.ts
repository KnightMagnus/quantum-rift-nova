import { describe, it, expect } from 'vitest';
import { GUIDE, GUIDE_REWARD, nextStep, collectGuide, setFlag } from '../src/core/guide';
import type { GameState } from '../src/core/state';

const fresh = (): GameState =>
  ({ credits: 0, inventory: {}, discoveries: {}, stats: { mined: 0, placed: 0, jumps: 0, scans: 0, kills: 0 }, reputation: [0, 0, 0, 0] }) as unknown as GameState;

describe('first-steps guide', () => {
  it('starts at the first step and pays each step once', () => {
    const st = fresh();
    expect(nextStep(st)?.id).toBe(GUIDE[0].id);
    st.stats.mined = 12;
    setFlag(st, 'boarded');
    const paid = collectGuide(st).map((g) => g.id);
    expect(paid).toEqual(['mine', 'board']);
    expect(st.credits).toBe(GUIDE_REWARD * 2);
    expect(collectGuide(st)).toEqual([]);
  });
  it('is complete when every step is done', () => {
    const st = fresh();
    st.discoveries['x'] = { kind: 'species', name: 'x', at: 0, value: 1 };
    st.stats.mined = 10;
    st.stats.jumps = 1;
    st.stats.jobs = 1;
    for (const f of ['pulse', 'recharge', 'base', 'boarded', 'orbit', 'docked']) setFlag(st, f);
    expect(nextStep(st)).toBeNull();
  });
});

import { autoFuelCell, ITEM } from '../src/core/state';
describe('fuel cells', () => {
  it('load only when the tank is low and a cell is carried', () => {
    const st = { shipFuel: 50, inventory: { [ITEM.FUEL_CELL]: 1 } } as unknown as GameState;
    expect(autoFuelCell(st, 100)).toBe(false);
    st.shipFuel = 10;
    expect(autoFuelCell(st, 100)).toBe(true);
    expect(st.shipFuel).toBe(50);
    expect(st.inventory[ITEM.FUEL_CELL]).toBeUndefined();
    st.shipFuel = 5;
    expect(autoFuelCell(st, 100)).toBe(false);
  });
});

import { MILESTONES, collectMilestones, tierReward } from '../src/core/guide';
describe('milestones', () => {
  it('pay each tier once, including several tiers at once', () => {
    const st = fresh();
    (st as unknown as { visitedSystems: number[] }).visitedSystems = [0];
    st.stats.mined = 1500;
    const got = collectMilestones(st).map(([m, t]) => `${m.id}:${t}`);
    expect(got).toEqual(['miner:0', 'miner:1']);
    expect(st.credits).toBe(tierReward(0) + tierReward(1));
    expect(collectMilestones(st)).toEqual([]);
    expect(MILESTONES.every((m) => m.tiers.length === 3)).toBe(true);
  });
});

describe('scavenger milestone', () => {
  it('counts a derelict once, not each of its caches', async () => {
    const { MILESTONES } = await import('../src/core/guide');
    const m = MILESTONES.find((x) => x.id === 'salvage')!;
    const st = fresh();
    st.sites = { 'wreck:1:0': 'salvaged', 'derelict:9:0': 'salvaged', 'derelict:9:1': 'salvaged', 'derelict:9:2': 'salvaged' };
    expect(m.value(st)).toBe(1);
    st.stats.derelicts = 1;
    expect(m.value(st)).toBe(2);
  });
});
