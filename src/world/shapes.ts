import { BLOCKS, TILE, type BlockDef } from '../core/blocks';

// Boxes for non-cube blocks, in block units (0..1). Defined facing north (-z) and rotated about Y.

export interface Box {
  min: [number, number, number];
  max: [number, number, number];
  tile?: number;
}

const bx = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, tile?: number): Box => ({ min: [x0, y0, z0], max: [x1, y1, z1], tile });

function rotate(b: Box, k: number): Box {
  let [x0, y0, z0] = b.min,
    [x1, y1, z1] = b.max;
  for (let i = 0; i < k; i++) {
    // (x, z) -> (1 - z, x)
    const nx0 = 1 - z1,
      nx1 = 1 - z0;
    z0 = x0;
    z1 = x1;
    x0 = nx0;
    x1 = nx1;
  }
  return { min: [x0, y0, z0], max: [x1, y1, z1], tile: b.tile };
}

function base(d: BlockDef): Box[] {
  switch (d.shape) {
    case 'stairs':
      return [bx(0, 0, 0, 1, 0.5, 1), bx(0, 0.5, 0, 1, 1, 0.5)];
    case 'slab':
      return [bx(0, 0, 0, 1, 0.5, 1)];
    case 'ladder': {
      const out = [bx(0.125, 0, 0, 0.25, 1, 0.125), bx(0.75, 0, 0, 0.875, 1, 0.125)];
      for (const y of [0.1875, 0.4375, 0.6875, 0.9375]) out.push(bx(0.25, y - 0.0625, 0.03125, 0.75, y, 0.09375));
      return out;
    }
    case 'railing':
      return [bx(0, 0, 0.4375, 0.125, 1, 0.5625), bx(0.875, 0, 0.4375, 1, 1, 0.5625), bx(0.125, 0.875, 0.4375, 0.875, 1, 0.5625), bx(0.125, 0.4375, 0.46875, 0.875, 0.5625, 0.53125)];
    case 'pipe':
      if (d.facing === 1) return [bx(0, 0.3125, 0.3125, 1, 0.6875, 0.6875), bx(0.4375, 0.25, 0.25, 0.5625, 0.75, 0.75)];
      if (d.facing === 2) return [bx(0.3125, 0.3125, 0, 0.6875, 0.6875, 1), bx(0.25, 0.25, 0.4375, 0.75, 0.75, 0.5625)];
      return [bx(0.3125, 0, 0.3125, 0.6875, 1, 0.6875), bx(0.25, 0.4375, 0.25, 0.75, 0.5625, 0.75)];
    case 'pot':
      return [bx(0.25, 0, 0.25, 0.75, 0.4375, 0.75), bx(0.3125, 0.4375, 0.3125, 0.6875, 0.8125, 0.6875, TILE.PLANT), bx(0.375, 0.8125, 0.375, 0.625, 1, 0.625, TILE.PLANT)];
    case 'strip':
      return [bx(0, 0, 0, 1, 0.0625, 1)];
    case 'door':
      return [bx(0, 0, 0.4375, 1, 1, 0.5625)];
    case 'doorOpen':
      return [bx(0, 0, 0.0625, 0.125, 1, 0.9375)];
    case 'airlockOpen':
      return [bx(0, 0, 0, 0.125, 1, 0.125), bx(0.875, 0, 0, 1, 1, 0.125), bx(0, 0, 0.875, 0.125, 1, 1), bx(0.875, 0, 0.875, 1, 1, 1)];
    case 'hatch':
      return [bx(0, 0.8125, 0, 1, 1, 1)];
    case 'hatchOpen':
      return [bx(0, 0.8125, 0, 0.1875, 1, 1)];
  }
  return [bx(0, 0, 0, 1, 1, 1)];
}

const cache: (Box[] | undefined)[] = [];
export function shapeBoxes(id: number): Box[] {
  let c = cache[id];
  if (c) return c;
  const d = BLOCKS[id];
  const rot = d.shape === 'pipe' ? 0 : (d.facing ?? 0);
  c = base(d).map((b) => rotate(b, rot));
  cache[id] = c;
  return c;
}

const FULL: Box[] = [bx(0, 0, 0, 1, 1, 1)];
const SHAPED_COLLISION = new Set(['stairs', 'slab', 'pot', 'strip', 'door', 'hatch']);
const colCache: (Box[] | undefined)[] = [];
/** Collision boxes for a solid block, in block units. Stairs, slabs, closed doors and the like use their real
 * shape so you can walk up a staircase step by step; everything else is a full cube. */
export function collisionBoxes(id: number): Box[] {
  let c = colCache[id];
  if (c) return c;
  const d = BLOCKS[id];
  if (d?.shape && SHAPED_COLLISION.has(d.shape)) c = d.shape === 'pot' ? [bx(0.25, 0, 0.25, 0.75, 0.5, 0.75)] : shapeBoxes(id);
  else if (d?.colH !== undefined) c = [bx(0, 0, 0, 1, d.colH, 1)];
  else c = FULL;
  colCache[id] = c;
  return c;
}
