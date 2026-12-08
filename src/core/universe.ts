import { Rng, hash32, Seeds } from './rng';
import { Names } from './names';
import { makePlanet, type PlanetParams } from '../world/planet';

// The universe: galaxy -> systems -> bodies/stations. Pure, deterministic data.
// Rendering lives in space/ and galaxy/; this file is shared by everything (and tested).

export const GALAXY_SYSTEMS = 520;

export type StarClass = 'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M' | 'X'; // X = black hole
export type Economy = 'Mining' | 'Industrial' | 'Agrarian' | 'High Tech' | 'Rift Research' | 'Frontier';
export type Anomaly = 'none' | 'blackhole' | 'ringworld' | 'glitch';

export interface Faction {
  id: number;
  name: string;
  color: string;
}

export const FACTIONS: Faction[] = [
  { id: 0, name: 'Helix Concord', color: '#5ad1ff' },
  { id: 1, name: 'Ember Syndicate', color: '#ff8a3d' },
  { id: 2, name: 'Verdant Choir', color: '#8dff6a' },
  { id: 3, name: 'Unclaimed', color: '#b0a0c0' }, // lawless: pirates
];

export interface SystemStub {
  id: number;
  seed: number;
  name: string;
  pos: [number, number, number]; // light years
  star: StarClass;
  starColor: string;
  faction: number;
  economy: Economy;
  anomaly: Anomaly;
  danger: number; // 0..1 pirate activity
  /** Number of stars at the centre: 1 single, 2 binary, 3 trinary (black holes are always 1). */
  stars: number;
  /** Index into nebulae(galaxySeed) of the cloud this system sits in, -1 = open space. */
  nebula: number;
  /** 0..1, how deep inside its nebula the system is (0 when nebula = -1). */
  nebulaDepth: number;
}

/** A coloured gas cloud in the galaxy. Systems inside get a tinted sky and dust. */
export interface Nebula {
  id: number;
  name: string;
  center: [number, number, number]; // light years
  radius: number; // light years
  color: string;
  /** secondary tint for the cloud cores */
  color2: string;
}

/** Planetary ring system (radii in space units, around the body centre). */
export interface Rings {
  inner: number;
  outer: number;
  tilt: number; // radians from the orbital plane
  yaw: number; // radians, direction the tilt leans
  colors: string[]; // band colours inner -> outer
  seed: number;
}

/** One star of the central group. orbitRadius is around the barycentre (0 for a single star). */
export interface StarBody {
  star: Exclude<StarClass, 'X'> | 'X';
  color: string;
  radius: number;
  orbitRadius: number;
  orbitSpeed: number;
  phase: number;
}

/** Asteroid belt (ring around the star) or a clustered field riding a planet's trojan point. */
export interface AsteroidBelt {
  index: number;
  seed: number;
  name: string;
  kind: 'ring' | 'field';
  /** ring: -1 (the star). field: planet index whose orbit it shares. */
  around: number;
  /** ring: belt centre-line orbit radius. field: cloud radius. */
  radius: number;
  /** ring: full radial width. field: unused (= 2 * radius). */
  width: number;
  /** full vertical thickness */
  thickness: number;
  /** field: angle offset along the planet's orbit (±60 degrees). */
  trojan: number;
  /** 0..1 how packed it is */
  density: number;
  /** ore weights: STONE, FERROX, LUMITE, ICE, QUANTIUM */
  ores: [number, number, number, number, number];
}

export interface Body {
  index: number;
  seed: number;
  name: string;
  kind: 'planet' | 'moon' | 'ringworld';
  parent: number; // -1 for planets (orbit the star), else index of planet
  orbitRadius: number; // space units (around parent)
  orbitSpeed: number; // radians / second
  phase: number;
  radius: number; // visual sphere radius in space units
  params: PlanetParams;
  glitch: boolean;
  rings?: Rings;
}

export type StationArchetype = 'wheel' | 'spire' | 'cluster' | 'frame' | 'rock' | 'carrier' | 'corvette' | 'derelict';

