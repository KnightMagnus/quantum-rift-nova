import { BLOCKS, OPAQUE, LIGHT_R, LIGHT_G, LIGHT_B } from '../core/blocks';

// Flood-fill voxel lighting, computed per chunk in the worker over a padded volume.
// Two kinds of light, 0..15 each:
//  - sky: 15 straight down from the open sky until the first opaque block, then spreads sideways/down losing 1 per block
//    (caves and sealed rooms go dark, cave mouths fade in)
//  - block: coloured RGB light from emissive blocks (BlockDef.light), losing 1 per block per channel, stopped by opaque blocks.
// The volume is padded by LIGHT_PAD on x/z so light from neighbouring chunks spills across borders exactly
// (a level-13 lamp reaches 12 blocks, so a 13-block pad sees every lamp that can touch this chunk).

export const LIGHT_PAD = 13;
export const SKY_MAX = 15;

export interface LightField {
  sky: Uint8Array;
  r: Uint8Array;
  g: Uint8Array;
  b: Uint8Array;
}

const LIQUID = new Uint8Array(256);
for (const d of BLOCKS) if (d?.liquid) LIQUID[d.id] = 1;

/**
 * @param vol voxels, index = (y*PZ + z)*PX + x
 * @param skyEnabled false for enclosed worlds (stations) where everything gets full ambient light
 */
export function computeLight(vol: Uint8Array, PX: number, SY: number, PZ: number, skyEnabled = true): LightField {
  const N = PX * PZ * SY;
  const sky = new Uint8Array(N),
    r = new Uint8Array(N),
    g = new Uint8Array(N),
    b = new Uint8Array(N);
  const DY = PX * PZ;
  const q = new Int32Array(N);
  let head = 0,
    tail = 0,
    count = 0;
  const push = (i: number) => {
    if (count >= N) return;
    q[tail] = i;
    tail = tail + 1 === N ? 0 : tail + 1;
    count++;
  };

  // ---- sky ----
  if (!skyEnabled) sky.fill(SKY_MAX);
  else {
    for (let z = 0; z < PZ; z++)
      for (let x = 0; x < PX; x++) {
        let l = SKY_MAX;
        for (let y = SY - 1; y >= 0; y--) {
          const i = y * DY + z * PX + x;
          const v = vol[i];
          if (OPAQUE[v]) break;
          if (LIQUID[v]) l = l > 2 ? l - 2 : 0;
          sky[i] = l;
        }
      }
    // seed cells that can light a darker open neighbour
    for (let y = 0; y < SY; y++)
      for (let z = 0; z < PZ; z++)
        for (let x = 0; x < PX; x++) {
          const i = y * DY + z * PX + x;
          const l = sky[i];
          if (l < 2) continue;
          const t = l - 1;
          if (
            (x > 0 && sky[i - 1] < t && !OPAQUE[vol[i - 1]]) ||
            (x < PX - 1 && sky[i + 1] < t && !OPAQUE[vol[i + 1]]) ||
            (z > 0 && sky[i - PX] < t && !OPAQUE[vol[i - PX]]) ||
            (z < PZ - 1 && sky[i + PX] < t && !OPAQUE[vol[i + PX]]) ||
            (y > 0 && sky[i - DY] < t && !OPAQUE[vol[i - DY]])
          )
            push(i);
        }
    while (count > 0) {
      const i = q[head];
      head = head + 1 === N ? 0 : head + 1;
      count--;
      const l = sky[i] - 1;
      if (l <= 0) continue;
      const x = i % PX,
        zt = (i - x) / PX,
        z = zt % PZ,
        y = (zt - z) / PZ;
      const visit = (n: number) => {
        if (sky[n] < l && !OPAQUE[vol[n]]) {
          sky[n] = l;
          push(n);
        }
      };
      if (x > 0) visit(i - 1);
      if (x < PX - 1) visit(i + 1);
      if (z > 0) visit(i - PX);
      if (z < PZ - 1) visit(i + PX);
      if (y > 0) visit(i - DY);
      if (y < SY - 1) visit(i + DY);
    }
  }

  // ---- block light ----
  head = tail = count = 0;
  for (let i = 0; i < N; i++) {
    const v = vol[i];
    if (v && (LIGHT_R[v] | LIGHT_G[v] | LIGHT_B[v])) {
      r[i] = LIGHT_R[v];
      g[i] = LIGHT_G[v];
      b[i] = LIGHT_B[v];
      push(i);
    }
  }
  while (count > 0) {
    const i = q[head];
    head = head + 1 === N ? 0 : head + 1;
    count--;
    const lr = r[i] - 1,
      lg = g[i] - 1,
      lb = b[i] - 1;
    if (lr <= 0 && lg <= 0 && lb <= 0) continue;
    const x = i % PX,
      zt = (i - x) / PX,
      z = zt % PZ,
      y = (zt - z) / PZ;
    const visit = (n: number) => {
      if (OPAQUE[vol[n]]) return;
      let up = false;
      if (lr > r[n]) (r[n] = lr), (up = true);
      if (lg > g[n]) (g[n] = lg), (up = true);
      if (lb > b[n]) (b[n] = lb), (up = true);
      if (up) push(n);
    };
    if (x > 0) visit(i - 1);
    if (x < PX - 1) visit(i + 1);
    if (z > 0) visit(i - PX);
    if (z < PZ - 1) visit(i + PX);
    if (y > 0) visit(i - DY);
    if (y < SY - 1) visit(i + DY);
  }
  return { sky, r, g, b };
}
