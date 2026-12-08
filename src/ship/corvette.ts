import { B } from '../core/blocks';
import { hash32 } from '../core/rng';
import { CHUNK, HEIGHT } from '../world/planet';
import { stationPalette, type StationParams } from '../station/stationGen';
import type { ShipBlock, ShipBlueprint, ShipPartId } from './types';

// The corvette: a ship big enough to walk around in. It is built from a chain of modules
// (bridge, then up to six rooms, then the engine room). The same module list drives both the
// flyable block blueprint (so stats come from the normal ship rules) and the walkable interior.

export type CorvetteModule = 'cargo' | 'fuel' | 'shield' | 'guns' | 'quarters' | 'lab' | 'warp';

export interface ModuleInfo {
  name: string;
  price: number;
  desc: string;
  /** ship part that fills the module's core in the flyable blueprint */
  part: ShipPartId;
}

export const MODULES: Record<CorvetteModule, ModuleInfo> = {
  cargo: { name: 'Cargo Hold', price: 2500, desc: '+6 cargo bays', part: 'cargo' },
  fuel: { name: 'Fuel Bay', price: 2000, desc: '+6 fuel tanks', part: 'fuel' },
  shield: { name: 'Shield Room', price: 4000, desc: '+6 shield emitters', part: 'shield' },
  guns: { name: 'Gun Deck', price: 5000, desc: '+6 forward lasers', part: 'laser' },
  quarters: { name: 'Crew Quarters', price: 1500, desc: 'bunks and a galley', part: 'hull' },
  lab: { name: 'Survey Lab', price: 3000, desc: '+6 scanners', part: 'scanner' },
  warp: { name: 'Warp Core', price: 6000, desc: '+6 warp coils', part: 'warp' },
};

export const MAX_MODULES = 6;
export const CORVETTE_PRICE = 25000;
export const STARTER_MODULES: CorvetteModule[] = ['quarters', 'cargo'];

export interface CorvetteState {
  name: string;
  seed: number;
  modules: CorvetteModule[];
}

// ------------------------------------------------------------------ flyable blueprint

/**
 * Block blueprint, nose (+z) first: a 5x3 bridge, two rows per module, and a four-row engine block.
 * Shell blocks are hull plating; each module's core (3 wide, 2 long) is its ship part.
 */
export function corvetteBlueprint(c: CorvetteState): ShipBlueprint {
  const blocks: ShipBlock[] = [];
  const put = (x: number, y: number, z: number, part: ShipPartId, dir?: number) => blocks.push(dir === undefined ? { x, y, z, part, color: 7 } : { x, y, z, part, dir, color: 7 });
  const shellRow = (z: number, core: ShipPartId, coreDir?: number) => {
    for (let x = -2; x <= 2; x++)
      for (let y = 0; y <= 2; y++) {
        const edge = Math.abs(x) === 2 || y === 0 || y === 2;
        if (edge) put(x, y, z, 'hull');
        else put(x, y, z, core, coreDir);
      }
  };
  const n = c.modules.length;
  const zFront = 2 * n + 3;
  // bridge: glass nose, cockpit behind it
  for (let x = -1; x <= 1; x++) put(x, 1, zFront + 1, 'glass');
  shellRow(zFront, 'cockpit');
  // a single cockpit: the side cells of that row become glass
  for (const b of blocks) if (b.z === zFront && b.part === 'cockpit' && b.x !== 0) b.part = 'glass';
  shellRow(zFront - 1, 'hull');
  // modules
  c.modules.forEach((m, i) => {
    const info = MODULES[m];
    const dir = info.part === 'laser' ? 4 : undefined;
    for (let k = 0; k < 2; k++) shellRow(zFront - 2 - i * 2 - k, info.part, dir);
  });
  // engine block: reactors, pulse ring, warp coil, fuel, then a wall of rear thrusters
  const zE = zFront - 2 - n * 2;
  shellRow(zE, 'reactor');
  shellRow(zE - 1, 'reactor');
  for (let x = -1; x <= 1; x++) {
    const b = blocks.find((q) => q.x === x && q.y === 1 && q.z === zE - 1)!;
    b.part = x === 0 ? 'pulse' : x < 0 ? 'warp' : 'fuel';
  }
  for (let x = -2; x <= 2; x++) for (let y = 0; y <= 2; y++) put(x, y, zE - 2, 'thruster', 5);
  // short wings with lights for silhouette
  for (const s of [-1, 1]) {
    put(3 * s, 1, zE, 'wing');
    put(3 * s, 1, zE + 1, 'wing');
    put(4 * s, 1, zE, 'light');
  }
  return { name: c.name, blocks, kept: true };
}