export interface StationInfo {
  index: number;
  seed: number;
  name: string;
  orbitBody: number; // body index it orbits, -1 = star
  orbitRadius: number;
  orbitSpeed: number;
  phase: number;
  economy: Economy;
  /** Exterior model + interior layout family. */
  archetype: StationArchetype;
  /** The player's capital ship, appended to the system it is parked in. Its position is fixed, not orbital. */
  carrier?: { pos: [number, number, number]; yaw: number };
}

export interface StarSystem extends SystemStub {
  bodies: Body[];
  stations: StationInfo[];
  starRadius: number;
  /** All central stars, primary first (length = stars). */
  starBodies: StarBody[];
  asteroidBelts: AsteroidBelt[];
}

const STAR_COLORS: Record<StarClass, string> = {
  O: '#9bb0ff',
  B: '#aabfff',
  A: '#cad7ff',
  F: '#f8f7ff',
  G: '#fff4ea',
  K: '#ffd2a1',
  M: '#ffb56c',
  X: '#1a0a24',
};
const ECONOMIES: Economy[] = ['Mining', 'Industrial', 'Agrarian', 'High Tech', 'Rift Research', 'Frontier'];

let galaxyCache: { seed: number; systems: SystemStub[]; nebulae: Nebula[] } | null = null;

/** All system stubs for a galaxy (cheap: positions, names, classes). */
export function galaxy(galaxySeed: number): SystemStub[] {
  if (galaxyCache && galaxyCache.seed === galaxySeed) return galaxyCache.systems;
  const r = new Rng(hash32('galaxy', galaxySeed));
  const arms = r.int(2, 4);
  const twist = r.range(2.5, 4);
  const systems: SystemStub[] = [];
  for (let id = 0; id < GALAXY_SYSTEMS; id++) {
    const seed = Seeds.system(galaxySeed, id);
    const sr = new Rng(seed);
    // spiral arm placement, denser toward the core
    const arm = id % arms;
    const t = Math.pow(sr.next(), 0.7);
    const radius = 8 + t * 150;
    const ang = (arm / arms) * Math.PI * 2 + t * twist + sr.range(-0.35, 0.35) * (1 - t * 0.5);
    const x = Math.cos(ang) * radius + sr.range(-6, 6);
    const z = Math.sin(ang) * radius + sr.range(-6, 6);
    const y = sr.range(-4, 4) * (1 - t * 0.6);
    const anomalyRoll = sr.next();
    const anomaly: Anomaly = anomalyRoll < 0.025 ? 'blackhole' : anomalyRoll < 0.05 ? 'ringworld' : anomalyRoll < 0.08 ? 'glitch' : 'none';
    const star: StarClass = anomaly === 'blackhole' ? 'X' : sr.weighted(['O', 'B', 'A', 'F', 'G', 'K', 'M'] as StarClass[], [1, 2, 4, 8, 12, 16, 24]);
    // factions own regions of the galaxy (angular sectors), the rim is lawless
    let faction = Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * 3) % 3;
    if (radius > 130 || sr.chance(0.12)) faction = 3;
    const economy = anomaly !== 'none' ? 'Rift Research' : sr.pick(ECONOMIES);
    systems.push({
      id,
      seed,
      name: Names.system(galaxySeed, seed),
      pos: [x, y, z],
      star,
      starColor: STAR_COLORS[star],
      faction,
      economy,
      anomaly,
      danger: faction === 3 ? sr.range(0.5, 1) : sr.range(0, 0.35),
      stars: anomaly === 'blackhole' ? 1 : multiplicity(seed),
      nebula: -1,
      nebulaDepth: 0,
    });
  }
  const nebs = makeNebulae(galaxySeed, systems);
  for (const s of systems) {
    let best = -1,
      depth = 0;
    for (const n of nebs) {
      const d = Math.hypot(s.pos[0] - n.center[0], (s.pos[1] - n.center[1]) * 2, s.pos[2] - n.center[2]);
      const k = 1 - d / n.radius;
      if (k > depth) {
        depth = k;
        best = n.id;
      }
    }
    s.nebula = best;
    s.nebulaDepth = best >= 0 ? depth : 0;
  }
  galaxyCache = { seed: galaxySeed, systems, nebulae: nebs };
  return systems;
}

