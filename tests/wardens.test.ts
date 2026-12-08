import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { Wardens, mineHeat, wardenActivity, ALERT_TIME } from '../src/surface/wardens';
import { systemDetail } from '../src/core/universe';
import { B } from '../src/core/blocks';

describe('wardens', () => {
  it('some planets have none, some are aggressive', () => {
    const seen = new Set<number>();
    for (let id = 0; id < 30; id++) for (const b of systemDetail(5, id).bodies) seen.add(wardenActivity(b.params));
    expect(seen.has(0)).toBe(true);
    expect(seen.has(3)).toBe(true);
  });
  it('rare ore draws more heat, and enough heat raises an alert with drones', () => {
    expect(mineHeat(B.QUANTIUM, 2)).toBeGreaterThan(mineHeat(B.STONE, 2));
    expect(mineHeat(B.QUANTIUM, 0)).toBe(0);
    const w = new Wardens(2);
    const p = new THREE.Vector3(0, 50, 0);
    let tipped = false;
    for (let i = 0; i < 40 && !tipped; i++) tipped = w.addHeat(mineHeat(B.QUANTIUM, 2), p);
    expect(tipped).toBe(true);
    expect(w.alerted).toBe(true);
    expect(w.count).toBeGreaterThan(0);
    // it times out on its own
    let ended = false;
    for (let t = 0; t < ALERT_TIME + 2 && !ended; t += 0.5) ended = w.update(0.5, p, true, null, () => 48).ended;
    expect(ended).toBe(true);
    expect(w.count).toBe(0);
  });
  it('the mining beam shoots drones down', () => {
    const w = new Wardens(1);
    const p = new THREE.Vector3(0, 50, 0);
    w.raise(p);
    let killed = 0;
    for (let t = 0; t < 20 && w.count; t += 0.05) {
      const r = w.update(0.05, p, false, null, () => 48);
      // aim straight at the first drone
      const d = (w as unknown as { drones: { obj: THREE.Object3D }[] }).drones[0];
      if (!d) break;
      const o = new THREE.Vector3(0, 51.6, 0);
      const r2 = w.update(0.05, p, false, { o, d: d.obj.position.clone().sub(o).normalize() }, () => 48);
      killed += r.killed.length + r2.killed.length;
    }
    expect(killed).toBeGreaterThan(0);
  });
});
