import { CHUNK, HEIGHT, type PlanetPalette } from '../world/planet';
import { B } from '../core/blocks';
import { Rng, hash32 } from '../core/rng';
import type { StationInfo, StarSystem, Economy, StationArchetype } from '../core/universe';
import { buildCorvette, type CorvetteState } from '../ship/corvette';
import { buildDerelict } from './derelict';

// Procedural station interiors: a grid of room modules joined by corridors, built as a bounded voxel world.
// The plan (which room goes where) is cheap and pure, so the layout can be queried without generating chunks.
// The archetype (shared with the exterior model) picks the plan family:
//   cluster: rooms grown at random · frame: a long spine corridor with side rooms · wheel: a ring of rooms
//   round a central atrium · spire: multi-level decks joined by stairs · rock: big caverns in raw asteroid.
// The faction picks the material scheme (wall/band/floor/trim blocks) and palette tints.

export interface StationParams {
  kind: 'station';
  seed: number;
  sizeChunks: number; // bounded world, chunks 0..sizeChunks-1 on both axes
  palette: PlanetPalette;
  gravity: number;
  // extras (optional so older saves / stand-ins still type-check)
  grid?: number; // rooms per side
  economy?: Economy;
  name?: string;
  archetype?: StationArchetype;
  faction?: number;
}

export type RoomKind = 'hangar' | 'market' | 'shipyard' | 'corridor' | 'hab' | 'dome' | 'reactor' | 'playerhab';

export interface Room {
  gx: number;
  gz: number;
  kind: RoomKind;
  x0: number; // inner wall box (inclusive), world blocks
  z0: number;
  x1: number;
  z1: number;
  h: number; // interior height above the floor
  /** deck level: floor sits at STATION_FLOOR + y */
  y: number;
}

export interface StationPlan {
  grid: number;
  rooms: Room[];
  links: [number, number][]; // room index pairs joined by a corridor
  hangar: number;
}

export interface StationLayout {
  spawn: [number, number, number];
  pad: [number, number, number];
  /** Yaw (rotation.y) for a ship on the pad so its nose (+Z) points out of the hangar door. */
  padFacing: number;
  terminals: [number, number, number][];
  shipyards: [number, number, number][];
  /** Centre of the empty room players may build in. */
  playerHab: [number, number, number];
  rooms: { kind: RoomKind; x0: number; z0: number; x1: number; z1: number; y: number }[];
  /** Landing pads for visiting ships (the player's pad is not in this list). */
  visitorPads: [number, number, number][];
  /** Shop kiosks along the hangar's back wall: where the vendor stands, and the facing of the counter (-x). */
  kiosks: Kiosk[];
  /** Points on the hangar concourse that wandering crowds walk between. */
  walkways: [number, number, number][];
}

export type KioskKind = 'trade' | 'ships' | 'suit' | 'shipyard' | 'cantina';
export interface Kiosk {
  kind: KioskKind;
  /** Where the vendor stands, behind the counter. */
  vendor: [number, number, number];
  /** Where a customer stands, in front of the counter. */
  front: [number, number, number];
}

export const STATION_FLOOR = 10; // deck surface block y; you stand at y = 11
const CELL = 26; // blocks per grid cell
const MARGIN = 8; // empty space around the station
const PAD_HALF = 4; // 9x9 landing pad
/** The hangar is a long open hall down the whole -x side of the station, wider than one cell. */
const HANGAR_W = 46;
const EXTRA = HANGAR_W - CELL;
const PAD_EVERY = 18; // pad spacing along the hangar
/** World x of a grid column's west edge (columns east of the hangar are pushed out by its extra width). */
const cellX = (gx: number) => MARGIN + gx * CELL + (gx > 0 ? EXTRA : 0);
const cellZ = (gz: number) => MARGIN + gz * CELL;

const ROOM_H: Record<RoomKind, number> = { hangar: 22, market: 9, shipyard: 12, corridor: 6, hab: 6, dome: 12, reactor: 12, playerhab: 10 };

const FACTION_TINT: [number, number, number][] = [
  [70, 170, 210], // Helix: cyan
  [210, 110, 50], // Ember: orange
  [90, 190, 80], // Verdant: green
  [150, 120, 170], // Unclaimed: dusty violet
];

export function stationPalette(seed: number, faction = 0, archetype: StationArchetype = 'cluster'): PlanetPalette {
  const r = new Rng(hash32('station-pal', seed));
  const ft = FACTION_TINT[faction] ?? FACTION_TINT[0];
  const tint = (k: number): [number, number, number] => [Math.round(ft[0] * k), Math.round(ft[1] * k), Math.round(ft[2] * k)];
  const rocky = archetype === 'rock';
  const accent: [number, number, number] = r.pick([
    [255, 176, 64],
    [90, 232, 255],
    [255, 90, 120],
    [125, 255, 138],
  ]);
  const grey = (v: number): [number, number, number] => [v, v + 4, v + 12];
  return {
    sky: [6 + (ft[0] >> 5), 4 + (ft[1] >> 5), 16 + (ft[2] >> 5)],
    horizon: [18 + (ft[0] >> 4), 12 + (ft[1] >> 4), 34],
    fog: [10 + (ft[0] >> 4), 8 + (ft[1] >> 4), 20 + (ft[2] >> 4)],
    liquid: [60, 140, 200],
    stone: rocky ? [116, 104, 96] : faction === 3 ? [104, 96, 92] : grey(110),
    soil: [92, 70, 52],
    sand: [180, 160, 120],
    // turf tiles double as faction-coloured accent panels
    tops: faction === 2 ? [[70, 150, 80], [90, 170, 90], [60, 130, 110], [110, 160, 70]] : [tint(0.8), tint(1), tint(0.65), tint(1.15)],
    trunks: [
      [90, 70, 50],
      [140, 120, 90],
    ],
    canopies: [
      [70, 160, 90],
      [190, 120, 200],
    ],
    ore: [170, 150, 140],
    lumite: [255, 210, 80],
    quantium: [200, 120, 255],
    rift: [180, 90, 255],
    sun: accent,
  };
}

