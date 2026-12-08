import { describe, it, expect } from 'vitest';
import { galaxy, systemDetail } from '../src/core/universe';
import { offersFor, startMission, missionProgress, canTurnIn } from '../src/economy/missions';
import type { GameState } from '../src/core/state';

const fakeState = (): GameState =>
  ({ inventory: {}, discoveries: {}, stats: { mined: 0, placed: 0, jumps: 0, scans: 0, kills: 0 }, sites: {}, reputation: [0, 0, 0, 0] }) as unknown as GameState;

describe('cantina jobs', () => {
  const seed = 1234;
  const systems = galaxy(seed).slice(0, 12).map((s) => systemDetail(seed, s.id));
  it('posts up to three distinct jobs, stable within a time slot', () => {
    for (const sys of systems)
      for (const st of sys.stations) {
        const a = offersFor(sys, st.index, 100);
        expect(a.length).toBeGreaterThan(0);
        expect(a.length).toBeLessThanOrEqual(3);
        expect(new Set(a.map((m) => m.kind)).size).toBe(a.length);
        expect(JSON.stringify(offersFor(sys, st.index, 500))).toBe(JSON.stringify(a));
        for (const m of a) expect(m.reward).toBeGreaterThan(0);
      }
  });
  it('board changes between slots', () => {
    const sys = systems[0];
    const ids = new Set<string>();
    for (let t = 0; t < 6000; t += 600) for (const m of offersFor(sys, 0, t)) ids.add(m.id);
    expect(ids.size).toBeGreaterThan(3);
  });
  it('tracks progress from the moment of accepting', () => {
    const sys = systems.find((s) => s.stations.length > 0)!;
    const st = fakeState();
    st.discoveries['species:a'] = { kind: 'species', name: 'a', at: 0, value: 1 };
    const survey = startMission({ id: 'x', kind: 'survey', system: sys.id, giver: 'g', title: 't', count: 2, reward: 10, rep: 1 }, st);
    expect(missionProgress(survey, st)).toEqual({ have: 0, done: false });
    st.discoveries['species:b'] = { kind: 'species', name: 'b', at: 1, value: 1 };
    st.discoveries['species:c'] = { kind: 'species', name: 'c', at: 2, value: 1 };
    expect(missionProgress(survey, st).done).toBe(true);

    st.sites = { 'wreck:77:0': 'salvaged' };
    const wreck = startMission({ id: 'w', kind: 'wreck', system: sys.id, giver: 'g', title: 't', count: 1, targetSeed: 77, reward: 10, rep: 1 }, st);
    expect(missionProgress(wreck, st).done).toBe(false);
    st.sites['wreck:77:1'] = 'claimed';
    expect(missionProgress(wreck, st).done).toBe(true);

    const bounty = startMission({ id: 'b', kind: 'bounty', system: sys.id, giver: 'g', title: 't', count: 2, reward: 10, rep: 1 }, st);
    st.stats.pirates = 1;
    expect(missionProgress(bounty, st).have).toBe(1);
  });
  it('deliveries hand in only at the target station', () => {
    const m = { id: 'd', kind: 'deliver' as const, system: 3, giver: 'g', title: 't', count: 2, item: 300, targetStation: 1, reward: 10, rep: 1 };
    expect(canTurnIn(m, 3, 1)).toBe(true);
    expect(canTurnIn(m, 3, 0)).toBe(false);
    expect(canTurnIn(m, 4, 1)).toBe(false);
  });
});
