import { describe, it, expect } from 'vitest';
import { galaxy, systemDetail, bodyPosition, stationPosition, GALAXY_SYSTEMS } from '../src/core/universe';

const SEED = 1337;

describe('universe', () => {
  it('galaxy is deterministic', () => {
    const a = galaxy(SEED).map((s) => [s.name, s.pos, s.star, s.anomaly]);
    const b = galaxy(SEED + 0).map((s) => [s.name, s.pos, s.star, s.anomaly]);
    expect(a).toEqual(b);
    expect(a.length).toBe(GALAXY_SYSTEMS);
    expect(systemDetail(SEED, 42)).toEqual(systemDetail(SEED, 42));
  });

  it('every system has 2-8 landable bodies and at least one station', () => {
    for (let id = 0; id < GALAXY_SYSTEMS; id++) {
      const sys = systemDetail(SEED, id);
      expect(sys.bodies.length).toBeGreaterThanOrEqual(2);
      expect(sys.bodies.length).toBeLessThanOrEqual(8);
      expect(sys.stations.length).toBeGreaterThanOrEqual(1);
      for (const b of sys.bodies) {
        if (b.kind === 'moon') {
          expect(b.parent).toBeGreaterThanOrEqual(0);
          expect(sys.bodies[b.parent].kind).toBe('planet');
          expect(sys.bodies[b.parent].parent).toBe(-1);
        } else expect(b.parent).toBe(-1);
        expect(b.radius).toBeGreaterThan(0);
      }
      for (const s of sys.stations) expect(s.orbitBody).toBeLessThan(sys.bodies.length);
    }
  });

  it('anomaly frequencies are sane', () => {
    const n = { none: 0, blackhole: 0, ringworld: 0, glitch: 0 };
    for (const s of galaxy(SEED)) n[s.anomaly]++;
    expect(n.none / GALAXY_SYSTEMS).toBeGreaterThan(0.8);
    for (const k of ['blackhole', 'ringworld', 'glitch'] as const) {
      expect(n[k]).toBeGreaterThan(0);
      expect(n[k] / GALAXY_SYSTEMS).toBeLessThan(0.08);
    }
    for (const s of galaxy(SEED)) if (s.anomaly === 'blackhole') expect(s.star).toBe('X');
  });

  it('special bodies match anomalies', () => {
    for (const s of galaxy(SEED)) {
      if (s.anomaly === 'ringworld') expect(systemDetail(SEED, s.id).bodies.some((b) => b.kind === 'ringworld')).toBe(true);
      if (s.anomaly === 'glitch') expect(systemDetail(SEED, s.id).bodies.some((b) => b.glitch)).toBe(true);
    }
  });

  it('bodyPosition and stationPosition are deterministic', () => {
    const sys = systemDetail(SEED, 7);
    for (let i = 0; i < sys.bodies.length; i++) {
      expect(bodyPosition(sys, i, 123.5)).toEqual(bodyPosition(systemDetail(SEED, 7), i, 123.5));
      const p = bodyPosition(sys, i, 0);
      expect(Number.isFinite(p[0]) && Number.isFinite(p[2])).toBe(true);
    }
    expect(stationPosition(sys, 0, 50)).toEqual(stationPosition(sys, 0, 50));
  });
});
