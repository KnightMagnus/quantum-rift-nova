import type { ShipBlock, ShipBlueprint, ShipPartId, ShipShape, ShipStats } from './types';
import { SHAPE_FACTOR, defaultRot, isShape, mirrorDir, mirrorRot, rotCount } from './shapes';

// Ship parts, stats and validation. Pure data + maths, no THREE, so it runs in tests and workers.
// The ship is what you build: every functional block feeds one or more stats below.

export type PartCategory = 'frame' | 'flight' | 'drives' | 'systems' | 'cargo' | 'decor';
export const CATEGORIES: { id: PartCategory; name: string }[] = [
  { id: 'frame', name: 'FRAME' },
  { id: 'flight', name: 'FLIGHT' },
  { id: 'drives', name: 'POWER + DRIVES' },
  { id: 'systems', name: 'SYSTEMS' },
  { id: 'cargo', name: 'CARGO' },
  { id: 'decor', name: 'DECOR + LIGHTS' },
];

export interface PartDef {
  id: ShipPartId;
  name: string;
  description: string;
  category: PartCategory;
  cost: number; // credits
  mass: number; // tonnes
  thrust?: number; // per thruster, along its exhaust axis
  power?: number; // reactor output
  powerUse?: number;
  cargo?: number;
  fuel?: number;
  warp?: number; // warp coil count contribution (1 per coil)
  pulse?: number; // pulse drive ring count contribution
  shield?: number;
  hp?: number;
  firepower?: number;
  scan?: number;
  lift?: number; // wings: share of gravity cancelled
  turn?: number; // wings: extra rad/s in atmosphere
  heat?: number; // heat sinks: afterburner duration
  gyro?: number; // gyroscopes: turn rate
  gear?: number; // landing legs
  mining?: number; // mining lasers
  scoop?: number; // fuel scoops
  afterburn?: number; // afterburner nozzles: boost speed
  headlight?: number;
  /** [primary, accent] colours */
  colors: [number, number];
  directional: boolean;
  /** default facing for directional parts (0..5 = +x,-x,+y,-y,+z,-z) */
  defaultDir?: number;
  paintable?: boolean;
  /** can be cut into wedges, corners and slabs */
  shapeable?: boolean;
  /** solid parts hide neighbouring faces; thin parts (wings, lights) do not */
  solid: boolean;
}

/** Order of the part list. The first ten keep their number keys from older builds. */
export const PART_ORDER: ShipPartId[] = [
  'hull', 'cockpit', 'thruster', 'reactor', 'fuel', 'cargo', 'wing', 'pulse',
  'warp', 'shield', 'laser', 'scanner', 'armor', 'glass', 'light',
  'afterburner', 'radiator', 'gyro', 'gear', 'miner', 'scoop', 'podS', 'podL',
  'hangar', 'greeble', 'antenna', 'headlight', 'strip',
];

