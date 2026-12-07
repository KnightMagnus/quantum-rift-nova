import { hash32, hashFloat } from '../core/rng';
import { BELT_ORES, type AsteroidBelt } from '../core/universe';

// Pure asteroid generation: belt density, deterministic per-cell asteroid lists, and voxel rock shapes.
// No THREE here so it can be unit tested; rendering lives in asteroids.ts.

/** Streaming cell edge in space units. Each cell holds 0..MAX_PER_CELL asteroids. */
export const CELL = 120;
const MAX_PER_CELL = 3;

export interface Asteroid {
  key: string; // stable id: belt:ix:iy:iz:k
  x: number; // belt-local position
  y: number;
  z: number;
  scale: number; // ~radius in space units
  ore: number; // block id of the dominant ore
  shape: number; // which of the rock templates
  spin: [number, number, number]; // rad/s per axis
  phase: number;
}

/** Smooth value noise in 3D, from hashes (cheap, deterministic). */
function vnoise(seed: number, x: number, y: number, z: number): number {
  const xi = Math.floor(x),
    yi = Math.floor(y),
    zi = Math.floor(z);
  const xf = x - xi,
    yf = y - yi,
    zf = z - zi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(xf),
    v = s(yf),
    w = s(zf);
  const h = (a: number, b: number, c: number) => hashFloat(seed, xi + a, yi + b, zi + c);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  return lerp(
    lerp(lerp(h(0, 0, 0), h(1, 0, 0), u), lerp(h(0, 1, 0), h(1, 1, 0), u), v),
    lerp(lerp(h(0, 0, 1), h(1, 0, 1), u), lerp(h(0, 1, 1), h(1, 1, 1), u), v),
    w,
  );
}

/** 0..1 packing at a belt-local point (0 = outside the belt). */
export function beltDensityAt(b: AsteroidBelt, x: number, y: number, z: number): number {
  let d: number;
  if (b.kind === 'ring') {
    const rho = Math.hypot(x, z);
    const u = (rho - b.radius) / (b.width / 2);
    const v = y / (b.thickness / 2);
    d = 1 - (u * u + v * v);
  } else {
    const u = Math.hypot(x, z) / b.radius;
    const v = y / (b.thickness / 2);
    d = 1 - Math.sqrt(u * u + v * v);
  }
  if (d <= 0) return 0;
  // clumps and lanes
  const n = vnoise(b.seed, x / 700, y / 400, z / 700);
  return Math.min(1, Math.max(0, d * 1.6) * (0.35 + n * 1.1) * b.density);
}

/** Rough bounding box of a belt in its local frame, for cell iteration. */
export function beltBounds(b: AsteroidBelt): { r: number; h: number } {
  return b.kind === 'ring' ? { r: b.radius + b.width / 2, h: b.thickness / 2 } : { r: b.radius, h: b.thickness / 2 };
}

function pickOre(b: AsteroidBelt, f: number): number {
  let total = 0;
  for (const w of b.ores) total += w;
  let x = f * total;
  for (let i = 0; i < b.ores.length; i++) {
    x -= b.ores[i];
    if (x <= 0) return BELT_ORES[i];
  }
  return BELT_ORES[0];
}

/** Ore id -> template shape index base (templates are grouped by ore). */
export const SHAPE_ORES = [BELT_ORES[0], BELT_ORES[1], BELT_ORES[2], BELT_ORES[3], BELT_ORES[4]];
export const SHAPES_PER_ORE = 2;

const cellCache = new Map<string, Asteroid[]>();

