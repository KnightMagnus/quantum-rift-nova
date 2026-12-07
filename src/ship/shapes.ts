import type { ShipBlock, ShipShape } from './types';

// Non-cube hull silhouettes. Pure maths (no THREE): orientation tables, the corner points of each shape,
// convex faces for meshing, and how orientations mirror. Coordinates here are doubled (-1..1) so all maths stays exact.

export const SHAPES: ShipShape[] = ['cube', 'wedge', 'corner', 'slab'];
export const SHAPE_NAMES: Record<ShipShape, string> = { cube: 'Cube', wedge: 'Wedge', corner: 'Corner', slab: 'Slab' };
/** mass / toughness share of a full cube */
export const SHAPE_FACTOR: Record<ShipShape, number> = { cube: 1, wedge: 0.6, corner: 0.35, slab: 0.5 };

const DIRV: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

/** wedge: the cube edge cut away, as two face directions. The slope faces A+B. Top edges first. */
export const WEDGES: [number, number][] = [
  [2, 4], [2, 5], [2, 0], [2, 1], // top: front, back, right, left
  [3, 4], [3, 5], [3, 0], [3, 1], // bottom
  [0, 4], [1, 4], [0, 5], [1, 5], // vertical edges
];
/** corner: the cube vertex cut away (sign per axis). Slopes face +sx, +sz and lean toward sy. */
export const CORNERS: [number, number, number][] = [
  [1, 1, 1], [-1, 1, 1], [1, 1, -1], [-1, 1, -1],
  [1, -1, 1], [-1, -1, 1], [1, -1, -1], [-1, -1, -1],
];

export function rotCount(shape: ShipShape | undefined): number {
  switch (shape) {
    case 'wedge': return WEDGES.length;
    case 'corner': return CORNERS.length;
    case 'slab': return 6;
    default: return 1;
  }
}
export function defaultRot(shape: ShipShape | undefined): number {
  return shape === 'slab' ? 3 : 0;
}
export function isShape(s: unknown): s is ShipShape {
  return typeof s === 'string' && (SHAPES as string[]).includes(s);
}

const AXIS_NAME = ['right', 'left', 'top', 'bottom', 'front', 'back'];
export function rotLabel(shape: ShipShape | undefined, rot: number): string {
  if (shape === 'wedge') {
    const [a, b] = WEDGES[rot] ?? WEDGES[0];
    return `${AXIS_NAME[a]}-${AXIS_NAME[b]}`;
  }
  if (shape === 'corner') {
    const [sx, sy, sz] = CORNERS[rot] ?? CORNERS[0];
    return `${sy > 0 ? 'top' : 'bottom'}-${sz > 0 ? 'front' : 'back'}-${sx > 0 ? 'right' : 'left'}`;
  }
  if (shape === 'slab') return `${AXIS_NAME[rot] ?? 'bottom'} half`;
  return '';
}

export function mirrorDir(d: number, axis: 0 | 1 | 2): number {
  return Math.floor(d / 2) === axis ? d ^ 1 : d;
}

/** orientation of a mirrored copy of a shaped block */
export function mirrorRot(shape: ShipShape | undefined, rot: number, axis: 0 | 1 | 2): number {
  if (shape === 'wedge') {
    const [a, b] = WEDGES[rot] ?? WEDGES[0];
    const ma = mirrorDir(a, axis), mb = mirrorDir(b, axis);
    const i = WEDGES.findIndex(([p, q]) => (p === ma && q === mb) || (p === mb && q === ma));
    return i < 0 ? rot : i;
  }
  if (shape === 'corner') {
    const c = [...(CORNERS[rot] ?? CORNERS[0])] as [number, number, number];
    c[axis] = -c[axis];
    return CORNERS.findIndex((k) => k[0] === c[0] && k[1] === c[1] && k[2] === c[2]);
  }
  if (shape === 'slab') return mirrorDir(rot, axis);
  return rot;
}

