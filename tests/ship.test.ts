import { describe, expect, it } from 'vitest';
import {
  PAINTS, PARTS, PART_ORDER, PREMADES, addBlock, blockAt, blueprintValue, defaultShip, migrateBlueprint, removeBlock, shipStats,
  validate, warpCurve,
} from '../src/ship/blueprint';
import { CORNERS, SHAPES, WEDGES, hasFullFace, mirrorRot, rotCount, shapeFaces, shapePoints } from '../src/ship/shapes';
import { DEFAULT_SYMMETRY, mirrorBlock, symmetricBlocks, symmetricCells } from '../src/ship/symmetry';
import {
  type KV, decodeDesign, deleteDesign, encodeDesign, loadLibrary, putDesign, renameDesign, saveLibrary, swapCost,
} from '../src/ship/library';
import type { ShipBlock, ShipBlueprint, ShipPartId } from '../src/ship/types';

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

// ---------------------------------------------------------------- sandbox expansion

const at = (bp: ShipBlueprint, x: number, y: number, z: number) => blockAt(bp, x, y, z);
/** default ship plus blocks stacked on a spare reactor column so power is never the limit */
function plus(parts: { part: ShipPartId; dir?: number }[]): ShipBlueprint {
  let bp = withBlocks(defaultShip(), [
    { x: 0, y: 2, z: 0, part: 'reactor' }, { x: 0, y: 3, z: 0, part: 'reactor' },
  ]);
  parts.forEach((p, i) => (bp = addBlock(bp, { x: 0, y: 2, z: 1 + i, part: p.part, dir: p.dir })));
  return bp;
}
const base = () => plus([]);

describe('symmetry', () => {
  it('X mirror places the mirrored cell and flips side-facing parts', () => {
    const t: ShipBlock = { x: 3, y: 1, z: -2, part: 'thruster', dir: 0 };
    const out = symmetricBlocks(t, DEFAULT_SYMMETRY);
    expect(out).toHaveLength(2);
    expect(out[0]).toEqual(t);
    expect(out[1]).toMatchObject({ x: -3, y: 1, z: -2, dir: 1 });
    // rear-facing thrusters stay rear-facing
    expect(symmetricBlocks({ ...t, dir: 5 }, DEFAULT_SYMMETRY)[1].dir).toBe(5);
  });

  it('centre-line blocks are placed once with their own facing', () => {
    const out = symmetricBlocks({ x: 0, y: 0, z: 0, part: 'thruster', dir: 0 }, DEFAULT_SYMMETRY);
    expect(out).toHaveLength(1);
    expect(out[0].dir).toBe(0);
  });

  it('X + Z + Y mirrors make up to 8 copies with mirrored facings', () => {
    const sym = { x: true, y: true, z: true, px2: 0, py2: 2, pz2: -1 }; // y plane at 1, z plane between -1 and 0
    const out = symmetricBlocks({ x: 2, y: 0, z: 1, part: 'laser', dir: 4 }, sym);
    expect(out).toHaveLength(8);
    const cells = out.map((b) => `${b.x},${b.y},${b.z}`).sort();
    expect(cells).toEqual(['-2,0,-2', '-2,0,1', '-2,2,-2', '-2,2,1', '2,0,-2', '2,0,1', '2,2,-2', '2,2,1'].sort());
    for (const b of out) expect(b.dir).toBe(b.z === 1 ? 4 : 5);
    expect(symmetricCells([2, 0, 1], sym)).toHaveLength(8);
  });

  it('mirrors wedge and corner orientations', () => {
    // a right-side wedge cut on the top-right edge mirrors to top-left
    const w = mirrorBlock({ x: 1, y: 0, z: 0, part: 'hull', shape: 'wedge', rot: 2 }, 0, 0);
    expect(WEDGES[w.rot!]).toEqual([2, 1]);
    // top-front wedge is symmetric in X, flips to top-back in Z and bottom-front in Y
    expect(mirrorRot('wedge', 0, 0)).toBe(0);
    expect(WEDGES[mirrorRot('wedge', 0, 2)]).toEqual([2, 5]);
    expect(WEDGES[mirrorRot('wedge', 0, 1)]).toEqual([3, 4]);
    // corners flip the matching sign
    expect(CORNERS[mirrorRot('corner', 0, 0)]).toEqual([-1, 1, 1]);
    // slabs hugging the right face hug the left face
    expect(mirrorRot('slab', 0, 0)).toBe(1);
    // mirroring twice is the identity for every orientation
    for (const shape of SHAPES)
      for (let r = 0; r < rotCount(shape); r++)
        for (const ax of [0, 1, 2] as const) expect(mirrorRot(shape, mirrorRot(shape, r, ax), ax)).toBe(r);
  });

  it('mirrored geometry really is mirrored', () => {
    for (let r = 0; r < WEDGES.length; r++) {
      const m = mirrorRot('wedge', r, 0);
      const a = shapePoints('wedge', r).map(([x, y, z]) => `${-x},${y},${z}`).sort();
      const b = shapePoints('wedge', m).map((p) => p.join(',')).sort();
      expect(b).toEqual(a);
    }
  });
});