/** Nebula clouds of a galaxy (deterministic). */
export function nebulae(galaxySeed: number): Nebula[] {
  galaxy(galaxySeed);
  return galaxyCache!.nebulae;
}

function multiplicity(seed: number): number {
  const r = new Rng(hash32('multiplicity', seed));
  const x = r.next();
  return x < 0.04 ? 3 : x < 0.26 ? 2 : 1;
}

const NEBULA_TINTS: [string, string][] = [
  ['#c03c9c', '#ff7ad0'], // magenta
  ['#2a9a9a', '#7dffe0'], // teal
  ['#c0462a', '#ffb070'], // ember
  ['#6a3cc8', '#c08cff'], // violet
  ['#3c9a3c', '#b4ff7a'], // green
  ['#2a5ac8', '#7ab4ff'], // blue
  ['#b08a2a', '#ffe08a'], // gold
];

function makeNebulae(galaxySeed: number, systems: SystemStub[]): Nebula[] {
  const r = new Rng(hash32('nebulae', galaxySeed));
  const n = r.int(11, 16);
  const out: Nebula[] = [];
  let guard = 0;
  while (out.length < n && guard++ < 200) {
    const anchor = systems[r.int(0, systems.length - 1)];
    const rad = Math.hypot(anchor.pos[0], anchor.pos[2]);
    if (rad < 25) continue; // keep the bright core clear
    const center: [number, number, number] = [anchor.pos[0] + r.range(-8, 8), anchor.pos[1] + r.range(-2, 2), anchor.pos[2] + r.range(-8, 8)];
    if (out.some((o) => Math.hypot(o.center[0] - center[0], o.center[2] - center[2]) < o.radius + 6)) continue;
    const [c1, c2] = r.pick(NEBULA_TINTS);
    out.push({ id: out.length, name: Names.generic(hash32('nebula', galaxySeed, out.length)) + ' Nebula', center, radius: r.range(9, 24), color: c1, color2: c2 });
  }
  return out;
}

export function distanceLy(a: SystemStub, b: SystemStub): number {
  return Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]);
}

const STAR_R: Record<Exclude<StarClass, 'X'>, number> = { O: 140, B: 120, A: 100, F: 90, G: 80, K: 70, M: 55 };
const ORE_STONE = 1,
  ORE_FERROX = 14,
  ORE_LUMITE = 15,
  ORE_ICE = 8,
  ORE_QUANTIUM = 16;
/** Block ids for AsteroidBelt.ores weights, in order. */
export const BELT_ORES = [ORE_STONE, ORE_FERROX, ORE_LUMITE, ORE_ICE, ORE_QUANTIUM] as const;

