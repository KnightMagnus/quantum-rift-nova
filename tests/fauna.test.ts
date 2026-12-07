import { describe, it, expect } from 'vitest';
import { makePlanet } from '../src/world/planet';
import { speciesForPlanet, partBounds } from '../src/fauna/species';
import { meshPart } from '../src/fauna/creatureMesh';

const seeds = Array.from({ length: 40 }, (_, i) => 1000 + i * 7919);

describe('fauna species', () => {
  it('is deterministic per planet seed', () => {
    for (const s of seeds.slice(0, 10)) {
      const a = JSON.stringify(speciesForPlanet(makePlanet(s)));
      const b = JSON.stringify(speciesForPlanet(makePlanet(s)));
      expect(a).toBe(b);
    }
  });

  it('gives 3 to 7 species, with stable non-empty names', () => {
    for (const s of seeds) {
      const list = speciesForPlanet(makePlanet(s));
      expect(list.length).toBeGreaterThanOrEqual(3);
      expect(list.length).toBeLessThanOrEqual(7);
      const again = speciesForPlanet(makePlanet(s));
      list.forEach((sp, i) => {
        expect(sp.name.length).toBeGreaterThan(0);
        expect(sp.name).toBe(again[i].name);
        expect(sp.description.length).toBeGreaterThan(5);
      });
      expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
    }
  });

  it('has parts, valid colours and sane stats', () => {
    for (const s of [...seeds, 77].flatMap((x) => [makePlanet(x), makePlanet(x, { special: 'glitch' })])) {
      for (const sp of speciesForPlanet(s)) {
        expect(sp.parts.length).toBeGreaterThanOrEqual(1);
        expect(sp.parts.some((p) => p.kind === 'body')).toBe(true);
        expect([0, 2, 4, 6]).toContain(sp.parts.filter((p) => p.kind === 'leg' && p.pivot[1] <= sp.parts[0].pivot[1] && (p.boxes[0].y < 0)).length);
        for (const p of sp.parts) {
          expect(p.boxes.length).toBeGreaterThan(0);
          if (p.parent !== undefined) expect(p.parent).toBeLessThan(sp.parts.indexOf(p));
          for (const b of p.boxes) {
            expect(b.w > 0 && b.h > 0 && b.d > 0).toBe(true);
            expect(b.c).toBeGreaterThanOrEqual(0);
            expect(b.c).toBeLessThan(sp.colors.length);
          }
        }
        for (const c of sp.colors) {
          expect(c).toHaveLength(3);
          for (const v of c) {
            expect(Number.isInteger(v)).toBe(true);
            expect(v).toBeGreaterThanOrEqual(0);
            expect(v).toBeLessThanOrEqual(255);
          }
        }
        expect(sp.value).toBeGreaterThan(0);
        expect(sp.speed).toBeGreaterThan(0);
        expect(sp.height).toBeGreaterThan(0.2);
        expect(sp.height).toBeLessThan(12);
        expect(sp.herd[0]).toBeLessThanOrEqual(sp.herd[1]);
        expect(sp.biome).toBeLessThan(s.biomes.length);
        if (sp.flyer) expect(sp.parts.filter((p) => p.kind === 'wing').length).toBe(2);
        if (s.special === 'glitch') expect(sp.glitch).toBe(true);
        const bb = partBounds(sp.parts);
        expect(bb.max[1]).toBeGreaterThan(bb.min[1]);
      }
    }
  });

  it('differs between seeds', () => {
    const sigs = new Set(seeds.map((s) => JSON.stringify(speciesForPlanet(makePlanet(s)).map((x) => [x.name, x.plan, x.colors[0]]))));
    expect(sigs.size).toBe(seeds.length);
    const plans = new Set(seeds.flatMap((s) => speciesForPlanet(makePlanet(s)).map((x) => x.plan)));
    expect(plans.size).toBeGreaterThanOrEqual(6);
  });

  it('meshes every part into exposed faces', () => {
    for (const sp of speciesForPlanet(makePlanet(4242))) {
      for (const p of sp.parts) {
        const m = meshPart(p, sp);
        expect(m.voxels).toBeGreaterThan(0);
        const tris = (m.lit.positions.length + m.glow.positions.length) / 9;
        expect(tris).toBeGreaterThan(0);
        expect(tris).toBeLessThanOrEqual(m.voxels * 12);
        expect(m.lit.colors.length).toBe(m.lit.positions.length);
      }
    }
  });
});
