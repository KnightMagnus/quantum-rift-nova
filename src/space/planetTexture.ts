import * as THREE from 'three';
import { TerrainGen } from '../world/terrain';
import { B } from '../core/blocks';
import { Rng, hash32, hashFloat } from '../core/rng';
import type { PlanetParams } from '../world/planet';

// Sphere textures drawn from the same terrain columns the surface uses, so orbit matches the ground.
// Equirectangular 128x64: pixel (i, j) samples column(x = u*W, z = v*W), u = i/128, v = j/64 (v = 0 at the north pole).

export const TEX_W = 128;
export const TEX_H = 64;
type RGB = [number, number, number];

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
const shade = (c: RGB, f: number): RGB => [clamp(c[0] * f), clamp(c[1] * f), clamp(c[2] * f)];
const mix = (a: RGB, b: RGB, t: number): RGB => [clamp(a[0] + (b[0] - a[0]) * t), clamp(a[1] + (b[1] - a[1]) * t), clamp(a[2] + (b[2] - a[2]) * t)];

function topColor(p: PlanetParams, block: number): RGB {
  const pal = p.palette;
  switch (block) {
    case B.TOP0:
      return pal.tops[0];
    case B.TOP1:
      return pal.tops[1];
    case B.TOP2:
      return pal.tops[2];
    case B.TOP3:
      return pal.tops[3];
    case B.SAND:
      return pal.sand;
    case B.ICE:
      return [220, 236, 248];
    case B.BASALT:
      return [58, 52, 56];
    case B.STONE:
      return pal.stone;
    default:
      return pal.soil;
  }
}

export interface BodyTextures {
  surface: THREE.CanvasTexture;
  /** scrambled copy for glitch flicker */
  glitch?: THREE.CanvasTexture;
  clouds?: THREE.CanvasTexture;
}

const cache = new Map<number, BodyTextures>();