function makeStars(stub: SystemStub, primaryR: number): StarBody[] {
  if (stub.star === 'X') return [{ star: 'X', color: stub.starColor, radius: primaryR, orbitRadius: 0, orbitSpeed: 0, phase: 0 }];
  const r = new Rng(hash32('stars', stub.seed));
  const list: StarBody[] = [{ star: stub.star, color: stub.starColor, radius: primaryR, orbitRadius: 0, orbitSpeed: 0, phase: 0 }];
  const classes: Exclude<StarClass, 'X'>[] = ['O', 'B', 'A', 'F', 'G', 'K', 'M'];
  const pi = classes.indexOf(stub.star as Exclude<StarClass, 'X'>);
  for (let i = 1; i < stub.stars; i++) {
    // companions are the same class or cooler/smaller
    const c = classes[Math.min(6, pi + r.int(0, 3))];
    list.push({ star: c, color: STAR_COLORS[c], radius: Math.round(STAR_R[c] * r.range(0.7, 0.95)), orbitRadius: 0, orbitSpeed: 0, phase: 0 });
  }
  if (list.length === 1) return list;
  const sumR = list.reduce((a, b) => a + b.radius, 0);
  const sep = sumR * r.range(1.5, 2.4); // distance between star centres (binary) / side length (trinary)
  const speed = r.range(0.02, 0.05) * (r.chance(0.5) ? 1 : -1);
  const phase0 = r.range(0, Math.PI * 2);
  if (list.length === 2) {
    const m0 = list[0].radius ** 2,
      m1 = list[1].radius ** 2;
    list[0].orbitRadius = (sep * m1) / (m0 + m1);
    list[1].orbitRadius = (sep * m0) / (m0 + m1);
    list[0].phase = phase0;
    list[1].phase = phase0 + Math.PI;
  } else {
    const rr = sep / Math.sqrt(3);
    list.forEach((s, i) => {
      s.orbitRadius = rr;
      s.phase = phase0 + (i * Math.PI * 2) / 3;
    });
  }
  for (const s of list) s.orbitSpeed = speed;
  return list;
}

/** How far the central star group reaches from the barycentre (furthest star surface). */
export function starReach(sys: Pick<StarSystem, 'starBodies'>): number {
  let m = 0;
  for (const s of sys.starBodies) m = Math.max(m, s.orbitRadius + s.radius);
  return m;
}

function ringArchetypeChance(p: PlanetParams): number {
  return 0.1 + (p.wrapChunks / 64) * 0.4;
}

function makeRings(b: Body): Rings | undefined {
  if (b.kind !== 'planet' || b.glitch) return undefined;
  const r = new Rng(hash32('rings', b.seed));
  if (!r.chance(ringArchetypeChance(b.params))) return undefined;
  const pal = b.params.palette;
  const hex = (c: [number, number, number], f = 1, j = 0) =>
    '#' + c.map((v) => Math.max(0, Math.min(255, Math.round(v * f + j))).toString(16).padStart(2, '0')).join('');
  const icy = b.params.liquid === 'ice' || r.chance(0.3);
  const base: [number, number, number][] = icy
    ? [
        [214, 230, 240],
        [170, 196, 220],
        [236, 240, 244],
      ]
    : [pal.sand, pal.stone, pal.soil, pal.ore];
  const n = r.int(3, 6);
  const colors: string[] = [];
  for (let i = 0; i < n; i++) colors.push(hex(r.pick(base), r.range(0.75, 1.2), r.range(-12, 12)));
  const inner = b.radius * r.range(1.3, 1.6);
  return { inner, outer: Math.min(b.radius * 2.25, inner + b.radius * r.range(0.35, 0.8)), tilt: r.range(0.12, 0.55), yaw: r.range(0, Math.PI * 2), colors, seed: hash32('ringtex', b.seed) };
}

/** How far a top-level body's stuff (rings, moons, stations) reaches from its centre. */
export function bodyReach(sys: Pick<StarSystem, 'bodies' | 'stations'>, index: number): number {
  const b = sys.bodies[index];
  let m = b.kind === 'ringworld' ? b.radius * 4.2 : b.radius * 1.3;
  if (b.rings) m = Math.max(m, b.rings.outer);
  for (const o of sys.bodies) if (o.parent === index) m = Math.max(m, o.orbitRadius + o.radius);
  for (const s of sys.stations) if (s.orbitBody === index) m = Math.max(m, s.orbitRadius + 60);
  return m;
}

function stationArchetype(seed: number, economy: Economy): StationArchetype {
  const r = new Rng(hash32('station-arch', seed));
  const w: Record<Economy, number[]> = {
    // wheel, spire, cluster, frame, rock
    Mining: [1, 1, 2, 3, 5],
    Industrial: [1, 1, 3, 5, 1],
    Agrarian: [5, 1, 3, 1, 1],
    'High Tech': [3, 5, 2, 1, 0.5],
    'Rift Research': [1, 5, 1, 1, 3],
    Frontier: [1, 1, 4, 2, 4],
  };
  return r.weighted(['wheel', 'spire', 'cluster', 'frame', 'rock'] as StationArchetype[], w[economy]);
}