export function stationParams(info: StationInfo, sys: StarSystem): StationParams {
  const r = new Rng(hash32('station-size', info.seed));
  const archetype: StationArchetype = info.archetype ?? 'cluster';
  const grid = archetype === 'wheel' ? 5 : archetype === 'frame' ? r.int(5, 6) : archetype === 'carrier' ? 4 : r.int(4, 5);
  const blocks = grid * CELL + EXTRA + MARGIN * 2;
  return {
    kind: 'station',
    seed: info.seed,
    sizeChunks: Math.ceil(blocks / CHUNK),
    palette: stationPalette(info.seed ^ sys.seed, sys.faction, archetype),
    gravity: 22,
    grid,
    economy: info.economy,
    name: info.name,
    archetype,
    faction: sys.faction,
  };
}

/** Block scheme for walls, bands, floors and ceilings. */
export interface StationScheme {
  wall: number;
  band: number; // a stripe at eye height
  floor: number;
  floorAlt: number; // checker / strip accents in the floor
  ceil: number;
  trim: number; // skirting
  lampEvery: number;
}

export function stationScheme(p: StationParams): StationScheme {
  const f = p.faction ?? 0;
  if (p.archetype === 'rock') return { wall: B.STONE, band: B.LUMITE, floor: B.FLOOR, floorAlt: B.BASALT, ceil: B.BASALT, trim: B.TRIM, lampEvery: 5 };
  switch (f) {
    case 1:
      return { wall: B.HULL, band: B.TRIM, floor: B.BASALT, floorAlt: B.FLOOR, ceil: B.HULL, trim: B.TRIM, lampEvery: 4 };
    case 2:
      return { wall: B.PANEL, band: B.TOP1, floor: B.FLOOR, floorAlt: B.TOP0, ceil: B.GLASS, trim: B.TOP2, lampEvery: 5 };
    case 3:
      return { wall: B.HULL, band: B.STONE, floor: B.FLOOR, floorAlt: B.BASALT, ceil: B.BASALT, trim: B.TRIM, lampEvery: 6 };
    default:
      return { wall: B.PANEL, band: B.TOP1, floor: B.FLOOR, floorAlt: B.TOP0, ceil: B.HULL, trim: B.TRIM, lampEvery: 4 };
  }
}

function gridOf(p: StationParams): number {
  if (p.grid) return p.grid;
  return Math.max(2, Math.floor((p.sizeChunks * CHUNK - MARGIN * 2 - EXTRA) / CELL));
}



interface Growth {
  cells: [number, number][];
  links: [number, number][];
  forced: Map<number, RoomKind>;
}

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Random growth from the hangar (cluster / rock / spire). */
function growRandom(r: Rng, grid: number): Growth {
  const used = new Map<number, number>();
  const cells: [number, number][] = [];
  const links: [number, number][] = [];
  const cid = (x: number, z: number) => z * grid + x;
  const hz = r.int(1, grid - 2);
  cells.push([0, hz]);
  used.set(cid(0, hz), 0);
  const target = Math.min(grid * grid, Math.max(8, Math.round(grid * grid * r.range(0.6, 0.85))));
  let guard = 0;
  while (cells.length < target && guard++ < 2000) {
    // grow from a random existing room (bias toward recent ones for long wings)
    const from = r.chance(0.5) ? cells.length - 1 - Math.floor(r.next() * Math.min(3, cells.length)) : Math.floor(r.next() * cells.length);
    const [fx, fz] = cells[from];
    const [dx, dz] = r.pick(DIRS);
    const nx = fx + dx,
      nz = fz + dz;
    // column 0 belongs to the hangar hall alone; the hangar only connects inward
    if (nx <= 0 || nz < 0 || nx >= grid || nz >= grid || used.has(cid(nx, nz))) continue;
    used.set(cid(nx, nz), cells.length);
    links.push([from, cells.length]);
    cells.push([nx, nz]);
  }
  addLoops(r, grid, cells, links, used, 0.3);
  return { cells, links, forced: new Map() };
}

function addLoops(r: Rng, grid: number, cells: [number, number][], links: [number, number][], used: Map<number, number>, p: number) {
  const cid = (x: number, z: number) => z * grid + x;
  for (let i = 1; i < cells.length; i++) {
    const [x, z] = cells[i];
    for (const [dx, dz] of [
      [1, 0],
      [0, 1],
    ]) {
      if (x + dx >= grid || z + dz >= grid) continue;
      const j = used.get(cid(x + dx, z + dz));
      if (j === undefined || j === 0) continue;
      if (links.some(([a, b]) => (a === i && b === j) || (a === j && b === i))) continue;
      if (r.chance(p)) links.push([i, j]);
    }
  }
}