describe('shapes', () => {
  it('produce closed convex solids with the right face counts', () => {
    expect(shapeFaces('cube', 0)).toHaveLength(6);
    for (let r = 0; r < 12; r++) expect(shapeFaces('wedge', r)).toHaveLength(5);
    for (let r = 0; r < 8; r++) expect(shapeFaces('corner', r)).toHaveLength(5);
    for (let r = 0; r < 6; r++) expect(shapeFaces('slab', r)).toHaveLength(6);
  });

  it('know which sides are full squares (for face culling)', () => {
    // top-front wedge: bottom and back are full, top and front are not
    expect(hasFullFace({ shape: 'wedge', rot: 0 }, 3)).toBe(true);
    expect(hasFullFace({ shape: 'wedge', rot: 0 }, 5)).toBe(true);
    expect(hasFullFace({ shape: 'wedge', rot: 0 }, 2)).toBe(false);
    expect(hasFullFace({ shape: 'wedge', rot: 0 }, 4)).toBe(false);
    expect(hasFullFace({ shape: 'slab', rot: 3 }, 3)).toBe(true);
    expect(hasFullFace({ shape: 'slab', rot: 3 }, 2)).toBe(false);
    expect(hasFullFace({}, 2)).toBe(true);
  });

  it('are validated: only shapeable parts, orientation in range', () => {
    const bp = defaultShip();
    const ok = addBlock(bp, { x: 0, y: 2, z: 3, part: 'hull', shape: 'wedge', rot: 0 });
    expect(validate(ok)).toEqual([]);
    const bad = { name: 'x', blocks: [...bp.blocks, { x: 0, y: 2, z: 3, part: 'reactor' as const, shape: 'wedge' as const, rot: 0 }] };
    expect(validate(bad).join()).toMatch(/cannot be cut/);
    const badRot = { name: 'x', blocks: [...bp.blocks, { x: 0, y: 2, z: 3, part: 'hull' as const, shape: 'corner' as const, rot: 9 }] };
    expect(validate(badRot).join()).toMatch(/orientation/);
    const unknown = { name: 'x', blocks: [...bp.blocks, { x: 0, y: 2, z: 3, part: 'hull' as const, shape: 'blob' as never }] };
    expect(validate(unknown).join()).toMatch(/Unknown shape/);
    // addBlock strips shapes from parts that cannot take them
    expect(addBlock(bp, { x: 0, y: 2, z: 3, part: 'reactor', shape: 'wedge', rot: 1 }).blocks.at(-1)!.shape).toBeUndefined();
  });

  it('shaped hull is lighter and softer than a cube', () => {
    const cube = shipStats(addBlock(defaultShip(), { x: 0, y: 2, z: 2, part: 'armor' }));
    const wedge = shipStats(addBlock(defaultShip(), { x: 0, y: 2, z: 2, part: 'armor', shape: 'wedge', rot: 0 }));
    const slab = shipStats(addBlock(defaultShip(), { x: 0, y: 2, z: 2, part: 'armor', shape: 'slab', rot: 3 }));
    expect(wedge.mass).toBeLessThan(cube.mass);
    expect(slab.mass).toBeLessThan(wedge.mass);
    expect(wedge.hullHp).toBeLessThan(cube.hullHp);
    expect(wedge.value).toBe(cube.value);
  });
});

