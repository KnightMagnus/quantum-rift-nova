// Deterministic hashing + RNG. Everything in the universe flows from one galaxy seed:
// galaxy -> system -> planet -> chunk. Same seed, same universe, on every machine.

/** 32-bit integer hash of any mix of numbers and strings (murmur3-style finalizer). */
export function hash32(...parts: (number | string)[]): number {
  let h = 0x811c9dc5 | 0;
  for (const p of parts) {
    if (typeof p === 'number') {
      // Mix both the integer and fractional part so 1.5 != 1
      let k = Math.floor(p) | 0;
      h = mix(h, k);
      const frac = p - Math.floor(p);
      if (frac !== 0) h = mix(h, Math.floor(frac * 0x7fffffff) | 0);
    } else {
      for (let i = 0; i < p.length; i++) h = mix(h, p.charCodeAt(i));
      h = mix(h, p.length);
    }
  }
  return fmix(h) >>> 0;
}

function mix(h: number, k: number): number {
  k = Math.imul(k, 0xcc9e2d51);
  k = (k << 15) | (k >>> 17);
  k = Math.imul(k, 0x1b873593);
  h ^= k;
  h = (h << 13) | (h >>> 19);
  return (Math.imul(h, 5) + 0xe6546b64) | 0;
}

function fmix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h;
}

/** Hash to float in [0,1). */
export function hashFloat(...parts: (number | string)[]): number {
  return hash32(...parts) / 4294967296;
}

/** Small, fast, seedable RNG (mulberry32). */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    // inclusive
    return a + Math.floor(this.next() * (b - a + 1));
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
  /** Weighted pick: weights parallel to arr */
  weighted<T>(arr: readonly T[], weights: readonly number[]): T {
    let total = 0;
    for (const w of weights) total += w;
    let r = this.next() * total;
    for (let i = 0; i < arr.length; i++) {
      r -= weights[i];
      if (r <= 0) return arr[i];
    }
    return arr[arr.length - 1];
  }
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}

/** Seed hierarchy. Each level derives from its parent only. */
export const Seeds = {
  system: (galaxySeed: number, systemId: number) => hash32('sys', galaxySeed, systemId),
  planet: (systemSeed: number, index: number) => hash32('planet', systemSeed, index),
  station: (systemSeed: number) => hash32('station', systemSeed),
  chunk: (planetSeed: number, cx: number, cz: number) => hash32('chunk', planetSeed, cx, cz),
  creature: (planetSeed: number, speciesIndex: number) => hash32('fauna', planetSeed, speciesIndex),
};