/** A long spine corridor from the hangar with rooms budding off both sides (frame). */
function growSpine(r: Rng, grid: number): Growth {
  const cells: [number, number][] = [];
  const links: [number, number][] = [];
  const forced = new Map<number, RoomKind>();
  const used = new Map<number, number>();
  const cid = (x: number, z: number) => z * grid + x;
  const hz = Math.floor(grid / 2);
  const add = (x: number, z: number, from: number) => {
    used.set(cid(x, z), cells.length);
    cells.push([x, z]);
    if (from >= 0) links.push([from, cells.length - 1]);
    return cells.length - 1;
  };
  let prev = add(0, hz, -1);
  const spine: number[] = [];
  for (let x = 1; x < grid; x++) {
    prev = add(x, hz, prev);
    spine.push(prev);
  }
  for (const si of spine) {
    const [x] = cells[si];
    for (const side of [-1, 1]) {
      if (!r.chance(0.7)) continue;
      let from = si;
      for (let d = 1; d <= 2; d++) {
        const z = hz + side * d;
        if (z < 0 || z >= grid || used.has(cid(x, z))) break;
        from = add(x, z, from);
        if (!r.chance(0.4)) break;
      }
    }
  }
  // spine cells (bar the first, which becomes the market) are corridors
  for (const si of spine.slice(1)) forced.set(si, 'corridor');
  addLoops(r, grid, cells, links, used, 0.15);
  return { cells, links, forced };
}

/** A loop of rooms round a domed atrium, with pods budding outward (wheel). Needs grid >= 5. */
function growRing(r: Rng, grid: number): Growth {
  const cells: [number, number][] = [];
  const links: [number, number][] = [];
  const forced = new Map<number, RoomKind>();
  const used = new Map<number, number>();
  const cid = (x: number, z: number) => z * grid + x;
  const mid = Math.floor(grid / 2);
  const add = (x: number, z: number) => {
    used.set(cid(x, z), cells.length);
    cells.push([x, z]);
    return cells.length - 1;
  };
  add(0, mid); // hangar
  // ring = the 8 cells around (mid, mid), walked in order starting beside the hangar
  const loop: [number, number][] = [
    [mid - 1, mid],
    [mid - 1, mid - 1],
    [mid, mid - 1],
    [mid + 1, mid - 1],
    [mid + 1, mid],
    [mid + 1, mid + 1],
    [mid, mid + 1],
    [mid - 1, mid + 1],
  ];
  const ring = loop.map(([x, z]) => add(x, z));
  links.push([0, ring[0]]);
  for (let i = 0; i < ring.length; i++) links.push([ring[i], ring[(i + 1) % ring.length]]);
  const atrium = add(mid, mid);
  forced.set(atrium, 'dome');
  for (const k of [2, 4, 6]) links.push([ring[k], atrium]);
  // pods on the outer rim
  for (const ri of ring) {
    const [x, z] = cells[ri];
    for (const [dx, dz] of DIRS) {
      const nx = x + dx,
        nz = z + dz;
      if (nx <= 0 || nz < 0 || nx >= grid || nz >= grid || used.has(cid(nx, nz))) continue;
      if (Math.abs(nx - mid) <= 1 && Math.abs(nz - mid) <= 1) continue;
      if (!r.chance(0.3)) continue;
      links.push([ri, add(nx, nz)]);
    }
  }
  return { cells, links, forced };
}

const planCache = new Map<string, StationPlan>();

/** Room grid for a station. Pure and deterministic from the seed. */
export function stationPlan(p: StationParams): StationPlan {
  const grid = gridOf(p);
  const arch = p.archetype ?? 'cluster';
  const key = `${p.seed}:${grid}:${arch}`;
  const hit = planCache.get(key);
  if (hit) return hit;
  const r = new Rng(hash32('station-plan', p.seed));
  const { cells, links, forced } = arch === 'frame' || arch === 'carrier' ? growSpine(r, grid) : arch === 'wheel' ? growRing(r, grid) : growRandom(r, grid);
  // assign room kinds: market next to the hangar, then the rest in shuffled order
  const kinds: RoomKind[] = cells.map(() => 'hab');
  kinds[0] = 'hangar';
  const marketIdx = links.find(([a]) => a === 0)?.[1] ?? 1;
  kinds[marketIdx] = 'market';
  for (const [i, k] of forced) if (i !== 0 && i !== marketIdx) kinds[i] = k;
  const free = cells.map((_, i) => i).filter((i) => i !== 0 && i !== marketIdx && !forced.has(i));
  const rest = r.shuffle(free);
  const want: RoomKind[] = ['shipyard', 'playerhab', 'reactor', 'dome'].filter((k) => ![...forced.values()].includes(k as RoomKind)) as RoomKind[];
  // domes prefer edge cells (nicer view)
  for (const k of want) {
    if (!rest.length) break;
    let pick = rest.findIndex((i) => k !== 'dome' || cells[i][0] === grid - 1 || cells[i][1] === 0 || cells[i][1] === grid - 1);
    if (pick < 0) pick = 0;
    kinds[rest[pick]] = k;
    rest.splice(pick, 1);
  }
  // a station always needs a shipyard room and a player hab: steal corridors if we ran out of free cells
  for (const k of ['shipyard', 'playerhab'] as RoomKind[]) {
    if (kinds.includes(k)) continue;
    const i = kinds.findIndex((kk, idx) => idx > 0 && idx !== marketIdx && (kk === 'corridor' || kk === 'hab'));
    if (i > 0) kinds[i] = k;
  }
  for (const i of rest) kinds[i] = r.chance(0.4) ? 'corridor' : 'hab';
  // deck levels (spire: multi-level). The hangar, market and anything joined to them stay on deck 0.
  const levels = cells.map(() => 0);
  if (arch === 'spire') {
    const ground = new Set<number>([0, marketIdx]);
    for (const [a, b] of links) {
      if (a === 0 || a === marketIdx) ground.add(b);
      if (b === 0 || b === marketIdx) ground.add(a);
    }
    for (let i = 0; i < cells.length; i++) if (!ground.has(i) && r.chance(0.6)) levels[i] = r.pick([5, 5, 10]);
    // stairs climb at most one deck (5 blocks) per corridor
    let changed = true;
    let guard = 0;
    while (changed && guard++ < 20) {
      changed = false;
      for (const [a, b] of links)
        if (Math.abs(levels[a] - levels[b]) > 5) {
          const hi = levels[a] > levels[b] ? a : b;
          if (ground.has(hi)) continue;
          levels[hi] -= 5;
          changed = true;
        }
    }
  }
  const big = arch === 'rock';
  const rooms: Room[] = cells.map(([gx, gz], i) => {
    const kind = kinds[i];
    const ox = cellX(gx),
      oz = cellZ(gz);
    if (kind === 'hangar') return { gx, gz, kind, x0: ox + 1, z0: MARGIN + 1, x1: ox + HANGAR_W - 2, z1: MARGIN + grid * CELL - 2, h: ROOM_H.hangar + (big ? 3 : 0), y: 0 };
    // varied room sizes: habs and corridors shrink or grow per room
    let inset = kind === 'corridor' ? (arch === 'frame' ? 8 : 7) : kind === 'hab' ? r.int(1, 5) : 1;
    if (big && kind !== 'market') inset = Math.max(0, inset - 2);
    if (kind === 'market' || kind === 'shipyard') inset = 1;
    let h = ROOM_H[kind];
    if (big) h += kind === 'corridor' ? 2 : 3;
    if (arch === 'spire') h = Math.max(h, 11);
    return { gx, gz, kind, x0: ox + inset, z0: oz + inset, x1: ox + CELL - 1 - inset, z1: oz + CELL - 1 - inset, h, y: levels[i] };
  });
  const plan = { grid, rooms, links, hangar: 0 };
  planCache.set(key, plan);
  return plan;
}

