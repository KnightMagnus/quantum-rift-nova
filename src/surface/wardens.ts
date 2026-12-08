import * as THREE from 'three';
import { B } from '../core/blocks';
import { hashFloat } from '../core/rng';
import type { PlanetParams } from '../world/planet';
import { applyCurvature } from '../world/voxelMaterial';

// Wardens: old automated keepers on some planets. Dig too greedily and they take notice; push on and they
// come for you. Shoot them down with the mining beam or get clear (board your ship, or run) until they lose
// interest. Heat and activity rules are pure; the drones themselves are simple meshes with steering.

export type WardenActivity = 0 | 1 | 2 | 3; // none, sparse, watchful, aggressive
export const ACTIVITY_LABEL = ['NONE', 'SPARSE', 'WATCHFUL', 'AGGRESSIVE'];

export function wardenActivity(p: PlanetParams): WardenActivity {
  if (p.special === 'ringworld' || p.special === 'glitch') return 0;
  const h = hashFloat('wardens', p.seed);
  return h < 0.35 ? 0 : h < 0.65 ? 1 : h < 0.9 ? 2 : 3;
}

/** Heat added for breaking one block. Rare ore draws more attention. */
export function mineHeat(block: number, activity: WardenActivity): number {
  if (!activity) return 0;
  const base = block === B.QUANTIUM ? 0.12 : block === B.LUMITE || block === B.FERROX ? 0.05 : 0.015;
  return base * (0.6 + activity * 0.4);
}

export const HEAT_DECAY = 0.04; // per second
export const ALERT_TIME = 45; // seconds an alert lasts if you don't escape or fight
export const LOSE_RANGE = 110;
export const DRONE_HP = 1;
export const BEAM_DPS = 0.75; // a drone dies after ~1.3 s on the beam
export const BOLT_DAMAGE = 0.07;

export function dronesFor(activity: WardenActivity, wave: number): number {
  return Math.min(6, activity + wave);
}

interface Drone {
  obj: THREE.Group;
  eye: THREE.Mesh;
  hp: number;
  vel: THREE.Vector3;
  cd: number;
  phase: number;
}

interface Bolt {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

export class Wardens {
  readonly group = new THREE.Group();
  heat = 0;
  alert = 0; // seconds left; 0 = calm
  wave = 0;
  private origin = new THREE.Vector3();
  private drones: Drone[] = [];
  private bolts: Bolt[] = [];
  private bodyMat = new THREE.MeshLambertMaterial({ color: 0x8a8f9a });
  private darkMat = new THREE.MeshLambertMaterial({ color: 0x3a3e48 });
  private eyeMat = new THREE.MeshBasicMaterial({ color: 0xff3a2a });
  private calmMat = new THREE.MeshBasicMaterial({ color: 0xffc040 });
  private boltMat = new THREE.MeshBasicMaterial({ color: 0xff5a3a });
  private box = new THREE.BoxGeometry(1, 1, 1);

  constructor(readonly activity: WardenActivity) {
    for (const m of [this.bodyMat, this.darkMat, this.eyeMat, this.calmMat, this.boltMat]) applyCurvature(m);
  }

  get alerted() {
    return this.alert > 0;
  }

  get count() {
    return this.drones.length;
  }

  private spawn(at: THREE.Vector3) {
    const g = new THREE.Group();
    const part = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
      const b = new THREE.Mesh(this.box, m);
      b.scale.set(w, h, d);
      b.position.set(x, y, z);
      g.add(b);
      return b;
    };
    part(1.2, 0.7, 1.2, this.bodyMat, 0, 0, 0);
    part(0.8, 0.3, 0.8, this.darkMat, 0, 0.5, 0);
    part(1.6, 0.15, 0.3, this.darkMat, 0, -0.1, 0);
    part(0.3, 0.15, 1.6, this.darkMat, 0, -0.1, 0);
    const eye = part(0.45, 0.3, 0.1, this.calmMat, 0, 0.05, -0.62);
    g.position.copy(at);
    this.group.add(g);
    this.drones.push({ obj: g, eye, hp: DRONE_HP, vel: new THREE.Vector3(), cd: 1 + Math.random(), phase: Math.random() * 6 });
  }

  /** Add mining heat. Returns true the moment this tips into an alert. */
  addHeat(h: number, player: THREE.Vector3): boolean {
    if (!this.activity || h <= 0) return false;
    this.heat += h;
    if (this.alerted) {
      this.alert = Math.max(this.alert, ALERT_TIME * 0.6);
      return false;
    }
    if (this.heat < 1) return false;
    this.heat = 0;
    this.raise(player);
    return true;
  }