/** Asteroids in one streaming cell (belt-local coords). Pure and cached. */
export function cellAsteroids(b: AsteroidBelt, ix: number, iy: number, iz: number): Asteroid[] {
  const ck = `${b.seed}:${ix}:${iy}:${iz}`;
  const hit = cellCache.get(ck);
  if (hit) return hit;
  const out: Asteroid[] = [];
  const cx = (ix + 0.5) * CELL,
    cy = (iy + 0.5) * CELL,
    cz = (iz + 0.5) * CELL;
  const dens = beltDensityAt(b, cx, cy, cz);
  if (dens > 0.01) {
    for (let k = 0; k < MAX_PER_CELL; k++) {
      const h = hash32('ast', b.seed, ix, iy, iz, k);
      const f = (n: number) => hashFloat(h, n);
      if (f(0) > dens) continue;
      const x = (ix + f(1)) * CELL,
        y = (iy + f(2)) * CELL,
        z = (iz + f(3)) * CELL;
      if (beltDensityAt(b, x, y, z) <= 0) continue;
      const sz = f(4);
      // mostly pebbles, some boulders, a few huge rocks in the dense middle
      const scale = sz < 0.68 ? 3 + f(5) * 6 : sz < 0.94 ? 10 + f(5) * 12 : dens > 0.4 ? 26 + f(5) * 34 : 14 + f(5) * 8;
      const ore = pickOre(b, f(6));
      const shape = SHAPE_ORES.indexOf(ore as (typeof SHAPE_ORES)[number]) * SHAPES_PER_ORE + (f(7) < 0.5 ? 0 : 1);
      out.push({
        key: `${b.index}:${ix}:${iy}:${iz}:${k}`,
        x,
        y,
        z,
        scale,
        ore,
        shape,
        spin: [(f(8) - 0.5) * 0.6, (f(9) - 0.5) * 0.6, (f(10) - 0.5) * 0.6],
        phase: f(11) * Math.PI * 2,
      });
    }
  }
  if (cellCache.size > 20000) cellCache.clear();
  cellCache.set(ck, out);
  return out;
}

/** All asteroids within `radius` of a belt-local point (big ones out to farRadius). */
export function asteroidsNear(b: AsteroidBelt, px: number, py: number, pz: number, radius: number, farRadius = radius, farMinScale = Infinity, out: Asteroid[] = []): Asteroid[] {
  const { r, h } = beltBounds(b);
  const R = Math.max(radius, farRadius);
  // quick reject: point far from the belt
  if (b.kind === 'ring') {
    const rho = Math.hypot(px, pz);
    if (rho < b.radius - b.width / 2 - R || rho > r + R || Math.abs(py) > h + R) return out;
  } else if (Math.hypot(px, py, pz) > r + R) return out;
  const y0 = Math.floor(Math.max(py - R, -h) / CELL),
    y1 = Math.floor(Math.min(py + R, h) / CELL);
  const x0 = Math.floor((px - R) / CELL),
    x1 = Math.floor((px + R) / CELL);
  const z0 = Math.floor((pz - R) / CELL),
    z1 = Math.floor((pz + R) / CELL);
  const r2 = radius * radius,
    f2 = farRadius * farRadius;
  for (let iy = y0; iy <= y1; iy++)
    for (let iz = z0; iz <= z1; iz++)
      for (let ix = x0; ix <= x1; ix++) {
        // cell-centre distance cull
        const dx = (ix + 0.5) * CELL - px,
          dy = (iy + 0.5) * CELL - py,
          dz = (iz + 0.5) * CELL - pz;
        const cd = dx * dx + dy * dy + dz * dz;
        if (cd > (R + CELL) * (R + CELL)) continue;
        for (const a of cellAsteroids(b, ix, iy, iz)) {
          const ex = a.x - px,
            ey = a.y - py,
            ez = a.z - pz;
          const d2 = ex * ex + ey * ey + ez * ez;
          if (d2 <= r2 || (d2 <= f2 && a.scale >= farMinScale)) out.push(a);
        }
      }
  return out;
}

// ------------------------------------------------------------------ voxel rocks

/** Voxel material ids inside a rock grid. */
export const VOX = { EMPTY: 0, ROCK: 1, DARK: 2, ORE: 3 } as const;