/** corner points of a shape in doubled coords (-1..1) */
export function shapePoints(shape: ShipShape | undefined, rot = 0): [number, number, number][] {
  const cube: [number, number, number][] = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) cube.push([x, y, z]);
  switch (shape) {
    case 'wedge': {
      const [a, b] = WEDGES[rot] ?? WEDGES[0];
      const va = DIRV[a], vb = DIRV[b];
      const dot = (p: number[], v: number[]) => p[0] * v[0] + p[1] * v[1] + p[2] * v[2];
      return cube.filter((p) => !(dot(p, va) > 0 && dot(p, vb) > 0));
    }
    case 'corner': {
      const [sx, sy, sz] = CORNERS[rot] ?? CORNERS[0];
      return [...cube.filter((p) => p[1] === -sy), [-sx, sy, -sz]];
    }
    case 'slab': {
      const d = rot >= 0 && rot < 6 ? rot : 3;
      const ax = Math.floor(d / 2);
      const s = d % 2 === 0 ? 1 : -1;
      return cube.map((p) => {
        const q = [...p] as [number, number, number];
        if (q[ax] === -s) q[ax] = 0;
        return q;
      });
    }
    default:
      return cube;
  }
}

export interface ShapeFace {
  /** unit outward normal */
  n: [number, number, number];
  /** polygon in block-local units (-0.5..0.5), counter-clockwise seen from outside */
  verts: [number, number, number][];
  /** cube face index (0..5) when the face lies on the block's boundary, else -1 (a slope) */
  side: number;
}

const faceCache = new Map<string, ShapeFace[]>();

/** Convex faces of a shape (cached). */
export function shapeFaces(shape: ShipShape | undefined, rot = 0): ShapeFace[] {
  const k = `${shape ?? 'cube'}:${rot}`;
  const hit = faceCache.get(k);
  if (hit) return hit;
  const pts = shapePoints(shape, rot);
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  const cz = pts.reduce((a, p) => a + p[2], 0) / pts.length;
  const seen = new Set<string>();
  const faces: ShapeFace[] = [];
  for (let i = 0; i < pts.length; i++)
    for (let j = i + 1; j < pts.length; j++)
      for (let l = j + 1; l < pts.length; l++) {
        const [a, b, c] = [pts[i], pts[j], pts[l]];
        const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        if (n[0] === 0 && n[1] === 0 && n[2] === 0) continue;
        let d = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
        let pos = 0, neg = 0;
        for (const p of pts) {
          const s = n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d;
          if (s > 1e-9) pos++;
          else if (s < -1e-9) neg++;
        }
        if (pos && neg) continue;
        // orient outward: centroid on the negative side
        if (n[0] * cx + n[1] * cy + n[2] * cz - d > 0) {
          n = n.map((x) => -x);
          d = -d;
        }
        const len = Math.hypot(n[0], n[1], n[2]);
        const nn = n.map((x) => x / len) as [number, number, number];
        const key = nn.map((x) => x.toFixed(4)).join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        const on = pts.filter((p) => Math.abs(n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d) < 1e-9);
        // sort counter-clockwise around the normal
        const fx = on.reduce((s, p) => s + p[0], 0) / on.length;
        const fy = on.reduce((s, p) => s + p[1], 0) / on.length;
        const fz = on.reduce((s, p) => s + p[2], 0) / on.length;
        const ref = [on[0][0] - fx, on[0][1] - fy, on[0][2] - fz];
        const ang = (p: number[]) => {
          const w = [p[0] - fx, p[1] - fy, p[2] - fz];
          const cr = [ref[1] * w[2] - ref[2] * w[1], ref[2] * w[0] - ref[0] * w[2], ref[0] * w[1] - ref[1] * w[0]];
          const sin = cr[0] * nn[0] + cr[1] * nn[1] + cr[2] * nn[2];
          const cos = ref[0] * w[0] + ref[1] * w[1] + ref[2] * w[2];
          return Math.atan2(sin, cos);
        };
        on.sort((p, q) => ang(p) - ang(q));
        const side = DIRV.findIndex((dv) => dv[0] === nn[0] && dv[1] === nn[1] && dv[2] === nn[2] && on.every((p) => p[0] * dv[0] + p[1] * dv[1] + p[2] * dv[2] === 1));
        faces.push({ n: nn, verts: on.map((p) => [p[0] / 2, p[1] / 2, p[2] / 2]), side });
      }
  faceCache.set(k, faces);
  return faces;
}

/** Does the block present a full square face on cube side d (so a neighbour can hide its face there)? */
export function hasFullFace(b: Pick<ShipBlock, 'shape' | 'rot'>, d: number): boolean {
  if (!b.shape || b.shape === 'cube') return true;
  return shapeFaces(b.shape, b.rot ?? defaultRot(b.shape)).some((f) => f.side === d && f.verts.length === 4);
}