  raise(player: THREE.Vector3) {
    this.alert = ALERT_TIME;
    this.origin.copy(player);
    const n = dronesFor(this.activity, this.wave) - this.drones.length;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.spawn(_v.set(player.x + Math.cos(a) * 35, player.y + 14 + Math.random() * 6, player.z + Math.sin(a) * 35));
    }
    for (const d of this.drones) d.eye.material = this.eyeMat;
  }

  /** Drop the alert: drones fly off and vanish. */
  standDown() {
    this.alert = 0;
    this.heat = 0;
    this.wave = 0;
    for (const d of this.drones) d.obj.removeFromParent();
    this.drones = [];
    for (const b of this.bolts) b.mesh.removeFromParent();
    this.bolts = [];
  }

  /**
   * Steer drones and bolts. aim: the player's beam (origin, dir) while mining, else null.
   * Returns damage dealt to the player this frame and drones destroyed (positions) for loot.
   */
  update(dt: number, player: THREE.Vector3, hidden: boolean, aim: { o: THREE.Vector3; d: THREE.Vector3 } | null, groundAt: (x: number, z: number) => number, solidAt?: (x: number, y: number, z: number) => boolean) {
    let hurt = 0;
    const killed: THREE.Vector3[] = [];
    if (!this.alerted) {
      this.heat = Math.max(0, this.heat - HEAT_DECAY * dt);
      return { hurt, killed, ended: false };
    }
    this.alert -= dt;
    // outrun them
    if (Math.hypot(player.x - this.origin.x, player.z - this.origin.z) > LOSE_RANGE) this.alert = 0;
    const target = _w.set(player.x, player.y + 1.2, player.z);
    for (let i = this.drones.length - 1; i >= 0; i--) {
      const d = this.drones[i];
      d.phase += dt;
      // hold a ring around the player, bobbing, at a safe height above the ground
      const ang = d.phase * 0.5 + i * 1.7;
      const want = _v.set(player.x + Math.cos(ang) * 9, 0, player.z + Math.sin(ang) * 9);
      const g = groundAt(want.x, want.z);
      want.y = Math.max(player.y + 4, (g > 0 ? g : player.y) + 3) + Math.sin(d.phase * 2) * 0.6;
      d.vel.addScaledVector(want.sub(d.obj.position), dt * 1.6).multiplyScalar(Math.exp(-1.8 * dt));
      d.obj.position.addScaledVector(d.vel, dt);
      d.obj.lookAt(target);
      d.obj.rotateY(Math.PI); // eye on -z faces the player
      // fire
      d.cd -= dt;
      const dist = d.obj.position.distanceTo(target);
      if (d.cd <= 0 && dist < 45 && !hidden) {
        d.cd = 1.6 + Math.random() * 0.8;
        const m = new THREE.Mesh(this.box, this.boltMat);
        m.scale.set(0.18, 0.18, 0.6);
        m.position.copy(d.obj.position);
        const vel = target.clone().sub(d.obj.position).normalize().multiplyScalar(26);
        m.lookAt(target);
        this.group.add(m);
        this.bolts.push({ mesh: m, vel, life: 3 });
      }
      // the mining beam burns drones it passes through
      if (aim) {
        const rel = d.obj.position.clone().sub(aim.o);
        const along = rel.dot(aim.d);
        if (along > 0 && along < 30 && rel.addScaledVector(aim.d, -along).length() < 1.1) {
          d.hp -= BEAM_DPS * dt;
          d.obj.position.x += (Math.random() - 0.5) * 0.08;
          if (d.hp <= 0) {
            killed.push(d.obj.position.clone());
            d.obj.removeFromParent();
            this.drones.splice(i, 1);
          }
        }
      }
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      // bolts stop at walls and hillsides: cover works
      if (solidAt?.(b.mesh.position.x, b.mesh.position.y, b.mesh.position.z)) b.life = 0;
      else if (b.mesh.position.distanceTo(target) < 0.9 && !hidden) {
        hurt += BOLT_DAMAGE;
        b.life = 0;
      }
      if (b.life <= 0) {
        b.mesh.removeFromParent();
        this.bolts.splice(i, 1);
      }
    }
    // a wiped-out patrol calls in a bigger one
    if (killed.length && !this.drones.length) {
      this.wave++;
      if (this.wave >= 3) {
        this.standDown();
        return { hurt, killed, ended: true, beaten: true };
      }
      this.raise(player);
    }
    if (this.alert <= 0) {
      this.standDown();
      return { hurt, killed, ended: true };
    }
    return { hurt, killed, ended: false };
  }

  dispose() {
    this.standDown();
    this.group.removeFromParent();
    this.box.dispose();
    for (const m of [this.bodyMat, this.darkMat, this.eyeMat, this.calmMat, this.boltMat]) m.dispose();
  }
}