const F = STATION_FLOOR;
const roomCx = (rm: Room) => Math.floor((rm.x0 + rm.x1) / 2);
const roomCz = (rm: Room) => Math.floor((rm.z0 + rm.z1) / 2);

/** Interactive positions (block coords). Pure: computed from the plan, no chunk generation. */
export function stationLayout(p: StationParams): StationLayout {
  const plan = stationPlan(p);
  const hangar = plan.rooms[plan.hangar];
  // the hangar's corridor into the station leaves from the middle of its own grid cell
  const hz = cellZ(hangar.gz) + Math.floor(CELL / 2);
  const padX = hangar.x0 + 3 + PAD_HALF + 4; // pad row near the open side, room to walk behind
  const terminals: [number, number, number][] = [];
  const shipyards: [number, number, number][] = [];
  for (const rm of plan.rooms) {
    if (rm.kind === 'market') {
      const cz = roomCz(rm);
      for (let k = -1; k <= 1; k++) terminals.push([roomCx(rm) + k * 4, F + 1 + rm.y, cz]);
    }
    if (rm.kind === 'shipyard') shipyards.push([rm.x0 + 3, F + 1 + rm.y, rm.z0 + 2]);
  }
  // pads every PAD_EVERY blocks down the hall; the one level with the corridor is the player's
  const pads: [number, number, number][] = [];
  const first = hangar.z0 + 3 + PAD_HALF;
  for (let z = first; z <= hangar.z1 - 3 - PAD_HALF; z += PAD_EVERY) pads.push([padX + 0.5, F + 1, z + 0.5]);
  let mine = 0;
  for (let i = 1; i < pads.length; i++) if (Math.abs(pads[i][2] - hz) < Math.abs(pads[mine][2] - hz)) mine = i;
  const pad = pads[mine];
  const visitorPads = pads.filter((_, i) => i !== mine);
  // kiosks along the back wall, skipping the corridor doorway
  const kinds: KioskKind[] = ['trade', 'ships', 'suit', 'shipyard', 'cantina'];
  const kiosks: Kiosk[] = [];
  const kx = hangar.x1 - 4; // counter line
  const slots: number[] = [];
  for (let z = hangar.z0 + 4; z <= hangar.z1 - 4; z += 7) if (Math.abs(z - hz) > 6) slots.push(z);
  // fill the slots nearest the corridor first so the shops sit by the player's pad
  slots.sort((a, b) => Math.abs(a - hz) - Math.abs(b - hz));
  for (let i = 0; i < Math.min(kinds.length, slots.length); i++) {
    const z = slots[i];
    kiosks.push({ kind: kinds[i], vendor: [kx + 2 + 0.5, F + 1, z + 0.5], front: [kx - 1 + 0.5, F + 1, z + 0.5] });
  }
  // the classic consoles live inside their kiosks' counters
  const tk = kiosks.find((k) => k.kind === 'trade');
  const sk = kiosks.find((k) => k.kind === 'shipyard');
  terminals.push(tk ? [kx, F + 1, Math.floor(tk.vendor[2]) + 1] : [hangar.x1 - 1, F + 1, hz - 3]);
  shipyards.push(sk ? [kx, F + 1, Math.floor(sk.vendor[2]) + 1] : [hangar.x1 - 1, F + 1, hz + 3]);
  const walkways: [number, number, number][] = [];
  const cx = hangar.x0 + Math.floor((hangar.x1 - hangar.x0) * 0.62);
  for (let z = hangar.z0 + 4; z <= hangar.z1 - 4; z += 9) {
    walkways.push([cx + 0.5, F + 1, z + 0.5]);
    walkways.push([kx - 4 + 0.5, F + 1, z + 0.5]);
  }
  const ph = plan.rooms.find((r) => r.kind === 'playerhab') ?? plan.rooms[plan.rooms.length - 1];
  return {
    spawn: [hangar.x1 - 8 + 0.5, F + 1, hz + 0.5],
    pad,
    padFacing: -Math.PI / 2, // nose toward -x, out of the door
    terminals,
    shipyards,
    playerHab: [roomCx(ph) + 0.5, F + 1 + ph.y, roomCz(ph) + 0.5],
    rooms: plan.rooms.map(({ kind, x0, z0, x1, z1, y }) => ({ kind, x0, z0, x1, z1, y })),
    visitorPads,
    kiosks,
    walkways,
  };
}

