import * as THREE from 'three';
import { buildShipMesh, disposeShipMesh, setExhaust } from '../ship/shipMesh';
import { saleShip, type SaleShip } from '../ship/forSale';
import { hash32, hashFloat } from '../core/rng';
import type { Landmark } from '../world/terrain';

// Planet traffic: ships crossing the sky now and then, and a visitor that lands on the pad of the nearest
// trading outpost, sits there for sale for a minute or so, then lifts off. Cosmetic and unsaved, like the
// hangar life in stations.

type Phase = 'empty' | 'arrive' | 'land' | 'parked' | 'liftoff' | 'leave';

export interface PadVisitor {
  pad: THREE.Vector3;
  phase: Phase;
  t: number;
  dur: number;
  obj: THREE.Group | null;
  offer: SaleShip | null;
  from: THREE.Vector3;
  yaw: number;
  visit: number;
  outpost: number; // landmark seed
}

interface Flyover {
  obj: THREE.Group;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  dur: number;
}

const FLY_ALT = 118;
const wrap = (d: number, W: number) => (W ? d - Math.round(d / W) * W : d);
const _v = new THREE.Vector3();

export class PlanetTraffic {
  readonly group = new THREE.Group();
  private fly: Flyover[] = [];
  private nextFly: number;
  private n = 0;
  visitor: PadVisitor | null = null;

  constructor(
    private seed: number,
    private faction: number,
  ) {
    this.nextFly = 12 + hashFloat('fly0', seed) * 20;
  }

  /** px/pz: the player (or ship) position; outpost: nearest trading outpost within range, if any. */
  update(dt: number, px: number, pz: number, outpost: Landmark | null, W = 0) {
    // ---- flyovers ----
    this.nextFly -= dt;
    if (this.nextFly <= 0) {
      this.n++;
      this.nextFly = 35 + hashFloat('fly', this.seed, this.n) * 50;
      const a = hashFloat('fly-a', this.seed, this.n) * Math.PI * 2;
      const off = (hashFloat('fly-o', this.seed, this.n) - 0.5) * 160;
      const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(off);
      const from = new THREE.Vector3(px, FLY_ALT + off * 0.05, pz).addScaledVector(dir, -460).add(side);
      const to = from.clone().addScaledVector(dir, 920);
      const offer = saleShip(hash32('flyover', this.seed, this.n), this.faction);
      const obj = buildShipMesh(offer.bp, { curved: true });
      obj.rotation.y = Math.atan2(dir.x, dir.z);
      setExhaust(obj, 1, 0);
      this.group.add(obj);
      this.fly.push({ obj, from, to, t: 0, dur: 18 + hashFloat('fly-d', this.seed, this.n) * 8 });
    }
    for (let i = this.fly.length - 1; i >= 0; i--) {
      const f = this.fly[i];
      f.t += dt;
      const k = f.t / f.dur;
      if (k >= 1) {
        f.obj.removeFromParent();
        disposeShipMesh(f.obj);
        this.fly.splice(i, 1);
        continue;
      }
      f.obj.position.lerpVectors(f.from, f.to, k);
    }

    // ---- outpost visitor ----
    if (!outpost) {
      if (this.visitor) this.clearVisitor();
      return;
    }
    if (!this.visitor || this.visitor.outpost !== outpost.seed) {
      this.clearVisitor();
      this.visitor = {
        // pad centre, placed on the player's side of the wrap seam
        pad: new THREE.Vector3(px + wrap(outpost.x + 5.5 - px, W), outpost.y + 1, pz + wrap(outpost.z + 0.5 - pz, W)),
        phase: 'empty',
        t: 0,
        dur: 4 + hashFloat('pad0', outpost.seed) * 10,
        obj: null,
        offer: null,
        from: new THREE.Vector3(),
        yaw: 0,
        visit: 0,
        outpost: outpost.seed,
      };
    }
    this.stepVisitor(dt, this.visitor);
  }

