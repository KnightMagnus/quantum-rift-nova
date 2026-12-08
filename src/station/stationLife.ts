import * as THREE from 'three';
import type { StationLayout, Kiosk } from './stationGen';
import { buildHumanoid, crowdLook, type Humanoid } from '../actors/humanoid';
import { buildShipMesh, disposeShipMesh, setExhaust } from '../ship/shipMesh';
import { saleShip, type SaleShip } from '../ship/forSale';
import { hash32 } from '../core/rng';

// Hangar life: vendors behind the kiosk counters, a crowd strolling the concourse, and visiting ships that
// fly in through the open hangar mouth, park on a pad (for sale while they sit), then leave again.
// Purely cosmetic state, rebuilt on every visit; nothing here is saved.

type ShipPhase = 'empty' | 'arrive' | 'land' | 'parked' | 'liftoff' | 'leave';

interface Visitor {
  pad: THREE.Vector3;
  phase: ShipPhase;
  t: number;
  dur: number;
  obj: THREE.Group | null;
  offer: SaleShip | null;
  visit: number;
  from: THREE.Vector3;
}

interface Walker {
  fig: Humanoid;
  pos: THREE.Vector3;
  target: THREE.Vector3;
  wait: number;
  speed: number;
}

const _v = new THREE.Vector3();
const PARK_YAW = -Math.PI / 2; // nose toward -x, out of the hangar mouth
const IN_YAW = Math.PI / 2;

export class StationLife {
  readonly group = new THREE.Group();
  private vendors: { fig: Humanoid; kiosk: Kiosk }[] = [];
  private walkers: Walker[] = [];
  readonly visitors: Visitor[] = [];
  private seed: number;
  private time = 0;

  constructor(
    readonly layout: StationLayout,
    seed: number,
    private faction: number,
    /** Called when a visitor ship parks or leaves (refresh prompts / shop lists). */
    readonly onChange?: () => void,
  ) {
    this.seed = seed;
    for (const k of layout.kiosks) {
      const fig = buildHumanoid(crowdLook(hash32('vendor', seed, k.kind)));
      fig.root.position.set(k.vendor[0], k.vendor[1], k.vendor[2]);
      fig.root.rotation.y = Math.PI / 2; // figures face -z; turn them to face -x, over the counter
      this.group.add(fig.root);
      this.vendors.push({ fig, kiosk: k });
    }
    const ways = layout.walkways;
    const n = Math.min(14, Math.max(4, Math.floor(ways.length * 0.8)));
    for (let i = 0; i < n && ways.length; i++) {
      const fig = buildHumanoid(crowdLook(hash32('walker', seed, i)));
      const w = ways[hash32('w0', seed, i) % ways.length];
      const pos = new THREE.Vector3(w[0], w[1], w[2]);
      fig.root.position.copy(pos);
      this.group.add(fig.root);
      this.walkers.push({ fig, pos, target: pos.clone(), wait: (i % 5) * 0.8, speed: 1.6 + (hash32('ws', seed, i) % 100) / 100 });
    }
    layout.visitorPads.forEach((p, i) => {
      const v: Visitor = { pad: new THREE.Vector3(p[0], p[1], p[2]), phase: 'empty', t: 0, dur: 2 + i * 7, obj: null, offer: null, visit: i * 31, from: new THREE.Vector3() };
      // about half the pads start occupied so the hangar is busy on arrival
      if (hash32('busy', seed, i) % 100 < 55) this.park(v, 40 + (hash32('stay', seed, i) % 60));
      this.visitors.push(v);
    });
  }

  private spawnShip(v: Visitor) {
    v.visit++;
    v.offer = saleShip(hash32('visit', this.seed, v.pad.z, v.visit), this.faction);
    v.obj = buildShipMesh(v.offer.bp);
    this.group.add(v.obj);
  }

  private park(v: Visitor, stay: number) {
    if (!v.obj) this.spawnShip(v);
    v.obj!.position.copy(v.pad);
    v.obj!.rotation.set(0, PARK_YAW, 0);
    setExhaust(v.obj!, 0);
    v.phase = 'parked';
    v.t = 0;
    v.dur = stay;
  }

  private removeShip(v: Visitor) {
    if (v.obj) {
      v.obj.removeFromParent();
      disposeShipMesh(v.obj);
    }
    v.obj = null;
    v.offer = null;
  }

  /** Take the ship off a pad because the player bought it. */
  sold(v: Visitor) {
    this.removeShip(v);
    v.phase = 'empty';
    v.t = 0;
    v.dur = 25;
    this.onChange?.();
  }

