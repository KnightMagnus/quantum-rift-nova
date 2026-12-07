import * as THREE from 'three';
import { B, ATLAS_COLS, ATLAS_ROWS, TILE_PX } from './blocks';
import { Rng, hash32 } from './rng';
import type { PlanetPalette } from '../world/planet';

// Procedural 8x8 pixel-art atlas, repainted per world palette. No external art.

type RGB = [number, number, number];
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const shade = (c: RGB, f: number): RGB => [clamp(c[0] * f), clamp(c[1] * f), clamp(c[2] * f)];
const mixc = (a: RGB, b: RGB, t: number): RGB => [clamp(a[0] + (b[0] - a[0]) * t), clamp(a[1] + (b[1] - a[1]) * t), clamp(a[2] + (b[2] - a[2]) * t)];

export function paintAtlas(pal: PlanetPalette, seed: number): HTMLCanvasElement | OffscreenCanvas {
  const W = ATLAS_COLS * TILE_PX,
    H = ATLAS_ROWS * TILE_PX;
  const canvas: HTMLCanvasElement = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(W, H);
  const r = new Rng(hash32('atlas', seed));

  const tile = (t: number, fn: (x: number, y: number) => RGB | [number, number, number, number]) => {
    const tx = (t % ATLAS_COLS) * TILE_PX,
      ty = Math.floor(t / ATLAS_COLS) * TILE_PX;
    for (let y = 0; y < TILE_PX; y++)
      for (let x = 0; x < TILE_PX; x++) {
        const c = fn(x, y);
        const i = ((ty + y) * W + tx + x) * 4;
        img.data[i] = c[0];
        img.data[i + 1] = c[1];
        img.data[i + 2] = c[2];
        img.data[i + 3] = c.length === 4 ? c[3] : 255;
      }
  };
  // 3-tone speckle: the backbone of a chunky pixel look
  const speckle = (base: RGB, amt = 0.18, salt = 0) => {
    const rr = new Rng(hash32('sp', seed, salt));
    return (_x: number, _y: number): RGB => {
      const n = rr.next();
      return n < 0.2 ? shade(base, 1 - amt) : n > 0.85 ? shade(base, 1 + amt) : base;
    };
  };
  const blobs = (base: RGB, fleck: RGB, salt: number, density = 0.22) => {
    const rr = new Rng(hash32('ore', seed, salt));
    const s = speckle(base, 0.15, salt + 1);
    const cells = new Set<number>();
    for (let k = 0; k < 4; k++) {
      const cx = rr.int(1, 6),
        cy = rr.int(1, 6);
      cells.add(cy * 8 + cx);
      if (rr.chance(0.7)) cells.add(cy * 8 + cx + 1);
      if (rr.chance(density * 3)) cells.add((cy + 1) * 8 + cx);
    }
    return (x: number, y: number): RGB => {
      if (cells.has(y * 8 + x)) return y > 0 && cells.has((y - 1) * 8 + x) ? shade(fleck, 0.8) : fleck;
      return s(x, y);
    };
  };

  tile(B.AIR, () => [0, 0, 0, 0]);
  tile(B.STONE, speckle(pal.stone, 0.2, 1));
  tile(B.SOIL, speckle(pal.soil, 0.22, 2));
  const tops = [B.TOP0, B.TOP1, B.TOP2, B.TOP3];
  tops.forEach((t, i) => tile(t, speckle(pal.tops[i], 0.16, 10 + i)));
  // turf sides: dirt with a ragged turf band on top
  [30, 31].forEach((t, i) => {
    const rr = new Rng(hash32('side', seed, i));
    const depth = Array.from({ length: 8 }, () => rr.int(1, 3));
    const s1 = speckle(pal.tops[i], 0.15, 40 + i),
      s2 = speckle(pal.soil, 0.2, 50 + i);
    tile(t, (x, y) => (y < depth[x] ? s1(x, y) : s2(x, y)));
  });
  tile(B.SAND, (x, y) => ((x + y * 3) % 7 === 0 ? shade(pal.sand, 0.88) : (y % 4 === 1 && x % 3 === 0 ? shade(pal.sand, 1.06) : pal.sand)));
  tile(B.ICE, (x, y) => (x === y || x === 7 - ((y * 2) % 8) ? [240, 250, 255] : mixc([170, 210, 235], pal.horizon, 0.2)));
  tile(B.LIQUID, (x, y) => {
    const w = (y + Math.floor(Math.sin(x * 0.9) * 1.5)) % 4 === 0;
    const c = w ? shade(pal.liquid, 1.2) : pal.liquid;
    return [c[0], c[1], c[2], 190];
  });
  [B.TRUNK0, B.TRUNK1].forEach((t, i) => tile(t, (x, y) => (x % 3 === 0 ? shade(pal.trunks[i], 0.75) : (y + x * 5) % 6 === 0 ? shade(pal.trunks[i], 1.15) : pal.trunks[i])));
  [B.CANOPY0, B.CANOPY1].forEach((t, i) => {
    const rr = new Rng(hash32('can', seed, i));
    tile(t, () => {
      const n = rr.next();
      return n < 0.15 ? shade(pal.canopies[i], 0.6) : n > 0.8 ? shade(pal.canopies[i], 1.25) : pal.canopies[i];
    });
  });
  tile(B.FERROX, blobs(pal.stone, pal.ore, 3));
  tile(B.LUMITE, blobs(shade(pal.stone, 0.8), pal.lumite, 4));
  tile(B.QUANTIUM, blobs(shade(pal.stone, 0.6), pal.quantium, 5, 0.4));
  tile(B.CORE, (x, y) => ((x + y) % 2 ? [25, 20, 30] : [45, 35, 50]));
  tile(B.RIFT, (x, y) => {
    const edge = x === 0 || y === 0 || x === 7 || y === 7 || x === y;
    const c = edge ? shade(pal.rift, 1.3) : pal.rift;
    return [c[0], c[1], c[2], edge ? 255 : 200];
  });
  const hull: RGB = [150, 156, 168];
  tile(B.HULL, (x, y) => (x === 0 || y === 0 ? shade(hull, 1.15) : x === 7 || y === 7 ? shade(hull, 0.7) : (x === 1 && y === 1) || (x === 6 && y === 6) ? shade(hull, 0.55) : hull));
  tile(B.GLASS, (x, y) => (x === 0 || y === 0 || x === 7 || y === 7 ? [200, 230, 255, 255] : x === y + 2 ? [255, 255, 255, 120] : [170, 210, 240, 50]));
  tile(B.LAMP, (x, y) => (x === 0 || y === 0 || x === 7 || y === 7 ? [90, 80, 60] : [255, 236, 170]));
  tile(B.FLOOR, (x, y) => (x % 4 === 0 || y % 4 === 0 ? [62, 66, 78] : [96, 100, 114]));
  tile(B.PANEL, (x, y) => (y === 0 || y === 7 ? [70, 74, 86] : x === 3 && y > 1 && y < 6 ? [255, 176, 64] : [124, 128, 140]));
  tile(B.TRIM, (x, y) => (((x + y) >> 1) % 2 ? [240, 170, 30] : [40, 40, 46]));
  tile(B.BASALT, speckle([58, 52, 56], 0.25, 25));
  tile(B.SHROOM, (x, y) => ((x * 7 + y * 3) % 9 === 0 ? [250, 245, 230] : shade(pal.canopies[1], 0.95)));
  tile(B.PAD, (x, y) => (Math.abs(x - 3.5) + (y % 4) < 2.5 ? [255, 190, 40] : [56, 60, 70]));
  tile(B.TERMINAL, (x, y) => (x === 0 || x === 7 || y === 0 || y === 7 ? [60, 60, 70] : y % 2 && x > 1 && x < 6 ? [80, 255, 160] : [10, 40, 30]));
  tile(B.SHIPYARD, (x, y) => (x === 0 || x === 7 || y === 0 || y === 7 ? [60, 60, 70] : (x + y) % 3 === 0 ? [80, 200, 255] : [10, 26, 50]));
  void r;

  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function makeAtlasTexture(pal: PlanetPalette, seed: number): THREE.Texture {
  const tex = new THREE.CanvasTexture(paintAtlas(pal, seed) as HTMLCanvasElement);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
