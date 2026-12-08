import { B } from '../core/blocks';
import { hash32, hashFloat, Rng } from '../core/rng';
import { ITEM } from '../core/state';
import type { StarSystem } from '../core/universe';
import { stationPalette, type StationParams } from './stationGen';

// Derelict freighters: dead hulls drifting in about a third of all systems. Fly up slowly and board one,
// pick through dark rooms for cargo caches, crack the vault at the far end, then walk back to the airlock.
// Everything here is pure and seeded; what you looted lives in GameState.sites.

const CHUNK = 16;
const HEIGHT = 128;
const F = 40; // deck height
const ROOM_L = 9;
const HALF_W = 6;
const ROOM_H = 5;
const MARGIN = 6;

export const DERELICT_CHANCE = 0.35;

export type DerelictRoom = 'airlock' | 'cargo' | 'quarters' | 'engine' | 'lab' | 'collapsed' | 'vault';

export interface DerelictLayout {
  sizeChunks: number;
  spawn: [number, number, number];
  airlock: [number, number, number];
  rooms: { kind: DerelictRoom; z0: number; z1: number }[];
  /** loot spots; the last one is the vault */
  caches: [number, number, number][];
}

export function derelictFor(galaxySeed: number, sys: Pick<StarSystem, 'id' | 'bodies'>): { seed: number; pos: [number, number, number]; name: string } | null {
  if (hashFloat('derelict', galaxySeed, sys.id) >= DERELICT_CHANCE) return null;
  const seed = hash32('derelict-seed', galaxySeed, sys.id);
  const r = new Rng(seed);
  const planets = sys.bodies.filter((b) => b.parent === -1);
  const orbit = planets.length ? r.pick(planets).orbitRadius : 4000;
  const a = r.range(0, Math.PI * 2);
  const R = orbit * r.range(0.8, 1.2);
  const names = ['Hollow Lantern', 'Long Silence', 'Ninth Errand', 'Grey Promise', 'Last Ferry', 'Quiet Harvest', 'Broken Oath', 'Cold Ledger'];
  return { seed, pos: [Math.cos(a) * R, r.range(-200, 200), Math.sin(a) * R], name: r.pick(names) };
}

function roomsOf(seed: number): DerelictRoom[] {
  const r = new Rng(hash32('derelict-rooms', seed));
  const n = r.int(4, 6);
  const pool: DerelictRoom[] = ['cargo', 'quarters', 'engine', 'lab', 'collapsed', 'cargo'];
  const out: DerelictRoom[] = ['airlock'];
  for (let i = 0; i < n; i++) out.push(r.pick(pool));
  out.push('vault');
  return out;
}

export function derelictLayout(seed: number): DerelictLayout {
  const kinds = roomsOf(seed);
  const len = kinds.length * (ROOM_L + 1) + 1;
  const sizeChunks = Math.ceil((len + MARGIN * 2) / CHUNK);
  const W = sizeChunks * CHUNK;
  const cx = Math.floor(W / 2);
  const r = new Rng(hash32('derelict-caches', seed));
  const rooms = kinds.map((kind, i) => {
    const z0 = MARGIN + 1 + i * (ROOM_L + 1);
    return { kind, z0, z1: z0 + ROOM_L - 1 };
  });
  const caches: [number, number, number][] = [];
  for (const rm of rooms) {
    if (rm.kind === 'airlock' || rm.kind === 'vault') continue;
    if (rm.kind === 'collapsed' && r.chance(0.5)) continue;
    const side = rm.kind === 'collapsed' || r.chance(0.5) ? 1 : -1;
    caches.push([cx + side * (HALF_W - 1), F + 1, r.int(rm.z0 + 2, rm.z1 - 2)]);
  }
  const v = rooms[rooms.length - 1];
  caches.push([cx, F + 1, v.z1 - 2]);
  const a = rooms[0];
  return { sizeChunks, spawn: [cx + 0.5, F + 1, a.z0 + 3.5], airlock: [cx + 0.5, F + 1, a.z0 + 0.5], rooms, caches };
}