function canvasTex(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

function newCanvas(w = TEX_W, h = TEX_H) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Raw RGBA pixels for a body (pure apart from the noise lib; usable in tests). */
export function surfacePixels(p: PlanetParams): Uint8ClampedArray {
  const gen = new TerrainGen(p);
  const W = gen.W;
  const out = new Uint8ClampedArray(TEX_W * TEX_H * 4);
  const pal = p.palette;
  const liquid: RGB = p.liquid === 'ice' ? [196, 226, 244] : pal.liquid;
  for (let j = 0; j < TEX_H; j++) {
    for (let i = 0; i < TEX_W; i++) {
      const col = gen.column(((i + 0.5) / TEX_W) * W, ((j + 0.5) / TEX_H) * W);
      const biome = p.biomes[col.biome];
      let c: RGB;
      if (col.height < p.seaLevel && p.liquid !== 'none') {
        const depth = Math.min(1, (p.seaLevel - col.height) / 14);
        c = shade(liquid, 1.05 - depth * 0.45);
        if (p.liquid === 'lava') c = mix(c, [255, 220, 90], (1 - depth) * 0.4);
      } else {
        c = topColor(p, biome.top);
        // altitude bands: lowlands darker, peaks bleach toward stone then snow
        const alt = (col.height - p.seaLevel) / 40;
        c = shade(c, 0.85 + Math.min(0.3, alt * 0.3));
        if (alt > 0.75) c = mix(c, pal.stone, 0.5);
        if (alt > 1.05 && p.liquid !== 'lava') c = mix(c, [235, 240, 250], 0.7);
        if (biome.flora !== 'none' && hashFloat('tx-flora', p.seed, i, j) < biome.floraDensity * 8) c = shade(pal.canopies[biome.floraBlock], 0.9);
      }
      if (col.rift > 0.5) c = mix(c, pal.rift, 0.65);
      // chunky 2-tone dither so flat areas read as pixel art, not gradients
      if ((i + j) % 2 === 0 && hashFloat('tx-d', p.seed, i, j) < 0.35) c = shade(c, 0.92);
      const o = (j * TEX_W + i) * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    }
  }
  return out;
}

function ringPixels(p: PlanetParams): Uint8ClampedArray {
  // ringworld habitat strip: walls at the edges, green band with lakes and pylons
  const out = new Uint8ClampedArray(TEX_W * TEX_H * 4);
  const r = new Rng(hash32('ringtex', p.seed));
  const lakes: [number, number, number][] = Array.from({ length: 10 }, () => [r.int(0, TEX_W), r.int(18, 46), r.int(2, 6)]);
  for (let j = 0; j < TEX_H; j++)
    for (let i = 0; i < TEX_W; i++) {
      let c: RGB;
      if (j < 8 || j > TEX_H - 9) c = j % 3 === 0 ? [255, 236, 170] : [124, 128, 140];
      else if (j < 11 || j > TEX_H - 12) c = (i >> 1) % 2 ? [240, 170, 30] : [40, 40, 46];
      else {
        c = shade(p.palette.tops[(i >> 4) % 4], 0.9 + hashFloat('rg', p.seed, i, j) * 0.2);
        for (const [lx, ly, lr] of lakes) if (Math.hypot(i - lx, (j - ly) * 1.5) < lr) c = p.palette.liquid;
        if (i % 24 === 0) c = [150, 156, 168];
      }
      const o = (j * TEX_W + i) * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    }
  return out;
}

function cloudPixels(p: PlanetParams): Uint8ClampedArray | null {
  if (p.special === 'glitch' || p.special === 'ringworld') return null;
  const out = new Uint8ClampedArray(TEX_W * TEX_H * 4);
  const r = new Rng(hash32('clouds', p.seed));
  const cover = p.liquid === 'none' ? 0.08 : p.archetype === 'Fungal' || p.archetype === 'Coral' ? 0.32 : 0.2;
  const tint = mix([255, 255, 255], p.palette.horizon, p.archetype === 'Fungal' ? 0.5 : 0.2);
  // storm cells: a few big spirals, plus streaky bands
  const storms: [number, number, number][] = Array.from({ length: r.int(1, 3) }, () => [r.range(0, TEX_W), r.range(12, TEX_H - 12), r.range(4, 9)]);
  for (let j = 0; j < TEX_H; j++)
    for (let i = 0; i < TEX_W; i++) {
      const band = Math.sin(j * 0.45 + Math.sin(i * 0.09 + j * 0.2) * 2) * 0.5 + 0.5;
      let a = hashFloat('cl', p.seed, i >> 2, j >> 1) * 0.6 + band * 0.4 > 1 - cover ? 1 : 0;
      for (const [sx, sy, sr] of storms) {
        let dx = i - sx;
        if (dx > TEX_W / 2) dx -= TEX_W;
        if (dx < -TEX_W / 2) dx += TEX_W;
        const d = Math.hypot(dx, (j - sy) * 1.4);
        if (d < sr) {
          const ang = Math.atan2(j - sy, dx) + d * 0.7;
          a = Math.sin(ang * 2) > 0.1 || d < 1.5 ? 1 : a;
        }
      }
      const o = (j * TEX_W + i) * 4;
      out[o] = tint[0];
      out[o + 1] = tint[1];
      out[o + 2] = tint[2];
      out[o + 3] = a ? 210 : 0;
    }
  return out;
}

function put(c: HTMLCanvasElement, px: Uint8ClampedArray) {
  const g = c.getContext('2d')!;
  const img = g.createImageData(c.width, c.height);
  img.data.set(px);
  g.putImageData(img, 0, 0);
}

export function bodyTextures(p: PlanetParams): BodyTextures {
  const hit = cache.get(p.seed);
  if (hit) return hit;
  const px = p.special === 'ringworld' ? ringPixels(p) : surfacePixels(p);
  const sc = newCanvas();
  put(sc, px);
  const res: BodyTextures = { surface: canvasTex(sc) };
  if (p.special === 'glitch') {
    // scrambled: rows shifted by random offsets and a few channels swapped
    const g = new Uint8ClampedArray(px.length);
    const r = new Rng(hash32('glitchtex', p.seed));
    for (let j = 0; j < TEX_H; j++) {
      const shift = r.chance(0.3) ? r.int(-20, 20) : 0;
      const swap = r.chance(0.15);
      for (let i = 0; i < TEX_W; i++) {
        const si = (((i + shift) % TEX_W) + TEX_W) % TEX_W;
        const s = (j * TEX_W + si) * 4,
          o = (j * TEX_W + i) * 4;
        g[o] = swap ? px[s + 2] : px[s];
        g[o + 1] = swap ? 255 - px[s + 1] : px[s + 1];
        g[o + 2] = swap ? px[s] : px[s + 2];
        g[o + 3] = 255;
      }
    }
    const gc = newCanvas();
    put(gc, g);
    res.glitch = canvasTex(gc);
  }
  const cl = cloudPixels(p);
  if (cl) {
    const cc = newCanvas();
    put(cc, cl);
    res.clouds = canvasTex(cc);
  }
  cache.set(p.seed, res);
  return res;
}

/** Small radial glow sprite texture (stars, engine glows, hangar lights). */
export function glowTexture(rgb: string, size = 32, hard = false): THREE.CanvasTexture {
  const c = newCanvas(size, size);
  const g = c.getContext('2d')!;
  const img = g.createImageData(size, size);
  const col = new THREE.Color(rgb);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      // stepped falloff = banded pixel glow
      let a = Math.max(0, 1 - d);
      a = hard ? (d < 0.5 ? 1 : d < 0.75 ? 0.5 : d < 1 ? 0.18 : 0) : Math.round(a * a * 5) / 5;
      const o = (y * size + x) * 4;
      const hot = d < 0.25 ? 1 : 0;
      img.data[o] = clamp(col.r * 255 + hot * 60);
      img.data[o + 1] = clamp(col.g * 255 + hot * 60);
      img.data[o + 2] = clamp(col.b * 255 + hot * 60);
      img.data[o + 3] = clamp(a * 255);
    }
  g.putImageData(img, 0, 0);
  const t = canvasTex(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  return t;
}

/** Accretion disk texture: hot banded rings with chunky gaps. */
export function diskTexture(seed: number): THREE.CanvasTexture {
  const S = 64;
  const c = newCanvas(S, S);
  const g = c.getContext('2d')!;
  const img = g.createImageData(S, S);
  const r = new Rng(hash32('disk', seed));
  const gaps = Array.from({ length: 4 }, () => r.range(0.4, 0.95));
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = x + 0.5 - S / 2,
        dy = y + 0.5 - S / 2;
      const d = Math.hypot(dx, dy) / (S / 2);
      const o = (y * S + x) * 4;
      if (d > 1 || d < 0.32) continue;
      const ang = Math.atan2(dy, dx);
      const t = (d - 0.32) / 0.68;
      const hot: RGB = t < 0.15 ? [255, 250, 230] : t < 0.4 ? [255, 200, 90] : t < 0.7 ? [255, 120, 40] : [150, 40, 90];
      let a = 1 - t * 0.6;
      for (const gp of gaps) if (Math.abs(d - gp) < 0.025) a *= 0.2;
      if (Math.sin(ang * 6 + d * 18) > 0.7) a *= 0.7;
      img.data[o] = hot[0];
      img.data[o + 1] = hot[1];
      img.data[o + 2] = hot[2];
      img.data[o + 3] = clamp(a * 255);
    }
  g.putImageData(img, 0, 0);
  const t = canvasTex(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  return t;
}
