import { describe, it, expect } from 'vitest';
import { portalSite, PORTAL_CHANCE } from '../src/surface/portals';
import { systemDetail } from '../src/core/universe';
import { TerrainGen } from '../src/world/terrain';

describe('rift gates', () => {
  it('stand on dry land on some planets, deterministically', () => {
    let planets = 0,
      gates = 0;
    for (let id = 0; id < 40; id++) {
      for (const b of systemDetail(1234, id).bodies) {
        if (b.params.special === 'ringworld') continue;
        planets++;
        const s = portalSite(b.params);
        expect(portalSite(b.params)).toEqual(s);
        if (!s) continue;
        gates++;
        const c = new TerrainGen(b.params).column(s.x, s.z);
        expect(c.height).toBeGreaterThan(b.params.seaLevel + 2);
      }
      if (planets > 40) break;
    }
    expect(gates / planets).toBeGreaterThan(PORTAL_CHANCE * 0.4);
    expect(gates / planets).toBeLessThan(PORTAL_CHANCE * 1.6);
  });
});