  private stepVisitor(dt: number, v: PadVisitor) {
    v.t += dt;
    const k = Math.min(1, v.t / v.dur);
    const ease = k * k * (3 - 2 * k);
    const hover = v.pad.clone().add(_v.set(0, 22, 0));
    switch (v.phase) {
      case 'empty':
        if (k >= 1) {
          v.visit++;
          v.offer = saleShip(hash32('outpost-visit', v.outpost, v.visit), this.faction);
          v.obj = buildShipMesh(v.offer.bp, { curved: true });
          const a = hashFloat('pad-a', v.outpost, v.visit) * Math.PI * 2;
          v.from.set(v.pad.x + Math.cos(a) * 260, v.pad.y + 70, v.pad.z + Math.sin(a) * 260);
          v.yaw = Math.atan2(v.pad.x - v.from.x, v.pad.z - v.from.z);
          this.group.add(v.obj);
          this.next(v, 'arrive', 9);
        }
        break;
      case 'arrive':
        v.obj!.position.lerpVectors(v.from, hover, ease);
        v.obj!.rotation.set(0, v.yaw, 0);
        setExhaust(v.obj!, 1 - ease * 0.6, 0);
        if (k >= 1) this.next(v, 'land', 4.5);
        break;
      case 'land':
        v.obj!.position.lerpVectors(hover, v.pad, ease);
        setExhaust(v.obj!, 0.4 * (1 - k), 0);
        if (k >= 1) this.next(v, 'parked', 50 + hashFloat('park', v.outpost, v.visit) * 50);
        break;
      case 'parked':
        v.obj!.position.copy(v.pad);
        if (k >= 1) this.next(v, 'liftoff', 3.5);
        break;
      case 'liftoff':
        v.obj!.position.lerpVectors(v.pad, hover, ease);
        setExhaust(v.obj!, 0.6, 0);
        if (k >= 1) {
          const a = hashFloat('pad-out', v.outpost, v.visit) * Math.PI * 2;
          v.from.set(v.pad.x + Math.cos(a) * 320, v.pad.y + 110, v.pad.z + Math.sin(a) * 320);
          v.yaw = Math.atan2(v.from.x - v.pad.x, v.from.z - v.pad.z);
          v.obj!.rotation.set(0, v.yaw, 0);
          this.next(v, 'leave', 8);
        }
        break;
      case 'leave':
        v.obj!.position.lerpVectors(hover, v.from, k * k);
        setExhaust(v.obj!, 1, k > 0.3 ? 1 : 0);
        if (k >= 1) {
          this.removeShip(v);
          this.next(v, 'empty', 20 + hashFloat('gap', v.outpost, v.visit) * 40);
        }
        break;
    }
  }

  private next(v: PadVisitor, phase: Phase, dur: number) {
    v.phase = phase;
    v.t = 0;
    v.dur = dur;
  }

  private removeShip(v: PadVisitor) {
    if (v.obj) {
      v.obj.removeFromParent();
      disposeShipMesh(v.obj);
    }
    v.obj = null;
    v.offer = null;
  }

  private clearVisitor() {
    if (this.visitor) this.removeShip(this.visitor);
    this.visitor = null;
  }

  /** The ship parked on the outpost pad, if the player stands next to it. */
  parkedNear(p: THREE.Vector3): PadVisitor | null {
    const v = this.visitor;
    if (v && v.phase === 'parked' && v.offer && Math.hypot(p.x - v.pad.x, p.z - v.pad.z) < 8 && Math.abs(p.y - v.pad.y) < 4) return v;
    return null;
  }

  /** The player bought the parked ship: it stays on the pad as theirs, and the pad is free again. */
  sold(v: PadVisitor) {
    if (v !== this.visitor) return;
    this.removeShip(v);
    this.next(v, 'empty', 40);
  }

  dispose() {
    this.clearVisitor();
    for (const f of this.fly) {
      f.obj.removeFromParent();
      disposeShipMesh(f.obj);
    }
    this.fly = [];
    this.group.removeFromParent();
  }
}
