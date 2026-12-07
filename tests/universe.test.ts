import { describe, it, expect } from 'vitest';
import { galaxy, systemDetail, bodyPosition, stationPosition, GALAXY_SYSTEMS, nebulae, starReach, bodyReach, starPosition, beltCenter } from '../src/core/universe';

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

describe('galaxy feel: nebulae, multiple stars, rings, belts', () => {
  const all = () => Array.from({ length: GALAXY_SYSTEMS }, (_, id) => systemDetail(SEED, id));

  it('new fields are deterministic', () => {
    expect(nebulae(SEED)).toEqual(nebulae(SEED));
    expect(nebulae(SEED).length).toBeGreaterThan(5);
    const a = galaxy(SEED).map((s) => [s.stars, s.nebula, s.nebulaDepth]);
    expect(a).toEqual(galaxy(SEED).map((s) => [s.stars, s.nebula, s.nebulaDepth]));
    for (const id of [3, 42, 199]) {
      const s1 = systemDetail(SEED, id),
        s2 = systemDetail(SEED, id);
      expect(s1.starBodies).toEqual(s2.starBodies);
      expect(s1.asteroidBelts).toEqual(s2.asteroidBelts);
      expect(s1.bodies.map((b) => b.rings)).toEqual(s2.bodies.map((b) => b.rings));
      expect(s1.stations.map((s) => s.archetype)).toEqual(s2.stations.map((s) => s.archetype));
    }
  });

  it('some systems sit in nebulae, some are binary/trinary, some planets have rings, some systems have belts', () => {
    const sys = all();
    const inNeb = sys.filter((s) => s.nebula >= 0).length;
    const bin = sys.filter((s) => s.stars === 2).length;
    const tri = sys.filter((s) => s.stars === 3).length;
    const ringed = sys.flatMap((s) => s.bodies).filter((b) => b.rings).length;
    const belts = sys.filter((s) => s.asteroidBelts.length > 0).length;
    expect(inNeb).toBeGreaterThan(10);
    expect(inNeb).toBeLessThan(sys.length * 0.6);
    expect(bin).toBeGreaterThan(sys.length * 0.1);
    expect(tri).toBeGreaterThan(0);
    expect(tri).toBeLessThan(bin);
    expect(ringed).toBeGreaterThan(20);
    expect(belts).toBeGreaterThan(sys.length * 0.25);
    for (const s of sys) {
      expect(s.starBodies.length).toBe(s.stars);
      if (s.star === 'X') expect(s.stars).toBe(1);
    }
  });

  it('the star group stays well inside the first orbit, and stars do not overlap', () => {
    for (const s of all()) {
      const reach = starReach(s);
      const first = Math.min(...s.bodies.filter((b) => b.parent < 0).map((b) => b.orbitRadius - bodyReach(s, b.index)));
      expect(reach * 2).toBeLessThan(first);
      for (const st of s.stations) if (st.orbitBody < 0) expect(st.orbitRadius - 60).toBeGreaterThan(reach);
      if (s.starBodies.length > 1) {
        const p = s.starBodies.map((_, i) => starPosition(s, i, 123.4));
        for (let i = 0; i < p.length; i++)
          for (let j = i + 1; j < p.length; j++) {
            const d = Math.hypot(p[i][0] - p[j][0], p[i][2] - p[j][2]);
            expect(d).toBeGreaterThan(s.starBodies[i].radius + s.starBodies[j].radius);
          }
      }
    }
  });

  it('rings sit outside the planet and inside its keep-out', () => {
    for (const s of all())
      for (const b of s.bodies) {
        if (!b.rings) continue;
        expect(b.kind).toBe('planet');
        expect(b.rings.inner).toBeGreaterThan(b.radius * 1.1);
        expect(b.rings.outer).toBeGreaterThan(b.rings.inner);
        expect(bodyReach(s, b.index)).toBeGreaterThanOrEqual(b.rings.outer);
      }
  });

  it('asteroid belts avoid planet orbits (incl. moons, rings, stations) and the stars', () => {
    for (const s of all()) {
      for (const belt of s.asteroidBelts) {
        expect(belt.ores.every((w) => w >= 0)).toBe(true);
        if (belt.kind === 'ring') {
          const lo = belt.radius - belt.width / 2,
            hi = belt.radius + belt.width / 2;
          expect(lo).toBeGreaterThan(starReach(s) * 2);
          for (const p of s.bodies.filter((b) => b.parent < 0)) {
            const e = bodyReach(s, p.index);
            expect(hi < p.orbitRadius - e || lo > p.orbitRadius + e).toBe(true);
          }
          for (const st of s.stations) if (st.orbitBody < 0) expect(hi < st.orbitRadius - 60 || lo > st.orbitRadius + 60).toBe(true);
        } else {
          const host = s.bodies[belt.around];
          expect(host.parent).toBe(-1);
          const c = beltCenter(s, belt, 50);
          // the cluster's centre is 60 degrees from its planet: chord = orbit radius
          const hp = bodyPosition(s, host.index, 50);
          expect(Math.hypot(c[0] - hp[0], c[2] - hp[2]) - belt.radius).toBeGreaterThan(bodyReach(s, host.index));
          for (const p of s.bodies.filter((b) => b.parent < 0 && b !== host)) {
            const e = bodyReach(s, p.index);
            expect(Math.abs(p.orbitRadius - host.orbitRadius)).toBeGreaterThan(belt.radius + e);
          }
        }
      }
      // QUANTIUM only near anomalies / rift research
      const rift = s.anomaly !== 'none' || s.economy === 'Rift Research';
      if (!rift) for (const belt of s.asteroidBelts) expect(belt.ores[4]).toBe(0);
    }
  });

  it('station archetypes vary across the galaxy', () => {
    const counts: Record<string, number> = {};
    for (const s of all()) for (const st of s.stations) counts[st.archetype] = (counts[st.archetype] ?? 0) + 1;
    for (const a of ['wheel', 'spire', 'cluster', 'frame', 'rock']) expect(counts[a] ?? 0).toBeGreaterThan(10);
  });
});