/** Voxel source for station interiors. Builds the whole station once, then slices chunks. */
export class StationGen {
  private full: Uint8Array | null = null;
  private W: number;
  constructor(readonly p: StationParams) {
    this.W = p.sizeChunks * CHUNK;
  }

  generate(cx: number, cz: number): Uint8Array {
    const out = new Uint8Array(CHUNK * CHUNK * HEIGHT);
    if (cx < 0 || cz < 0 || cx >= this.p.sizeChunks || cz >= this.p.sizeChunks) return out;
    const full = this.full ?? (this.full = this.build());
    const W = this.W;
    for (let y = 0; y < HEIGHT; y++)
      for (let z = 0; z < CHUNK; z++) {
        const src = (y * W + cz * CHUNK + z) * W + cx * CHUNK;
        out.set(full.subarray(src, src + CHUNK), (y * CHUNK + z) * CHUNK);
      }
    return out;
  }

  private build(): Uint8Array {
    // walkable ships reuse the bounded-world plumbing with their own builder
    const corvette = (this.p as StationParams & { corvette?: CorvetteState }).corvette;
    if (this.p.archetype === 'corvette' && corvette) return buildCorvette(corvette);
    const derelict = (this.p as StationParams & { derelict?: number }).derelict;
    if (this.p.archetype === 'derelict' && derelict !== undefined) return buildDerelict(derelict);
    const W = this.W;
    const vox = new Uint8Array(W * W * HEIGHT);
    const at = (x: number, y: number, z: number) => (y * W + z) * W + x;
    const inb = (x: number, y: number, z: number) => x >= 0 && z >= 0 && x < W && z < W && y >= 0 && y < HEIGHT;
    const set = (x: number, y: number, z: number, b: number) => {
      if (inb(x, y, z)) vox[at(x, y, z)] = b;
    };
    const get = (x: number, y: number, z: number) => (inb(x, y, z) ? vox[at(x, y, z)] : 0);
    const fill = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, b: number) => {
      for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) set(x, y, z, b);
    };
    const plan = stationPlan(this.p);
    const r = new Rng(hash32('station-build', this.p.seed));
    const S = stationScheme(this.p);
    const arch = this.p.archetype ?? 'cluster';

    // shell box for a room: hull floor slab, walls with a skirting + eye-level band, ceiling with lamp strips
    const shell = (rm: Room) => {
      const { x0, z0, x1, z1, h } = rm;
      const F0 = F + rm.y;
      const top = F0 + h + 1;
      fill(x0, F0 - 2, z0, x1, F0 - 1, z1, B.HULL);
      fill(x0, F0, z0, x1, F0, z1, S.floor);
      // floor accents: a border strip (or a checker in big rooms)
      const checker = rm.kind === 'dome' || rm.kind === 'market';
      for (let z = z0 + 1; z < z1; z++)
        for (let x = x0 + 1; x < x1; x++) {
          const edge = x === x0 + 1 || x === x1 - 1 || z === z0 + 1 || z === z1 - 1;
          if (checker ? (x >> 2) % 2 === (z >> 2) % 2 && !edge : edge) set(x, F0, z, S.floorAlt);
        }
      const wallAt = (y: number, along: number) => (y === F0 + 1 ? S.trim : y === F0 + 3 && (S.band !== B.GLASS || along % 3 === 0) ? S.band : S.wall);
      for (let y = F0 + 1; y < top; y++)
        for (let x = x0; x <= x1; x++)
          for (const z of [z0, z1]) set(x, y, z, wallAt(y, x));
      for (let y = F0 + 1; y < top; y++)
        for (let z = z0; z <= z1; z++)
          for (const x of [x0, x1]) set(x, y, z, wallAt(y, z));
      fill(x0, top, z0, x1, top, z1, S.ceil === B.GLASS && rm.kind !== 'hangar' && rm.kind !== 'reactor' ? B.HULL : S.ceil);
      // glass-roof schemes: a skylight panel in the middle of habitable rooms
      if (S.ceil === B.GLASS && (rm.kind === 'hab' || rm.kind === 'corridor' || rm.kind === 'playerhab')) fill(x0 + 3, top, z0 + 3, x1 - 3, top, z1 - 3, B.GLASS);
      // lamp strips in the ceiling
      for (let x = x0 + 2; x < x1 - 1; x += S.lampEvery) for (let z = z0 + 2; z < z1 - 1; z += S.lampEvery) set(x, top, z, B.LAMP);
      // hull frame ribs outside the walls give the exterior some chunk
      for (let x = x0; x <= x1; x += 6) {
        for (let y = F0 - 2; y <= top; y++) {
          if (get(x, y, z0 - 1) === 0) set(x, y, z0 - 1, B.HULL);
          if (get(x, y, z1 + 1) === 0) set(x, y, z1 + 1, B.HULL);
        }
      }
      // raised decks stand on pillars
      if (rm.y > 0)
        for (const [px, pz] of [
          [x0 + 2, z0 + 2],
          [x1 - 2, z0 + 2],
          [x0 + 2, z1 - 2],
          [x1 - 2, z1 - 2],
        ])
          for (let y = F - 2; y < F0 - 2; y++) if (get(px, y, pz) === 0) set(px, y, pz, B.HULL);
    };

    for (const rm of plan.rooms) shell(rm);

    // corridors between linked rooms: 5 wide, 5 tall, punched through both walls, on the higher room's deck
    const corridor = (a: Room, b: Room) => {
      const fl = F + Math.max(a.y, b.y);
      const horiz = a.gz === b.gz; // joined along x
      const [L, R] = horiz ? (a.gx < b.gx ? [a, b] : [b, a]) : a.gz < b.gz ? [a, b] : [b, a];
      const c = horiz ? cellZ(L.gz) + Math.floor(CELL / 2) : cellX(L.gx) + Math.floor(CELL / 2);
      const s0 = horiz ? L.x1 : L.z1,
        s1 = horiz ? R.x0 : R.z0;
      // (u = along the corridor, w = across) -> world
      const put = (u: number, y: number, w: number, blk: number) => (horiz ? set(u, y, w, blk) : set(w, y, u, blk));
      for (let u = s0; u <= s1; u++) {
        const inside = u === s0 || u === s1;
        for (let w = c - 3; w <= c + 3; w++) {
          const wall = w === c - 3 || w === c + 3;
          if (!inside) {
            for (let y = F - 2; y < fl; y++) put(u, y, w, y >= fl - 2 ? B.HULL : 0);
            put(u, fl, w, wall ? B.HULL : S.floor);
            for (let y = fl + 1; y <= fl + 5; y++) put(u, y, w, wall ? (y === fl + 3 && u % 3 === 0 ? B.GLASS : y === fl + 1 ? S.trim : S.wall) : B.AIR);
            put(u, fl + 6, w, u % 4 === 0 && !wall ? B.LAMP : B.HULL);
          } else if (!wall) {
            // the doorway: the wall below the corridor deck stays solid (stairs climb up to it)
            for (let y = F + 1; y <= fl; y++) if (y < fl) put(u, y, w, S.wall);
            put(u, fl, w, S.floor);
            for (let y = fl + 1; y <= fl + 5; y++) put(u, y, w, B.AIR);
          }
        }
      }
    };
    for (const [ai, bi] of plan.links) corridor(plan.rooms[ai], plan.rooms[bi]);

    // room interiors
    const layout = stationLayout(this.p);
    for (const rm of plan.rooms) {
      const cx = roomCx(rm),
        cz = roomCz(rm);
      const F = STATION_FLOOR + rm.y; // this room's deck
      const top = F + rm.h + 1;
      switch (rm.kind) {
        case 'hangar': {
          // the whole -x wall is an open mouth to space, framed in trim with a lit lip
          for (let z = rm.z0 + 2; z <= rm.z1 - 2; z++) for (let y = F + 1; y < top - 2; y++) set(rm.x0, y, z, B.AIR);
          for (let z = rm.z0 + 1; z <= rm.z1 - 1; z++) set(rm.x0, top - 2, z, B.TRIM);
          for (let z = rm.z0 + 1; z <= rm.z1 - 1; z += 9) for (let y = F + 1; y < top - 1; y++) set(rm.x0, y, z, y % 4 === 0 ? B.LAMP : B.TRIM);
          for (let z = rm.z0 + 1; z <= rm.z1 - 1; z++) {
            set(rm.x0 - 1, F, z, B.FLOOR);
            set(rm.x0 - 2, F, z, z % 2 ? B.LAMP : B.TRIM);
            set(rm.x0 - 1, F - 1, z, B.HULL);
            set(rm.x0 - 2, F - 1, z, B.HULL);
          }
          // landing pads with trim rings and corner lamp posts
          for (const pp of [layout.pad, ...layout.visitorPads]) {
            const px = Math.floor(pp[0]),
              pz = Math.floor(pp[2]);
            for (let dz = -PAD_HALF - 1; dz <= PAD_HALF + 1; dz++)
              for (let dx = -PAD_HALF - 1; dx <= PAD_HALF + 1; dx++) {
                const ring = Math.abs(dx) === PAD_HALF + 1 || Math.abs(dz) === PAD_HALF + 1;
                set(px + dx, F, pz + dz, ring ? B.TRIM : (dx === 0) !== (dz === 0) && pp !== layout.pad ? S.floorAlt : B.PAD);
              }
            for (const [sx, sz] of [
              [-1, -1],
              [1, -1],
              [-1, 1],
              [1, 1],
            ]) {
              const lx = px + sx * (PAD_HALF + 2),
                lz = pz + sz * (PAD_HALF + 2);
              set(lx, F + 1, lz, B.TRIM);
              set(lx, F + 2, lz, B.LAMP);
            }
          }
          // a hazard line splits the landing strip from the concourse; pillars hold up the roof
          const lineX = Math.floor(layout.pad[0]) + PAD_HALF + 4;
          for (let z = rm.z0 + 1; z <= rm.z1 - 1; z++) set(lineX, F, z, z % 2 ? B.TRIM : S.floorAlt);
          for (let z = rm.z0 + 5; z <= rm.z1 - 5; z += 12) {
            for (let y = F + 1; y < top; y++) set(lineX + 1, y, z, y === F + 4 || y === top - 3 ? B.LAMP : S.trim === B.TRIM ? B.HULL : S.trim);
          }
          // overhead gantry beams across the hall
          for (let z = rm.z0 + 5; z <= rm.z1 - 5; z += 12) for (let x = rm.x0 + 1; x < rm.x1; x++) set(x, top - 1, z, B.TRIM);
          // kiosks: counter, awning, sign light, a back wall panel in the faction colour
          for (const k of layout.kiosks) {
            const vx = Math.floor(k.vendor[0]),
              vz = Math.floor(k.vendor[2]);
            const cxk = vx - 2;
            for (let dz = -2; dz <= 2; dz++) {
              set(cxk, F + 1, vz + dz, Math.abs(dz) === 2 ? S.trim : B.PANEL);
              for (let x = cxk; x <= rm.x1 - 1; x++) set(x, F + 5, vz + dz, Math.abs(dz) === 2 ? B.TRIM : B.HULL);
              set(cxk - 1, F + 5, vz + dz, B.TRIM);
              for (let y = F + 1; y <= F + 4; y++) if (Math.abs(dz) === 2) set(cxk + 1, y, vz + dz, B.HULL);
            }
            for (let dz = -1; dz <= 1; dz++) for (let y = F + 2; y <= F + 4; y++) set(rm.x1, y, vz + dz, k.kind === 'cantina' ? B.TOP2 : k.kind === 'ships' ? B.TOP0 : B.TOP1);
            set(cxk - 1, F + 4, vz, B.LAMP);
            set(cxk + 2, F + 4, vz, B.LAMP);
          }
          // cargo crates in the corners of the landing strip
          for (let k = 0; k < 10; k++) {
            const bx = rm.x0 + 2 + r.int(0, 3),
              bz = r.chance(0.5) ? rm.z0 + 1 + r.int(0, 2) : rm.z1 - 1 - r.int(0, 2);
            const hh = r.int(1, 3);
            for (let y = F + 1; y <= F + hh; y++) set(bx, y, bz, y === F + hh ? B.TRIM : B.HULL);
          }
          break;
        }
        case 'market': {
          // counter line with terminals, awnings of trim, stalls of glass
          for (let x = rm.x0 + 3; x <= rm.x1 - 3; x++) set(x, F + 1, cz + 1, B.PANEL);
          for (let x = rm.x0 + 3; x <= rm.x1 - 3; x++) set(x, F + 4, cz + 2, B.TRIM);
          for (const t of layout.terminals) {
            if (t[0] > rm.x0 && t[0] < rm.x1 && t[2] > rm.z0 && t[2] < rm.z1) {
              set(t[0], t[1], t[2], B.TERMINAL);
              set(t[0], t[1] + 1, t[2] + 1, B.LAMP);
            }
          }
          // stalls
          for (let k = 0; k < 4; k++) {
            const sx = rm.x0 + 3 + k * 5;
            if (sx + 2 >= rm.x1) break;
            for (let x = sx; x <= sx + 2; x++) {
              set(x, F + 1, rm.z1 - 3, B.HULL);
              set(x, F + 2, rm.z1 - 3, B.GLASS);
            }
            set(sx + 1, F + 3, rm.z1 - 2, B.LAMP);
          }
          break;
        }
        case 'shipyard': {
          // gantry frame and a blueprint floor grid
          for (let x = rm.x0 + 3; x <= rm.x1 - 3; x++)
            for (let z = rm.z0 + 5; z <= rm.z1 - 3; z++) if ((x + z) % 2 === 0 && (x === rm.x0 + 3 || x === rm.x1 - 3 || z === rm.z0 + 5 || z === rm.z1 - 3)) set(x, F, z, B.PAD);
          for (const gxp of [rm.x0 + 3, rm.x1 - 3])
            for (const gzp of [rm.z0 + 5, rm.z1 - 3]) for (let y = F + 1; y < top - 1; y++) set(gxp, y, gzp, y % 3 === 0 ? B.LAMP : B.TRIM);
          for (let x = rm.x0 + 3; x <= rm.x1 - 3; x++) {
            set(x, top - 2, rm.z0 + 5, B.TRIM);
            set(x, top - 2, rm.z1 - 3, B.TRIM);
          }
          for (const s of layout.shipyards) if (s[0] > rm.x0 && s[0] < rm.x1 && s[2] > rm.z0 && s[2] < rm.z1) set(s[0], s[1], s[2], B.SHIPYARD);
          break;
        }
        case 'dome': {
          // replace the flat ceiling with a glass hemisphere
          fill(rm.x0 + 1, top, rm.z0 + 1, rm.x1 - 1, top, rm.z1 - 1, B.AIR);
          fill(rm.x0, F + 4, rm.z0, rm.x1, top, rm.z1, B.AIR);
          const R = Math.floor((rm.x1 - rm.x0) / 2);
          for (let y = F + 1; y <= F + 1 + R; y++)
            for (let z = rm.z0; z <= rm.z1; z++)
              for (let x = rm.x0; x <= rm.x1; x++) {
                const d = Math.hypot(x - cx, (y - F - 1) * 1.1, z - cz);
                if (d <= R && d > R - 1.2) set(x, y, z, y <= F + 3 ? (y === F + 1 ? B.TRIM : B.PANEL) : (x + z + y) % 7 === 0 ? B.TRIM : B.GLASS);
                else if (d <= R - 1.2 && y > F + 3) set(x, y, z, B.AIR);
              }
          // benches and a planter ring
          for (let a = 0; a < 12; a++) {
            const ang = (a / 12) * Math.PI * 2;
            const bx = Math.round(cx + Math.cos(ang) * (R - 4)),
              bz = Math.round(cz + Math.sin(ang) * (R - 4));
            set(bx, F + 1, bz, a % 3 === 0 ? B.TOP0 : B.HULL);
            if (a % 3 === 0) {
              set(bx, F + 2, bz, B.TRUNK0);
              set(bx, F + 3, bz, B.CANOPY0);
            }
          }
          set(cx, F + 1, cz, B.LAMP);
          break;
        }
        case 'reactor': {
          // a glowing core column wrapped in trim cages
          for (let y = F + 1; y < top; y++)
            for (let dz = -2; dz <= 2; dz++)
              for (let dx = -2; dx <= 2; dx++) {
                const edge = Math.abs(dx) === 2 || Math.abs(dz) === 2;
                const corner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
                if (corner) continue;
                if (edge) set(cx + dx, y, cz + dz, y % 3 === 0 ? B.TRIM : B.GLASS);
                else set(cx + dx, y, cz + dz, B.LAMP);
              }
          // floor hazard ring
          for (let dz = -5; dz <= 5; dz++)
            for (let dx = -5; dx <= 5; dx++) {
              const d = Math.max(Math.abs(dx), Math.abs(dz));
              if (d === 4) set(cx + dx, F, cz + dz, B.TRIM);
            }
          // pipes along the walls
          for (let z = rm.z0 + 2; z <= rm.z1 - 2; z += 3)
            for (let y = F + 1; y < top - 1; y++) {
              set(rm.x0 + 1, y, z, B.HULL);
              set(rm.x1 - 1, y, z, B.HULL);
            }
          break;
        }
        case 'hab': {
          // bunks, a table, a lamp
          for (let k = 0; k < 3; k++) {
            const bz = rm.z0 + 2 + k * 3;
            if (bz >= rm.z1 - 1) break;
            set(rm.x0 + 1, F + 1, bz, B.PANEL);
            set(rm.x0 + 2, F + 1, bz, B.PANEL);
            set(rm.x0 + 1, F + 3, bz, B.PANEL);
            set(rm.x0 + 2, F + 3, bz, B.PANEL);
          }
          set(cx + 2, F + 1, cz, B.HULL);
          set(cx + 2, F + 2, cz, B.LAMP);
          // a window
          for (let z = cz - 1; z <= cz + 1; z++) for (let y = F + 2; y <= F + 4; y++) set(rm.x1, y, z, B.GLASS);
          break;
        }
        case 'corridor': {
          // junction room: plants and a light column
          set(cx, F + 1, cz, B.TRIM);
          set(cx, F + 2, cz, B.LAMP);
          break;
        }
        case 'playerhab': {
          // deliberately empty: corner lamps and a pad-marked build area
          for (const [x, z] of [
            [rm.x0 + 1, rm.z0 + 1],
            [rm.x1 - 1, rm.z0 + 1],
            [rm.x0 + 1, rm.z1 - 1],
            [rm.x1 - 1, rm.z1 - 1],
          ])
            set(x, F + 1, z, B.LAMP);
          for (let x = rm.x0 + 1; x < rm.x1; x++) {
            set(x, F, rm.z0 + 1, B.TRIM);
            set(x, F, rm.z1 - 1, B.TRIM);
          }
          for (let z = rm.z0 + 1; z < rm.z1; z++) {
            set(rm.x0 + 1, F, z, B.TRIM);
            set(rm.x1 - 1, F, z, B.TRIM);
          }
          break;
        }
      }
    }
    // re-open every doorway (room props must never block a corridor), two blocks deep into each room;
    // a room below the corridor deck gets a flight of 1-block stairs climbing up to the door
    for (const [ai, bi] of plan.links) {
      const a = plan.rooms[ai],
        b = plan.rooms[bi];
      const fl = Math.max(a.y, b.y);
      const horiz = a.gz === b.gz;
      const [L, R] = horiz ? (a.gx < b.gx ? [a, b] : [b, a]) : a.gz < b.gz ? [a, b] : [b, a];
      const c = horiz ? cellZ(L.gz) + Math.floor(CELL / 2) : cellX(L.gx) + Math.floor(CELL / 2);
      const put = (u: number, y: number, w: number, blk: number) => (horiz ? set(u, y, w, blk) : set(w, y, u, blk));
      // side: room, wall coordinate, direction pointing into the room
      for (const [rm, wallU, dir] of [
        [L, horiz ? L.x1 : L.z1, -1],
        [R, horiz ? R.x0 : R.z0, 1],
      ] as [Room, number, number][]) {
        const D = fl - rm.y;
        const base = F + rm.y;
        const depth = Math.max(2, D);
        for (let k = 0; k <= depth; k++) {
          const u = wallU + dir * k;
          for (let w = c - 2; w <= c + 2; w++) {
            // step k (1..D) tops out at base + D - k + 1; k = 0 is the wall/door sill
            const stepTop = k === 0 ? base + D : k <= D ? base + D - k + 1 : base;
            if (k > 0 && k <= D) for (let y = base + 1; y <= stepTop; y++) put(u, y, w, y === stepTop ? (w === c - 2 || w === c + 2 ? S.trim : S.floor) : B.HULL);
            for (let y = stepTop + 1; y <= stepTop + 5; y++) put(u, y, w, B.AIR);
          }
        }
      }
    }
    // the hangar's own consoles (placed last so nothing overwrites them)
    for (const t of layout.terminals) set(t[0], t[1], t[2], B.TERMINAL);
    for (const s of layout.shipyards) set(s[0], s[1], s[2], B.SHIPYARD);
    // clear headroom above the spawn and pad (crates must not land there)
    for (const pt of [layout.spawn, layout.pad, ...layout.kiosks.map((k) => k.front), ...layout.kiosks.map((k) => k.vendor)]) for (let y = F + 1; y <= F + 3; y++) set(Math.floor(pt[0]), y, Math.floor(pt[2]), B.AIR);
    if (arch === 'rock') this.rockify(vox, W);
    return vox;
  }

  /** Hollowed-asteroid look: hull and panels become raw rock with ore veins; windows become lumite crystal. */
  private rockify(vox: Uint8Array, W: number) {
    const seed = this.p.seed;
    for (let i = 0; i < vox.length; i++) {
      const b = vox[i];
      if (b !== B.HULL && b !== B.PANEL && b !== B.GLASS) continue;
      const x = i % W,
        z = Math.floor(i / W) % W,
        y = Math.floor(i / (W * W));
      const h = hash32('rockify', seed, x >> 1, y >> 1, z >> 1) % 100;
      if (b === B.GLASS) vox[i] = h < 50 ? B.LUMITE : B.BASALT;
      else vox[i] = h < 6 ? B.FERROX : h < 8 ? B.LUMITE : h < 45 ? B.BASALT : B.STONE;
    }
  }
}
