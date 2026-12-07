import { Rng, hash32 } from './rng';

// Syllable-based name generator. Each "language" is a seeded subset of syllables,
// so names from one star cluster sound related to each other.

const ONSETS = ['', '', 'b', 'k', 'd', 'g', 'v', 'z', 'th', 'kr', 'zh', 'm', 'n', 'r', 'l', 's', 'qu', 'x', 'y', 'tr', 'vr', 'sk', 'pl', 'gl', 'h', 'j', 'f', 'dr', 'ph', 'ny'];
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'aa', 'ei', 'ou', 'y', 'ae', 'io', 'ua', 'oo'];
const CODAS = ['', '', '', 'n', 'r', 'x', 's', 'th', 'k', 'l', 'm', 'nd', 'rk', 'sh', 'v', 'z', 'q'];
const SUFFIX_PLANET = ['', '', '', ' Prime', ' Minor', ' IV', ' VII', ' Major', ' Deep'];
const SUFFIX_STATION = [' Outpost', ' Hub', ' Spire', ' Anchorage', ' Exchange', ' Ring', ' Waystation', ' Bazaar'];

export interface Language {
  onsets: string[];
  vowels: string[];
  codas: string[];
  minSyl: number;
  maxSyl: number;
}

export function makeLanguage(seed: number): Language {
  const r = new Rng(hash32('lang', seed));
  const take = (arr: string[], n: number) => r.shuffle(arr.slice()).slice(0, n);
  return {
    onsets: take(ONSETS, r.int(7, 14)),
    vowels: take(VOWELS, r.int(3, 6)),
    codas: take(CODAS, r.int(3, 7)),
    minSyl: r.int(1, 2),
    maxSyl: r.int(2, 4),
  };
}

export function makeName(lang: Language, seed: number): string {
  const r = new Rng(seed);
  const n = r.int(lang.minSyl, lang.maxSyl);
  let s = '';
  for (let i = 0; i < n; i++) {
    s += r.pick(lang.onsets) + r.pick(lang.vowels);
    if (i === n - 1 || r.chance(0.3)) s += r.pick(lang.codas);
  }
  if (s.length < 3) s += r.pick(lang.vowels) + r.pick(['n', 'x', 'r']);
  // occasionally an apostrophe, for flavour
  if (s.length > 5 && r.chance(0.15)) {
    const at = r.int(2, s.length - 2);
    s = s.slice(0, at) + "'" + s.slice(at);
  }
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const Names = {
  system: (galaxySeed: number, systemSeed: number) => makeName(makeLanguage(hash32('region', galaxySeed, systemSeed % 7)), hash32('sysname', systemSeed)),
  planet: (systemSeed: number, planetSeed: number) => {
    const lang = makeLanguage(systemSeed);
    const r = new Rng(hash32('psuffix', planetSeed));
    return makeName(lang, hash32('pname', planetSeed)) + r.pick(SUFFIX_PLANET);
  },
  station: (systemSeed: number) => {
    const lang = makeLanguage(systemSeed);
    const r = new Rng(hash32('ssuffix', systemSeed));
    return makeName(lang, hash32('sname', systemSeed)) + r.pick(SUFFIX_STATION);
  },
  creature: (planetSeed: number, speciesSeed: number) => {
    const lang = makeLanguage(hash32('fauna-lang', planetSeed));
    return makeName(lang, speciesSeed);
  },
  generic: (seed: number) => makeName(makeLanguage(seed), seed ^ 0x5bd1e995),
};
