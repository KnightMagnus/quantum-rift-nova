import * as THREE from 'three';
import { Rng } from '../core/rng';
import { TG } from '../economy/goods';

// Drifting cargo pods: lost freight that turns up near the player's flight path every few minutes.
// Fly through one to scoop it. Contents roll from the pod's own seed so tests can check them.

export interface PodLoot {
  goods: [number, number][]; // [good id, count] for ship cargo
  credits: number;
  cells: number; // fuel cells (they ride in the item racks, not cargo)
}

const POD_GOODS = [TG.SALVAGE, TG.ALLOY, TG.ION_CELLS, TG.COOLANT, TG.HYDRO_SEEDS, TG.MED_GEL, TG.SPORE_WINE, TG.DATA_CORES, TG.NANO_WEAVE];

/** What a pod holds. Cargo goods only go in while there is free space; the rest pays out as credits. */
export function podLoot(seed: number, freeCargo: number): PodLoot {
  const r = new Rng(seed);
  const loot: PodLoot = { goods: [], credits: 0, cells: 0 };
  // common goods are likelier: weight falls with the list index
  const pick = POD_GOODS[Math.floor(Math.pow(r.next(), 1.8) * POD_GOODS.length)];
  const count = r.int(1, 4);
  const fit = Math.max(0, Math.min(count, freeCargo));
  if (fit > 0) loot.goods.push([pick, fit]);
  loot.credits = (count - fit) * 40 + r.int(0, 3) * 25;
  if (r.next() < 0.35) loot.cells = 1;
  return loot;
}

interface Pod {
  seed: number;
  obj: THREE.Group;
  light: THREE.Mesh;
  spin: THREE.Vector3;
  age: number;
}

const MAX_PODS = 3;
const LIFETIME = 600; // seconds before an unclaimed pod is lost
const SCOOP = 22;

export class CargoPods {
  readonly root = new THREE.Group();
  private pods: Pod[] = [];
  private timer = 25;
  private rng = new Rng((Math.random() * 2 ** 31) | 0);
  private geo: { box: THREE.BoxGeometry; band: THREE.BoxGeometry; lamp: THREE.BoxGeometry };
  private mats: { hull: THREE.MeshStandardMaterial; band: THREE.MeshStandardMaterial; lamp: THREE.MeshBasicMaterial };

  constructor() {
    this.geo = { box: new THREE.BoxGeometry(4, 4, 6), band: new THREE.BoxGeometry(4.3, 4.3, 1), lamp: new THREE.BoxGeometry(1, 1, 1) };
    this.mats = {
      hull: new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.7, metalness: 0.4, flatShading: true }),
      band: new THREE.MeshStandardMaterial({ color: 0xffa020, emissive: 0x6a3800, roughness: 0.5 }),
      lamp: new THREE.MeshBasicMaterial({ color: 0xffd27a }),
    };
  }

  get list(): readonly { obj: THREE.Group }[] {
    return this.pods;
  }

  clear() {
    for (const p of this.pods) p.obj.removeFromParent();
    this.pods = [];
    this.timer = 25;
  }

  private spawn(ship: THREE.Object3D) {
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(ship.quaternion);
    const side = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
    const pos = ship.position
      .clone()
      .addScaledVector(fwd, this.rng.range(700, 1800))
      .addScaledVector(side, this.rng.range(-600, 600))
      .add(new THREE.Vector3(0, this.rng.range(-200, 200), 0));
    const obj = new THREE.Group();
    obj.add(new THREE.Mesh(this.geo.box, this.mats.hull));
    for (const z of [-1.8, 1.8]) {
      const b = new THREE.Mesh(this.geo.band, this.mats.band);
      b.position.z = z;
      obj.add(b);
    }
    const light = new THREE.Mesh(this.geo.lamp, this.mats.lamp);
    light.position.y = 2.6;
    obj.add(light);
    obj.position.copy(pos);
    obj.rotation.set(this.rng.next() * 6, this.rng.next() * 6, 0);
    this.root.add(obj);
    this.pods.push({ seed: (this.rng.next() * 2 ** 31) | 0, obj, light, spin: new THREE.Vector3(this.rng.range(-0.3, 0.3), this.rng.range(-0.3, 0.3), 0), age: 0 });
  }

  /** Advance pods; returns the seed of a pod scooped this frame, if any. `canSpawn` is false in combat or at stations. */
  update(dt: number, ship: THREE.Object3D, shipRadius: number, canSpawn: boolean): number | null {
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = this.rng.range(90, 200);
      if (canSpawn && this.pods.length < MAX_PODS) this.spawn(ship);
    }
    let got: number | null = null;
    for (let i = this.pods.length - 1; i >= 0; i--) {
      const p = this.pods[i];
      p.age += dt;
      p.obj.rotation.x += p.spin.x * dt;
      p.obj.rotation.y += p.spin.y * dt;
      p.light.visible = Math.floor(p.age * 2) % 2 === 0;
      const d = p.obj.position.distanceTo(ship.position);
      if (d < SCOOP + shipRadius && got === null) {
        got = p.seed;
        p.obj.removeFromParent();
        this.pods.splice(i, 1);
      } else if (p.age > LIFETIME || d > 9000) {
        p.obj.removeFromParent();
        this.pods.splice(i, 1);
      }
    }
    return got;
  }
}