export const PARTS: Record<ShipPartId, PartDef> = {
  hull: {
    id: 'hull', name: 'Hull Plate', category: 'frame', description: 'Light structural block. Holds everything together. Cut it into wedges, corners and slabs for a sleek outline.',
    cost: 20, mass: 1, hp: 10, colors: [0xd9cdb0, 0xe8742a], directional: false, paintable: true, shapeable: true, solid: true,
  },
  cockpit: {
    id: 'cockpit', name: 'Cockpit', category: 'frame', description: 'Pilot seat, canopy and a small backup cell. Ships need one.',
    cost: 300, mass: 1.5, hp: 15, power: 1, scan: 200, colors: [0x3d4a5c, 0x5ae8ff], directional: false, solid: true,
  },
  thruster: {
    id: 'thruster', name: 'Thruster', category: 'flight', description: 'Pushes away from its nozzle. Rear-facing ones drive you forward, side ones help you turn, down ones help you hover. Feeds the afterburner.',
    cost: 150, mass: 1.5, thrust: 40, powerUse: 1, hp: 6, colors: [0x4a4744, 0xff8a2a], directional: true, defaultDir: 5, solid: true,
  },
  reactor: {
    id: 'reactor', name: 'Reactor', category: 'drives', description: 'Makes power. Every drive, gun and shield draws from it.',
    cost: 400, mass: 3, power: 6, hp: 10, colors: [0x2f3b3a, 0x46f0d2], directional: false, solid: true,
  },
  fuel: {
    id: 'fuel', name: 'Fuel Tank', category: 'drives', description: 'Holds drive fuel. The warp coil will not fire without a tank.',
    cost: 120, mass: 1.5, fuel: 50, hp: 6, colors: [0xc9a227, 0x2a2a2a], directional: false, solid: true,
  },
  cargo: {
    id: 'cargo', name: 'Cargo Bay', category: 'cargo', description: 'Eight slots of hold space. Heavy when you fill a ship with them.',
    cost: 80, mass: 1, cargo: 8, hp: 8, colors: [0x8a6a3a, 0xf2c14e], directional: false, solid: true,
  },
  wing: {
    id: 'wing', name: 'Wing Fin', category: 'flight', description: 'Thin lifting surface. Sharper turns and gentler hovering in air. Useless in vacuum.',
    cost: 60, mass: 0.5, lift: 0.07, turn: 0.12, hp: 4, colors: [0xece4d0, 0xc8402e], directional: false, paintable: true, solid: false,
  },
  pulse: {
    id: 'pulse', name: 'Pulse Drive', category: 'drives', description: 'Ring drive for crossing a system. More rings spool faster and cruise faster, with falling returns.',
    cost: 600, mass: 2.5, pulse: 1, powerUse: 2, hp: 8, colors: [0x2e2a4a, 0x8f7bff], directional: false, solid: true,
  },
  warp: {
    id: 'warp', name: 'Warp Coil', category: 'drives', description: 'Folds space between stars. Each coil adds light years, less each time. Needs a reactor and a fuel tank.',
    cost: 1200, mass: 3, warp: 1, powerUse: 2.5, hp: 8, colors: [0x3a2440, 0xff4fd8], directional: false, solid: true,
  },
  shield: {
    id: 'shield', name: 'Shield Emitter', category: 'systems', description: 'Projects a deflector bubble. Power hungry.',
    cost: 500, mass: 2, shield: 40, powerUse: 2, hp: 6, colors: [0x24364f, 0x5aa8ff], directional: false, solid: true,
  },
  laser: {
    id: 'laser', name: 'Pulse Laser', category: 'systems', description: 'Fires where it points. Forward guns hit at full strength, others at half.',
    cost: 350, mass: 1, firepower: 10, powerUse: 1.5, hp: 5, colors: [0x55524e, 0xff3b3b], directional: true, defaultDir: 4, solid: true,
  },
  scanner: {
    id: 'scanner', name: 'Scanner Dish', category: 'systems', description: 'Longer scan range for planets, ships and anomalies.',
    cost: 250, mass: 1, scan: 600, powerUse: 0.5, hp: 4, colors: [0xb8b8a8, 0x7dff8a], directional: false, solid: true,
  },
  armor: {
    id: 'armor', name: 'Armour Plate', category: 'frame', description: 'Heavy hull block. Triple the toughness, more than double the mass. Shapeable.',
    cost: 60, mass: 2.5, hp: 30, colors: [0x5c5f4a, 0xd6b13a], directional: false, paintable: true, shapeable: true, solid: true,
  },
  glass: {
    id: 'glass', name: 'Window', category: 'frame', description: 'Tinted viewport block. Light and fragile. Shapeable, for raked canopies.',
    cost: 25, mass: 0.6, hp: 4, colors: [0x6fd6e8, 0xeaffff], directional: false, shapeable: true, solid: true,
  },
  light: {
    id: 'light', name: 'Nav Light', category: 'decor', description: 'Small running light. Looks good, weighs nothing.',
    cost: 15, mass: 0.2, powerUse: 0.1, hp: 1, colors: [0xffc040, 0xfff2b0], directional: false, solid: false,
  },
  afterburner: {
    id: 'afterburner', name: 'Afterburner', category: 'flight', description: 'Long blue-hot nozzle. Weaker than a thruster, but each one raises boost speed (falling returns). Rear-facing ones push you forward too.',
    cost: 380, mass: 2, thrust: 25, afterburn: 1, powerUse: 1.5, hp: 6, colors: [0x3a3644, 0x5ab4ff], directional: true, defaultDir: 5, solid: true,
  },
  radiator: {
    id: 'radiator', name: 'Heat Sink', category: 'flight', description: 'Radiator fins dump engine heat, so the afterburner burns longer. Falling returns.',
    cost: 180, mass: 1, heat: 1, hp: 5, colors: [0x5a3a2e, 0xff5a2a], directional: false, solid: true,
  },
  gyro: {
    id: 'gyro', name: 'Gyroscope', category: 'flight', description: 'Spinning gimbal. Turns the ship faster in space and air. Falling returns.',
    cost: 260, mass: 1.5, gyro: 1, powerUse: 0.5, hp: 6, colors: [0x38404a, 0x5ae8ff], directional: false, solid: true,
  },
  gear: {
    id: 'gear', name: 'Landing Gear', category: 'flight', description: 'Sprung leg with a foot pad. Two or more give soft touchdowns and a steadier hover.',
    cost: 90, mass: 0.8, gear: 1, hp: 6, colors: [0x55524e, 0xf2c14e], directional: false, solid: false,
  },
  miner: {
    id: 'miner', name: 'Mining Laser', category: 'systems', description: 'Green cutting beam. Raises mining power. Forward ones work best.',
    cost: 320, mass: 1.2, mining: 1, powerUse: 1.5, hp: 5, colors: [0x4a5a3a, 0x7dff8a], directional: true, defaultDir: 4, solid: true,
  },
  scoop: {
    id: 'scoop', name: 'Fuel Scoop', category: 'systems', description: 'Ram intake that skims a star\'s corona. Refuels slowly near stars.',
    cost: 420, mass: 1.5, scoop: 1, powerUse: 0.5, hp: 5, colors: [0x6a5a2a, 0xffd23a], directional: true, defaultDir: 4, solid: true,
  },
  podS: {
    id: 'podS', name: 'Cargo Pod', category: 'cargo', description: 'Small strap-on pod. Four slots, very light. Paintable.',
    cost: 45, mass: 0.5, cargo: 4, hp: 4, colors: [0xd8d0b8, 0xe8742a], directional: false, paintable: true, solid: false,
  },
  podL: {
    id: 'podL', name: 'Cargo Container', category: 'cargo', description: 'Ribbed long-haul container. Fourteen slots in one block, a little heavy. Paintable.',
    cost: 160, mass: 2.2, cargo: 14, hp: 14, colors: [0xc8c0a8, 0x2a2a2a], directional: false, paintable: true, solid: true,
  },
  hangar: {
    id: 'hangar', name: 'Drone Bay', category: 'decor', description: 'Hangar door with a parked survey drone. Mostly for show (for now).',
    cost: 450, mass: 3, powerUse: 0.5, hp: 14, colors: [0x3e4248, 0xf2c14e], directional: false, solid: true,
  },
  greeble: {
    id: 'greeble', name: 'Greeble Block', category: 'decor', description: 'Pipes, vents and boxes. Pure texture for a busy-looking hull. Paintable.',
    cost: 30, mass: 0.8, hp: 6, colors: [0xbab4a4, 0x5ae8ff], directional: false, paintable: true, solid: true,
  },
  antenna: {
    id: 'antenna', name: 'Antenna Mast', category: 'decor', description: 'Whip aerial with a blinking tip. Adds a little scan range.',
    cost: 40, mass: 0.2, scan: 120, hp: 1, colors: [0x8a8a80, 0xff4f4f], directional: false, solid: false,
  },
  headlight: {
    id: 'headlight', name: 'Headlight', category: 'decor', description: 'Lamp that throws a beam where it points.',
    cost: 35, mass: 0.2, headlight: 1, powerUse: 0.2, hp: 1, colors: [0x3a3634, 0xfff2c0], directional: true, defaultDir: 4, solid: false,
  },
  strip: {
    id: 'strip', name: 'Light Strip', category: 'decor', description: 'Thin glowing bar that hugs the hull. Glows in its paint colour.',
    cost: 10, mass: 0.1, powerUse: 0.05, hp: 1, colors: [0x5ae8ff, 0xffffff], directional: false, paintable: true, solid: false,
  },
};