/** A lumpy voxel blob, G^3 cells. Ore voxels speckle the surface (and veins inside). Pure. */
export function asteroidVoxels(seed: number, G = 9, oreFrac = 0.18): Uint8Array {
  const v = new Uint8Array(G * G * G);
  const c = (G - 1) / 2;
  const sx = 0.75 + hashFloat(seed, 1) * 0.5,
    sy = 0.6 + hashFloat(seed, 2) * 0.4,
    sz = 0.75 + hashFloat(seed, 3) * 0.5;
  for (let z = 0; z < G; z++)
    for (let y = 0; y < G; y++)
      for (let x = 0; x < G; x++) {
        const dx = (x - c) / (c * sx),
          dy = (y - c) / (c * sy),
          dz = (z - c) / (c * sz);
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const n = vnoise(seed, x * 0.55, y * 0.55, z * 0.55);
        if (d + (n - 0.5) * 0.7 < 0.92) v[(z * G + y) * G + x] = VOX.ROCK;
      }
  // a guaranteed core so tiny grids never come out empty
  v[(Math.round(c) * G + Math.round(c)) * G + Math.round(c)] = VOX.ROCK;
  for (let i = 0; i < v.length; i++) {
    if (!v[i]) continue;
    const x = i % G,
      y = Math.floor(i / G) % G,
      z = Math.floor(i / (G * G));
    const vein = vnoise(seed ^ 0x9e3779b9, x * 0.8, y * 0.8, z * 0.8);
    if (vein > 1 - oreFrac * 1.6 || hashFloat(seed, 'o', i) < oreFrac * 0.35) v[i] = VOX.ORE;
    else if (hashFloat(seed, 'd', i) < 0.3) v[i] = VOX.DARK;
  }
  return v;
}

export interface VoxelMeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
}

const FACES: { n: [number, number, number]; c: [number, number, number][] }[] = [
  { n: [1, 0, 0], c: [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]] },
  { n: [-1, 0, 0], c: [[0, 0, 1], [0, 1, 1], [0, 1, 0], [0, 0, 0]] },
  { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], c: [[1, 0, 1], [1, 1, 1], [0, 1, 1], [0, 0, 1]] },
  { n: [0, 0, -1], c: [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]] },
];

/** Culled-face voxel mesh, centred on the origin and scaled so the grid spans [-1, 1]. Pure. */
export function voxelMesh(v: Uint8Array, G: number, palette: Record<number, [number, number, number]>, shadeSeed = 0): VoxelMeshData {
  const pos: number[] = [],
    nor: number[] = [],
    col: number[] = [];
  const s = 2 / G;
  const solid = (x: number, y: number, z: number) => x >= 0 && y >= 0 && z >= 0 && x < G && y < G && z < G && v[(z * G + y) * G + x] !== 0;
  for (let z = 0; z < G; z++)
    for (let y = 0; y < G; y++)
      for (let x = 0; x < G; x++) {
        const m = v[(z * G + y) * G + x];
        if (!m) continue;
        const base = palette[m] ?? [128, 128, 128];
        const jit = 0.88 + hashFloat(shadeSeed, x, y, z) * 0.24;
        for (const f of FACES) {
          if (solid(x + f.n[0], y + f.n[1], z + f.n[2])) continue;
          // fake top light so rocks read even in shadow
          const lf = jit * (f.n[1] > 0 ? 1.1 : f.n[1] < 0 ? 0.7 : 0.9);
          const cr = Math.min(1, (base[0] / 255) * lf),
            cg = Math.min(1, (base[1] / 255) * lf),
            cb = Math.min(1, (base[2] / 255) * lf);
          const quad = [0, 1, 2, 0, 2, 3];
          for (const qi of quad) {
            const c = f.c[qi];
            pos.push((x + c[0]) * s - 1, (y + c[1]) * s - 1, (z + c[2]) * s - 1);
            nor.push(f.n[0], f.n[1], f.n[2]);
            col.push(cr, cg, cb);
          }
        }
      }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor), colors: new Float32Array(col) };
}

/** Ore colours used for rock speckles and mining debris. */
export const ORE_COLORS: Record<number, [number, number, number]> = {
  1: [150, 140, 130], // stone
  14: [196, 110, 70], // ferrox (rusty)
  15: [255, 214, 90], // lumite
  8: [210, 236, 250], // ice
  16: [196, 110, 255], // quantium
};

/** Units of ore one mining pass yields from an asteroid of this size. */
export function mineYield(scale: number, ore: number): number {
  const base = Math.max(1, Math.round(scale / 4));
  return ore === 16 ? Math.max(1, Math.round(base / 3)) : base;
}
