import { distanceLy, type SystemStub } from '../core/universe';

/**
 * Fewest-jumps route between two systems for a ship with the given warp range (ly).
 * Ties go to the shorter total distance. Returns the systems to jump to in order
 * (the start is left out), or null when the target can't be reached.
 */
export function plotRoute(systems: SystemStub[], from: number, to: number, range: number): number[] | null {
  if (from === to) return [];
  if (range <= 0) return null;
  const n = systems.length;
  const cost = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  cost[from] = 0;
  const HOP = 1e6; // one jump outweighs any distance
  for (;;) {
    let u = -1,
      best = Infinity;
    for (let i = 0; i < n; i++)
      if (!done[i] && cost[i] < best) {
        best = cost[i];
        u = i;
      }
    if (u < 0) return null;
    if (u === to) break;
    done[u] = 1;
    for (let v = 0; v < n; v++) {
      if (done[v]) continue;
      const d = distanceLy(systems[u], systems[v]);
      if (d > range) continue;
      const c = cost[u] + HOP + d;
      if (c < cost[v]) {
        cost[v] = c;
        prev[v] = u;
      }
    }
  }
  const path: number[] = [];
  for (let v = to; v !== from; v = prev[v]) path.push(v);
  return path.reverse();
}