/** Livery colours for paintable parts (block.color indexes this). The first ten keep their old indices. */
export const PAINTS: number[] = [
  0xd9cdb0, // bone
  0xe8742a, // tangerine
  0x2f8f8a, // teal
  0xd6a531, // mustard
  0xb33a2c, // brick
  0x2b3f66, // navy
  0x6b7445, // olive
  0xf2efe6, // white
  0x3a3634, // graphite
  0x9b5fc0, // violet
  0x4fc8e0, // cyan
  0xd8417a, // magenta
  0x8cc63f, // lime
  0x1e1c26, // ink
  0xb4b8bc, // silver
  0x8a4b2a, // rust
];
export const PAINT_NAMES = [
  'bone', 'tangerine', 'teal', 'mustard', 'brick', 'navy', 'olive', 'white',
  'graphite', 'violet', 'cyan', 'magenta', 'lime', 'ink', 'silver', 'rust',
];

export const LIMITS = { x: 15, y: 9, z: 21 } as const;

const DIRS: [number, number, number][] = [
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
];
export function dirVector(d: number): [number, number, number] {
  return DIRS[((d % 6) + 6) % 6];
}
export function blockDir(b: ShipBlock): number {
  return b.dir ?? PARTS[b.part]?.defaultDir ?? 5;
}
export function blockShape(b: ShipBlock): ShipShape {
  return b.shape && PARTS[b.part]?.shapeable ? b.shape : 'cube';
}

const key = (x: number, y: number, z: number) => `${x},${y},${z}`;

// ---------- editing helpers (all return new blueprints, inputs untouched) ----------

export function blockAt(bp: ShipBlueprint, x: number, y: number, z: number): ShipBlock | undefined {
  return bp.blocks.find((b) => b.x === x && b.y === y && b.z === z);
}

/** A clean copy of a block: only the fields its part uses. */
export function cleanBlock(block: ShipBlock): ShipBlock {
  const p = PARTS[block.part];
  const nb: ShipBlock = { x: block.x, y: block.y, z: block.z, part: block.part };
  if (!p) return nb;
  if (p.directional) nb.dir = block.dir ?? p.defaultDir;
  if (block.color !== undefined && p.paintable) nb.color = block.color;
  if (p.shapeable && block.shape && block.shape !== 'cube' && isShape(block.shape)) {
    nb.shape = block.shape;
    const r = block.rot ?? defaultRot(block.shape);
    nb.rot = r >= 0 && r < rotCount(block.shape) ? r : defaultRot(block.shape);
  }
  return nb;
}