describe('new parts', () => {
  it('every part is listed once in PART_ORDER and has a category', () => {
    expect(new Set(PART_ORDER).size).toBe(PART_ORDER.length);
    expect([...PART_ORDER].sort()).toEqual(Object.keys(PARTS).sort());
    for (const p of Object.values(PARTS)) expect(p.category).toBeTruthy();
    expect(PAINTS).toHaveLength(16);
  });

  it('every ship mines at 1x; mining lasers raise it with falling returns', () => {
    const s0 = shipStats(defaultShip());
    expect(s0.miningPower).toBe(1);
    const m1 = shipStats(plus([{ part: 'miner' }])).miningPower!;
    const m2 = shipStats(plus([{ part: 'miner' }, { part: 'miner' }])).miningPower!;
    const m3 = shipStats(plus([{ part: 'miner' }, { part: 'miner' }, { part: 'miner' }])).miningPower!;
    expect(m1).toBeGreaterThan(1);
    expect(m2 - m1).toBeLessThan(m1 - 1);
    expect(m3 - m2).toBeLessThan(m2 - m1);
    // a backwards-facing laser counts half
    expect(shipStats(plus([{ part: 'miner', dir: 5 }])).miningPower!).toBeLessThan(m1);
  });

  it('heat sinks extend the afterburner, gyroscopes turn faster', () => {
    const s0 = shipStats(base());
    const heat = shipStats(plus([{ part: 'radiator' }, { part: 'radiator' }]));
    expect(heat.boostTime).toBeGreaterThan(s0.boostTime + 5);
    expect(heat.heatSinks).toBe(2);
    const gyro = shipStats(plus([{ part: 'gyro' }]));
    expect(gyro.turnRate).toBeGreaterThan(s0.turnRate);
    expect(gyro.atmoTurnRate).toBeGreaterThan(s0.atmoTurnRate);
    const g2 = shipStats(plus([{ part: 'gyro' }, { part: 'gyro' }, { part: 'gyro' }]));
    expect(g2.turnRate - gyro.turnRate).toBeLessThan((gyro.turnRate - s0.turnRate) * 2);
  });

  it('afterburners raise boost speed and push forward', () => {
    const s0 = shipStats(base());
    const ab = shipStats(plus([{ part: 'afterburner', dir: 5 }]));
    expect(ab.thrust).toBeGreaterThan(s0.thrust);
    expect(ab.boostSpeed / ab.topSpeed).toBeGreaterThan(s0.boostSpeed / s0.topSpeed);
    // an afterburner alone counts as a rear thruster
    const lone: ShipBlueprint = { name: 'x', blocks: [{ x: 0, y: 0, z: 0, part: 'cockpit' }, { x: 0, y: 0, z: -1, part: 'afterburner', dir: 5 }] };
    expect(validate(lone)).toEqual([]);
  });

  it('fuel scoop, landing gear, cargo pods and headlights feed their stats', () => {
    const s0 = shipStats(base());
    expect(s0.fuelScoop).toBe(0);
    expect(shipStats(plus([{ part: 'scoop' }])).fuelScoop!).toBeGreaterThan(0);
    const gear = shipStats(plus([{ part: 'gear' }, { part: 'gear' }]));
    expect(gear.landingGear).toBe(2);
    expect(gear.softLanding).toBe(true);
    expect(shipStats(plus([{ part: 'gear' }])).softLanding).toBe(false);
    expect(shipStats(plus([{ part: 'podS' }])).cargo).toBe(s0.cargo + 4);
    expect(shipStats(plus([{ part: 'podL' }])).cargo).toBe(s0.cargo + 14);
    expect(shipStats(plus([{ part: 'headlight' }])).headlights).toBe(1);
    expect(shipStats(plus([{ part: 'antenna' }])).scanRange).toBeGreaterThan(s0.scanRange);
    // decor still costs and weighs something
    expect(shipStats(plus([{ part: 'greeble' }])).mass).toBeGreaterThan(s0.mass);
  });

  it('racer premade shows off shapes, livery and new parts', () => {
    const racer = PREMADES.find((p) => p.id === 'racer')!.make();
    expect(validate(racer)).toEqual([]);
    expect(racer.blocks.some((b) => b.shape === 'wedge')).toBe(true);
    expect(new Set(racer.blocks.filter((b) => b.color !== undefined).map((b) => b.color)).size).toBeGreaterThanOrEqual(3);
    const left = racer.blocks.filter((b) => b.x < 0).length, right = racer.blocks.filter((b) => b.x > 0).length;
    expect(left).toBe(right);
  });
});

