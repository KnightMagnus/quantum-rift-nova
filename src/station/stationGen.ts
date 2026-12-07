import { CHUNK, HEIGHT, type PlanetPalette } from '../world/planet';
import { B } from '../core/blocks';
import { Rng, hash32 } from '../core/rng';
import type { StationInfo, StarSystem, Economy } from '../core/universe';

// Procedural station interiors: a grid of room modules joined by corridors, built as a bounded voxel world.
// The plan (which room goes where) is cheap and pure, so the layout can be queried without generating chunks.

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
  rooms: { kind: RoomKind; x0: number; z0: number; x1: number; z1: number }[];
}

export const STATION_FLOOR = 10; // deck surface block y; you stand at y = 11
const CELL = 26; // blocks per grid cell
const MARGIN = 8; // empty space around the station
const PAD_HALF = 4; // 9x9 landing pad

const ROOM_H: Record<RoomKind, number> = { hangar: 18, market: 9, shipyard: 12, corridor: 6, hab: 6, dome: 12, reactor: 12, playerhab: 10 };

function stationPalette(seed: number): PlanetPalette {
  const r = new Rng(hash32('station-pal', seed));
  const accent: [number, number, number] = r.pick([
    [255, 176, 64],
    [90, 232, 255],
    [255, 90, 120],
    [125, 255, 138],
  ]);
  const grey = (v: number): [number, number, number] => [v, v + 4, v + 12];
  return {
    sky: [6, 4, 16],
    horizon: [18, 12, 34],
    fog: [10, 8, 20],
    liquid: [60, 140, 200],
    stone: grey(110),
    soil: [92, 70, 52],
    sand: [180, 160, 120],
    tops: [
      [70, 150, 80],
      [90, 170, 90],
      [60, 130, 110],
      [110, 160, 70],
    ],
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
  const grid = r.int(4, 5);
  const blocks = grid * CELL + MARGIN * 2;
  return {
    kind: 'station',
    seed: info.seed,
    sizeChunks: Math.ceil(blocks / CHUNK),
    palette: stationPalette(info.seed ^ sys.seed),
    gravity: 22,
    grid,
    economy: info.economy,
    name: info.name,
  };
}

function gridOf(p: StationParams): number {
  if (p.grid) return p.grid;
  return Math.max(2, Math.floor((p.sizeChunks * CHUNK - MARGIN * 2) / CELL));
}

const planCache = new Map<string, StationPlan>();

/** Room grid for a station. Pure and deterministic from the seed. */
export function stationPlan(p: StationParams): StationPlan {
  const grid = gridOf(p);
  const key = `${p.seed}:${grid}`;
  const hit = planCache.get(key);
  if (hit) return hit;
  const r = new Rng(hash32('station-plan', p.seed));
  const used = new Map<number, number>(); // cell -> room index
  const cells: [number, number][] = [];
  const links: [number, number][] = [];
  const cid = (x: number, z: number) => z * grid + x;
  // hangar on the -x edge so its door opens to space
  const hz = r.int(1, grid - 2);
  cells.push([0, hz]);
  used.set(cid(0, hz), 0);
  const target = Math.min(grid * grid, Math.max(8, Math.round(grid * grid * r.range(0.6, 0.85))));
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  let guard = 0;
  while (cells.length < target && guard++ < 2000) {
    // grow from a random existing room (bias toward recent ones for long wings)
    const from = r.chance(0.5) ? cells.length - 1 - Math.floor(r.next() * Math.min(3, cells.length)) : Math.floor(r.next() * cells.length);
    const [fx, fz] = cells[from];
    const [dx, dz] = r.pick(dirs);
    const nx = fx + dx,
      nz = fz + dz;
    if (nx < 0 || nz < 0 || nx >= grid || nz >= grid || used.has(cid(nx, nz))) continue;
    if (from === 0 && dx !== 1) continue; // the hangar only connects inward
    used.set(cid(nx, nz), cells.length);
    links.push([from, cells.length]);
    cells.push([nx, nz]);
  }
  // a few loops so it isn't a pure tree
  for (let i = 1; i < cells.length; i++) {
    const [x, z] = cells[i];
    for (const [dx, dz] of [
      [1, 0],
      [0, 1],
    ]) {
      const j = used.get(cid(x + dx, z + dz));
      if (j === undefined || j === 0 || x + dx >= grid || z + dz >= grid) continue;
      if (links.some(([a, b]) => (a === i && b === j) || (a === j && b === i))) continue;
      if (r.chance(0.3)) links.push([i, j]);
    }
  }
  // assign room kinds: market next to the hangar, then the rest in shuffled order
  const kinds: RoomKind[] = cells.map(() => 'hab');
  kinds[0] = 'hangar';
  const order = cells.map((_, i) => i).slice(1);
  const marketIdx = links.find(([a]) => a === 0)?.[1] ?? 1;
  kinds[marketIdx] = 'market';
  const rest = r.shuffle(order.filter((i) => i !== marketIdx));
  const want: RoomKind[] = ['shipyard', 'playerhab', 'reactor', 'dome'];
  // domes prefer edge cells (nicer view)
  for (const k of want) {
    let pick = rest.findIndex((i) => k !== 'dome' || cells[i][0] === grid - 1 || cells[i][1] === 0 || cells[i][1] === grid - 1);
    if (pick < 0) pick = 0;
    if (!rest.length) break;
    kinds[rest[pick]] = k;
    rest.splice(pick, 1);
  }
  for (const i of rest) kinds[i] = r.chance(0.4) ? 'corridor' : 'hab';
  const rooms: Room[] = cells.map(([gx, gz], i) => {
    const kind = kinds[i];
    const ox = MARGIN + gx * CELL,
      oz = MARGIN + gz * CELL;
    const inset = kind === 'corridor' ? 7 : kind === 'hab' ? 3 : 1;
    return { gx, gz, kind, x0: ox + inset, z0: oz + inset, x1: ox + CELL - 1 - inset, z1: oz + CELL - 1 - inset, h: ROOM_H[kind] };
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
  const hz = roomCz(hangar);
  const px = hangar.x0 + 2 + PAD_HALF + 3; // pad sits near the door, room behind it to walk
  const terminals: [number, number, number][] = [];
  const shipyards: [number, number, number][] = [];
  for (const rm of plan.rooms) {
    if (rm.kind === 'market') {
      const cz = roomCz(rm);
      for (let k = -1; k <= 1; k++) terminals.push([roomCx(rm) + k * 4, F + 1, cz]);
    }
    if (rm.kind === 'shipyard') shipyards.push([rm.x0 + 3, F + 1, rm.z0 + 2]);
  }
  // hangar terminals: one trade, one shipyard console against the back wall
  terminals.push([hangar.x1 - 1, F + 1, hz - 3]);
  shipyards.push([hangar.x1 - 1, F + 1, hz + 3]);
  const ph = plan.rooms.find((r) => r.kind === 'playerhab') ?? plan.rooms[plan.rooms.length - 1];
  return {
    spawn: [hangar.x1 - 3 + 0.5, F + 1, hz + 0.5],
    pad: [px + 0.5, F + 1, hz + 0.5],
    padFacing: -Math.PI / 2, // nose toward -x, out of the door
    terminals,
    shipyards,
    playerHab: [roomCx(ph) + 0.5, F + 1, roomCz(ph) + 0.5],
    rooms: plan.rooms.map(({ kind, x0, z0, x1, z1 }) => ({ kind, x0, z0, x1, z1 })),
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

    // shell box for a room: hull floor slab, panel walls with trim bands, hull ceiling with lamp strips
    const shell = (rm: Room) => {
      const { x0, z0, x1, z1, h } = rm;
      const top = F + h + 1;
      fill(x0, F - 2, z0, x1, F - 1, z1, B.HULL);
      fill(x0, F, z0, x1, F, z1, B.FLOOR);
      for (let y = F + 1; y < top; y++)
        for (let x = x0; x <= x1; x++)
          for (const z of [z0, z1]) set(x, y, z, y === F + 1 ? B.TRIM : B.PANEL);
      for (let y = F + 1; y < top; y++)
        for (let z = z0; z <= z1; z++)
          for (const x of [x0, x1]) set(x, y, z, y === F + 1 ? B.TRIM : B.PANEL);
      fill(x0, top, z0, x1, top, z1, B.HULL);
      // lamp strips in the ceiling
      for (let x = x0 + 2; x < x1 - 1; x += 4) for (let z = z0 + 2; z < z1 - 1; z += 4) set(x, top, z, B.LAMP);
      // hull frame ribs outside the walls give the exterior some chunk
      for (let x = x0; x <= x1; x += 6) {
        for (let y = F - 2; y <= top; y++) {
          if (get(x, y, z0 - 1) === 0) set(x, y, z0 - 1, B.HULL);
          if (get(x, y, z1 + 1) === 0) set(x, y, z1 + 1, B.HULL);
        }
      }
    };

    for (const rm of plan.rooms) shell(rm);

    // corridors between linked rooms: 5 wide, 5 tall, punched through both walls
    for (const [ai, bi] of plan.links) {
      const a = plan.rooms[ai],
        b = plan.rooms[bi];
      const horiz = a.gz === b.gz; // joined along x
      if (horiz) {
        const [L, R] = a.gx < b.gx ? [a, b] : [b, a];
        const cz = MARGIN + L.gz * CELL + Math.floor(CELL / 2);
        const xs = L.x1,
          xe = R.x0;
        for (let x = xs; x <= xe; x++) {
          const inside = x === xs || x === xe;
          for (let z = cz - 3; z <= cz + 3; z++) {
            const wall = z === cz - 3 || z === cz + 3;
            if (!inside) {
              fill(x, F - 2, z, x, F - 1, z, B.HULL);
              set(x, F, z, wall ? B.HULL : B.FLOOR);
              for (let y = F + 1; y <= F + 5; y++) set(x, y, z, wall ? (y === F + 3 && x % 3 === 0 ? B.GLASS : B.PANEL) : B.AIR);
              set(x, F + 6, z, x % 4 === 0 && !wall ? B.LAMP : B.HULL);
            } else if (!wall) for (let y = F + 1; y <= F + 5; y++) set(x, y, z, B.AIR);
          }
        }
      } else {
        const [L, R] = a.gz < b.gz ? [a, b] : [b, a];
        const cx = MARGIN + L.gx * CELL + Math.floor(CELL / 2);
        const zs = L.z1,
          ze = R.z0;
        for (let z = zs; z <= ze; z++) {
          const inside = z === zs || z === ze;
          for (let x = cx - 3; x <= cx + 3; x++) {
            const wall = x === cx - 3 || x === cx + 3;
            if (!inside) {
              fill(x, F - 2, z, x, F - 1, z, B.HULL);
              set(x, F, z, wall ? B.HULL : B.FLOOR);
              for (let y = F + 1; y <= F + 5; y++) set(x, y, z, wall ? (y === F + 3 && z % 3 === 0 ? B.GLASS : B.PANEL) : B.AIR);
              set(x, F + 6, z, z % 4 === 0 && !wall ? B.LAMP : B.HULL);
            } else if (!wall) for (let y = F + 1; y <= F + 5; y++) set(x, y, z, B.AIR);
          }
        }
      }
    }

    // room interiors
    const layout = stationLayout(this.p);
    for (const rm of plan.rooms) {
      const cx = roomCx(rm),
        cz = roomCz(rm);
      const top = F + rm.h + 1;
      switch (rm.kind) {
        case 'hangar': {
          // big door to space on the -x wall, framed in trim
          for (let z = rm.z0 + 2; z <= rm.z1 - 2; z++) for (let y = F + 1; y < top - 2; y++) set(rm.x0, y, z, B.AIR);
          for (let z = rm.z0 + 1; z <= rm.z1 - 1; z++) set(rm.x0, top - 2, z, B.TRIM);
          for (let y = F + 1; y < top - 1; y++) {
            set(rm.x0, y, rm.z0 + 1, B.TRIM);
            set(rm.x0, y, rm.z1 - 1, B.TRIM);
          }
          // a lip of deck outside the door, lit at the edge
          for (let z = rm.z0 + 1; z <= rm.z1 - 1; z++) {
            set(rm.x0 - 1, F, z, B.FLOOR);
            set(rm.x0 - 2, F, z, z % 2 ? B.LAMP : B.TRIM);
            set(rm.x0 - 1, F - 1, z, B.HULL);
            set(rm.x0 - 2, F - 1, z, B.HULL);
          }
          // landing pad with a trim ring
          const [px, , pz] = layout.pad.map(Math.floor) as [number, number, number];
          for (let dz = -PAD_HALF - 1; dz <= PAD_HALF + 1; dz++)
            for (let dx = -PAD_HALF - 1; dx <= PAD_HALF + 1; dx++) {
              const ring = Math.abs(dx) === PAD_HALF + 1 || Math.abs(dz) === PAD_HALF + 1;
              set(px + dx, F, pz + dz, ring ? B.TRIM : B.PAD);
            }
          // lamp pillars at the pad corners
          for (const [sx, sz] of [
            [-1, -1],
            [1, -1],
            [-1, 1],
            [1, 1],
          ]) {
            const lx = px + sx * (PAD_HALF + 3),
              lz = pz + sz * (PAD_HALF + 3);
            set(lx, F + 1, lz, B.TRIM);
            set(lx, F + 2, lz, B.LAMP);
          }
          // stacked cargo crates along the back corners
          for (let k = 0; k < 6; k++) {
            const bx = rm.x1 - 2 - r.int(0, 3),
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
    // re-open every doorway (room props must never block a corridor), two blocks deep into each room
    for (const [ai, bi] of plan.links) {
      const a = plan.rooms[ai],
        b = plan.rooms[bi];
      if (a.gz === b.gz) {
        const [L, R] = a.gx < b.gx ? [a, b] : [b, a];
        const cz = MARGIN + L.gz * CELL + Math.floor(CELL / 2);
        fill(L.x1 - 2, F + 1, cz - 2, L.x1, F + 5, cz + 2, B.AIR);
        fill(R.x0, F + 1, cz - 2, R.x0 + 2, F + 5, cz + 2, B.AIR);
      } else {
        const [L, R] = a.gz < b.gz ? [a, b] : [b, a];
        const cx = MARGIN + L.gx * CELL + Math.floor(CELL / 2);
        fill(cx - 2, F + 1, L.z1 - 2, cx + 2, F + 5, L.z1, B.AIR);
        fill(cx - 2, F + 1, R.z0, cx + 2, F + 5, R.z0 + 2, B.AIR);
      }
    }
    // the hangar's own consoles (placed last so nothing overwrites them)
    for (const t of layout.terminals) set(t[0], t[1], t[2], B.TERMINAL);
    for (const s of layout.shipyards) set(s[0], s[1], s[2], B.SHIPYARD);
    // clear headroom above the spawn and pad (crates must not land there)
    for (const pt of [layout.spawn, layout.pad]) for (let y = F + 1; y <= F + 3; y++) set(Math.floor(pt[0]), y, Math.floor(pt[2]), B.AIR);
    return vox;
  }
}