/** Is the ship the player flies right now this corvette? */
export function corvetteActive(ship: ShipBlueprint, c: CorvetteState | undefined): boolean {
  return !!c && ship.name === c.name && ship.blocks.length === corvetteBlueprint(c).blocks.length;
}

// ------------------------------------------------------------------ walkable interior

const ROOM_L = 8; // interior length of one room along z
const HALF_W = 5; // interior half-width
const F = 40; // floor level
const ROOM_H = 5;
const MARGIN = 6;

export interface CorvetteLayout {
  sizeChunks: number;
  spawn: [number, number, number];
  helm: [number, number, number];
  bay: [number, number, number];
  rooms: { kind: CorvetteModule | 'bridge' | 'engine'; z0: number; z1: number }[];
}

function roomsOf(c: CorvetteState) {
  return ['bridge' as const, ...c.modules, 'engine' as const];
}

export function corvetteLayout(c: CorvetteState): CorvetteLayout {
  const kinds = roomsOf(c);
  const len = kinds.length * (ROOM_L + 1) + 1;
  const sizeChunks = Math.ceil((len + MARGIN * 2) / CHUNK);
  const W = sizeChunks * CHUNK;
  const cx = Math.floor(W / 2);
  const rooms = kinds.map((kind, i) => {
    const z0 = MARGIN + 1 + i * (ROOM_L + 1);
    return { kind, z0, z1: z0 + ROOM_L - 1 };
  });
  const b = rooms[0];
  return {
    sizeChunks,
    spawn: [cx + 0.5, F + 1, b.z0 + 5.5],
    helm: [cx + 0.5, F + 1, b.z0 + 2.5],
    bay: [cx - HALF_W + 0.5, F + 1, b.z0 + 4.5],
    rooms,
  };
}


/** World params for the interior. The archetype tells StationGen to hand off to the corvette builder. */
export function corvetteParams(c: CorvetteState): StationParams & { corvette: CorvetteState } {
  return {
    kind: 'station',
    seed: c.seed,
    sizeChunks: corvetteLayout(c).sizeChunks,
    // deep-space sky through the windows
    palette: { ...stationPalette(c.seed, 0, 'cluster'), sky: [4, 4, 12], horizon: [10, 8, 22], fog: [8, 8, 18] },
    gravity: 22,
    grid: 1,
    name: c.name,
    archetype: 'corvette',
    faction: 0,
    corvette: c,
  } as StationParams & { corvette: CorvetteState };
}

/** World key: changes with the module list so edits made in one layout don't land in another. */
export function corvetteKey(c: CorvetteState) {
  return `corvette:${c.seed}:${hash32(c.modules.join(','))}`;
}

