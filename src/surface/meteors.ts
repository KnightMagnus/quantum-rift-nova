import * as THREE from 'three';
import { B, BLOCKS } from '../core/blocks';
import { applyCurvature } from '../world/voxelMaterial';
import type { VoxelWorld } from '../world/world';

// Night-time meteor falls. Now and then a burning rock streaks down within walking distance and
// blasts a small crater lined with rare ore. The crater stays on the compass until you reach it.

export interface Crater {
  x: number;
  y: number;
  z: number;
  age: number;
}

/** Ore that lines a fresh crater: mostly lumite and ferrox, sometimes quantium or rift crystal. */
export function craterOre(r: number): number {
  if (r < 0.12) return B.QUANTIUM;
  if (r < 0.3) return B.RIFT;
  if (r < 0.65) return B.LUMITE;
  return B.FERROX;
}

const SPEED = 140;
const RADIUS = 3;

export class Meteors {
  readonly root = new THREE.Group();
  craters: Crater[] = [];
  private timer = 30;
  private rock: THREE.Mesh;
  private trail: THREE.Mesh[] = [];
  private vel = new THREE.Vector3();
  private target = new THREE.Vector3();
  private falling = false;
  private tick = 0;

  constructor() {
    const hot = new THREE.MeshBasicMaterial({ color: 0xffd080, fog: false });
    applyCurvature(hot);
    this.rock = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.6, 1.6), hot);
    this.rock.visible = false;
    this.root.add(this.rock);
    const tg = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 14; i++) {
      const m = new THREE.MeshBasicMaterial({ color: i < 4 ? 0xffa040 : 0xff5a20, transparent: true, opacity: 0.8 * (1 - i / 14), depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
      applyCurvature(m);
      const t = new THREE.Mesh(tg, m);
      t.scale.setScalar(1.3 - i * 0.07);
      t.visible = false;
      this.trail.push(t);
      this.root.add(t);
    }
  }

  get active() {
    return this.falling;
  }

  /** Start a fall towards the ground near `origin`. Returns false if no loaded dry ground was found. */
  launch(world: VoxelWorld, origin: THREE.Vector3, rnd = Math.random): boolean {
    for (let tries = 0; tries < 8; tries++) {
      const a = rnd() * Math.PI * 2,
        d = 60 + rnd() * 100;
      const x = Math.floor(origin.x + Math.sin(a) * d),
        z = Math.floor(origin.z - Math.cos(a) * d);
      const y = world.surfaceY(x, z);
      if (y <= 4 || BLOCKS[world.getBlock(x, y, z)]?.liquid) continue;
      this.target.set(x + 0.5, y + 0.5, z + 0.5);
      const from = rnd() * Math.PI * 2;
      const start = this.target.clone().add(new THREE.Vector3(Math.sin(from) * 260, 240, -Math.cos(from) * 260));
      this.rock.position.copy(start);
      this.vel.subVectors(this.target, start).setLength(SPEED);
      this.trail.forEach((t) => t.position.copy(start));
      this.rock.visible = true;
      this.trail.forEach((t) => (t.visible = true));
      this.falling = true;
      return true;
    }
    return false;
  }

  /** Blast the crater and line it with ore. Exposed for tests. */
  static blast(world: VoxelWorld, cx: number, cy: number, cz: number, rnd = Math.random): number {
    let ore = 0;
    for (let dx = -RADIUS; dx <= RADIUS; dx++)
      for (let dz = -RADIUS; dz <= RADIUS; dz++)
        for (let dy = -RADIUS; dy <= RADIUS + 2; dy++) {
          const y = cy + dy;
          if (y < 2) continue;
          const r2 = dx * dx + dz * dz + Math.max(0, dy) * Math.max(0, dy) * 0.3 + Math.min(0, dy) * Math.min(0, dy) * 1.6;
          const b = world.getBlock(cx + dx, y, cz + dz);
          if (b <= 0) continue;
          if (r2 <= RADIUS * RADIUS) world.setBlock(cx + dx, y, cz + dz, B.AIR);
          else if (r2 <= (RADIUS + 1.2) ** 2 && BLOCKS[b]?.solid) {
            // the scorched shell: basalt, studded with ore on the floor
            const floor = dy < 0;
            if (floor && rnd() < 0.45) {
              world.setBlock(cx + dx, y, cz + dz, craterOre(rnd()));
              ore++;
            } else world.setBlock(cx + dx, y, cz + dz, B.BASALT);
          }
        }
    return ore;
  }

  /**
   * Advance the falling rock and the spawn timer. `night` gates new falls.
   * Returns the crater when a rock lands this frame.
   */
  update(dt: number, world: VoxelWorld, origin: THREE.Vector3, night: boolean): Crater | null {
    for (const c of this.craters) c.age += dt;
    this.craters = this.craters.filter((c) => c.age < 900 && Math.hypot(c.x - origin.x, c.z - origin.z) > 5);
    if (!this.falling) {
      if (!night) return null;
      this.timer -= dt;
      if (this.timer <= 0) {
        this.timer = 90 + Math.random() * 150;
        this.launch(world, origin);
      }
      return null;
    }
    this.tick += dt;
    if (this.tick > 0.03) {
      this.tick = 0;
      for (let i = this.trail.length - 1; i > 0; i--) this.trail[i].position.copy(this.trail[i - 1].position);
      this.trail[0].position.copy(this.rock.position);
    }
    const step = SPEED * dt;
    if (this.rock.position.distanceTo(this.target) <= step) {
      this.falling = false;
      this.rock.visible = false;
      this.trail.forEach((t) => (t.visible = false));
      const c = { x: Math.floor(this.target.x), y: Math.floor(this.target.y), z: Math.floor(this.target.z), age: 0 };
      Meteors.blast(world, c.x, c.y, c.z);
      this.craters.push(c);
      return c;
    }
    this.rock.position.addScaledVector(this.vel, dt);
    this.rock.rotation.x += dt * 5;
    this.rock.rotation.y += dt * 3;
    return null;
  }

  dispose() {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }
}
