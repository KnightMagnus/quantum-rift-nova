import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { podLoot, CargoPods } from '../src/space/cargoPods';

describe('cargo pods', () => {
  it('loot is deterministic and respects free cargo', () => {
    expect(podLoot(7, 10)).toEqual(podLoot(7, 10));
    for (let s = 1; s < 200; s++) {
      const full = podLoot(s, 0);
      expect(full.goods.length).toBe(0);
      expect(full.credits).toBeGreaterThan(0);
      const roomy = podLoot(s, 10);
      expect(roomy.goods.reduce((a, [, n]) => a + n, 0)).toBeGreaterThan(0);
    }
  });

  it('spawns ahead of the ship and is scooped by flying into it', () => {
    const pods = new CargoPods();
    const ship = new THREE.Object3D();
    let got = pods.update(30, ship, 5, true); // first spawn timer is 25 s
    expect(got).toBeNull();
    expect(pods.list.length).toBe(1);
    const p = pods.list[0].obj.position;
    expect(p.z).toBeGreaterThan(500); // ship faces +z
    ship.position.copy(p);
    got = pods.update(0.1, ship, 5, true);
    expect(got).not.toBeNull();
    expect(pods.list.length).toBe(0);
  });
});