/** Full system detail: 2..8 landable bodies (planets + moons), at least one station, stars, belts. */
export function systemDetail(galaxySeed: number, id: number): StarSystem {
  const stub = galaxy(galaxySeed)[id];
  const r = new Rng(hash32('system-detail', stub.seed));
  const total = r.int(2, 8);
  const numPlanets = Math.max(1, Math.min(total, Math.ceil(total * r.range(0.45, 0.8))));
  const bodies: Body[] = [];
  const starRadius = stub.star === 'X' ? 60 : STAR_R[stub.star as Exclude<StarClass, 'X'>];
  const starBodies = makeStars(stub, starRadius);
  const reach = starReach({ starBodies });
  // belt plan (own stream so it never shifts the bodies' seeds)
  const br = new Rng(hash32('belts', stub.seed));
  const ringSlots = new Set<number>();
  const beltOdds = stub.economy === 'Mining' ? 0.85 : stub.star === 'X' ? 0.7 : 0.5;
  if (br.chance(beltOdds)) ringSlots.add(br.int(0, numPlanets - 1));
  if (br.chance(0.2)) ringSlots.add(br.int(0, numPlanets - 1));
  let orbit = Math.max(starRadius * 4 + 600, reach * 2.2 + 700);
  const planetIdx: number[] = [];
  for (let i = 0; i < numPlanets; i++) {
    const seed = Seeds.planet(stub.seed, i);
    const isRing = stub.anomaly === 'ringworld' && i === numPlanets - 1;
    const glitch = stub.anomaly === 'glitch' && i === 0;
    const params = makePlanet(seed, { special: isRing ? 'ringworld' : glitch ? 'glitch' : undefined });
    const radius = 60 + (params.wrapChunks / 64) * 110;
    bodies.push({
      index: i,
      seed,
      name: Names.planet(stub.seed, seed),
      kind: isRing ? 'ringworld' : 'planet',
      parent: -1,
      orbitRadius: orbit,
      orbitSpeed: (0.02 / Math.sqrt(orbit / 600)) * r.range(0.6, 1.1),
      phase: r.range(0, Math.PI * 2),
      radius,
      params,
      glitch,
    });
    planetIdx.push(i);
    orbit += r.range(700, 1300) + radius * 3;
    if (ringSlots.has(i) && i < numPlanets - 1) orbit += br.range(1700, 2600); // room for a belt
  }
  for (const b of bodies) {
    const rings = makeRings(b);
    if (rings) b.rings = rings;
  }
  // moons fill the rest, attached to random planets
  const moonCount: number[] = new Array(numPlanets).fill(0);
  for (let i = numPlanets; i < total; i++) {
    const parent = r.pick(planetIdx.filter((p) => bodies[p].kind === 'planet')) ?? 0;
    const seed = Seeds.planet(stub.seed, i);
    const params = makePlanet(seed, { size: r.pick([16, 20, 24]) });
    const pr = bodies[parent].radius;
    moonCount[parent]++;
    bodies.push({
      index: i,
      seed,
      name: Names.planet(stub.seed, seed),
      kind: 'moon',
      parent,
      orbitRadius: pr * 2.4 + moonCount[parent] * 90,
      orbitSpeed: r.range(0.03, 0.08),
      phase: r.range(0, Math.PI * 2),
      radius: 26 + (params.wrapChunks / 24) * 14,
      params,
      glitch: false,
    });
  }
  const stations: StationInfo[] = [];
  const ns = 1 + (r.chance(0.35) ? 1 : 0);
  for (let s = 0; s < ns; s++) {
    const seed = hash32(Seeds.station(stub.seed), s);
    const orbitBody = r.chance(0.7) ? r.pick(planetIdx) : -1;
    const economy = s === 0 ? stub.economy : r.pick(ECONOMIES);
    stations.push({
      index: s,
      seed,
      name: s === 0 ? Names.station(stub.seed) : Names.station(seed),
      orbitBody,
      orbitRadius: orbitBody >= 0 ? bodies[orbitBody].radius * 3 + 120 : Math.max(starRadius * 5 + 300, reach + starRadius * 3 + 300),
      orbitSpeed: r.range(0.01, 0.03),
      phase: r.range(0, Math.PI * 2),
      economy,
      archetype: stationArchetype(seed, economy),
    });
  }
  const sys: StarSystem = { ...stub, bodies, stations, starRadius, starBodies, asteroidBelts: [] };
  sys.asteroidBelts = makeBelts(sys, br, ringSlots, numPlanets);
  return sys;
}

