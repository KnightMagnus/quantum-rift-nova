import type { PlanetParams } from './planet';
import { TerrainGen } from './terrain';
import { StationGen, type StationParams } from '../station/stationGen';

// A VoxelSource produces raw chunk columns (CHUNK x HEIGHT x CHUNK) for a world.
export type WorldParams = PlanetParams | StationParams;

export interface VoxelSource {
  generate(cx: number, cz: number): Uint8Array;
}

export function makeSource(p: WorldParams): VoxelSource {
  if (p.kind === 'planet') return new TerrainGen(p);
  return new StationGen(p);
}

/** Does this world wrap (planet) or is it bounded (station)? */
export function worldWraps(p: WorldParams): boolean {
  return p.kind === 'planet';
}
