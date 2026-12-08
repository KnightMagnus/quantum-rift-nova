import { describe, it, expect } from 'vitest';
(globalThis as unknown as { innerWidth: number; innerHeight: number }).innerWidth = 960;
(globalThis as unknown as { innerHeight: number }).innerHeight = 540;
import { B, isSolid } from '../src/core/blocks';
import { Player } from '../src/player/player';
import type { VoxelWorld } from '../src/world/world';
import type { Input } from '../src/core/input';
import type { GameState } from '../src/core/state';

// flat floor at y=0, a staircase climbing east (+x) from x=5
function fakeWorld(cells: Map<string, number>) {
  const getBlock = (x: number, y: number, z: number) => {
    x = Math.floor(x);
    y = Math.floor(y);
    z = Math.floor(z);
    if (y < 1) return B.STONE;
    return cells.get(`${x},${y},${z}`) ?? 0;
  };
  return { getBlock, solidAt: (x: number, y: number, z: number) => isSolid(getBlock(x, y, z)) } as unknown as VoxelWorld;
}

function walker(cells: Map<string, number>, keys: string[]) {
  const input = { down: (k: string) => keys.includes(k), pressed: () => false, locked: false, mouseDX: 0, mouseDY: 0 } as unknown as Input;
  const state = { suit: { jet: 1, energy: 1, shield: 1 } } as unknown as GameState;
  const p = new Player(fakeWorld(cells), input, state);
  return p as unknown as Player & { physics(dt: number): void };
}

describe('player collision', () => {
  it('walks up stairs one half step at a time', () => {
    const cells = new Map<string, number>();
    // STAIRS_E: low step on the west side, high step on the east side
    for (let z = -2; z <= 2; z++) {
      cells.set(`5,1,${z}`, B.STAIRS_E);
      cells.set(`6,1,${z}`, B.STONE);
      cells.set(`6,2,${z}`, B.STAIRS_E);
    }
    const p = walker(cells, ['KeyD']);
    p.pos.set(2.5, 1, 0.5);
    p.yaw = 0; // KeyD strafes +x at yaw 0
    p.onGround = true;
    let maxStep = 0;
    let lastY = p.pos.y;
    for (let i = 0; i < 240; i++) {
      p.physics(1 / 60);
      maxStep = Math.max(maxStep, p.pos.y - lastY);
      lastY = p.pos.y;
      if (p.pos.x > 7) break;
    }
    expect(p.pos.x).toBeGreaterThan(7);
    expect(p.pos.y).toBeGreaterThanOrEqual(2.99);
    expect(maxStep).toBeLessThanOrEqual(0.51);
  });

  it('stands on a slab at half height', () => {
    const cells = new Map<string, number>([['3,1,0', B.SLAB_DECK]]);
    const p = walker(cells, []);
    p.pos.set(3.5, 2, 0.5);
    for (let i = 0; i < 120; i++) p.physics(1 / 60);
    expect(p.pos.y).toBeCloseTo(1.5, 2);
  });
});