function makeBelts(sys: StarSystem, br: Rng, ringSlots: Set<number>, numPlanets: number): AsteroidBelt[] {
  const belts: AsteroidBelt[] = [];
  const planets = sys.bodies.filter((b) => b.parent < 0);
  const rift = sys.anomaly !== 'none' || sys.economy === 'Rift Research';
  const ores = (cold: boolean): [number, number, number, number, number] => [
    br.range(3, 6),
    br.range(2, 4) * (sys.economy === 'Mining' ? 1.6 : 1),
    br.range(0.6, 1.6),
    cold ? br.range(2, 5) : br.range(0.2, 1),
    rift ? br.range(0.15, 0.4) : 0,
  ];
  // keep-out annuli of everything that orbits the star
  const annuli: [number, number][] = planets.map((p) => {
    const e = bodyReach(sys, p.index);
    return [p.orbitRadius - e, p.orbitRadius + e];
  });
  for (const s of sys.stations) if (s.orbitBody < 0) annuli.push([s.orbitRadius - 80, s.orbitRadius + 80]);
  annuli.push([0, starReach(sys) * 2 + 300]);
  const clear = (lo: number, hi: number) => annuli.every(([a, b]) => hi < a || lo > b);
  for (const slot of [...ringSlots].sort((a, b) => a - b)) {
    const p = planets[slot];
    const lo = p.orbitRadius + bodyReach(sys, p.index) + 200;
    const next = planets[slot + 1];
    let hi = next ? next.orbitRadius - bodyReach(sys, next.index) - 200 : lo + br.range(500, 1100);
    if (hi - lo < 300) continue;
    if (!next) hi = Math.min(hi, lo + 1100);
    const width = Math.min(hi - lo, br.range(450, 1000));
    const radius = lo + width / 2 + br.range(0, hi - lo - width);
    if (!clear(radius - width / 2, radius + width / 2)) continue;
    const seed = hash32('belt', sys.seed, belts.length);
    belts.push({
      index: belts.length,
      seed,
      name: Names.generic(seed) + ' Belt',
      kind: 'ring',
      around: -1,
      radius,
      width,
      thickness: br.range(140, 320),
      trojan: 0,
      density: br.range(0.45, 1),
      ores: ores(slot >= numPlanets / 2),
    });
  }
  // trojan clusters riding ahead of / behind a planet
  if (br.chance(sys.economy === 'Mining' || sys.economy === 'Frontier' ? 0.6 : 0.35)) {
    const p = br.pick(planets.filter((b) => b.kind === 'planet'));
    if (p) {
      const trojan = (br.chance(0.5) ? 1 : -1) * (Math.PI / 3);
      let rad = Math.min(br.range(450, 900), p.orbitRadius * 0.5);
      // must not reach into another planet's or station's keep-out annulus
      for (const [a, b] of annuli) {
        if (p.orbitRadius >= a && p.orbitRadius <= b) continue; // its own planet (60 degrees away)
        if (p.orbitRadius + rad > a && p.orbitRadius - rad < b) rad = Math.min(rad, p.orbitRadius < a ? a - p.orbitRadius - 50 : p.orbitRadius - b - 50);
      }
      rad = Math.min(rad, p.orbitRadius - bodyReach(sys, p.index) - 100);
      if (rad > 250) {
        const seed = hash32('belt', sys.seed, belts.length);
        belts.push({
          index: belts.length,
          seed,
          name: Names.generic(seed) + ' Cluster',
          kind: 'field',
          around: p.index,
          radius: rad,
          width: rad * 2,
          thickness: rad * 0.8,
          trojan,
          density: br.range(0.6, 1),
          ores: ores(p.params.liquid === 'ice'),
        });
      }
    }
  }
  return belts;
}