export function addBlock(bp: ShipBlueprint, block: ShipBlock): ShipBlueprint {
  const blocks = bp.blocks.filter((b) => !(b.x === block.x && b.y === block.y && b.z === block.z));
  blocks.push(cleanBlock(block));
  return { name: bp.name, blocks };
}

export function removeBlock(bp: ShipBlueprint, x: number, y: number, z: number): ShipBlueprint {
  return { name: bp.name, blocks: bp.blocks.filter((b) => !(b.x === x && b.y === y && b.z === z)) };
}

export function cloneBlueprint(bp: ShipBlueprint): ShipBlueprint {
  return JSON.parse(JSON.stringify(bp));
}

export function blueprintValue(bp: ShipBlueprint): number {
  let v = 0;
  for (const b of bp.blocks) v += PARTS[b.part]?.cost ?? 0;
  return v;
}

export function bounds(bp: ShipBlueprint) {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const b of bp.blocks) {
    minX = Math.min(minX, b.x); maxX = Math.max(maxX, b.x);
    minY = Math.min(minY, b.y); maxY = Math.max(maxY, b.y);
    minZ = Math.min(minZ, b.z); maxZ = Math.max(maxZ, b.z);
  }
  if (!bp.blocks.length) return { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0, sx: 0, sy: 0, sz: 0 };
  return { minX, minY, minZ, maxX, maxY, maxZ, sx: maxX - minX + 1, sy: maxY - minY + 1, sz: maxZ - minZ + 1 };
}

export function fitsLimits(bp: ShipBlueprint): boolean {
  const bb = bounds(bp);
  return bb.sx <= LIMITS.x && bb.sy <= LIMITS.y && bb.sz <= LIMITS.z;
}

// ---------- migration ----------

const LEGACY_IDS: Record<string, ShipPartId> = { armour: 'armor', window: 'glass', engine: 'thruster', tank: 'fuel' };

function toInt(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : null;
}

/**
 * Bring any stored blueprint (old saves, library entries, pasted codes) up to the current shape.
 * Accepts object blocks ({x,y,z,part,...}, or `type` for part) and compact arrays [x,y,z,part,dir?,color?,shape?,rot?].
 * Drops blocks with unknown parts or no position, strips fields a part does not use, clamps colours and orientations.
 */
export function migrateBlueprint(raw: unknown): ShipBlueprint {
  const src = (raw && typeof raw === 'object' ? raw : {}) as { name?: unknown; blocks?: unknown; b?: unknown; n?: unknown };
  const name = String(src.name ?? src.n ?? 'Unnamed').slice(0, 24) || 'Unnamed';
  const list = Array.isArray(src.blocks) ? src.blocks : Array.isArray(src.b) ? src.b : [];
  const out = new Map<string, ShipBlock>();
  for (const it of list) {
    let o: Record<string, unknown>;
    if (Array.isArray(it)) o = { x: it[0], y: it[1], z: it[2], part: it[3], dir: it[4], color: it[5], shape: it[6], rot: it[7] };
    else if (it && typeof it === 'object') o = it as Record<string, unknown>;
    else continue;
    const x = toInt(o.x), y = toInt(o.y), z = toInt(o.z);
    if (x === null || y === null || z === null) continue;
    let part = String(o.part ?? o.type ?? '') as ShipPartId;
    if (!PARTS[part]) part = LEGACY_IDS[part as string];
    if (!part || !PARTS[part]) continue;
    const p = PARTS[part];
    const b: ShipBlock = { x, y, z, part };
    const dir = toInt(o.dir);
    if (p.directional) b.dir = dir !== null && dir >= 0 && dir < 6 ? dir : p.defaultDir;
    const color = toInt(o.color);
    if (p.paintable && color !== null) b.color = ((color % PAINTS.length) + PAINTS.length) % PAINTS.length;
    if (p.shapeable && isShape(o.shape) && o.shape !== 'cube') {
      b.shape = o.shape;
      const r = toInt(o.rot);
      b.rot = r !== null && r >= 0 && r < rotCount(o.shape) ? r : defaultRot(o.shape);
    }
    out.set(key(x, y, z), b); // later duplicates win
  }
  return { name, blocks: [...out.values()] };
}

