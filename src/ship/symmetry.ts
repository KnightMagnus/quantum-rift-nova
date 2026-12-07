import type { ShipBlock } from './types';
import { PARTS } from './blueprint';
import { mirrorDir, mirrorRot } from './shapes';

// Mirror editing. Planes are stored doubled (plane2 = 2 * coordinate) so a plane can sit on a block centre
// (even) or between two blocks (odd). A cell c mirrors to plane2 - c.

export interface Symmetry {
  x: boolean;
  y: boolean;
  z: boolean;
  /** doubled plane coordinates */
  px2: number;
  py2: number;
  pz2: number;
}

export const NO_SYMMETRY: Symmetry = { x: false, y: false, z: false, px2: 0, py2: 0, pz2: 0 };
export const DEFAULT_SYMMETRY: Symmetry = { x: true, y: false, z: false, px2: 0, py2: 0, pz2: 0 };

const AX = ['x', 'y', 'z'] as const;

/** A block reflected through one axis plane: position, facing and shape orientation all flip. */
export function mirrorBlock(b: ShipBlock, axis: 0 | 1 | 2, plane2: number): ShipBlock {
  const out: ShipBlock = { ...b };
  out[AX[axis]] = plane2 - b[AX[axis]];
  const p = PARTS[b.part];
  if (p?.directional) out.dir = mirrorDir(b.dir ?? p.defaultDir ?? 5, axis);
  if (b.shape && b.shape !== 'cube') out.rot = mirrorRot(b.shape, b.rot ?? 0, axis);
  return out;
}

/**
 * All copies of a block under the active mirrors, the original first. Copies that land on the same cell
 * (a block sitting on a plane) are dropped, so a centre-line block is placed once with its own facing.
 */
export function symmetricBlocks(b: ShipBlock, sym: Symmetry): ShipBlock[] {
  let list: ShipBlock[] = [b];
  const planes: [boolean, 0 | 1 | 2, number][] = [[sym.x, 0, sym.px2], [sym.y, 1, sym.py2], [sym.z, 2, sym.pz2]];
  for (const [on, axis, p2] of planes) {
    if (!on) continue;
    const next = list.slice();
    for (const c of list) next.push(mirrorBlock(c, axis, p2));
    list = next;
  }
  const seen = new Set<string>();
  return list.filter((c) => {
    const k = `${c.x},${c.y},${c.z}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Mirrored cells only (for removing / painting). */
export function symmetricCells(cell: [number, number, number], sym: Symmetry): [number, number, number][] {
  return symmetricBlocks({ x: cell[0], y: cell[1], z: cell[2], part: 'hull' }, sym).map((b) => [b.x, b.y, b.z]);
}
