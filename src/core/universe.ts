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
}

export interface StationInfo {
  index: number;
  seed: number;
  name: string;
  orbitBody: number; // body index it orbits, -1 = star
  orbitRadius: number;
  orbitSpeed: number;
  phase: number;
  economy: Economy;
}

export interface StarSystem extends SystemStub {
  bodies: Body[];
  stations: StationInfo[];
  starRadius: number;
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

let galaxyCache: { seed: number; systems: SystemStub[] } | null = null;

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
    });
  }
  galaxyCache = { seed: galaxySeed, systems };
  return systems;
}

export function distanceLy(a: SystemStub, b: SystemStub): number {
  return Math.hypot(a.pos[0] - b.pos[0], a.pos[1] - b.pos[1], a.pos[2] - b.pos[2]);
}

/** Full system detail: 2..8 landable bodies (planets + moons) and at least one station. */
export function systemDetail(galaxySeed: number, id: number): StarSystem {
  const stub = galaxy(galaxySeed)[id];
  const r = new Rng(hash32('system-detail', stub.seed));
  const total = r.int(2, 8);
  const numPlanets = Math.max(1, Math.min(total, Math.ceil(total * r.range(0.45, 0.8))));
  const bodies: Body[] = [];
  const starRadius = stub.star === 'X' ? 60 : { O: 140, B: 120, A: 100, F: 90, G: 80, K: 70, M: 55 }[stub.star as Exclude<StarClass, 'X'>];
  let orbit = starRadius * 4 + 600;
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
    stations.push({
      index: s,
      seed,
      name: s === 0 ? Names.station(stub.seed) : Names.station(seed),
      orbitBody,
      orbitRadius: orbitBody >= 0 ? bodies[orbitBody].radius * 3 + 120 : starRadius * 5 + 300,
      orbitSpeed: r.range(0.01, 0.03),
      phase: r.range(0, Math.PI * 2),
      economy: s === 0 ? stub.economy : r.pick(ECONOMIES),
    });
  }
  return { ...stub, bodies, stations, starRadius };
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

export function stationPosition(sys: StarSystem, index: number, t: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const s = sys.stations[index];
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
};