export function derelictParams(seed: number, name: string): StationParams & { derelict: number } {
  return {
    kind: 'station',
    seed,
    sizeChunks: derelictLayout(seed).sizeChunks,
    palette: { ...stationPalette(seed, 0, 'cluster'), sky: [2, 2, 6], horizon: [6, 4, 10], fog: [4, 4, 8] },
    gravity: 14, // the gravity plates are failing
    grid: 1,
    name,
    archetype: 'derelict',
    faction: 0,
    derelict: seed,
  } as StationParams & { derelict: number };
}

export const derelictKey = (seed: number) => `derelict:${seed}`;
export const cacheId = (seed: number, i: number) => `derelict:${seed}:${i}`;

export interface DerelictLoot {
  credits: number;
  items: [number, number][];
}

export function derelictLoot(seed: number, i: number, vault: boolean): DerelictLoot {
  const r = new Rng(hash32('derelict-loot', seed, i));
  if (vault) return { credits: r.int(15, 30) * 100, items: [[ITEM.WARP_CELL, 1], [B.QUANTIUM, r.int(2, 5)], ...(r.chance(0.5) ? ([[ITEM.SHIELD_CELL, 2]] as [number, number][]) : [])] };
  const items: [number, number][] = [];
  if (r.chance(0.5)) items.push([ITEM.FUEL_CELL, r.int(1, 2)]);
  if (r.chance(0.3)) items.push([ITEM.SHIELD_CELL, 1]);
  if (r.chance(0.4)) items.push([B.LUMITE, r.int(3, 8)]);
  return { credits: r.int(4, 14) * 25, items };
}

