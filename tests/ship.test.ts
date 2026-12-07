import { describe, expect, it } from 'vitest';
import {
  PARTS, PREMADES, addBlock, blockAt, blueprintValue, defaultShip, removeBlock, shipStats, validate, warpCurve,
} from '../src/ship/blueprint';
import type { ShipBlueprint } from '../src/ship/types';

const withBlocks = (bp: ShipBlueprint, extra: ShipBlueprint['blocks']) => extra.reduce((acc, b) => addBlock(acc, b), bp);

describe('ship blueprint', () => {
  it('default ship is valid with sane stats', () => {
    const bp = defaultShip();
    const s = shipStats(bp);
    expect(s.valid).toBe(true);
    expect(s.problems).toEqual([]);
    expect(bp.blocks.length).toBeGreaterThanOrEqual(25);
    expect(bp.blocks.length).toBeLessThanOrEqual(40);
    expect(s.topSpeed).toBeGreaterThan(0);
    expect(s.boostSpeed).toBeGreaterThan(s.topSpeed);
    expect(s.pulseSpeed).toBeGreaterThan(0);
    expect(s.warpRange).toBeGreaterThanOrEqual(10);
    expect(s.warpRange).toBeLessThanOrEqual(14);
    expect(s.cargo).toBeGreaterThan(0);
    expect(s.fuelCap).toBeGreaterThan(0);
    expect(s.value).toBe(blueprintValue(bp));
  });

  it('removing the cockpit makes it invalid', () => {
    const bp = defaultShip();
    const c = bp.blocks.find((b) => b.part === 'cockpit')!;
    const s = shipStats(removeBlock(bp, c.x, c.y, c.z));
    expect(s.valid).toBe(false);
    expect(s.problems.join()).toMatch(/cockpit/i);
  });

  it('needs a rear thruster', () => {
    let bp = defaultShip();
    for (const b of bp.blocks.filter((b) => b.part === 'thruster')) bp = addBlock(bp, { ...b, dir: 2 });
    expect(validate(bp).join()).toMatch(/thruster/i);
  });

  it('a disconnected block makes it invalid', () => {
    const bp = addBlock(defaultShip(), { x: 0, y: 6, z: 0, part: 'hull' });
    expect(shipStats(bp).valid).toBe(false);
    expect(validate(bp).join()).toMatch(/not attached/);
  });

  it('duplicates and oversize frames are invalid', () => {
    const bp = defaultShip();
    const dup = { name: bp.name, blocks: [...bp.blocks, { ...bp.blocks[0] }] };
    expect(validate(dup).join()).toMatch(/share/);
    let long = bp;
    for (let z = 5; z < 25; z++) long = addBlock(long, { x: 0, y: 0, z, part: 'hull' });
    expect(validate(long).join()).toMatch(/Too big/);
  });

  it('adding thrusters raises accel, adding mass lowers it', () => {
    const base = defaultShip();
    const s0 = shipStats(base);
    const more = withBlocks(base, [
      { x: 2, y: 1, z: -2, part: 'reactor' },
      { x: 1, y: 1, z: -2, part: 'hull' },
      { x: 1, y: 1, z: -3, part: 'thruster', dir: 5 },
      { x: -1, y: 1, z: -3, part: 'thruster', dir: 5 },
      { x: -1, y: 1, z: -2, part: 'hull' },
    ]);
    const s1 = shipStats(more);
    expect(s1.valid).toBe(true);
    expect(s1.accel).toBeGreaterThan(s0.accel);

    const heavy = withBlocks(base, [1, 2, 3, 4, 5].map((i) => ({ x: 0, y: 1 + i, z: 0, part: 'armor' as const })));
    expect(shipStats(heavy).valid).toBe(true);
    expect(shipStats(heavy).accel).toBeLessThan(s0.accel);
    expect(shipStats(heavy).turnRate).toBeLessThan(s0.turnRate);
  });

  it('flags a power deficit and scales systems down', () => {
    const base = defaultShip();
    const hungry = withBlocks(base, [1, 2, 3, 4].map((i) => ({ x: 0, y: 1 + i, z: 1, part: 'shield' as const })));
    const s = shipStats(hungry);
    expect(s.powerUse).toBeGreaterThan(s.power);
    expect(s.powerFactor).toBeLessThan(1);
    expect(s.problems.some((p) => /power/i.test(p))).toBe(true);
    expect(s.valid).toBe(true); // a warning, not a grounding
    expect(s.warpRange).toBeLessThan(shipStats(base).warpRange);
  });

  it('warp has diminishing returns', () => {
    const steps = [1, 2, 3, 4, 5].map((n) => warpCurve(n) - warpCurve(n - 1));
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1]);
    // through real ships too (add reactors so power is not the limit)
    let bp = defaultShip();
    const ranges = [shipStats(bp).warpRange];
    for (let i = 1; i <= 3; i++) {
      bp = withBlocks(bp, [
        { x: 0, y: 1 + i, z: -1, part: 'warp' },
        { x: 0, y: 1 + i, z: 0, part: 'reactor' },
      ]);
      ranges.push(shipStats(bp).warpRange);
    }
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]).toBeGreaterThan(ranges[i - 1]);
    expect(ranges[3] - ranges[2]).toBeLessThan(ranges[1] - ranges[0]);
  });

  it('warp needs a fuel tank', () => {
    const bp = defaultShip();
    const f = bp.blocks.find((b) => b.part === 'fuel')!;
    const noFuel = addBlock(bp, { x: f.x, y: f.y, z: f.z, part: 'hull' });
    expect(shipStats(noFuel).warpRange).toBe(0);
  });

  it('stats are deterministic and JSON round-trip safe', () => {
    const bp = defaultShip();
    const copy = JSON.parse(JSON.stringify(bp));
    expect(copy).toEqual(bp);
    expect(shipStats(copy)).toEqual(shipStats(bp));
    expect(JSON.parse(JSON.stringify(shipStats(bp)))).toEqual(shipStats(bp));
    expect(defaultShip()).toEqual(defaultShip());
  });

  it('edit helpers do not mutate their input', () => {
    const bp = defaultShip();
    const n = bp.blocks.length;
    const added = addBlock(bp, { x: 0, y: 2, z: 0, part: 'light' });
    expect(bp.blocks.length).toBe(n);
    expect(blockAt(added, 0, 2, 0)?.part).toBe('light');
    expect(removeBlock(added, 0, 2, 0).blocks.length).toBe(n);
  });

  it('premades are valid and distinct', () => {
    const stats = PREMADES.map((p) => shipStats(p.make()));
    for (const s of stats) {
      expect(s.problems).toEqual([]);
      expect(s.valid).toBe(true);
    }
    const [hauler, interceptor, explorer] = stats;
    const starter = shipStats(defaultShip());
    expect(hauler.cargo).toBeGreaterThan(starter.cargo * 4);
    expect(interceptor.firepower).toBeGreaterThan(0);
    expect(interceptor.accel).toBeGreaterThan(starter.accel);
    expect(explorer.warpRange).toBeGreaterThan(starter.warpRange * 1.5);
  });

  it('every part has a complete definition', () => {
    for (const [id, p] of Object.entries(PARTS)) {
      expect(p.id).toBe(id);
      expect(p.cost).toBeGreaterThan(0);
      expect(p.mass).toBeGreaterThan(0);
      expect(p.colors).toHaveLength(2);
      if (p.directional) expect(p.defaultDir).toBeDefined();
    }
  });
});
