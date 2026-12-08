import { describe, it, expect } from 'vitest';
import { galaxy, distanceLy } from '../src/core/universe';
import { plotRoute } from '../src/galaxy/route';

describe('galaxy route plotter', () => {
  const sys = galaxy(4242);
  it('every hop is within range and the route ends at the target', () => {
    const range = 12;
    // pick a target well beyond one jump
    // a target well beyond one jump that this range can reach (arms have gaps wider than 12 ly)
    let far = -1,
      route: number[] | null = null;
    for (let i = 1; i < sys.length && !route; i++) {
      if (distanceLy(sys[i], sys[0]) < range * 3) continue;
      route = plotRoute(sys, 0, i, range);
      far = i;
    }
    expect(route).not.toBeNull();
    route = route!;
    expect(route[route.length - 1]).toBe(far);
    expect(route.length).toBeGreaterThanOrEqual(3);
    let at = 0;
    for (const id of route) {
      expect(distanceLy(sys[at], sys[id])).toBeLessThanOrEqual(range);
      at = id;
    }
  });
  it('gaps wider than the range give no route, a bigger range bridges them', () => {
    const cut = sys.findIndex((_, i) => i > 0 && plotRoute(sys, 0, i, 12) === null);
    expect(cut).toBeGreaterThan(0);
    expect(plotRoute(sys, 0, cut, 40)).not.toBeNull();
  });
  it('a target in range is one jump, and no range means no route', () => {
    const near = sys.findIndex((s, i) => i > 0 && distanceLy(s, sys[0]) < 8);
    expect(plotRoute(sys, 0, near, 10)).toEqual([near]);
    expect(plotRoute(sys, 0, near, 0)).toBeNull();
    expect(plotRoute(sys, 3, 3, 10)).toEqual([]);
  });
});
