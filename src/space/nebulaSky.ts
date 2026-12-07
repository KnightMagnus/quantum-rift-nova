import { createNoise3D } from 'simplex-noise';
import { Rng, hash32 } from '../core/rng';
import type { Nebula, SystemStub } from '../core/universe';

// Procedural pixel skybox for a star system: the galaxy band (brighter toward the galactic core), dark dust
// lanes, and dithered nebula clouds (all around you inside a nebula, a coloured smudge toward nearby ones).
// skyPixels is pure (no DOM) so it can be tested; the caller turns it into a NearestFilter texture.

export const SKY_W = 256;
export const SKY_H = 128;

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

type RGB = [number, number, number];
const hexRgb = (h: string): RGB => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const sstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Direction (unit vector, y up) for equirect pixel centre (i, j). u = longitude. */
export function skyDir(i: number, j: number, w = SKY_W, h = SKY_H): [number, number, number] {
  const lon = ((i + 0.5) / w) * Math.PI * 2;
  const lat = (0.5 - (j + 0.5) / h) * Math.PI;
  return [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
}

export interface SkyInfo {
  pixels: Uint8ClampedArray; // RGBA, SKY_W x SKY_H
  /** dominant tint for fog/dust when inside a nebula (null in open space) */
  fog: { color: RGB; density: number } | null;
}

/** Build the sky for a system. Deterministic from the system + galaxy nebulae. */
export function skyPixels(sys: SystemStub, nebs: Nebula[], w = SKY_W, h = SKY_H): SkyInfo {
  const r = new Rng(hash32('sky', sys.seed));
  const noise = createNoise3D(() => r.next());
  const fbm = (x: number, y: number, z: number, oct = 4) => {
    let a = 0,
      amp = 0.5,
      f = 1;
    for (let o = 0; o < oct; o++) {
      a += amp * noise(x * f, y * f, z * f);
      amp *= 0.5;
      f *= 2.1;
    }
    return a * 0.5 + 0.5; // ~0..1
  };
  // galactic core direction (the disc lies in the xz plane)
  const cl = Math.hypot(sys.pos[0], sys.pos[2]);
  const cx = cl > 1 ? -sys.pos[0] / cl : 1,
    cz = cl > 1 ? -sys.pos[2] / cl : 0;
  // slight per-system tilt of the band (we sit a little above/below the disc)
  const tilt = -sys.pos[1] / 40;
  const inside = sys.nebula >= 0 ? nebs[sys.nebula] : null;
  const depth = inside ? sys.nebulaDepth : 0;
  // nearby nebulae seen from outside
  const ext: { dir: RGB; ang: number; col: RGB; col2: RGB; k: number }[] = [];
  for (const n of nebs) {
    if (inside && n.id === inside.id) continue;
    const dx = n.center[0] - sys.pos[0],
      dy = n.center[1] - sys.pos[1],
      dz = n.center[2] - sys.pos[2];
    const d = Math.hypot(dx, dy, dz);
    if (d > 110) continue;
    ext.push({ dir: [dx / d, dy / d, dz / d], ang: Math.atan(n.radius / Math.max(1, d)) * 1.3, col: hexRgb(n.color), col2: hexRgb(n.color2), k: Math.min(1, 30 / d) });
  }
  const nc = inside ? hexRgb(inside.color) : ([0, 0, 0] as RGB);
  const nc2 = inside ? hexRgb(inside.color2) : ([0, 0, 0] as RGB);
  const bandCore: RGB = [255, 222, 176];
  const bandRim: RGB = [150, 140, 210];
  const out = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const [x, y, z] = skyDir(i, j, w, h);
      let R = 3,
        G = 2,
        B = 9; // deep space
      // galaxy band
      const by = y - tilt * Math.cos(Math.atan2(z, x) - Math.atan2(cz, cx));
      const toward = Math.max(0, x * cx + z * cz);
      const width = 0.13 + toward * 0.14;
      let band = Math.exp(-((by / width) ** 2)) * (0.25 + 0.75 * toward ** 3);
      band *= 0.3 + 1.1 * sstep(0.3, 0.8, fbm(x * 3, y * 6, z * 3, 3));
      // dust lanes cut through the middle of the band
      const lane = fbm(x * 5 + 7, y * 14, z * 5 - 3, 3);
      band *= 1 - sstep(0.55, 0.7, lane) * Math.exp(-((by / (width * 0.5)) ** 2)) * 0.85;
      // bulge glow toward the core
      const bulge = Math.exp(-((1 - toward) / 0.05)) * Math.exp(-((by / 0.25) ** 2)) * 0.8;
      band = Math.min(1.2, band + bulge);
      const bc: RGB = [bandRim[0] + (bandCore[0] - bandRim[0]) * toward, bandRim[1] + (bandCore[1] - bandRim[1]) * toward, bandRim[2] + (bandCore[2] - bandRim[2]) * toward];
      R += bc[0] * band * 0.3;
      G += bc[1] * band * 0.3;
      B += bc[2] * band * 0.3;
      // inside a nebula: clouds everywhere
      if (inside) {
        const n1 = fbm(x * 1.7, y * 1.7, z * 1.7);
        const n2 = fbm(x * 4 + 11, y * 4, z * 4 - 5, 3);
        const amt = (sstep(0.35, 0.75, n1) * 0.55 + sstep(0.55, 0.8, n2) * 0.35) * (0.45 + depth * 0.8);
        const t2 = sstep(0.5, 0.8, n2);
        R += (nc[0] + (nc2[0] - nc[0]) * t2) * amt * 0.55;
        G += (nc[1] + (nc2[1] - nc[1]) * t2) * amt * 0.55;
        B += (nc[2] + (nc2[2] - nc[2]) * t2) * amt * 0.55;
        // dark globules
        const glob = sstep(0.68, 0.76, fbm(x * 6 - 2, y * 6 + 4, z * 6, 2));
        R *= 1 - glob * 0.6;
        G *= 1 - glob * 0.6;
        B *= 1 - glob * 0.6;
      }
      for (const e of ext) {
        const cosA = x * e.dir[0] + y * e.dir[1] + z * e.dir[2];
        const a = Math.acos(Math.max(-1, Math.min(1, cosA)));
        if (a > e.ang * 1.6) continue;
        const n = fbm(x * 5 + e.dir[0] * 9, y * 5, z * 5 + e.dir[2] * 9, 3);
        const amt = sstep(e.ang * 1.6, e.ang * 0.2, a + (0.5 - n) * e.ang * 1.2) * e.k * 0.8;
        const t2 = sstep(0.55, 0.75, n);
        R += (e.col[0] + (e.col2[0] - e.col[0]) * t2) * amt * 0.5;
        G += (e.col[1] + (e.col2[1] - e.col[1]) * t2) * amt * 0.5;
        B += (e.col[2] + (e.col2[2] - e.col[2]) * t2) * amt * 0.5;
      }
      // ordered dither into chunky steps
      const th = BAYER4[(j & 3) * 4 + (i & 3)];
      const q = (v: number) => {
        const step = 18;
        const s = v / step;
        const f = Math.floor(s);
        return Math.min(255, (s - f > th ? f + 1 : f) * step);
      };
      const o = (j * w + i) * 4;
      out[o] = q(R);
      out[o + 1] = q(G);
      out[o + 2] = q(B);
      out[o + 3] = 255;
    }
  const fog = inside ? { color: [nc[0] * 0.22, nc[1] * 0.22, nc[2] * 0.22] as RGB, density: 0.000022 + depth * 0.00004 } : null;
  return { pixels: out, fog };
}
