import * as THREE from 'three';
import type { WeatherKind } from '../weather/weather';
import { applyCurvature } from '../world/voxelMaterial';

// Storm crystals: during severe weather, glowing crystal clusters push up out of the ground near you.
// Walk up and press E to break one loose. They dissolve a little after the storm passes, so you have
// to go out in it.

export const SEVERE: WeatherKind[] = ['storm', 'blizzard', 'acid', 'ash', 'dust'];
export const MAX_CRYSTALS = 5;
export const SPAWN_EVERY = 9; // seconds between growths at full storm
export const PICK_RANGE = 2.6;
export const LINGER = 40; // seconds a crystal lasts once the storm is gone

export const isSevere = (kind: WeatherKind, intensity: number) => SEVERE.includes(kind) && intensity > 0.6;

interface Crystal {
  obj: THREE.Group;
  x: number;
  z: number;
  y: number;
  life: number;
  grow: number;
}

export class StormCrystals {
  readonly group = new THREE.Group();
  readonly list: Crystal[] = [];
  private timer = 3;
  private mat: THREE.MeshBasicMaterial;
  private geo = new THREE.BoxGeometry(1, 1, 1);

  constructor(color: [number, number, number]) {
    // a vivid version of the planet's ore colour
    const c = new THREE.Color(color[0] / 255, color[1] / 255, color[2] / 255);
    const hsl = { h: 0, s: 0, l: 0 };
    c.getHSL(hsl);
    c.setHSL(hsl.h, 0.85, 0.55);
    this.mat = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9 });
    applyCurvature(this.mat);
  }

  update(dt: number, time: number, severe: boolean, px: number, pz: number, groundAt: (x: number, z: number) => number, rand: () => number) {
    if (severe) {
      this.timer -= dt;
      if (this.timer <= 0 && this.list.length < MAX_CRYSTALS) {
        this.timer = SPAWN_EVERY * (0.6 + rand() * 0.8);
        const a = rand() * Math.PI * 2,
          r = 12 + rand() * 22;
        const x = Math.floor(px + Math.cos(a) * r) + 0.5,
          z = Math.floor(pz + Math.sin(a) * r) + 0.5;
        const y = groundAt(x, z);
        if (y > 0) this.add(x, y + 1, z, rand);
      }
    }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const c = this.list[i];
      if (!severe) c.life -= dt;
      c.grow = Math.min(1, c.grow + dt * 0.6);
      const s = c.grow * (c.life < 5 ? Math.max(0, c.life / 5) : 1);
      c.obj.scale.setScalar(Math.max(0.01, s));
      c.obj.rotation.y = time * 0.3 + i;
      if (c.life <= 0 || Math.hypot(c.x - px, c.z - pz) > 120) this.remove(i);
    }
    this.mat.opacity = 0.75 + 0.2 * Math.sin(time * 4);
  }

  private add(x: number, y: number, z: number, rand: () => number) {
    const g = new THREE.Group();
    const n = 3 + Math.floor(rand() * 3);
    for (let k = 0; k < n; k++) {
      const m = new THREE.Mesh(this.geo, this.mat);
      const h = 0.8 + rand() * 1.6;
      m.scale.set(0.35, h, 0.35);
      m.position.set((rand() - 0.5) * 0.8, h / 2, (rand() - 0.5) * 0.8);
      m.rotation.set((rand() - 0.5) * 0.6, 0, (rand() - 0.5) * 0.6);
      g.add(m);
    }
    g.position.set(x, y, z);
    this.group.add(g);
    this.list.push({ obj: g, x, z, y, life: LINGER, grow: 0 });
  }

  /** Index of a crystal within reach of the player, or -1. */
  near(px: number, py: number, pz: number): number {
    return this.list.findIndex((c) => Math.hypot(c.x - px, c.z - pz) < PICK_RANGE && Math.abs(c.y - py) < 3 && c.grow > 0.5);
  }

  remove(i: number) {
    this.list[i].obj.removeFromParent();
    this.list.splice(i, 1);
  }

  dispose() {
    while (this.list.length) this.remove(0);
    this.group.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