  update(dt: number) {
    this.time += dt;
    for (const { fig } of this.vendors) fig.animate(dt, 0);
    const ways = this.layout.walkways;
    for (let i = 0; i < this.walkers.length; i++) {
      const w = this.walkers[i];
      const d = _v.subVectors(w.target, w.pos);
      d.y = 0;
      const dist = d.length();
      if (dist < 0.15) {
        w.wait -= dt;
        w.fig.animate(dt, 0);
        if (w.wait <= 0 && ways.length) {
          const k = hash32('wt', this.seed, i, Math.floor(this.time * 10)) % ways.length;
          const t = ways[k];
          // walk in straight lines along the hall's axes: go along z first, then across
          w.target.set(Math.abs(t[2] - w.pos.z) > 0.5 && Math.abs(t[0] - w.pos.x) > 0.5 ? w.pos.x : t[0], t[1], t[2]);
          w.wait = 1 + (k % 4);
        }
        continue;
      }
      const step = Math.min(dist, w.speed * dt);
      w.pos.addScaledVector(d.normalize(), step);
      w.fig.root.position.copy(w.pos);
      w.fig.root.rotation.y = Math.atan2(-d.x, -d.z);
      w.fig.animate(dt, w.speed);
    }
    for (const v of this.visitors) this.updateVisitor(v, dt);
  }

  private updateVisitor(v: Visitor, dt: number) {
    v.t += dt;
    const k = Math.min(1, v.t / v.dur);
    const e = k * k * (3 - 2 * k);
    const hover = _v.copy(v.pad).add(new THREE.Vector3(0, 7, 0));
    switch (v.phase) {
      case 'empty':
        if (v.t >= v.dur) {
          this.spawnShip(v);
          v.from.set(v.pad.x - 90, v.pad.y + 16, v.pad.z + (Math.sin(v.visit) * 20));
          v.obj!.position.copy(v.from);
          v.obj!.rotation.set(0, IN_YAW, 0);
          v.phase = 'arrive';
          v.t = 0;
          v.dur = 6;
        }
        break;
      case 'arrive':
        v.obj!.position.lerpVectors(v.from, hover, e);
        v.obj!.rotation.set(-0.08 * (1 - e), IN_YAW + (PARK_YAW - IN_YAW) * Math.max(0, (k - 0.6) / 0.4), 0);
        setExhaust(v.obj!, 1 - e * 0.5);
        if (k >= 1) {
          v.phase = 'land';
          v.t = 0;
          v.dur = 3;
        }
        break;
      case 'land':
        v.obj!.position.lerpVectors(hover, v.pad, e);
        v.obj!.rotation.set(0, PARK_YAW, 0);
        setExhaust(v.obj!, 0.4 * (1 - e));
        if (k >= 1) {
          this.park(v, 45 + (hash32('stay', this.seed, v.visit) % 75));
          this.onChange?.();
        }
        break;
      case 'parked':
        if (v.t >= v.dur) {
          v.phase = 'liftoff';
          v.t = 0;
          v.dur = 2.5;
          this.onChange?.();
        }
        break;
      case 'liftoff':
        v.obj!.position.lerpVectors(v.pad, hover, e);
        setExhaust(v.obj!, 0.5);
        if (k >= 1) {
          v.from.copy(hover);
          v.phase = 'leave';
          v.t = 0;
          v.dur = 4;
        }
        break;
      case 'leave': {
        // ease out of the mouth and accelerate away
        v.obj!.position.copy(v.from).add(new THREE.Vector3(-k * k * 140, k * 10, 0));
        setExhaust(v.obj!, 0.6 + k, k);
        if (k >= 1) {
          this.removeShip(v);
          v.phase = 'empty';
          v.t = 0;
          v.dur = 8 + (hash32('gap', this.seed, v.visit) % 30);
        }
        break;
      }
    }
  }

  /** Index of a walker within reach of the player, if any. The walker stops and turns to face the player. */
  walkerNear(p: THREE.Vector3, reach = 2.4): number {
    let best = -1,
      bd = reach;
    this.walkers.forEach((w, i) => {
      const d = Math.hypot(p.x - w.pos.x, p.z - w.pos.z);
      if (d < bd && Math.abs(p.y - w.pos.y) < 2) {
        bd = d;
        best = i;
      }
    });
    return best;
  }

  /** Hold a walker in place facing a point for a few seconds (someone is talking to them). */
  holdWalker(i: number, face: THREE.Vector3, seconds = 4) {
    const w = this.walkers[i];
    if (!w) return;
    w.wait = Math.max(w.wait, seconds);
    w.target.copy(w.pos);
    w.fig.root.rotation.y = Math.atan2(face.x - w.pos.x, face.z - w.pos.z) + Math.PI;
  }

  /** The kiosk the player is standing at, if any. */
  kioskAt(p: THREE.Vector3): Kiosk | null {
    for (const k of this.layout.kiosks) if (Math.hypot(p.x - k.front[0], p.z - k.front[2]) < 2.2 && Math.abs(p.y - k.front[1]) < 2) return k;
    return null;
  }

  /** A parked ship whose pad the player is standing next to. */
  parkedNear(p: THREE.Vector3): Visitor | null {
    for (const v of this.visitors) if (v.phase === 'parked' && v.offer && Math.hypot(p.x - v.pad.x, p.z - v.pad.z) < 7 && Math.abs(p.y - v.pad.y) < 3) return v;
    return null;
  }

  parked(): Visitor[] {
    return this.visitors.filter((v) => v.phase === 'parked' && v.offer);
  }

  dispose() {
    for (const { fig } of this.vendors) fig.dispose();
    for (const w of this.walkers) w.fig.dispose();
    for (const v of this.visitors) this.removeShip(v);
    this.group.removeFromParent();
  }
}