/** Centre of a belt at time t: the origin for rings, the planet's trojan point for fields. */
export function beltCenter(sys: StarSystem, belt: AsteroidBelt, t: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  if (belt.kind === 'ring') {
    out[0] = out[1] = out[2] = 0;
    return out;
  }
  const p = sys.bodies[belt.around];
  const a = p.phase + t * p.orbitSpeed + belt.trojan;
  out[0] = Math.cos(a) * p.orbitRadius;
  out[1] = 0;
  out[2] = Math.sin(a) * p.orbitRadius;
  return out;
}

/** Position of central star i at time t. */
export function starPosition(sys: StarSystem, i: number, t: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const s = sys.starBodies[i];
  const a = s.phase + t * s.orbitSpeed;
  out[0] = Math.cos(a) * s.orbitRadius;
  out[1] = 0;
  out[2] = Math.sin(a) * s.orbitRadius;
  return out;
}

/** "G", "G+K", "G+K+M" or "X". */
export function starLabel(sys: Pick<StarSystem, 'starBodies'>): string {
  return sys.starBodies.map((s) => s.star).join('+');
}

/** Position of a body at time t (space units, star at origin). */
export function bodyPosition(sys: StarSystem, index: number, t: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const b = sys.bodies[index];
  const a = b.phase + t * b.orbitSpeed;
  let px = 0,
    pz = 0;
  if (b.parent >= 0) {
    const p = bodyPosition(sys, b.parent, t);
    px = p[0];
    pz = p[2];
  }
  out[0] = px + Math.cos(a) * b.orbitRadius;
  out[1] = 0;
  out[2] = pz + Math.sin(a) * b.orbitRadius;
  return out;
}

/** The system with the player's capital ship appended as its last station (the ship's state object is shared, so moves show live). */
export function withCarrier(sys: StarSystem, c: { name: string; seed: number; pos: [number, number, number]; yaw: number } | null): StarSystem {
  if (!c) return sys;
  const info: StationInfo = { index: sys.stations.length, seed: c.seed, name: c.name, orbitBody: -1, orbitRadius: 0, orbitSpeed: 0, phase: 0, economy: sys.economy, archetype: 'carrier', carrier: c };
  return { ...sys, stations: [...sys.stations, info] };
}

export function stationPosition(sys: StarSystem, index: number, t: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const s = sys.stations[index];
  if (s.carrier) {
    out[0] = s.carrier.pos[0];
    out[1] = s.carrier.pos[1];
    out[2] = s.carrier.pos[2];
    return out;
  }
  const a = s.phase + t * s.orbitSpeed;
  let px = 0,
    pz = 0;
  if (s.orbitBody >= 0) {
    const p = bodyPosition(sys, s.orbitBody, t);
    px = p[0];
    pz = p[2];
  }
  out[0] = px + Math.cos(a) * s.orbitRadius;
  out[1] = 20;
  out[2] = pz + Math.sin(a) * s.orbitRadius;
  return out;
}

/** World key used for save diffs. */
export const worldKeys = {
  body: (galaxySeed: number, systemId: number, body: number) => `g${galaxySeed}:s${systemId}:b${body}`,
  station: (galaxySeed: number, systemId: number, station: number) => `g${galaxySeed}:s${systemId}:st${station}`,
  /** The player's capital ship travels between systems, so its interior edits are keyed by the ship, not by where it is parked. */
  carrier: (galaxySeed: number, carrierSeed: number) => `g${galaxySeed}:carrier${carrierSeed}`,
};
