import type { MarketSite } from './economy/market';
import * as THREE from 'three';
import type { GameCtx, Mode } from './core/game';
import type { ShipBlueprint, ShipStats } from './ship/types';
import type { VoxelWorld } from './world/world';
import type { PlanetParams } from './world/planet';
import type { StationInfo, StarSystem } from './core/universe';
import type { StationParams } from './station/stationGen';
import * as stationGenMod from './station/stationGen';

// Integration seam between the core and the parallel-built modules (ship/, fauna/, space/, galaxy/, economy/).
// Modules are pulled in with an eager glob so the core still builds and runs if one is missing,
// falling back to minimal stand-ins. Once every module exists these could become plain static imports.

const mods = import.meta.glob(['./space/spaceMode.ts', './galaxy/galaxyMode.ts', './ship/shipyard.ts', './economy/tradeUI.ts', './ship/blueprint.ts', './ship/shipMesh.ts', './fauna/fauna.ts'], { eager: true }) as Record<string, Record<string, unknown>>;

const get = <T>(file: string, name: string): T | undefined => mods[file]?.[name] as T | undefined;

type ModeCtor = new (ctx: GameCtx) => Mode;

export function makeMode(name: 'space' | 'galaxy' | 'shipyard', ctx: GameCtx): Mode | null {
  const table: Record<string, [string, string]> = {
    space: ['./space/spaceMode.ts', 'SpaceMode'],
    galaxy: ['./galaxy/galaxyMode.ts', 'GalaxyMode'],
    shipyard: ['./ship/shipyard.ts', 'ShipyardMode'],
  };
  const [f, n] = table[name];
  const C = get<ModeCtor>(f, n);
  if (!C) {
    console.warn(`[integration] ${n} missing; mode '${name}' unavailable`);
    return null;
  }
  return new C(ctx);
}

export function openTrade(ctx: GameCtx, station: number | MarketSite) {
  const fn = get<(ctx: GameCtx, station: number | MarketSite) => void>('./economy/tradeUI.ts', 'openTradePanel');
  if (fn) fn(ctx, station);
  else ctx.hud.openPanel('TRADE TERMINAL', '<p class="muted">Market offline.</p>');
}

// ---------- ship ----------
export function defaultShip(): ShipBlueprint {
  const fn = get<() => ShipBlueprint>('./ship/blueprint.ts', 'defaultShip');
  if (fn) return fn();
  const blocks: ShipBlueprint['blocks'] = [];
  for (let z = -2; z <= 2; z++) blocks.push({ x: 0, y: 0, z, part: z === 2 ? 'cockpit' : 'hull' });
  blocks.push({ x: -1, y: 0, z: 0, part: 'wing' }, { x: 1, y: 0, z: 0, part: 'wing' }, { x: 0, y: 0, z: -3, part: 'thruster', dir: 5 }, { x: 0, y: 1, z: -1, part: 'reactor' });
  return { name: 'Skiff', blocks };
}

export function shipStats(bp: ShipBlueprint): ShipStats {
  const fn = get<(bp: ShipBlueprint) => ShipStats>('./ship/blueprint.ts', 'shipStats');
  if (fn) return fn(bp);
  return {
    valid: true, problems: [], blockCount: bp.blocks.length, mass: bp.blocks.length * 2, thrust: 100, power: 10, powerUse: 5,
    accel: 18, topSpeed: 40, boostSpeed: 80, pulseSpeed: 800, pulseSpool: 2, turnRate: 1.6, cargo: 4, fuelCap: 100,
    warpRange: 20, shield: 50, hullHp: 100, firepower: 5, scanRange: 100, value: 1000, atmoTurnRate: 1.6, lift: 1, boostTime: 6, powerFactor: 1,
  };
}

const PART_COLORS: Record<string, number> = {
  hull: 0x9aa0ae, cockpit: 0x5ae8ff, thruster: 0xff8a3d, reactor: 0xffe066, fuel: 0xd04848, cargo: 0x8a6a3a, wing: 0x7a8090,
  pulse: 0x8d6aff, warp: 0xc04dff, shield: 0x4dffb8, laser: 0xff4f4f, scanner: 0x7dff8a, light: 0xffffff, glass: 0xaee8ff, armor: 0x5a5e68,
};

export function buildShipMesh(bp: ShipBlueprint, opts: { curved?: boolean } = {}): THREE.Group {
  const fn = get<(bp: ShipBlueprint, o?: { curved?: boolean }) => THREE.Group>('./ship/shipMesh.ts', 'buildShipMesh');
  if (fn) return fn(bp, opts);
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1);
  for (const b of bp.blocks) {
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: PART_COLORS[b.part] ?? 0x999999 }));
    m.position.set(b.x, b.y + 0.5, b.z);
    g.add(m);
  }
  return g;
}

// ---------- fauna ----------
export interface FaunaLike {
  update(dt: number, playerPos: THREE.Vector3, daylight: number): void;
  /** Try to scan along a ray. Returns a short description or null. */
  scan?(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): { key: string; name: string; kind: 'species' | 'flora' | 'mineral'; value: number; description: string } | null;
  /** Damage dealt to the player by creatures during the last update(). */
  attackDamage?(): number;
  /** Mining beam on a creature: scares it off. True when the ray is on one. */
  zap?(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, dt: number): boolean;
  /** Taming: what you'd feed, feeding, and riding a big companion. */
  feedTarget?(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): { name: string; food: number; tamed: boolean; rideable: boolean } | null;
  feed?(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): string | null;
  mountable?(p: THREE.Vector3, reach?: number): boolean;
  ride?(dirX: number, dirZ: number, sprint: boolean, out: THREE.Vector3): THREE.Vector3 | null;
  dismount?(): void;
  readonly companionName?: string | null;
  readonly companionPos?: THREE.Vector3 | null;
  dispose(): void;
  group?: THREE.Object3D;
}

export function makeFauna(opts: { world: VoxelWorld; planet: PlanetParams; planetName: string; scene: THREE.Scene; seed: number }): FaunaLike | null {
  const C = get<new (o: unknown) => FaunaLike>('./fauna/fauna.ts', 'FaunaManager');
  if (!C) return null;
  try {
    return new C(opts);
  } catch (e) {
    console.warn('[integration] FaunaManager failed', e);
    return null;
  }
}

// ---------- stations ----------
export interface StationLayoutLike {
  spawn: [number, number, number];
  pad: [number, number, number];
  padFacing?: number;
}

export function setExhaust(obj: THREE.Object3D, level: number, boost = 0) {
  get<(o: THREE.Object3D, l: number, b: number) => void>('./ship/shipMesh.ts', 'setExhaust')?.(obj, level, boost);
}

export function stationParamsFor(info: StationInfo, sys: StarSystem): StationParams {
  const fn = (stationGenMod as Record<string, unknown>).stationParams as ((i: StationInfo, s: StarSystem) => StationParams) | undefined;
  if (fn) return fn(info, sys);
  return { kind: 'station', seed: info.seed, sizeChunks: 4, palette: sys.bodies[0].params.palette, gravity: 22 };
}

export function stationLayoutFor(p: StationParams): StationLayoutLike {
  const fn = (stationGenMod as Record<string, unknown>).stationLayout as ((p: StationParams) => StationLayoutLike) | undefined;
  if (fn) return fn(p);
  return { spawn: [24, 11, 24], pad: [32, 11, 32] };
}
