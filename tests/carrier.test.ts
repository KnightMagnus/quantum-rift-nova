import { describe, it, expect } from 'vitest';
import { systemDetail, withCarrier, stationPosition } from '../src/core/universe';
import { stationParams } from '../src/station/stationGen';

describe('capital ship', () => {
  const sys = systemDetail(4242, 5);
  it('is appended as the last station at its own fixed position', () => {
    const c = { name: 'Test Reach', seed: 9, pos: [100, 60, -200] as [number, number, number], yaw: 0 };
    const s2 = withCarrier(sys, c);
    expect(s2.stations.length).toBe(sys.stations.length + 1);
    const last = s2.stations[s2.stations.length - 1];
    expect(last.archetype).toBe('carrier');
    expect(last.index).toBe(sys.stations.length);
    expect(stationPosition(s2, last.index, 1234)).toEqual([100, 60, -200]);
    c.pos[0] = 500; // moves are live
    expect(stationPosition(s2, last.index, 0)[0]).toBe(500);
    expect(withCarrier(sys, null)).toBe(sys);
  });
  it('gets a walkable interior', () => {
    const c = { name: 'Test Reach', seed: 9, pos: [0, 0, 0] as [number, number, number], yaw: 0 };
    const s2 = withCarrier(sys, c);
    const p = stationParams(s2.stations[s2.stations.length - 1], s2);
    expect(p.grid).toBe(4);
    expect(p.archetype).toBe('carrier');
  });
});