describe('migration, paint and design codes', () => {
  it('old-format blueprints load unchanged and still fly', () => {
    // a save written before shapes existed: no shape/rot, colours on unpaintable parts, string coords
    const old = {
      name: 'Bramble',
      blocks: [
        ...defaultShip().blocks,
        { x: '0', y: 2, z: 0, part: 'light', color: 3 },
        { x: 0, y: 1, z: 4, part: 'laser' }, // directional part without dir
        { x: 1, y: 1, z: 2, part: 'hull', color: 21 }, // palette index from a bigger palette
        { x: 9, y: 9, z: 9, part: 'teleporter' }, // gone
      ],
    };
    const bp = migrateBlueprint(old);
    expect(bp.name).toBe('Bramble');
    expect(at(bp, 0, 2, 0)).toEqual({ x: 0, y: 2, z: 0, part: 'light' });
    expect(at(bp, 0, 1, 4)!.dir).toBe(4);
    expect(at(bp, 1, 1, 2)!.color).toBe(21 % PAINTS.length);
    expect(at(bp, 9, 9, 9)).toBeUndefined();
    expect(shipStats(bp).valid).toBe(true);
    // the plain default ship survives migration exactly
    expect(migrateBlueprint(JSON.parse(JSON.stringify(defaultShip())))).toEqual(defaultShip());
    // junk input gives an empty, named blueprint instead of throwing
    expect(migrateBlueprint(null)).toEqual({ name: 'Unnamed', blocks: [] });
    expect(migrateBlueprint({ blocks: 'nope' }).blocks).toEqual([]);
  });

  it('per-block paint and shapes persist through JSON', () => {
    let bp = defaultShip();
    bp = addBlock(bp, { x: 1, y: 1, z: 1, part: 'hull', color: 11, shape: 'wedge', rot: 2 });
    bp = addBlock(bp, { x: -1, y: 1, z: 1, part: 'hull', color: 12, shape: 'wedge', rot: 3 });
    bp = addBlock(bp, { x: 0, y: 2, z: 1, part: 'strip', color: 10 });
    const back = migrateBlueprint(JSON.parse(JSON.stringify(bp)));
    expect(back).toEqual(bp);
    expect(at(back, 1, 1, 1)).toMatchObject({ color: 11, shape: 'wedge', rot: 2 });
    expect(at(back, 0, 2, 1)!.color).toBe(10);
  });

  it('design codes round-trip', () => {
    for (const bp of [defaultShip(), ...PREMADES.map((p) => p.make())]) {
      const code = encodeDesign(bp);
      expect(code.startsWith('QRN1:')).toBe(true);
      expect(decodeDesign(code)).toEqual(migrateBlueprint(bp));
      expect(decodeDesign('  ' + code.slice(0, 20) + '\n' + code.slice(20) + ' ')).toEqual(migrateBlueprint(bp));
    }
    const named = { ...defaultShip(), name: 'Zoë ★' };
    expect(decodeDesign(encodeDesign(named))!.name).toBe('Zoë ★');
    expect(decodeDesign('hello')).toBeNull();
    expect(decodeDesign('QRN1:!!!')).toBeNull();
    expect(decodeDesign(JSON.stringify(defaultShip()))).toEqual(defaultShip());
  });

  it('library saves, renames and deletes in storage', () => {
    const mem = new Map<string, string>();
    const kv: KV = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) };
    let lib = loadLibrary(kv);
    expect(lib).toEqual([]);
    lib = putDesign(lib, 'Alpha', defaultShip(), 1);
    lib = putDesign(lib, 'Beta', PREMADES[0].make(), 2);
    lib = putDesign(lib, 'Alpha', PREMADES[1].make(), 3); // overwrite
    expect(lib.map((d) => d.name)).toEqual(['Alpha', 'Beta']);
    expect(saveLibrary(lib, kv)).toBe(true);
    lib = loadLibrary(kv);
    expect(lib[0].bp.blocks.length).toBe(PREMADES[1].make().blocks.length);
    lib = renameDesign(lib, 'Beta', 'Gamma');
    expect(lib.map((d) => d.name)).toEqual(['Alpha', 'Gamma']);
    expect(lib[1].bp.name).toBe('Gamma');
    lib = deleteDesign(lib, 'Alpha');
    expect(lib.map((d) => d.name)).toEqual(['Gamma']);
    // broken storage is survivable
    const broken: KV = { getItem: () => '{not json', setItem: () => { throw new Error('quota'); } };
    expect(loadLibrary(broken)).toEqual([]);
    expect(saveLibrary(lib, broken)).toBe(false);
  });

  it('swapping designs charges new parts and refunds 70% of dropped ones', () => {
    const a = defaultShip();
    expect(swapCost(a, a).net).toBe(0);
    const b = addBlock(a, { x: 0, y: 2, z: 0, part: 'reactor' });
    expect(swapCost(a, b)).toEqual({ buy: 400, refund: 0, net: 400 });
    expect(swapCost(b, a)).toEqual({ buy: 0, refund: 280, net: -280 });
    // moving or repainting parts is free
    const moved = { name: a.name, blocks: a.blocks.map((k) => (k.part === 'hull' ? { ...k, color: 5 } : k)) };
    expect(swapCost(a, moved).net).toBe(0);
    const hauler = PREMADES[0].make();
    const c = swapCost(a, hauler);
    expect(c.net).toBe(c.buy - c.refund);
    expect(c.net).toBeLessThan(blueprintValue(hauler));
  });
});