/** Hard problems only: an empty list means the ship can fly. */
export function validate(bp: ShipBlueprint): string[] {
  const problems: string[] = [];
  const blocks = bp.blocks;
  if (!blocks.length) return ['Ship has no blocks'];
  const seen = new Set<string>();
  let dup = false;
  for (const b of blocks) {
    const p = PARTS[b.part];
    if (!p) problems.push(`Unknown part "${b.part}"`);
    if (![b.x, b.y, b.z].every(Number.isInteger)) problems.push('Block off the grid');
    if (b.shape !== undefined && b.shape !== 'cube') {
      if (!isShape(b.shape)) problems.push(`Unknown shape "${b.shape}"`);
      else if (p && !p.shapeable) problems.push(`${p.name} cannot be cut into a ${b.shape}`);
      else if (b.rot !== undefined && !(Number.isInteger(b.rot) && b.rot >= 0 && b.rot < rotCount(b.shape)))
        problems.push(`Bad ${b.shape} orientation`);
    }
    const k = key(b.x, b.y, b.z);
    if (seen.has(k)) dup = true;
    seen.add(k);
  }
  if (dup) problems.push('Two blocks share one spot');
  const cockpits = blocks.filter((b) => b.part === 'cockpit');
  if (!cockpits.length) problems.push('No cockpit');
  if (!blocks.some((b) => PARTS[b.part]?.thrust && blockDir(b) === 5)) problems.push('No rear-facing thruster');
  const bb = bounds(bp);
  if (bb.sx > LIMITS.x || bb.sy > LIMITS.y || bb.sz > LIMITS.z)
    problems.push(`Too big: ${bb.sx}x${bb.sy}x${bb.sz} (max ${LIMITS.x}x${LIMITS.y}x${LIMITS.z})`);
  if (cockpits.length) {
    const loose = blocks.length - connectedCount(bp, cockpits[0]);
    if (loose > 0) problems.push(`${loose} block${loose > 1 ? 's' : ''} not attached to the cockpit`);
  }
  return problems;
}

