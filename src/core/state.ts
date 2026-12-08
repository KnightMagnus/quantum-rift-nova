import type { CorvetteState } from '../ship/corvette';
import type { Settlement } from '../surface/settlement';
import type { KnownPortal } from '../surface/portals';
import type { Expedition } from '../economy/expeditions';
import type { ShipBlueprint } from '../ship/types';

// Everything that gets saved. World edits are stored separately (save/edits.ts).

export type Location =
  | { mode: 'surface'; body: number; pos: [number, number, number]; shipPos: [number, number, number] | null; inShip: boolean }
  | { mode: 'station'; station: number; pos: [number, number, number] }
  | { mode: 'space'; pos: [number, number, number]; quat: [number, number, number, number] };

export interface Discovery {
  kind: 'system' | 'planet' | 'species' | 'anomaly' | 'landmark';
  name: string; // generated name
  customName?: string;
  at: number; // universe time
  value: number;
}

import type { Mission } from '../economy/missions';

export interface GameState {
  version: 1;
  galaxySeed: number;
  systemId: number;
  time: number; // universe seconds (orbits use this)
  credits: number;
  inventory: Record<number, number>; // block id -> count
  cargoUsed?: number;
  ship: ShipBlueprint;
  shipFuel: number; // 0..stats.fuelCap
  shipHull: number; // 0..1
  warpCells: number;
  /** Wreck sites you salvaged or claimed, by site id. */
  sites?: Record<string, 'salvaged' | 'claimed'>;
  /** woken rift gates, keyed system:body */
  portals?: Record<string, KnownPortal>;
  /** outposts you run, keyed by the outpost market key */
  settlements?: Record<string, Settlement>;
  suit: { energy: number; shield: number; jet: number; upgrades: number; /** mining tool marks (faster mining, wider scanner pulse) */ tool?: number };
  reputation: number[]; // per faction, -100..100
  discoveries: Record<string, Discovery>;
  visitedSystems: number[];
  market: Record<string, Record<string, number>>; // stationKey -> commodity -> stock delta (player trading moves prices)
  location: Location;
  stats: { mined: number; placed: number; jumps: number; scans: number; kills: number; pirates?: number; jobs?: number; tamed?: number; expeditions?: number; gates?: number; fish?: number; derelicts?: number; wardens?: number; crystals?: number };
  /** Accepted cantina jobs (economy/missions.ts). */
  missions?: Mission[];
  /** One-off milestones (boarded, orbit, docked...) for the first-steps guide. */
  flags?: Record<string, boolean>;
  /** Items dropped at your last death on foot, waiting at that spot. */
  grave?: { world: string; x: number; y: number; z: number; items: Record<number, number> };
  /** Owns a planet rover (deployed with Y). */
  rover?: boolean;
  /** Owned corvette (a ship you can walk around in). It is the active ship while st.ship is its blueprint. */
  corvette?: CorvetteState;
  /** Owned capital ship: name, the system it is parked in and where. It follows you on every warp. */
  carrier?: { name: string; seed: number; system: number; pos: [number, number, number]; yaw: number; crew?: number; expedition?: Expedition };
  /** Final system of a plotted multi-jump route, if one is active. */
  routeTo?: number;
  /** Personal waypoint, dropped with K on a planet. */
  waypoint?: { world: string; x: number; y: number; z: number };
  /** Plant pots the player placed: world|x,y,z -> universe time the crop was sown or last harvested. */
  crops?: Record<string, number>;
  /** Ruin caches already opened, by id. */
  caches?: string[];
  /** Milestone tiers already rewarded, by milestone id. */
  milestones?: Record<string, number>;
  /** First-steps guide ids already rewarded. */
  guidePaid?: string[];
  /** Build-menu picks, most recent first (front of the hotbar). */
  hotbarPins?: number[];
  /** Player names for bases, keyed by BaseInfo.id (worldKey|x,y,z). The bases themselves live in the edit store. */
  baseNames?: Record<string, string>;
}

export const ITEM = {
  WARP_CELL: 200,
  FUEL_CELL: 201,
  SHIELD_CELL: 202,
} as const;

/** Burn a carried fuel cell when the tank runs low. Each cell refills 40% of the tank. Returns true if one was used. */
export function autoFuelCell(st: GameState, fuelCap: number): boolean {
  if (st.shipFuel > fuelCap * 0.15 || (st.inventory[ITEM.FUEL_CELL] ?? 0) <= 0) return false;
  st.inventory[ITEM.FUEL_CELL]--;
  if (!st.inventory[ITEM.FUEL_CELL]) delete st.inventory[ITEM.FUEL_CELL];
  st.shipFuel = Math.min(fuelCap, st.shipFuel + fuelCap * 0.4);
  return true;
}