/** Full voxel volume, W x HEIGHT x W, indexed (y * W + z) * W + x. */
export function buildCorvette(c: CorvetteState): Uint8Array {
  const L = corvetteLayout(c);
  const W = L.sizeChunks * CHUNK;
  const vox = new Uint8Array(W * W * HEIGHT);
  const cx = Math.floor(W / 2);
  const set = (x: number, y: number, z: number, b: number) => {
    if (x >= 0 && z >= 0 && x < W && z < W && y >= 0 && y < HEIGHT) vox[(y * W + z) * W + x] = b;
  };
  const fill = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, b: number) => {
    for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) set(x, y, z, b);
  };
  const xa = cx - HALF_W,
    xb = cx + HALF_W;
  const zStart = L.rooms[0].z0 - 1,
    zEnd = L.rooms[L.rooms.length - 1].z1 + 1;
  // outer shell: floor slab, walls, ceiling
  fill(xa - 1, F - 1, zStart, xb + 1, F - 1, zEnd, B.HULL);
  fill(xa, F, zStart, xb, F, zEnd, B.FLOOR);
  fill(xa - 1, F + ROOM_H + 1, zStart, xb + 1, F + ROOM_H + 1, zEnd, B.HULL);
  for (let z = zStart; z <= zEnd; z++)
    for (let y = F; y <= F + ROOM_H; y++) {
      set(xa - 1, y, z, B.HULL);
      set(xb + 1, y, z, B.HULL);
    }
  fill(xa - 1, F, zStart, xb + 1, F + ROOM_H, zStart, B.HULL);
  fill(xa - 1, F, zEnd, xb + 1, F + ROOM_H, zEnd, B.HULL);
  // ceiling light strip down the middle
  for (let z = zStart + 1; z < zEnd; z += 3) set(cx, F + ROOM_H, z, B.LAMP);

  L.rooms.forEach((rm, i) => {
    const { z0, z1, kind } = rm;
    // partition behind each room with a 3-wide door
    if (i < L.rooms.length - 1) {
      fill(xa, F + 1, z1 + 1, xb, F + ROOM_H, z1 + 1, B.PANEL);
      fill(cx - 1, F + 1, z1 + 1, cx + 1, F + 3, z1 + 1, 0);
      set(cx - 2, F + 2, z1 + 1, B.STRIP_CYAN);
      set(cx + 2, F + 2, z1 + 1, B.STRIP_CYAN);
    }
    // side windows
    for (let z = z0 + 1; z <= z1 - 1; z += 2)
      for (const x of [xa - 1, xb + 1]) {
        set(x, F + 2, z, B.GLASS_TINTED);
        set(x, F + 3, z, B.GLASS_TINTED);
      }
    // floor trim along the walls
    for (let z = z0; z <= z1; z++) {
      set(xa, F, z, B.TRIM);
      set(xb, F, z, B.TRIM);
    }
    switch (kind) {
      case 'bridge':
        // panoramic nose window, helm console and the module bay terminal
        fill(xa, F + 1, zStart, xb, F + ROOM_H - 1, zStart, B.GLASS_TINTED);
        fill(cx - 2, F + 1, z0, cx + 2, F + 1, z0, B.SCREEN);
        set(cx, F + 1, z0 + 1, B.PILLAR);
        set(xa, F + 1, z0 + 4, B.TERMINAL);
        set(xa, F + 2, z0 + 4, B.SCREEN);
        set(xb, F + 1, z0 + 2, B.SCREEN);
        set(xb, F + 1, z0 + 3, B.SCREEN);
        break;
      case 'cargo':
        for (let z = z0 + 1; z <= z1 - 1; z++)
          for (const x of [xa, xa + 1, xb - 1, xb]) {
            set(x, F + 1, z, (x + z) % 3 ? B.CRATE : B.CRATE_METAL);
            if ((x * 7 + z) % 4 === 0) set(x, F + 2, z, B.CRATE);
          }
        break;
      case 'fuel':
        for (const x of [xa + 1, xb - 1])
          for (let z = z0 + 1; z <= z1 - 1; z += 3) {
            fill(x, F + 1, z, x, F + 4, z, B.CRATE_METAL);
            set(x, F + 5, z, B.PIPE);
          }
        for (let z = z0; z <= z1; z++) set(cx, F + 5, z, B.PIPE_Z);
        break;
      case 'shield':
        fill(cx, F + 1, z0 + 3, cx, F + 4, z0 + 4, B.LAMP_CYAN);
        for (const x of [cx - 1, cx + 1]) for (const z of [z0 + 3, z0 + 4]) set(x, F + 1, z, B.GRATING);
        break;
      case 'guns':
        for (let z = z0; z <= z1; z++) {
          set(xa + 1, F, z, B.GRATING);
          set(xb - 1, F, z, B.GRATING);
        }
        for (const x of [xa, xb]) for (let z = z0 + 1; z <= z1 - 1; z += 3) set(x, F + 1, z, B.LAMP_RED);
        set(cx, F + 1, z1 - 1, B.SCREEN);
        break;
      case 'quarters':
        for (const x of [xa, xb])
          for (let z = z0; z <= z1 - 3; z += 3) {
            set(x, F + 1, z, B.PLANKS);
            set(x, F + 1, z + 1, B.PLANKS);
            set(x, F + 3, z, B.SLAB_DECK);
            set(x, F + 3, z + 1, B.SLAB_DECK);
          }
        set(cx + 3, F + 1, z1 - 1, B.PLANT_POT);
        set(cx - 3, F + 1, z1 - 1, B.CRATE);
        break;
      case 'lab':
        for (let z = z0 + 1; z <= z1 - 1; z += 2) {
          set(xa, F + 1, z, B.SCREEN);
          set(xb, F + 1, z, B.SCREEN);
        }
        set(cx, F + 1, z0 + 4, B.PLANT_POT);
        set(cx, F + 2, z0 + 4, B.LAMP_CYAN);
        break;
      case 'warp':
        fill(cx - 1, F + 1, z0 + 3, cx + 1, F + 4, z0 + 4, B.RIFT);
        break;
      case 'engine':
        fill(cx - 3, F + 1, z1 - 1, cx + 3, F + 3, z1, B.HULL_DARK);
        for (let x = cx - 3; x <= cx + 3; x += 2) set(x, F + 2, z1 - 2, B.LAMP_AMBER);
        for (let z = z0; z <= z1 - 2; z++) {
          set(xa, F + 4, z, B.PIPE_Z);
          set(xb, F + 4, z, B.PIPE_Z);
        }
        break;
    }
  });
  return vox;
}
