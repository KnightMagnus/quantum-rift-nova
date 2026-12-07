import { B, BLOCKS, TOGGLE, isAirtight, isDoorPart, itemOf } from '../core/blocks';
import { CHUNK, HEIGHT } from './planet';
import type { EditStore } from '../save/edits';

// Building helpers that only need block get/set, so they work on the live world and on synthetic volumes in tests.

export interface BlockAccess {
  /** Block id, or -1 if not loaded. */
  getBlock(x: number, y: number, z: number): number;
  setBlock(x: number, y: number, z: number, id: number): boolean;
}

/** Toggle a door / airlock / hatch and every connected part of it stacked above and below. Returns cells changed. */
export function toggleDoor(w: BlockAccess, x: number, y: number, z: number): number {
  const id = w.getBlock(x, y, z);
  if (TOGGLE[id] === undefined) return 0;
  const family = (b: number) => (isDoorPart(id) ? isDoorPart(b) : itemOf(b) === itemOf(id));
  let y0 = y;
  while (y0 > 0 && family(w.getBlock(x, y0 - 1, z)) && y - y0 < 4) y0--;
  let n = 0;
  for (let yy = y0; yy < HEIGHT && family(w.getBlock(x, yy, z)) && yy - y0 < 6; yy++) {
    const b = w.getBlock(x, yy, z);
    if (TOGGLE[b] !== undefined && w.setBlock(x, yy, z, TOGGLE[b])) n++;
  }
  return n;
}

export interface SealResult {
  sealed: boolean;
  cells: number; // enclosed air cells visited
  leak?: [number, number, number];
}

/**
 * Pressurisation check: flood-fill the air around (x,y,z) through non-airtight cells.
 * Sealed if the fill closes off within maxCells without touching the open sky, an unloaded chunk or the world edge.
 * Open sky = no airtight block anywhere above the cell.
 */
export function sealedRoom(get: (x: number, y: number, z: number) => number, x: number, y: number, z: number, maxCells = 3000, height = HEIGHT): SealResult {
  x = Math.floor(x);
  y = Math.floor(y);
  z = Math.floor(z);
  if (isAirtight(get(x, y, z))) return { sealed: false, cells: 0 };
  const seen = new Set<string>();
  const skyCache = new Map<string, number>(); // column -> highest airtight y (-1 none)
  const roof = (cx: number, cz: number) => {
    const k = cx + ',' + cz;
    let r = skyCache.get(k);
    if (r === undefined) {
      r = -1;
      for (let yy = height - 1; yy >= 0; yy--)
        if (isAirtight(get(cx, yy, cz))) {
          r = yy;
          break;
        }
      skyCache.set(k, r);
    }
    return r;
  };
  const stack: [number, number, number][] = [[x, y, z]];
  seen.add(x + ',' + y + ',' + z);
  while (stack.length) {
    const [cx, cy, cz] = stack.pop()!;
    if (cy >= height - 1 || cy <= 0 || roof(cx, cz) < cy) return { sealed: false, cells: seen.size, leak: [cx, cy, cz] };
    if (seen.size > maxCells) return { sealed: false, cells: seen.size };
    for (const [dx, dy, dz] of NB) {
      const nx = cx + dx,
        ny = cy + dy,
        nz = cz + dz;
      const k = nx + ',' + ny + ',' + nz;
      if (seen.has(k)) continue;
      const b = get(nx, ny, nz);
      if (b < 0) return { sealed: false, cells: seen.size, leak: [nx, ny, nz] };
      if (isAirtight(b)) continue;
      seen.add(k);
      stack.push([nx, ny, nz]);
    }
  }
  return { sealed: true, cells: seen.size };
}
const NB: [number, number, number][] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

// ---------- bases ----------

export const BASE_RADIUS = 32;

export interface BaseInfo {
  worldKey: string;
  x: number;
  y: number;
  z: number;
  id: string; // stable key: worldKey|x,y,z
}

/** Every Base Computer placed by the player, read straight from the edit store (so bases persist with world edits). */
export function findBases(edits: EditStore, worldKey?: string): BaseInfo[] {
  const out: BaseInfo[] = [];
  for (const hit of edits.find(B.BASE_COMPUTER, worldKey)) {
    const [cx, cz] = hit.chunkKey.split(',').map(Number);
    const i = hit.index;
    const lx = i % CHUNK,
      lz = Math.floor(i / CHUNK) % CHUNK,
      y = Math.floor(i / (CHUNK * CHUNK));
    const x = cx * CHUNK + lx,
      z = cz * CHUNK + lz;
    out.push({ worldKey: hit.worldKey, x, y, z, id: `${hit.worldKey}|${x},${y},${z}` });
  }
  return out;
}

/** Nearest base claim containing (x,z) on a world that wraps every W blocks (W = 0: no wrap). */
export function baseAt(bases: BaseInfo[], x: number, z: number, W = 0, radius = BASE_RADIUS): BaseInfo | null {
  let best: BaseInfo | null = null,
    bd = Infinity;
  for (const b of bases) {
    let dx = x - (b.x + 0.5),
      dz = z - (b.z + 0.5);
    if (W) {
      dx -= Math.round(dx / W) * W;
      dz -= Math.round(dz / W) * W;
    }
    const d = Math.hypot(dx, dz);
    if (d <= radius && d < bd) {
      bd = d;
      best = b;
    }
  }
  return best;
}

/** Block names shown in UIs; variants show their item name. */
export function blockLabel(id: number): string {
  return BLOCKS[itemOf(id)]?.name ?? `#${id}`;
}