function connectedCount(bp: ShipBlueprint, start: ShipBlock): number {
  const cells = new Set(bp.blocks.map((b) => key(b.x, b.y, b.z)));
  const seen = new Set<string>([key(start.x, start.y, start.z)]);
  const stack: [number, number, number][] = [[start.x, start.y, start.z]];
  while (stack.length) {
    const [x, y, z] = stack.pop()!;
    for (const [dx, dy, dz] of DIRS) {
      const k = key(x + dx, y + dy, z + dz);
      if (cells.has(k) && !seen.has(k)) {
        seen.add(k);
        stack.push([x + dx, y + dy, z + dz]);
      }
    }
  }
  return seen.size;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const round = (v: number, d = 100) => Math.round(v * d) / d;
/** total of a geometric series: first + first*r + ... (n terms). Falling returns for stacked parts. */
export function falloff(n: number, first: number, r: number): number {
  return n <= 0 ? 0 : (first * (1 - Math.pow(r, n))) / (1 - r);
}

/** Light years from n warp coils: 12, 20.6, 26.8, 31.3 ... each coil adds 72% of the last. */
export function warpCurve(n: number): number {
  return falloff(n, 12, 0.72);
}
/** Pulse cruise speed from n rings, before mass/power: 450, 890, 1154, 1312 ... approaching 1550. */
export function pulseCurve(n: number): number {
  return n <= 0 ? 0 : 450 + 1100 * (1 - Math.pow(0.6, n - 1));
}

export function shipStats(bp: ShipBlueprint): ShipStats {
  const problems = validate(bp);
  const valid = problems.length === 0;
  let mass = 0, power = 0, powerUse = 0, rearThrust = 0, sideThrust = 0, downThrust = 0;
  let cargo = 0, fuelCap = 0, warpN = 0, pulseN = 0, shield = 0, hp = 0, fire = 0, scan = 0;
  let wingLift = 0, wingTurn = 0, thrusters = 0, reactors = 0;
  let heatN = 0, gyroN = 0, gearN = 0, mineN = 0, scoopN = 0, burnN = 0, lamps = 0;
  for (const b of bp.blocks) {
    const p = PARTS[b.part];
    if (!p) continue;
    const sf = SHAPE_FACTOR[blockShape(b)] ?? 1;
    mass += p.mass * sf;
    power += p.power ?? 0;
    powerUse += p.powerUse ?? 0;
    cargo += p.cargo ?? 0;
    fuelCap += p.fuel ?? 0;
    warpN += p.warp ?? 0;
    pulseN += p.pulse ?? 0;
    shield += p.shield ?? 0;
    hp += Math.round((p.hp ?? 0) * sf);
    scan += p.scan ?? 0;
    wingLift += p.lift ?? 0;
    wingTurn += p.turn ?? 0;
    heatN += p.heat ?? 0;
    gyroN += p.gyro ?? 0;
    gearN += p.gear ?? 0;
    lamps += p.headlight ?? 0;
    if (p.scoop) scoopN += p.scoop * (blockDir(b) === 4 ? 1 : 0.5);
    if (p.mining) mineN += p.mining * (blockDir(b) === 4 ? 1 : 0.5);
    if (b.part === 'reactor') reactors++;
    if (p.thrust) {
      thrusters++;
      const d = blockDir(b);
      if (d === 5) rearThrust += p.thrust;
      else if (d === 3) downThrust += p.thrust; // exhaust down pushes up
      else sideThrust += p.thrust;
      if (p.afterburn && d === 5) burnN += p.afterburn;
    }
    if (p.firepower) fire += p.firepower * (blockDir(b) === 4 ? 1 : 0.5);
  }
  mass = Math.max(mass, 0.1);

  const powerFactor = powerUse > power ? clamp(power / powerUse, 0.15, 1) : 1;
  if (powerFactor < 1)
    problems.push(`Power deficit: ${round(powerUse, 10)} used / ${round(power, 10)} made, systems at ${Math.round(powerFactor * 100)}%`);

  const twr = (rearThrust * powerFactor) / mass;
  const accel = twr * 12;
  const topSpeed = rearThrust > 0 ? (15 + 65 * (1 - Math.exp(-twr * 0.6))) * (0.5 + 0.5 * powerFactor) : 0;
  // afterburner nozzles: +30%, +48%, +59% ... boost speed
  const boostSpeed = topSpeed * (1.4 + 0.1 * Math.min(thrusters, 4)) * (1 + falloff(burnN, 0.3, 0.6) * powerFactor);
  // heat sinks: +4 s, +6.8 s, +8.8 s ... afterburner time
  const boostTime = thrusters ? 3 + 1.5 * Math.min(thrusters, 6) * powerFactor + falloff(heatN, 4, 0.7) : 0;

  const massTurn = clamp(Math.sqrt(30 / mass), 0.3, 1.5);
  // gyroscopes: +0.5, +0.83, +1.04 ... rad/s
  const gyroTurn = falloff(gyroN, 0.5, 0.65) * powerFactor;
  const turnRate = 1.6 * massTurn + clamp((sideThrust * powerFactor) / mass, 0, 2) * 0.35 + gyroTurn;
  const atmoTurnRate = turnRate + wingTurn * massTurn;
  const lift = clamp(0.35 + wingLift + ((downThrust * powerFactor) / mass) * 0.08 + Math.min(gearN, 4) * 0.03, 0, 1);

  let pulseSpeed = 0, pulseSpool = 0;
  if (pulseN > 0) {
    if (!reactors) problems.push('Pulse drive needs a reactor');
    else {
      pulseSpeed = pulseCurve(pulseN) * powerFactor * (1 / (1 + mass / 400));
      pulseSpool = (4 / (1 + 0.5 * (pulseN - 1))) / powerFactor;
    }
  }

  let warpRange = 0;
  if (warpN > 0) {
    if (!reactors) problems.push('Warp coil needs a reactor');
    else if (fuelCap <= 0) problems.push('Warp coil needs a fuel tank');
    else warpRange = warpCurve(warpN) * powerFactor * clamp(1.1 - mass / 500, 0.5, 1);
  }

  // mining lasers: 1 (cockpit cutter) + 1.5, +0.9, +0.54 ... ; fuel scoop: 1.5, 2.4, 2.94 ... fuel/s
  const miningPower = 1 + falloff(mineN, 1.5, 0.6) * powerFactor;
  const fuelScoop = falloff(scoopN, 1.5, 0.6) * powerFactor;
  if (scoopN > 0 && fuelCap <= 0) problems.push('Fuel scoop has no tank to fill');

  return {
    valid,
    problems,
    blockCount: bp.blocks.length,
    mass: round(mass),
    thrust: round(rearThrust),
    power: round(power),
    powerUse: round(powerUse),
    accel: round(accel),
    topSpeed: round(topSpeed),
    boostSpeed: round(boostSpeed),
    pulseSpeed: round(pulseSpeed),
    pulseSpool: round(pulseSpool),
    turnRate: round(turnRate),
    cargo,
    fuelCap,
    warpRange: round(warpRange),
    shield: round(shield * powerFactor),
    hullHp: hp,
    firepower: round(fire * powerFactor),
    scanRange: round(scan * powerFactor),
    value: blueprintValue(bp),
    atmoTurnRate: round(atmoTurnRate),
    lift: round(lift),
    boostTime: round(boostTime),
    powerFactor: round(powerFactor),
    miningPower: round(miningPower),
    fuelScoop: fuelCap > 0 ? round(fuelScoop) : 0,
    landingGear: gearN,
    softLanding: gearN >= 2,
    headlights: lamps,
    heatSinks: heatN,
  };
}

// ---------- premade hulls ----------

type Cell = [number, number, number, ShipPartId, number?];

function build(name: string, cells: Cell[], mirror = true, paint?: number): ShipBlueprint {
  let bp: ShipBlueprint = { name, blocks: [] };
  for (const [x, y, z, part, dir] of cells) {
    const xs = mirror && x !== 0 ? [x, -x] : [x];
    for (const xx of xs) {
      // mirror side-facing directions too
      let d = dir;
      if (d !== undefined && xx !== x && d <= 1) d = 1 - d;
      bp = addBlock(bp, { x: xx, y, z, part, dir: d, color: paint });
    }
  }
  return bp;
}

function row(x: number, y: number, z0: number, z1: number, part: ShipPartId): Cell[] {
  const out: Cell[] = [];
  for (let z = z0; z <= z1; z++) out.push([x, y, z, part]);
  return out;
}

/** Starter: a stubby bone-white shuttle with tangerine wing stripes. 35 blocks, ~12 ly. */
export function defaultShip(): ShipBlueprint {
  return build('Bramble', [
    // keel, nose to tail
    [0, 0, 4, 'hull'], [0, 0, 3, 'hull'], [0, 0, 2, 'cargo'], [0, 0, 1, 'cargo'],
    [0, 0, 0, 'reactor'], [0, 0, -1, 'fuel'], [0, 0, -2, 'pulse'], [0, 0, -3, 'warp'],
    // flanks
    ...row(1, 0, -2, 2, 'hull'),
    [1, 0, -3, 'thruster', 5],
    // spine
    [0, 1, 3, 'cockpit'], [0, 1, 2, 'hull'], [0, 1, 1, 'hull'], [0, 1, 0, 'hull'], [0, 1, -1, 'hull'], [0, 1, -2, 'hull'],
    // wings + tip lights + tail fin
    [2, 0, 0, 'wing'], [2, 0, -1, 'wing'], [2, 0, -2, 'wing'], [3, 0, -2, 'light'],
    [0, 2, -2, 'wing'],
  ]);
}

/** Boxy freighter: five-wide crate stack, twin reactors, quad engines. */
export function haulerShip(): ShipBlueprint {
  const cells: Cell[] = [
    [0, 1, 6, 'cockpit'], [0, 0, 6, 'hull'], [1, 0, 6, 'hull'], [1, 1, 6, 'glass'], [0, 2, 5, 'light'],
    ...row(0, 0, -4, 5, 'hull'),
    ...row(1, 0, -4, 5, 'hull'),
    ...row(2, 0, -3, 4, 'armor'),
    ...row(0, 1, -4, 5, 'cargo'),
    ...row(1, 1, -3, 4, 'cargo'),
    ...row(2, 1, -3, 4, 'hull'),
    [0, 2, 3, 'cargo'], [0, 2, 2, 'cargo'], [0, 2, 1, 'cargo'], [0, 2, 0, 'cargo'],
    [1, 2, 3, 'cargo'], [1, 2, 2, 'cargo'], [1, 2, 1, 'cargo'], [1, 2, 0, 'cargo'],
    [0, 0, -5, 'reactor'], [1, 0, -5, 'reactor'], [0, 1, -5, 'warp'], [0, 2, -4, 'pulse'], [0, 2, -3, 'fuel'], [1, 2, -3, 'fuel'],
    [1, 1, -4, 'fuel'],
    [0, 0, -6, 'thruster', 5], [1, 0, -6, 'thruster', 5], [1, 1, -5, 'thruster', 5],
    [2, 0, -4, 'thruster', 3],
    [3, 0, 0, 'light'],
  ];
  return build('Brick Mule', cells, true, 3);
}

/** Dart interceptor: long nose guns, shield, swept wings, four engines. */
export function interceptorShip(): ShipBlueprint {
  const cells: Cell[] = [
    ...row(0, 0, -4, 6, 'hull'),
    [0, 1, 3, 'cockpit'], [0, 1, 4, 'glass'], [0, 1, 2, 'shield'], [0, 1, 1, 'reactor'], [0, 1, 0, 'reactor'], [0, 1, -1, 'pulse'],
    [0, 1, -2, 'pulse'], [0, 1, -3, 'fuel'], [0, 2, -3, 'wing'], [0, 3, -3, 'light'],
    [0, 0, -5, 'warp'],
    ...row(1, 0, -4, 3, 'hull'),
    [1, 0, 4, 'laser', 4], [1, 0, 5, 'laser', 4],
    [2, 0, 0, 'wing'], [2, 0, -1, 'wing'], [2, 0, -2, 'wing'], [2, 0, -3, 'wing'],
    [3, 0, -2, 'wing'], [3, 0, -3, 'wing'], [4, 0, -3, 'wing'], [4, 0, -4, 'light'], [4, 1, -3, 'laser', 4],
    [1, 1, 1, 'reactor'], [1, 1, 0, 'reactor'],
    [1, 0, -5, 'thruster', 5], [1, 1, -4, 'thruster', 5], [2, 0, -4, 'thruster', 5], [2, 1, -4, 'thruster', 0],
  ];
  return build('Hornet', cells, true, 1);
}

/** Long-range explorer: triple warp coils on a long spine, big tanks, scanner mast. */
export function explorerShip(): ShipBlueprint {
  const cells: Cell[] = [
    ...row(0, 0, -7, 6, 'hull'),
    [0, 1, 5, 'cockpit'], [0, 1, 6, 'glass'], [1, 1, 5, 'glass'], [0, 1, 4, 'scanner'], [0, 2, 4, 'scanner'], [0, 3, 4, 'light'],
    [0, 1, 3, 'reactor'], [0, 1, 2, 'reactor'], [0, 1, 1, 'cargo'], [0, 1, 0, 'cargo'],
    [0, 1, -1, 'fuel'], [0, 1, -2, 'fuel'], [0, 1, -3, 'fuel'],
    [0, 1, -4, 'pulse'], [0, 1, -5, 'pulse'],
    [0, 0, -8, 'warp'], [0, 1, -6, 'warp'], [0, 1, -7, 'warp'], [0, 2, -6, 'reactor'],
    ...row(1, 0, -6, 4, 'hull'),
    [1, 1, 1, 'cargo'], [1, 1, 0, 'reactor'],
    [2, 0, -1, 'wing'], [2, 0, -2, 'wing'], [2, 0, -3, 'wing'], [3, 0, -3, 'wing'], [3, 0, -4, 'light'],
    [1, 0, -7, 'thruster', 5], [1, 1, -6, 'thruster', 5],
    [2, 0, -6, 'shield'],
  ];
  return build('Long Ear', cells, true, 2);
}

/** Racer: wedge nose, raked canopy, slab wings, navy livery with tangerine bands, twin afterburners. */
export function racerShip(): ShipBlueprint {
  type C = [number, number, number, ShipPartId, Partial<ShipBlock>?];
  const NAVY = 5, TANG = 1, WHITE = 7;
  const cells: C[] = [];
  for (let z = -4; z <= 5; z++) cells.push([0, 0, z, 'hull', { color: z === 1 || z === -2 ? TANG : NAVY }]);
  cells.push(
    [0, 0, 6, 'hull', { shape: 'wedge', rot: 0, color: NAVY }],
    [0, 1, 3, 'cockpit'], [0, 1, 4, 'glass', { shape: 'wedge', rot: 0 }],
    [0, 1, 2, 'reactor'], [0, 1, 1, 'reactor'], [0, 1, 0, 'pulse'], [0, 1, -1, 'fuel'], [0, 1, -2, 'warp'],
    [0, 1, -3, 'hull', { shape: 'wedge', rot: 1, color: TANG }],
    [0, 0, -5, 'thruster', { dir: 5 }],
    [0, 2, -2, 'wing', { color: TANG }], [0, 3, -2, 'light'],
  );
  for (let z = -4; z <= 4; z++) cells.push([1, 0, z, 'hull', { color: z === 1 || z === -2 ? TANG : NAVY }]);
  cells.push(
    [1, 0, 5, 'hull', { shape: 'corner', rot: 0, color: NAVY }],
    [1, 0, -5, 'afterburner', { dir: 5 }],
    [1, 1, 2, 'hull', { shape: 'wedge', rot: 0, color: WHITE }], [1, 1, 1, 'gyro'], [1, 1, 0, 'radiator'], [1, 1, -1, 'reactor'], [2, 0, -4, 'thruster', { dir: 5 }],
    [1, 1, -2, 'hull', { shape: 'wedge', rot: 1, color: WHITE }],
    [1, -1, 3, 'gear'], [1, -1, -3, 'gear'], [1, -1, 4, 'headlight', { dir: 4 }],
  );
  for (let z = -3; z <= 1; z++) cells.push([2, 0, z, 'hull', { shape: 'slab', rot: 3, color: z === -2 ? TANG : WHITE }]);
  for (let z = -3; z <= -1; z++) cells.push([3, 0, z, 'hull', { shape: 'slab', rot: 3, color: z === -2 ? TANG : WHITE }]);
  cells.push([4, 0, -3, 'hull', { shape: 'slab', rot: 3, color: NAVY }], [4, 0, -2, 'strip', { color: 10 }], [2, 0, 2, 'strip', { color: 10 }]);
  let bp: ShipBlueprint = { name: 'Kestrel', blocks: [] };
  for (const [x, y, z, part, extra] of cells) {
    const b: ShipBlock = { x, y, z, part, ...extra };
    bp = addBlock(bp, b);
    if (x !== 0) {
      const m: ShipBlock = { ...b, x: -x };
      if (m.dir !== undefined) m.dir = mirrorDir(m.dir, 0);
      if (m.shape) m.rot = mirrorRot(m.shape, m.rot ?? 0, 0);
      bp = addBlock(bp, m);
    }
  }
  return bp;
}

export interface Premade {
  id: string;
  role: string;
  make: () => ShipBlueprint;
}

export const PREMADES: Premade[] = [
  { id: 'hauler', role: 'Hauler: huge hold, slow to turn', make: haulerShip },
  { id: 'interceptor', role: 'Interceptor: guns, shield, quick', make: interceptorShip },
  { id: 'explorer', role: 'Explorer: long warp range, big scanner', make: explorerShip },
  { id: 'racer', role: 'Racer: afterburners, sleek wedge hull', make: racerShip },
];
