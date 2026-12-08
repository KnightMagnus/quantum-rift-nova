import { describe, it, expect } from 'vitest';
import { makePlanet, cavernous, CAVERNOUS_CHANCE, CHUNK } from '../src/world/planet';
import { TerrainGen, idx } from '../src/world/terrain';
import { B } from '../src/core/blocks';

function find(want: boolean) {
  for (let s = 1; s < 400; s++) {
    const p = makePlanet(s * 7919, { size: 32 });
    if (cavernous(p) === want && p.liquid !== 'none') return p;
  }
  throw new Error('none');
}

/** Air cells below the surface (minus the top 3 blocks) and sinkhole columns over an 8x8 chunk area. */
function survey(p: ReturnType<typeof makePlanet>) {
  const t = new TerrainGen(p);
  let air = 0,
    open = 0,
    lights = 0;
  for (let cz = 0; cz < 8; cz++)
    for (let cx = 0; cx < 8; cx++) {
      const v = t.generate(cx, cz);
      for (let z = 0; z < CHUNK; z++)
        for (let x = 0; x < CHUNK; x++) {
          const h = t.column(cx * CHUNK + x, cz * CHUNK + z).height;
          if (h <= p.seaLevel + 3) continue;
          let run = 0,
            top = true;
          for (let y = h; y > 3; y--) {
            const b = v[idx(x, y, z)];
            if (b === B.AIR && y < h - 3) air++;
            if (y < h - 2 && (b === B.BULB || b === B.CRYSTAL)) lights++;
            // a sinkhole is open to the sky: the surface block itself is gone too
            if (top && (b === B.AIR || b === B.BULB)) run++;
            else top = false;
          }
          if (run > 12) open++;
        }
    }
  return { air, open, lights };
}

describe('cave networks', () => {
  it('about a third of planets are cavernous, never ringworlds', () => {
    let n = 0;
    for (let s = 1; s <= 300; s++) if (cavernous({ seed: s * 31, special: undefined })) n++;
    expect(n / 300).toBeGreaterThan(CAVERNOUS_CHANCE * 0.7);
    expect(n / 300).toBeLessThan(CAVERNOUS_CHANCE * 1.3);
    expect(cavernous({ seed: 5, special: 'ringworld' })).toBe(false);
  });
  it('cavernous worlds are far more hollow, lit, and have sinkholes from the surface', () => {
    const c = survey(find(true));
    const n = survey(find(false));
    expect(c.air).toBeGreaterThan(n.air * 2);
    expect(c.open).toBeGreaterThan(0);
    expect(c.lights).toBeGreaterThan(20);
  });
});