/** Full voxel volume, W x HEIGHT x W, indexed (y * W + z) * W + x. */
export function buildDerelict(seed: number): Uint8Array {
  const L = derelictLayout(seed);
  const W = L.sizeChunks * CHUNK;
  const vox = new Uint8Array(W * W * HEIGHT);
  const cx = Math.floor(W / 2);
  const r = new Rng(hash32('derelict-build', seed));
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
  // shell, scorched: dark hull with patches of the old plating
  const shell = () => (r.chance(0.25) ? B.HULL : B.HULL_DARK);
  for (let z = zStart; z <= zEnd; z++)
    for (let x = xa - 1; x <= xb + 1; x++) {
      set(x, F - 1, z, shell());
      set(x, F + ROOM_H + 1, z, shell());
      set(x, F, z, x === xa || x === xb ? B.TRIM : r.chance(0.12) ? B.GRATING : B.FLOOR);
    }
  for (let z = zStart; z <= zEnd; z++)
    for (let y = F; y <= F + ROOM_H; y++) {
      set(xa - 1, y, z, shell());
      set(xb + 1, y, z, shell());
    }
  fill(xa - 1, F, zStart, xb + 1, F + ROOM_H, zStart, B.HULL_DARK);
  fill(xa - 1, F, zEnd, xb + 1, F + ROOM_H, zEnd, B.HULL_DARK);
  // a few dead ceiling lights, and the odd one still burning red
  for (let z = zStart + 2; z < zEnd; z += 4) set(cx, F + ROOM_H, z, r.chance(0.35) ? B.LAMP_RED : B.HULL_DARK);

  L.rooms.forEach((rm, i) => {
    const { z0, z1, kind } = rm;
    if (i < L.rooms.length - 1) {
      fill(xa, F + 1, z1 + 1, xb, F + ROOM_H, z1 + 1, B.PANEL);
      // doors are jammed open, some only partly
      const w = r.chance(0.3) ? 0 : 1;
      fill(cx - w, F + 1, z1 + 1, cx + w, F + 3, z1 + 1, 0);
      set(cx - 2, F + 3, z1 + 1, B.LAMP_RED);
    }
    // hull breaches: holes in the side walls showing open space
    if (kind !== 'airlock' && r.chance(0.5)) {
      const x = r.chance(0.5) ? xa - 1 : xb + 1;
      const z = r.int(z0 + 1, z1 - 2);
      fill(x, F + 2, z, x, F + 3, z + r.int(0, 1), 0);
    }
    // debris
    for (let k = 0; k < 6; k++) {
      const x = r.int(xa, xb),
        z = r.int(z0, z1);
      if (Math.abs(x - cx) <= 1) continue; // keep the walkway clear
      set(x, F + 1, z, r.pick([B.HULL_DARK, B.PANEL, B.PIPE, B.CRATE]));
    }
    switch (kind) {
      case 'airlock':
        fill(cx - 1, F + 1, zStart, cx + 1, F + 3, zStart, B.GLASS_TINTED);
        set(cx + 2, F + 1, z0, B.TERMINAL);
        set(cx + 2, F + 2, z0, B.SCREEN);
        set(cx - 2, F + 2, z0, B.LAMP_AMBER);
        break;
      case 'cargo':
        for (let z = z0 + 1; z <= z1 - 1; z++)
          for (const x of [xa, xa + 1, xb - 1, xb]) if (r.chance(0.6)) {
            set(x, F + 1, z, r.chance(0.5) ? B.CRATE_METAL : B.CRATE);
            if (r.chance(0.3)) set(x, F + 2, z, B.CRATE);
          }
        break;
      case 'quarters':
        for (const x of [xa, xb])
          for (let z = z0; z <= z1 - 3; z += 3) {
            set(x, F + 1, z, B.PLANKS);
            set(x, F + 3, z, B.SLAB_DECK);
          }
        break;
      case 'engine':
        fill(cx - 3, F + 1, z1 - 1, cx + 3, F + 3, z1, B.HULL_DARK);
        for (let x = cx - 3; x <= cx + 3; x += 3) set(x, F + 2, z1 - 2, r.chance(0.5) ? B.LAMP_AMBER : B.HULL_DARK);
        for (let z = z0; z <= z1 - 2; z++) set(xa, F + 4, z, B.PIPE_Z);
        break;
      case 'lab':
        for (let z = z0 + 1; z <= z1 - 1; z += 2) set(xb, F + 1, z, r.chance(0.5) ? B.SCREEN : B.HULL_DARK);
        set(cx + 3, F + 1, z0 + 4, B.LAMP_CYAN);
        break;
      case 'collapsed':
        // the ceiling came down on one side
        for (let z = z0; z <= z1; z++)
          for (let x = xa; x <= cx - 2; x++) {
            const h = Math.max(0, ROOM_H - 1 - Math.abs(x - (xa + 1)) - (r.chance(0.3) ? 1 : 0));
            for (let y = F + 1; y <= F + h; y++) set(x, y, z, r.chance(0.7) ? B.HULL_DARK : B.PANEL);
          }
        break;
      case 'vault':
        fill(cx - 3, F + 1, z1, cx + 3, F + ROOM_H, z1, B.HULL);
        for (const x of [cx - 3, cx + 3]) fill(x, F + 1, z1 - 3, x, F + 4, z1 - 3, B.PILLAR);
        set(cx, F + 3, z1, B.LAMP_AMBER);
        set(cx - 1, F + 1, z1 - 1, B.SCREEN);
        break;
    }
  });
  // loot caches last so nothing overwrites them, with a clear tile in front
  for (const [x, y, z] of L.caches) {
    set(x, y, z, B.CRATE_METAL);
    set(x, y + 1, z, 0);
    if (x !== cx) set(x - Math.sign(x - cx), y, z, 0);
    else set(x, y, z - 1, 0);
    set(x, F + ROOM_H, z, B.LAMP_AMBER);
  }
  // spawn and airlock stay clear
  const [sx, , sz] = L.spawn;
  fill(Math.floor(sx) - 1, F + 1, Math.floor(sz) - 3, Math.floor(sx) + 1, F + 3, Math.floor(sz) + 1, 0);
  return vox;
}
