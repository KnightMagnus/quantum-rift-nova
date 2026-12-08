import { describe, it, expect } from 'vitest';
import { makePlanet } from '../src/world/planet';
import { TerrainGen } from '../src/world/terrain';
import { wreckSites, salvageFor } from '../src/surface/wrecks';

describe('crashed ship sites', () => {
  const seeds = [11, 202, 3030, 40404];
  it('places the same sites for the same planet', () => {
    for (const s of seeds) expect(JSON.stringify(wreckSites(makePlanet(s)))).toBe(JSON.stringify(wreckSites(makePlanet(s))));
  });
  it('puts sites on dry land with unique ids', () => {
    for (const s of seeds) {
      const p = makePlanet(s);
      const sites = wreckSites(p);
      const gen = new TerrainGen(p);
      expect(new Set(sites.map((w) => w.id)).size).toBe(sites.length);
      for (const w of sites) {
        expect(w.y).toBeGreaterThan(p.seaLevel + 1);
        expect(gen.column(w.x, w.z).height).toBe(w.y);
      }
    }
  });
  it('salvage stays in range and is stable', () => {
    for (const s of seeds)
      for (const w of wreckSites(makePlanet(s))) {
        const a = salvageFor(w);
        expect(a).toEqual(salvageFor(w));
        expect(a.credits).toBeGreaterThanOrEqual(150);
        expect(a.credits).toBeLessThanOrEqual(600);
        expect(a.fuelCells).toBeGreaterThanOrEqual(0);
        expect(a.fuelCells).toBeLessThanOrEqual(3);
        expect([0, 1]).toContain(a.warpCells);
      }
  });
});
