import { MissionTracker } from '../economy/missions';
import { autoFuelCell, ITEM } from '../core/state';
import { CargoPods, podLoot } from './cargoPods';
import { cavernous } from '../world/planet';
import { derelictFor, derelictLayout, cacheId } from '../station/derelict';
import { buildDerelictModel } from './derelictModel';
import { plotRoute } from '../galaxy/route';
import { corvetteActive } from '../ship/corvette';
import { setFlag } from '../core/guide';
import * as THREE from 'three';
import type { GameCtx, Mode, ModeArgs } from '../core/game';
import { audio } from '../core/audio';
import { FACTIONS, galaxy, distanceLy, starLabel, nebulae, type StarSystem } from '../core/universe';
import { hash32 } from '../core/rng';
import { CHUNK } from '../world/planet';
import { shipStats } from '../ship/blueprint';
import { buildShipMesh, disposeShipMesh } from '../ship/shipMesh';
import { ShipFlight } from '../ship/flight';
import type { ShipStats } from '../ship/types';
import { SystemView } from './systemView';
import { Particles, Bolts, Dust, WarpTunnel, segmentHits, type Bolt } from './fx';
import { SpaceOverlay, type Blip } from './spaceHud';
import { spawnNpc, steer, forwardOf, disposeNpc, type Npc, type NpcRole } from './npc';
import { TG, cargoCapacity, cargoUsed, isTradeGood, goodName } from '../economy/goods';
import { ORE_COLORS, mineYield } from './asteroidField';
import type { ActiveRock } from './asteroids';

// System flight. Simple pieces that combine:
//  fuel x drive tier (thrust/boost/pulse) x proximity (pulse blocked near bodies, stations, hostiles),
//  pirates x traders x police x reputation, and gravity wells that bend all of it.

type Phase = 'fly' | 'entry' | 'dock' | 'warpin' | 'fling' | 'dead';
type TargetRef = { kind: 'body'; index: number } | { kind: 'station'; index: number } | { kind: 'npc'; id: number } | { kind: 'belt'; index: number };

const PLAYER_BOLT_SPEED = 900;
const NPC_BOLT_SPEED = 650;
const DOCK_RANGE = 60;
const fmtD = (d: number) => (d >= 10000 ? (d / 1000).toFixed(1) + 'k' : Math.round(d).toString()) + 'u';
const DOCK_SPEED = 30;
const GM_BLACKHOLE = 6e6;
const MINE_RANGE = 260;
const FIELD_PULSE_LOCK = 0.12; // belt density above which the pulse drive is blocked

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();

export class SpaceMode implements Mode {
  private jobs = new MissionTracker();
  readonly name = 'space' as const;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.5, 90000);

  private view: SystemView | null = null;
  private ship = new THREE.Group(); // flown object; mesh is a child
  private shipMesh: THREE.Group | null = null;
  private shipKey = '';
  private stats!: ShipStats;
  private flight!: ShipFlight;
  private drift = new THREE.Vector3();
  private shield = 0;
  private shieldDelay = 0;
  private phase: Phase = 'fly';
  private phaseT = 0;
  private phaseData: { body?: number; station?: number; from?: THREE.Vector3; fromQ?: THREE.Quaternion; target?: number } = {};
  private npcs: Npc[] = [];
  private bolts = new Bolts();
  private particles = new Particles();
  private dust = new Dust();
  private tunnel = new WarpTunnel();
  private overlay: SpaceOverlay | null = null;
  private pods = new CargoPods();
  private wreck: { info: { seed: number; pos: [number, number, number]; name: string }; group: THREE.Group; lights: THREE.Mesh[]; caches: number } | null = null;
  private boardable = false;
  private target: TargetRef | null = null;
  private camOffset = new THREE.Vector3(0, 6, -20);
  private fireCd = 0;
  private pirateTimer = 30;
  private traderTimer = 10;
  private wanted = false;
  private time = 0; // local clock for timers
  private noGunsShown = false;
  private hailedShown = 0;
  private distress: { id: number; pirates: number[]; t: number } | null = null;
  private distressTimer = 120;
  private carrierArrived = false;
  private locTimer = 0;
  private lowShieldWarned = false;
  // mining
  private beam: THREE.LineSegments;
  private mineTarget: ActiveRock | null = null;
  private mineProgress = 0;
  private mineKey = '';
  private mineSparkT = 0;
  private bumpCd = 0;
  private _rocks: ActiveRock[] = [];
  private beltShown = -1;

  constructor(private ctx: GameCtx) {
    this.scene.background = new THREE.Color(0x030208);
    this.scene.add(this.ship, this.bolts.group, this.particles.group, this.dust.points, this.tunnel.lines, this.pods.root);
    // mining beam: a few jittering segments from the nose to the rock
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6 * 3 * 2), 3));
    this.beam = new THREE.LineSegments(bg, new THREE.LineBasicMaterial({ color: 0x7dffe0, transparent: true, depthWrite: false, fog: false }));
    this.beam.frustumCulled = false;
    this.beam.visible = false;
    this.scene.add(this.beam);
  }

  // ---------------------------------------------------------------- lifecycle

  enter(args: ModeArgs): void {
    if (args.mode !== 'space') return;
    const ctx = this.ctx;
    if (args.from === 'body') setFlag(ctx.state, 'orbit');
    // the capital ship jumps with you
    if (args.from === 'warp' && ctx.state.carrier) ctx.state.carrier.system = ctx.state.systemId;
    const sys = ctx.system();
    if (!this.view || this.view.sys !== sys) {
      this.view?.dispose();
      this.view = new SystemView(sys, ctx.state.galaxySeed);
      this.scene.add(this.view.root);
      this.scene.fog = this.view.fog;
      (this.dust.points.material as THREE.PointsMaterial).color.setHex(this.view.dustColor);
      this.beltShown = -1;
      this.clearNpcs();
      this.pods.clear();
      this.setupWreck(sys);
      this.distress = null;
      this.wanted = false;
    }
    this.rebuildShip();
    this.flight.reset();
    this.drift.set(0, 0, 0);
    this.shield = this.stats.shield;
    this.phase = 'fly';
    this.phaseT = 0;
    this.bolts.clear();
    this.particles.clear();
    this.tunnel.stop();
    this.target = null;
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.view.update(ctx.state.time, this.camera.position, 0);

    const fwd = new THREE.Vector3();
    switch (args.from) {
      case 'body': {
        const bv = this.view.bodies[args.body];
        if (!bv) break;
        const loc = ctx.state.location;
        const dir = new THREE.Vector3();
        if (loc.mode === 'surface' && loc.body === args.body) {
          const W = bv.body.params.wrapChunks * CHUNK;
          const p = loc.shipPos ?? loc.pos;
          this.view.surfaceDir(args.body, (((p[0] / W) % 1) + 1) % 1, Math.min(0.98, Math.max(0.02, (((p[2] / W) % 1) + 1) % 1)), dir);
        } else dir.copy(bv.group.position).normalize();
        this.ship.position.copy(bv.group.position).addScaledVector(dir, bv.body.radius * 1.4);
        this.faceDir(dir);
        this.flight.setVelocity(dir.clone().multiplyScalar(30));
        break;
      }
      case 'station': {
        if (!this.view.stations[args.station]) break;
        this.view.stationMouth(args.station, _v, _n);
        this.ship.position.copy(_v).addScaledVector(_n, DOCK_RANGE + 25); // outside dock range so a stray E cannot re-dock
        this.faceDir(_n);
        this.flight.setVelocity(_n.clone().multiplyScalar(15));
        audio.play('undock');
        break;
      }
      case 'warp': {
        const gal = galaxy(ctx.state.galaxySeed);
        const from = gal[args.fromSystem];
        let ang = Math.random() * Math.PI * 2;
        if (from) ang = Math.atan2(from.pos[2] - sys.pos[2], from.pos[0] - sys.pos[0]);
        const edge = this.systemEdge(sys);
        this.ship.position.set(Math.cos(ang) * edge, 40, Math.sin(ang) * edge);
        fwd.copy(this.ship.position).multiplyScalar(-1).normalize();
        this.faceDir(fwd);
        this.phase = 'warpin';
        this.tunnel.start();
        ctx.fx.flash = 0.9;
        ctx.fx.tint = [0.7, 0.85, 1.2];
        ctx.fx.tintAmt = 0.5;
        audio.play('arrive');
        if (ctx.state.carrier) {
          // drop out of warp just behind and beside you
          const c = ctx.state.carrier;
          const side = new THREE.Vector3(-fwd.z, 0, fwd.x).normalize();
          const at = this.ship.position.clone().addScaledVector(fwd, 300).addScaledVector(side, 200);
          c.pos[0] = at.x;
          c.pos[1] = at.y;
          c.pos[2] = at.z;
          // hangar mouth (-X local) turned toward the arrival point
          c.yaw = Math.atan2(-side.z, side.x);
          this.carrierArrived = true;
        }
        break;
      }
      case 'load':
      default: {
        const loc = ctx.state.location;
        if (loc.mode === 'space') {
          this.ship.position.fromArray(loc.pos);
          this.ship.quaternion.fromArray(loc.quat).normalize();
        } else {
          this.view.stationMouth(0, _v, _n);
          this.ship.position.copy(_v).addScaledVector(_n, 80);
          this.faceDir(_n);
        }
      }
    }
    this.camOffset.set(0, this.shipRadius() * 1.2, -this.shipRadius() * 4).applyQuaternion(this.ship.quaternion);
    this.updateCamera(1);

    // visits and discoveries
    if (!ctx.state.visitedSystems.includes(sys.id)) ctx.state.visitedSystems.push(sys.id);
    this.discover(`sys:${ctx.state.galaxySeed}:${sys.id}`, 'system', sys.name, 50 + Math.round(sys.danger * 40));
    if (sys.anomaly !== 'none') {
      const label = { blackhole: 'Singularity', ringworld: 'Ringworld Fragment', glitch: 'Glitch World' }[sys.anomaly];
      this.discover(`anomaly:${ctx.state.galaxySeed}:${sys.id}`, 'anomaly', `${sys.name} ${label}`, 300);
    }
    if (!this.npcs.length) this.populate();

    ctx.hud.showHotbar(false);
    ctx.hud.showCross(true);
    if (!this.overlay) this.overlay = new SpaceOverlay(ctx.hud.root);
    audio.setAmbient('space');
    if (args.from === 'warp' || args.from === 'load') {
      ctx.hud.toast(`${sys.name.toUpperCase()} // ${this.starText(sys)} // ${FACTIONS[sys.faction].name.toUpperCase()}`, 'info', 4000);
      if (sys.nebula >= 0) ctx.hud.toast(`INSIDE THE ${nebulae(ctx.state.galaxySeed)[sys.nebula].name.toUpperCase()}`, 'info', 4000);
    }
    if (sys.star === 'X' && args.from === 'warp') ctx.hud.toast('GRAVITY WELL DETECTED. KEEP YOUR DISTANCE.', 'warn', 5000);
    if (this.carrierArrived) {
      this.carrierArrived = false;
      ctx.hud.toast(`${ctx.state.carrier!.name.toUpperCase()} HAS JUMPED IN WITH YOU`, 'good', 4000);
    }
    if (args.from === 'warp' && ctx.state.routeTo !== undefined) {
      const goal = ctx.state.routeTo;
      if (goal === sys.id) {
        ctx.state.routeTo = undefined;
        ctx.hud.toast('ROUTE COMPLETE', 'good', 3000);
      } else {
        const g = galaxy(ctx.state.galaxySeed);
        const left = plotRoute(g, sys.id, goal, this.stats.warpRange);
        ctx.hud.toast(left ? `ROUTE TO ${g[goal].name.toUpperCase()}: ${left.length} JUMP${left.length === 1 ? '' : 'S'} LEFT · [G] MAP` : 'ROUTE LOST: OUT OF RANGE', left ? 'info' : 'warn', 4500);
        if (!left) ctx.state.routeTo = undefined;
      }
    }
  }

  private setupWreck(sys: StarSystem) {
    if (this.wreck) {
      this.wreck.group.removeFromParent();
      this.wreck.group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      this.wreck = null;
    }
    const info = derelictFor(this.ctx.state.galaxySeed, sys);
    if (!info) return;
    const m = buildDerelictModel(info.seed);
    m.group.position.set(...info.pos);
    m.group.rotation.set(0.2, (info.seed % 628) / 100, 0.1);
    this.scene.add(m.group);
    this.wreck = { info, group: m.group, lights: m.lights, caches: derelictLayout(info.seed).caches.length };
  }

  private wreckClean(): boolean {
    const w = this.wreck;
    if (!w) return false;
    for (let i = 0; i < w.caches; i++) if (!this.ctx.state.sites?.[cacheId(w.info.seed, i)]) return false;
    return true;
  }

  exit(): void {
    const ctx = this.ctx;
    this.saveLocation();
    this.overlay?.dispose();
    this.overlay = null;
    ctx.hud.clear();
    ctx.hud.prompt(null);
    ctx.fx.glitch = 0;
    ctx.fx.tintAmt = 0;
    ctx.fx.shake = 0;
    this.tunnel.stop();
  }

  onEscape(): boolean {
    return false;
  }

  // ---------------------------------------------------------------- setup helpers

  private rebuildShip() {
    const bp = this.ctx.state.ship;
    const key = JSON.stringify(bp);
    this.stats = shipStats(bp);
    if (!this.flight) this.flight = new ShipFlight(this.stats);
    else this.flight.setStats(this.stats);
    if (key === this.shipKey && this.shipMesh) return;
    if (this.shipMesh) {
      this.ship.remove(this.shipMesh);
      disposeShipMesh(this.shipMesh);
    }
    this.shipMesh = buildShipMesh(bp);
    this.ship.add(this.shipMesh);
    this.shipKey = key;
  }

  private shipRadius(): number {
    return Math.max(3, (this.shipMesh?.userData.radius as number) ?? 4);
  }

  private faceDir(dir: THREE.Vector3) {
    _m.lookAt(_v2.copy(this.ship.position).add(dir), this.ship.position, new THREE.Vector3(0, 1, 0));
    this.ship.quaternion.setFromRotationMatrix(_m);
  }

  private systemEdge(sys: StarSystem): number {
    let max = sys.starRadius * 6;
    for (const b of sys.bodies) if (b.parent < 0) max = Math.max(max, b.orbitRadius + b.radius);
    for (const b of sys.asteroidBelts) max = Math.max(max, b.kind === 'ring' ? b.radius + b.width / 2 : 0);
    return max + 1500;
  }

  private starText(sys: StarSystem): string {
    if (sys.star === 'X') return 'SINGULARITY';
    const n = sys.starBodies.length;
    return (n === 3 ? 'TRINARY ' : n === 2 ? 'BINARY ' : 'CLASS ') + starLabel(sys);
  }

  private saveLocation() {
    if (this.phase === 'dead') return;
    const p = this.ship.position,
      q = this.ship.quaternion;
    this.ctx.state.location = { mode: 'space', pos: [p.x, p.y, p.z], quat: [q.x, q.y, q.z, q.w] };
  }

  private discover(key: string, kind: 'system' | 'planet' | 'anomaly', name: string, value: number) {
    const st = this.ctx.state;
    if (st.discoveries[key]) return;
    st.discoveries[key] = { kind, name, at: st.time, value };
    st.credits += value;
    if (kind === 'planet' || kind === 'anomaly') st.stats.scans++;
    audio.play('scan');
    this.ctx.hud.toast(`DISCOVERED ${kind.toUpperCase()}: ${name}  +${value} cr`, 'good', 4000);
  }

  // ---------------------------------------------------------------- traffic

  private scoopPod(seed: number) {
    const st = this.ctx.state;
    const loot = podLoot(seed, cargoCapacity(this.stats.cargo) - cargoUsed(st.inventory));
    const parts: string[] = [];
    for (const [id, n] of loot.goods) {
      st.inventory[id] = (st.inventory[id] ?? 0) + n;
      parts.push(`${n} ${goodName(id)}`);
    }
    if (loot.cells) {
      st.inventory[ITEM.FUEL_CELL] = (st.inventory[ITEM.FUEL_CELL] ?? 0) + loot.cells;
      parts.push(`${loot.cells} Fuel Cell`);
    }
    if (loot.credits) {
      st.credits += loot.credits;
      parts.push(`${loot.credits} cr`);
    }
    audio.play('pickup');
    this.ctx.hud.toast(`CARGO POD SCOOPED  ${parts.join(', ')}`, 'good');
  }

  private clearNpcs() {
    for (const n of this.npcs) disposeNpc(n);
    this.npcs = [];
  }

  private populate() {
    const sys = this.view!.sys;
    const traders = Math.min(8, 2 + sys.stations.length * 2 + Math.floor(sys.bodies.length / 2));
    for (let i = 0; i < traders; i++) this.spawnTrader(true);
    if (sys.faction !== 3) {
      const police = 1 + Math.round((1 - sys.danger) * 2);
      for (let i = 0; i < police; i++) this.spawnPolice();
    }
    this.pirateTimer = (20 + Math.random() * 60) / (0.3 + sys.danger);
  }

  private addNpc(role: NpcRole, faction: number): Npc {
    const sys = this.view!.sys;
    const n = spawnNpc(role, faction, hash32('npc', sys.seed, this.npcs.length, Math.floor(this.time * 1000), Math.random() * 1e6), sys.danger);
    this.scene.add(n.obj);
    this.npcs.push(n);
    return n;
  }

  /** Pick a route end: a station mouth or a point just outside a body's atmosphere. */
  private routePoint(out: THREE.Vector3): { kind: 'station' | 'body'; index: number } {
    const v = this.view!;
    if (Math.random() < 0.6 || !v.bodies.length) {
      const i = Math.floor(Math.random() * v.stations.length);
      v.stationMouth(i, out, _n);
      out.addScaledVector(_n, 20);
      return { kind: 'station', index: i };
    }
    const i = Math.floor(Math.random() * v.bodies.length);
    const b = v.bodies[i];
    out.copy(b.group.position).add(_v2.set(Math.random() - 0.5, (Math.random() - 0.5) * 0.4, Math.random() - 0.5).normalize().multiplyScalar(b.body.radius * 1.3));
    return { kind: 'body', index: i };
  }

  private spawnTrader(midRoute: boolean) {
    const sys = this.view!.sys;
    const n = this.addNpc('trader', sys.faction);
    const a = new THREE.Vector3();
    this.routePoint(a);
    const d = this.routePoint(n.dest);
    n.destKind = d.kind;
    n.destIndex = d.index;
    n.obj.position.copy(midRoute ? a.lerp(n.dest, Math.random() * 0.8) : a);
    n.obj.lookAt(n.dest);
  }

  private spawnPolice() {
    const sys = this.view!.sys;
    const n = this.addNpc('police', sys.faction);
    const si = Math.floor(Math.random() * sys.stations.length);
    n.destKind = 'patrol';
    n.destIndex = si;
    this.view!.stationMouth(si, n.obj.position, _n);
    n.obj.position.addScaledVector(_n, 150 + Math.random() * 200);
    n.hostileToPlayer = this.wanted || (this.ctx.state.reputation[sys.faction] ?? 0) < -50;
  }

  private spawnPirates(dist = 1800) {
    const sys = this.view!.sys;
    const count = 1 + Math.floor(Math.random() * (1 + sys.danger * 2));
    const dir = new THREE.Vector3(Math.random() - 0.5, (Math.random() - 0.5) * 0.3, Math.random() - 0.5).normalize();
    const base = this.ship.position.clone().addScaledVector(dir, dist);
    for (let i = 0; i < count; i++) {
      const n = this.addNpc('pirate', 3);
      n.obj.position.copy(base).add(_v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(80));
      n.obj.lookAt(this.ship.position);
      n.target = 'player';
    }
  }

  /** Distress calls: a stalled trader under pirate attack. Save it for a reward. */
  private updateDistress(dt: number, hostilesNear: boolean) {
    const sys = this.view!.sys;
    const sp = this.ship.position;
    const d = this.distress;
    if (!d) {
      if (this.phase !== 'fly' || hostilesNear || this.flight.pulsing) return;
      this.distressTimer -= dt;
      if (this.distressTimer > 0) return;
      this.distressTimer = 200 + Math.random() * 250;
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(this.ship.quaternion);
      const side = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
      const at = sp.clone().addScaledVector(fwd, 1900 + Math.random() * 400).addScaledVector(side, (Math.random() - 0.5) * 1200);
      const t = this.addNpc('trader', sys.faction);
      t.distress = true;
      t.obj.position.copy(at);
      t.vel.set(0, 0, 0);
      t.hullMax = t.hull = t.hull * 3;
      t.shieldMax = t.shield = t.shield * 2;
      const pirates: number[] = [];
      const count = 1 + Math.floor(Math.random() * (1 + sys.danger * 1.5));
      for (let i = 0; i < count; i++) {
        const p = this.addNpc('pirate', 3);
        p.obj.position.copy(at).add(_v.set(Math.random() - 0.5, (Math.random() - 0.5) * 0.4, Math.random() - 0.5).setLength(320));
        p.obj.lookAt(at);
        p.target = t.id;
        pirates.push(p.id);
      }
      this.distress = { id: t.id, pirates, t: 0 };
      audio.play('hail');
      this.ctx.hud.toast(`DISTRESS CALL · ${t.name.toUpperCase()}: "Pirates! Anyone out there, please!"  · ${fmtD(at.distanceTo(sp))}`, 'warn', 6000);
      return;
    }
    d.t += dt;
    const trader = this.npcById(d.id);
    if (!trader) {
      this.distress = null;
      this.ctx.hud.toast('DISTRESS SIGNAL LOST', 'warn', 3000);
      return;
    }
    const left = d.pirates.filter((id) => this.npcById(id)).length;
    if (left === 0) {
      trader.distress = false;
      this.distress = null;
      if (trader.obj.position.distanceTo(sp) < 3500) {
        const reward = Math.round(250 + sys.danger * 500);
        this.ctx.state.credits += reward;
        this.changeRep(sys.faction, 5);
        audio.play('quest');
        this.ctx.hud.toast(`${trader.name.toUpperCase()}: "We owe you one, pilot." +${reward} cr, reputation up`, 'good', 5000);
      }
      return;
    }
    if (d.t > 300) {
      trader.distress = false;
      this.distress = null;
    }
  }

  private npcById(id: number): Npc | undefined {
    return this.npcs.find((n) => n.id === id && !n.dead);
  }

  private isHostilePair(a: Npc, b: Npc): boolean {
    if (a.role === 'pirate') return b.role !== 'pirate';
    if (b.role === 'pirate') return a.role === 'police';
    return false;
  }

  private updateNpcs(dt: number) {
    const sys = this.view!.sys;
    const pp = this.ship.position;
    const playerAlive = this.phase !== 'dead';
    for (const n of this.npcs) {
      if (n.dead) continue;
      if (this.time - n.lastHit > 4) n.shield = Math.min(n.shieldMax, n.shield + n.shieldMax * 0.15 * dt);
      n.cooldown -= dt;
      const dPlayer = n.obj.position.distanceTo(pp);

      if (n.role === 'trader') {
        if (n.distress) {
          n.vel.multiplyScalar(Math.max(0, 1 - dt));
          n.obj.position.addScaledVector(n.vel, dt);
          n.obj.rotateZ(dt * 0.2);
          continue;
        }
        if (n.fleeing > 0) {
          n.fleeing -= dt;
          _v.subVectors(n.obj.position, pp).normalize().multiplyScalar(500).add(n.obj.position);
          steer(n, _v, n.speed * 1.8, dt);
          continue;
        }
        const d = n.obj.position.distanceTo(n.dest);
        const speed = d > 700 ? n.speed * 7 : n.speed;
        if (steer(n, n.dest, speed, dt) < 25) {
          // arrived: hop to a new route (looks like it docked and another left)
          const a = new THREE.Vector3();
          this.routePoint(a);
          n.obj.position.copy(a);
          const r = this.routePoint(n.dest);
          n.destKind = r.kind;
          n.destIndex = r.index;
          n.obj.lookAt(n.dest);
          n.vel.set(0, 0, 0);
        }
        continue;
      }

      // combatants: pick a target
      let tgt: THREE.Vector3 | null = null;
      let tgtVel: THREE.Vector3 | null = null;
      if (n.role === 'pirate' && n.satisfied) {
        _v.subVectors(n.obj.position, pp).normalize().multiplyScalar(1000).add(n.obj.position);
        steer(n, _v, n.speed * 3, dt);
        if (dPlayer > 3500) n.dead = true;
        continue;
      }
      const wantsPlayer = playerAlive && n.hostileToPlayer && dPlayer < 2600;
      if (typeof n.target === 'number') {
        const t = this.npcById(n.target);
        if (!t || t.obj.position.distanceTo(n.obj.position) > 2600) n.target = null;
      }
      if (n.target === 'player' && !wantsPlayer) n.target = null;
      if (!n.target) {
        if (wantsPlayer) n.target = 'player';
        else {
          let best = 2000,
            pick: Npc | null = null;
          for (const o of this.npcs) {
            if (o === n || o.dead || !this.isHostilePair(n, o)) continue;
            const d = o.obj.position.distanceTo(n.obj.position);
            if (d < best) {
              best = d;
              pick = o;
            }
          }
          if (pick) n.target = pick.id;
        }
      }
      if (n.target === 'player') {
        tgt = pp;
        tgtVel = this.flight.velocity;
        if (n.role === 'pirate' && !n.hailed && dPlayer < 1500) {
          n.hailed = true;
          if (this.time - this.hailedShown > 8) {
            this.hailedShown = this.time;
            audio.play('hail');
            this.ctx.hud.toast(`${n.name.toUpperCase()}: "Drop your cargo! Now!"`, 'warn', 5000);
          }
        }
      } else if (typeof n.target === 'number') {
        const t = this.npcById(n.target)!;
        tgt = t.obj.position;
        tgtVel = t.vel;
      }

      if (tgt) {
        const d = n.obj.position.distanceTo(tgt);
        // strafing runs: dive at the target firing, overshoot, swing out, come back.
        // (a fixed circle-strafe settled into an orbit that never faced a slow target, so it never fired)
        const orbit = _v.subVectors(n.obj.position, tgt).normalize();
        const side = _v2.crossVectors(orbit, new THREE.Vector3(0, 1, 0)).normalize();
        if (d < 160) n.breakOff = true;
        else if (d > 650) n.breakOff = false;
        const goal = _n.copy(tgt);
        if (n.breakOff) goal.addScaledVector(orbit, 700).addScaledVector(side, 250);
        steer(n, goal, d > 900 ? n.speed * 3 : n.speed * 1.3, dt);
        // shoot
        if (n.firepower > 0 && d < 750 && n.cooldown <= 0) {
          const lead = _v.copy(tgt).addScaledVector(tgtVel ?? _v2.set(0, 0, 0), d / NPC_BOLT_SPEED);
          const aim = lead.sub(n.obj.position).normalize();
          if (forwardOf(n, _v2).dot(aim) > 0.9) {
            aim.x += (Math.random() - 0.5) * 0.04;
            aim.y += (Math.random() - 0.5) * 0.04;
            aim.normalize();
            const from = n.obj.position.clone().addScaledVector(aim, n.radius + 2);
            this.bolts.fire(from, aim, NPC_BOLT_SPEED, n.role === 'pirate' ? 0xff4f4f : 0x5ae8ff, n.firepower * 1.4, n.id, n.vel);
            n.cooldown = 0.55 + Math.random() * 0.4;
            if (dPlayer < 900) audio.play('laser', 0.35, 0.8);
          }
        }
      } else if (n.role === 'police') {
        // patrol a slow circle around the home station
        this.view!.stationMouth(Math.max(0, n.destIndex), _v, _n);
        const a = this.time * 0.1 + n.id;
        _v.add(_v2.set(Math.cos(a) * 300, 30, Math.sin(a) * 300));
        steer(n, _v, n.speed, dt);
      } else {
        // pirates prowl toward the player
        steer(n, pp, n.speed * 2, dt);
      }
    }
    // remove the dead
    for (let i = this.npcs.length - 1; i >= 0; i--)
      if (this.npcs[i].dead) {
        if (this.target?.kind === 'npc' && this.target.id === this.npcs[i].id) this.target = null;
        disposeNpc(this.npcs[i]);
        this.npcs.splice(i, 1);
      }

    // spawns (pirates lurk in asteroid belts)
    this.pirateTimer -= dt * (this.view!.asteroids.densityAt(pp) > 0.05 ? 2.5 : 1);
    if (this.pirateTimer <= 0) {
      this.pirateTimer = (40 + Math.random() * 80) / (0.3 + sys.danger);
      const pirates = this.npcs.filter((n) => n.role === 'pirate').length;
      let nearStation = false;
      for (let i = 0; i < this.view!.stations.length; i++) if (this.view!.stations[i].group.position.distanceTo(pp) < 1500) nearStation = true;
      if (this.phase === 'fly' && pirates < 1 + Math.floor(sys.danger * 3) && !nearStation && Math.random() < 0.35 + sys.danger) {
        const lurking = this.view!.asteroids.densityAt(pp) > 0.05;
        this.spawnPirates(lurking ? 900 : 1800);
        if (lurking) this.ctx.hud.toast('CONTACTS EMERGING FROM THE ROCKS', 'warn', 3000);
      }
    }
    this.traderTimer -= dt;
    if (this.traderTimer <= 0) {
      this.traderTimer = 15;
      const t = this.npcs.filter((n) => n.role === 'trader').length;
      if (t < 4) this.spawnTrader(false);
    }
  }

  // ---------------------------------------------------------------- combat

  private damageNpc(n: Npc, dmg: number, byPlayer: boolean) {
    const st = this.ctx.state;
    const sys = this.view!.sys;
    n.lastHit = this.time;
    const absorbed = Math.min(n.shield, dmg);
    n.shield -= absorbed;
    n.hull -= dmg - absorbed;
    this.particles.burst(n.obj.position, absorbed > 0 ? 0x5ae8ff : 0xffb340, 8, 20, 0.4, 2);
    if (byPlayer) {
      audio.play('hit', 0.6);
      if (n.role === 'trader' || n.role === 'police') {
        if (!n.hostileToPlayer) {
          this.changeRep(sys.faction, n.role === 'police' ? -15 : -10);
          this.ctx.hud.toast(n.role === 'police' ? 'YOU FIRED ON THE PATROL. WANTED.' : 'YOU FIRED ON A CIVILIAN. WANTED.', 'warn');
        }
        this.wanted = true;
        for (const o of this.npcs) if (o.role === 'police') o.hostileToPlayer = true;
        n.hostileToPlayer = n.role === 'police';
        if (n.role === 'trader') n.fleeing = 12;
        if (n.role === 'police') n.target = 'player';
      } else {
        n.target = 'player';
        n.hostileToPlayer = true;
        n.satisfied = false;
      }
    }
    if (n.hull <= 0 && !n.dead) {
      n.dead = true;
      this.particles.explosion(n.obj.position, 1 + n.radius / 8);
      if (n.obj.position.distanceTo(this.ship.position) < 2500) audio.play('explode', 0.8);
      if (byPlayer) {
        st.stats.kills++;
        if (n.role === 'pirate') st.stats.pirates = (st.stats.pirates ?? 0) + 1;
        const reward = Math.round(n.cargoValue * (n.role === 'pirate' ? 1 + sys.danger : 0.6));
        st.credits += reward;
        let loot = '';
        const free = cargoCapacity(this.stats.cargo) - cargoUsed(st.inventory);
        const salvage = Math.min(free, 1 + Math.floor(Math.random() * 3));
        if (salvage > 0) {
          st.inventory[TG.SALVAGE] = (st.inventory[TG.SALVAGE] ?? 0) + salvage;
          loot = `, ${salvage} salvage`;
        }
        if (n.role === 'pirate') {
          // lawless stations like pirates; everyone else likes them gone
          if (sys.faction === 3) this.changeRep(3, -2);
          else this.changeRep(sys.faction, 3);
          this.ctx.hud.toast(`PIRATE DESTROYED  +${reward} cr${loot}`, 'good');
        } else {
          this.changeRep(sys.faction, -15);
          this.ctx.hud.toast(`${n.role.toUpperCase()} DESTROYED  +${reward} cr${loot}`, 'warn');
        }
      }
    }
  }

  private changeRep(faction: number, delta: number) {
    const st = this.ctx.state;
    st.reputation[faction] = Math.max(-100, Math.min(100, (st.reputation[faction] ?? 0) + delta));
    if (st.reputation[faction] < -50) for (const o of this.npcs) if (o.role === 'police') o.hostileToPlayer = true;
  }

  private damagePlayer(dmg: number) {
    if (this.phase === 'dead' || this.phase === 'dock') return;
    const st = this.ctx.state;
    this.shieldDelay = 4;
    const absorbed = Math.min(this.shield, dmg);
    this.shield -= absorbed;
    const hullHp = Math.max(1, this.stats.hullHp);
    st.shipHull = Math.max(0, st.shipHull - (dmg - absorbed) / hullHp);
    this.ctx.fx.shake = Math.min(2, this.ctx.fx.shake + 0.5);
    audio.play('hit', 0.8, absorbed > 0 ? 1.4 : 1);
    if (this.stats.shield > 0 && this.shield < this.stats.shield * 0.25 && !this.lowShieldWarned) {
      this.lowShieldWarned = true;
      audio.play('lowshield');
    }
    if (st.shipHull <= 0) this.die();
  }

  private die() {
    this.phase = 'dead';
    this.phaseT = 0;
    this.particles.explosion(this.ship.position, 2);
    audio.play('explode');
    this.ship.visible = false;
    this.flight.reset();
    this.ctx.hud.center('SHIP LOST', true);
  }

  private respawn() {
    const st = this.ctx.state;
    const v = this.view!;
    let best = 0,
      bd = Infinity;
    v.stations.forEach((s, i) => {
      const d = s.group.position.distanceTo(this.ship.position);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    const lostCredits = Math.floor(st.credits * 0.15);
    st.credits -= lostCredits;
    for (const k of Object.keys(st.inventory)) if (isTradeGood(Number(k))) delete st.inventory[Number(k)];
    st.shipHull = 0.35;
    st.shipFuel = Math.max(st.shipFuel, this.stats.fuelCap * 0.25);
    this.ship.visible = true;
    this.ctx.hud.center('');
    this.ctx.hud.toast(`RECOVERED BY ${v.sys.stations[best].name.toUpperCase()}. LOST CARGO AND ${lostCredits} cr.`, 'warn', 6000);
    this.wanted = false;
    this.clearNpcs();
    this.ctx.switchMode({ mode: 'surface', kind: 'station', station: best, arrival: 'dock' });
  }

  private jettison() {
    const st = this.ctx.state;
    const hostiles = this.npcs.filter((n) => n.role === 'pirate' && !n.satisfied && n.obj.position.distanceTo(this.ship.position) < 3000);
    let units = 0;
    for (const k of Object.keys(st.inventory)) {
      const id = Number(k);
      if (isTradeGood(id)) {
        units += st.inventory[id];
        delete st.inventory[id];
      }
    }
    if (!units) {
      this.ctx.hud.toast('NO CARGO TO DROP', 'warn');
      audio.play('error');
      return;
    }
    this.particles.burst(_v.set(0, 0, -8).applyQuaternion(this.ship.quaternion).add(this.ship.position), 0xc9a227, 30, 15, 2.5, 3);
    audio.play('sell', 0.6, 0.6);
    if (hostiles.length) {
      for (const n of hostiles) {
        n.satisfied = true;
        n.hostileToPlayer = false;
        n.target = null;
      }
      this.ctx.hud.toast(`JETTISONED ${units} UNITS. THE PIRATES PEEL AWAY.`, 'info', 4000);
    } else this.ctx.hud.toast(`JETTISONED ${units} UNITS.`, 'info');
  }

  private boltHit(b: Bolt, from: THREE.Vector3): boolean {
    const to = b.mesh.position;
    if (b.owner !== -1 && this.phase !== 'dead' && segmentHits(from, to, this.ship.position, this.shipRadius() + 1)) {
      this.damagePlayer(b.damage);
      this.particles.burst(to, this.shield > 0 ? 0x5ae8ff : 0xff8a2a, 10, 18, 0.4, 2);
      return true;
    }
    for (const n of this.npcs) {
      if (n.dead || n.id === b.owner) continue;
      if (segmentHits(from, to, n.obj.position, n.radius + 1)) {
        const shooter = b.owner === -1 ? null : this.npcById(b.owner);
        // NPC-on-NPC fire only lands between enemies (no friendly fire chaos)
        if (shooter && !this.isHostilePair(shooter, n)) continue;
        this.damageNpc(n, b.damage, b.owner === -1);
        if (shooter && typeof n.target !== 'number' && n.target !== 'player') n.target = shooter.id;
        return true;
      }
    }
    // bodies stop bolts
    for (const bv of this.view!.bodies) if (bv.body.kind !== 'ringworld' && segmentHits(from, to, bv.group.position, bv.body.radius)) return true;
    return false;
  }

  // ---------------------------------------------------------------- per-frame

  update(dt: number): void {
    const ctx = this.ctx;
    const view = this.view;
    if (!view) return;
    this.time += dt;
    const st = ctx.state;
    view.update(st.time, this.camera.position, dt);
    if (ctx.fx.flash > 0 && this.phase !== 'entry' && this.phase !== 'fling') ctx.fx.flash = Math.max(0, ctx.fx.flash - dt * 0.8);
    if (this.phase === 'fly') ctx.fx.tintAmt = Math.max(0, ctx.fx.tintAmt - dt * 0.5);
    ctx.fx.shake = Math.max(0, ctx.fx.shake - dt * 2);

    const input = ctx.input;
    const flying = this.phase === 'fly';
    const panel = ctx.hud.panelOpen;

    // ---- proximity scan: pulse blocking, atmosphere entry, docking ----
    const speed = this.flight.speed();
    let canPulse = true;
    let blockReason = '';
    const sp = this.ship.position;
    for (const bv of view.bodies) {
      const d = sp.distanceTo(bv.group.position);
      const r = bv.body.radius;
      if (d < r * 1.5 + speed * 0.8) {
        canPulse = false;
        blockReason = 'MASS LOCK: ' + bv.body.name.toUpperCase();
      }
      if (d < r * 4) this.discover(`planet:${st.galaxySeed}:${view.sys.id}:${bv.body.index}`, 'planet', bv.body.name, bv.body.glitch || bv.body.kind === 'ringworld' ? 400 : 60 + Math.round(bv.body.radius * 0.5));
      // start the entry burn early enough that a fast dive is braked well above the surface
      if (flying) {
        const inward = -this.flight.velocity.dot(_v.subVectors(sp, bv.group.position).normalize());
        if (d < r * 1.15 + Math.max(0, inward) * 0.25) this.beginEntry(bv.body.index);
      }
    }
    let dockable = -1;
    for (const sv of view.stations) {
      const d = sp.distanceTo(sv.group.position);
      if (d < sv.radius * 1.5 + speed * 0.8) {
        canPulse = false;
        blockReason = 'MASS LOCK: STATION';
      }
      view.stationMouth(sv.index, _v, _n);
      if (sp.distanceTo(_v) <= DOCK_RANGE && speed < DOCK_SPEED) dockable = sv.index;
      // keep the ship out of the hub
      if (d < sv.core) sp.add(_v2.subVectors(sp, sv.group.position).setLength(sv.core - d));
    }
    const starD = sp.length();
    // nearest star surface (binaries: each star burns and mass-locks on its own)
    let starK = Infinity; // distance / radius of the closest star
    for (let i = 0; i < view.starGroups.length; i++) {
      const R = view.sys.starBodies[i].radius;
      const d = sp.distanceTo(view.starGroups[i].position);
      if (d < R * 1.5 + speed * 0.8) canPulse = false;
      starK = Math.min(starK, d / R);
    }
    // asteroid belts: dense fields block the pulse drive and knock you about
    const fieldDensity = view.asteroids.densityAt(sp);
    if (fieldDensity > FIELD_PULSE_LOCK) {
      canPulse = false;
      blockReason = 'ASTEROID FIELD';
      if (this.flight.pulsing) {
        this.flight.stopPulse();
        ctx.hud.toast('PULSE DROPPED: ASTEROID FIELD', 'warn', 2000);
      }
    }
    const hostilesNear = this.npcs.some((n) => !n.dead && n.hostileToPlayer && !n.satisfied && n.obj.position.distanceTo(sp) < 1200);
    if (hostilesNear) {
      canPulse = false;
      blockReason = 'HOSTILES NEAR';
    }

    // ---- fuel ----
    const limp = st.shipFuel <= 0;
    const fstats = limp ? this.limpStats() : this.stats;
    if (this.flight.stats !== fstats) this.flight.setStats(fstats);
    if (limp) canPulse = false;

    // ---- flight ----
    if (flying || this.phase === 'entry') {
      // during entry the burn owns the ship: updateEntry moves it
      if (this.phase === 'entry') {
        /* no player control */
      } else if (!panel) this.flight.update(dt, input, this.ship, { env: 'space', canPulse });
      else this.ship.position.addScaledVector(this.flight.velocity, dt);
      for (const e of this.flight.events) {
        if (e === 'pulse-start') audio.play('jump', 0.5, 1.4);
        else if (e === 'pulse-blocked') ctx.hud.toast(blockReason || 'PULSE DRIVE BLOCKED', 'warn', 1500);
        else if (e === 'pulse-stop') audio.play('arrive', 0.4, 1.5);
      }
      const mode = this.flight.mode();
      const fwdFrac = Math.max(0, this.flight.forwardSpeed) / Math.max(1, this.stats.topSpeed);
      const burn = mode === 'pulse' ? 0.6 : mode === 'boost' ? 0.35 : mode === 'spooling' ? 0.1 : 0.04 * fwdFrac;
      st.shipFuel = Math.max(0, st.shipFuel - burn * dt);
      if (autoFuelCell(st, this.stats.fuelCap)) {
        ctx.hud.toast(`FUEL CELL LOADED. ${st.inventory[ITEM.FUEL_CELL] ?? 0} LEFT.`, 'good', 3000);
        audio.play('levelup', 0.6);
      }
      if (!limp && st.shipFuel <= 0) {
        ctx.hud.toast('FUEL EMPTY. LIMP MODE: THRUSTERS AT 30%.', 'warn', 5000);
        audio.play('alert');
      }
    }

    // ---- gravity: black holes pull everything ----
    if (view.isBlackHole) {
      const d = Math.max(1, starD);
      const a = Math.min(400, GM_BLACKHOLE / (d * d));
      this.drift.addScaledVector(_v.copy(sp).multiplyScalar(-1 / d), a * dt);
      this.drift.multiplyScalar(Math.exp(-0.35 * dt));
      if (this.phase === 'fly' || this.phase === 'entry') sp.addScaledVector(this.drift, dt);
      const lens = Math.max(0, 1 - d / (view.sys.starRadius * 25));
      ctx.fx.glitch = Math.max(ctx.fx.glitch * Math.exp(-3 * dt), lens * 0.7);
      ctx.fx.tint = [0.85, 0.6, 1.15];
      ctx.fx.tintAmt = Math.max(ctx.fx.tintAmt, lens * 0.6);
      if (flying && d < view.horizon * 1.05) this.beginFling();
    } else {
      // stars burn
      if (flying && starK < 1.6) {
        this.damagePlayer(dt * 60 * (1.6 - starK));
        ctx.fx.tint = [1.4, 0.7, 0.3];
        ctx.fx.tintAmt = 0.6;
      }
      // glitch planets bend the picture as you near them
      let g = 0;
      for (const bv of view.bodies) if (bv.body.glitch) g = Math.max(g, 1 - sp.distanceTo(bv.group.position) / (bv.body.radius * 8));
      if (this.phase === 'fly') ctx.fx.glitch = Math.max(0, g) * 0.5 * (Math.random() < 0.85 ? 1 : 2);
    }

    // ---- phases ----
    switch (this.phase) {
      case 'entry':
        this.updateEntry(dt);
        break;
      case 'dock':
        this.updateDock(dt);
        break;
      case 'warpin':
        this.updateWarpIn(dt);
        break;
      case 'fling':
        this.updateFling(dt);
        break;
      case 'dead':
        this.phaseT += dt;
        if (this.phaseT > 3) this.respawn();
        break;
    }
    if (!this.view) return; // switched away

    // ---- input (fly only) ----
    if (flying && !panel) {
      if (input.pressed('KeyT')) this.cycleTarget();
      if (input.pressed('KeyG')) {
        this.saveLocation();
        ctx.switchMode({ mode: 'galaxy' });
        return;
      }
      if (input.pressed('KeyX')) this.jettison();
      if (input.pressed('KeyI') && corvetteActive(st.ship, st.corvette)) {
        if (hostilesNear) ctx.hud.toast('NOT WITH HOSTILES NEAR', 'warn', 2000);
        else {
          // the ship holds station while you walk its decks
          this.flight.reset();
          this.saveLocation();
          ctx.switchMode({ mode: 'surface', kind: 'ship', arrival: 'helm' });
          return;
        }
      }
      if (dockable >= 0 && input.pressed('KeyE')) this.beginDock(dockable);
      this.fireCd -= dt;
      const noGuns = this.stats.firepower <= 0;
      const mining = input.locked && (input.held(2) || (noGuns && input.held(0)));
      this.updateMining(dt, mining);
      if (input.held(0) && input.locked && !mining) {
        if (this.stats.firepower <= 0) {
          if (!this.noGunsShown) ctx.hud.toast('NO LASERS FITTED. BUILD SOME AT A SHIPYARD.', 'warn');
          this.noGunsShown = true;
        } else if (this.fireCd <= 0) {
          this.fireCd = 0.18;
          const fwd = _v.set(0, 0, 1).applyQuaternion(this.ship.quaternion);
          const from = _v2.copy(sp).addScaledVector(fwd, this.shipRadius() + 2);
          this.bolts.fire(from, fwd, PLAYER_BOLT_SPEED, 0xffe066, 4 + this.stats.firepower * 0.6, -1, this.flight.velocity);
          audio.play('laser', 0.5);
        }
      }
    } else this.updateMining(dt, false);

    // ---- world sim ----
    this.bumpCd -= dt;
    if (flying) this.collideRocks();
    if (this.beltShown < 0 && fieldDensity > 0.06) {
      this.beltShown = Math.max(0, view.asteroids.beltAt(sp));
      ctx.hud.toast(`ENTERING ${view.sys.asteroidBelts[this.beltShown].name.toUpperCase()}  ·  HOLD RMB TO MINE`, 'info', 3500);
    } else if (this.beltShown >= 0 && fieldDensity < 0.005) this.beltShown = -1;
    if (this.phase !== 'dead' && this.stats.shield > 0) {
      this.shieldDelay -= dt;
      if (this.shieldDelay <= 0) this.shield = Math.min(this.stats.shield, this.shield + this.stats.shield * 0.12 * dt);
      if (this.shield > this.stats.shield * 0.5) this.lowShieldWarned = false;
    }
    this.updateNpcs(dt);
    this.updateDistress(dt, hostilesNear);
    this.bolts.update(dt, (b, from) => this.boltHit(b, from));
    this.particles.update(dt);
    this.dust.update(sp, speed);
    this.updateCamera(dt);

    if (this.tunnel.active) {
      this.tunnel.lines.position.copy(this.camera.position);
      this.tunnel.lines.quaternion.copy(this.ship.quaternion);
    }

    this.locTimer += dt;
    if (this.locTimer > 1 && flying) {
      this.locTimer = 0;
      this.saveLocation();
    }
    // derelict freighter
    this.boardable = false;
    if (this.wreck) {
      const w = this.wreck;
      w.group.rotation.y += dt * 0.004;
      const blink = Math.floor(st.time * 1.5) % 3 === 0;
      for (const l of w.lights) l.visible = blink;
      const d = sp.distanceTo(w.group.position);
      this.boardable = flying && d < 260 && this.flight.speed() < DOCK_SPEED && !hostilesNear && dockable < 0;
      if (this.boardable && input.pressed('KeyE')) {
        this.flight.reset();
        this.saveLocation();
        ctx.switchMode({ mode: 'surface', kind: 'derelict', seed: w.info.seed, name: w.info.name, arrival: 'board' });
        return;
      }
    }
    // drifting cargo pods
    const scooped = this.pods.update(dt, this.ship, this.shipRadius(), flying && !hostilesNear && dockable < 0 && !this.flight.pulsing);
    if (scooped !== null) this.scoopPod(scooped);

    this.drawHud(dockable, blockReason, hostilesNear);
  }

  private beltOreText(ores: number[]): string {
    const names = ['STONE', 'FERROX', 'LUMITE', 'ICE', 'QUANTIUM'];
    return ores
      .map((w, i) => [w, i] as const)
      .filter(([w]) => w > 0)
      .sort((a, b) => b[0] - a[0])
      .slice(0, 3)
      .map(([, i]) => names[i])
      .join(' ');
  }

  /** Mining beam: hold to cut a rock; small rocks shatter, big ones lose chunks. */
  private updateMining(dt: number, held: boolean) {
    const view = this.view!;
    if (!held || this.phase !== 'fly') {
      this.beam.visible = false;
      this.mineTarget = null;
      this.mineProgress = Math.max(0, this.mineProgress - dt * 2);
      return;
    }
    const fwd = _v.set(0, 0, 1).applyQuaternion(this.ship.quaternion);
    const nose = _v2.copy(this.ship.position).addScaledVector(fwd, this.shipRadius() + 1);
    const hit = view.asteroids.raycast(nose, fwd, MINE_RANGE);
    const end = new THREE.Vector3();
    if (hit) end.copy(hit.rock.pos).addScaledVector(fwd, -hit.rock.scale * 0.6);
    else end.copy(nose).addScaledVector(fwd, MINE_RANGE * 0.6);
    // jittery segmented beam
    const arr = (this.beam.geometry.attributes.position as THREE.BufferAttribute).array as Float32Array;
    const segs = 6;
    let px = nose.x,
      py = nose.y,
      pz = nose.z;
    for (let i = 1; i <= segs; i++) {
      const k = i / segs;
      const j = i === segs ? 0 : 1.2;
      const nx = nose.x + (end.x - nose.x) * k + (Math.random() - 0.5) * j,
        ny = nose.y + (end.y - nose.y) * k + (Math.random() - 0.5) * j,
        nz = nose.z + (end.z - nose.z) * k + (Math.random() - 0.5) * j;
      arr.set([px, py, pz, nx, ny, nz], (i - 1) * 6);
      px = nx;
      py = ny;
      pz = nz;
    }
    this.beam.geometry.attributes.position.needsUpdate = true;
    this.beam.visible = true;
    (this.beam.material as THREE.LineBasicMaterial).color.setHex(hit ? (Math.random() < 0.5 ? 0x7dffe0 : 0xffffff) : 0x3a8a80);
    if (!hit) {
      // brief aim slips (bumps, drift) only bleed progress, they do not reset it
      this.mineTarget = null;
      this.mineProgress = Math.max(0, this.mineProgress - dt * 0.8);
      return;
    }
    if (this.mineKey !== hit.rock.a.key) {
      this.mineKey = hit.rock.a.key;
      this.mineProgress = 0;
    }
    this.mineTarget = hit.rock;
    const rock = hit.rock;
    const need = 0.8 + Math.min(1.2, rock.scale * 0.03);
    this.mineProgress += (dt * (this.stats.miningPower ?? 1)) / need;
    this.mineSparkT -= dt;
    const oc = ORE_COLORS[rock.a.ore] ?? [200, 200, 200];
    const ocHex = (oc[0] << 16) | (oc[1] << 8) | oc[2];
    if (this.mineSparkT <= 0) {
      this.mineSparkT = 0.08;
      this.particles.burst(end, ocHex, 5, 14, 0.4, 2);
      audio.play('mine', 0.35, 0.8 + Math.random() * 0.4);
    }
    if (this.mineProgress >= 1) {
      const st = this.ctx.state;
      const units = mineYield(rock.scale, rock.a.ore);
      st.inventory[rock.a.ore] = (st.inventory[rock.a.ore] ?? 0) + units;
      st.stats.mined += units;
      const shattered = view.asteroids.chip(rock);
      this.particles.burst(rock.pos, ocHex, shattered ? 40 : 18, shattered ? 26 : 16, shattered ? 1.4 : 0.9, 3);
      this.particles.burst(rock.pos, 0x8a8078, shattered ? 30 : 10, shattered ? 18 : 10, 1.8, 2);
      audio.play('pickup', 0.8);
      if (shattered) audio.play('explode', 0.25, 1.8);
      this.ctx.hud.toast(`+${units} ${goodName(rock.a.ore).toUpperCase()}${shattered ? '' : '  (rock cracked)'}`, 'good', 1800);
      this.mineProgress = 0;
      this.mineTarget = null;
      this.mineKey = '';
    }
  }

  /** Bump into rocks: push out, bounce, and hurt the hull when it was fast. */
  private collideRocks() {
    const sp = this.ship.position;
    const rr = this.shipRadius() * 0.8;
    this._rocks.length = 0;
    this.view!.asteroids.overlapping(sp, rr, this._rocks);
    for (const rock of this._rocks) {
      const n = _n.subVectors(sp, rock.pos);
      const d = n.length() || 1;
      n.divideScalar(d);
      const pen = rock.scale * 0.85 + rr - d;
      if (pen <= 0) continue;
      sp.addScaledVector(n, pen);
      const v = _v.copy(this.flight.velocity);
      const vn = v.dot(n);
      if (vn < 0) {
        v.addScaledVector(n, -1.5 * vn);
        v.multiplyScalar(0.7);
        this.flight.setVelocity(v);
        this.flight.throttle = Math.min(this.flight.throttle, 0.15);
        if (-vn > 14 && this.bumpCd <= 0) {
          this.bumpCd = 0.4;
          this.damagePlayer((-vn - 10) * 0.5 * Math.min(2, rock.scale / 10));
          this.particles.burst(_v2.copy(sp).addScaledVector(n, -rr), 0x9a9088, 14, 16, 0.7, 2);
          this.ctx.hud.toast('COLLISION', 'warn', 900);
        }
      }
    }
  }

  private limpStats(): ShipStats {
    const s = this.stats;
    return { ...s, topSpeed: Math.max(6, s.topSpeed * 0.3), boostSpeed: Math.max(6, s.topSpeed * 0.3), pulseSpeed: 0 };
  }

  private updateCamera(dt: number) {
    const r = this.shipRadius();
    const pulse = this.flight.pulsing;
    const desired = _v.set(0, r * 1.1, -r * (pulse ? 5 : 4)).applyQuaternion(this.ship.quaternion);
    this.camOffset.lerp(desired, 1 - Math.exp(-6 * dt));
    this.camera.position.copy(this.ship.position).add(this.camOffset);
    this.camera.up.set(0, 1, 0).applyQuaternion(this.ship.quaternion);
    this.camera.lookAt(_v2.set(0, r * 0.4, 30).applyQuaternion(this.ship.quaternion).add(this.ship.position));
    const fov = 70 + Math.min(18, this.flight.speed() / 60);
    if (Math.abs(this.camera.fov - fov) > 0.1 || this.camera.aspect !== innerWidth / innerHeight) {
      this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 4);
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
    }
  }

  // ---------------------------------------------------------------- transitions

  private beginEntry(body: number) {
    this.phase = 'entry';
    this.phaseT = 0;
    this.phaseData = { body };
    this.flight.stopPulse();
    audio.play('entry');
    this.ctx.hud.toast(`ENTERING ${this.view!.bodies[body].body.name.toUpperCase()} ATMOSPHERE`, 'info', 2000);
  }

  private updateEntry(dt: number) {
    const fx = this.ctx.fx;
    this.phaseT += dt;
    const k = Math.min(1, this.phaseT / 1.4);
    fx.flash = k * 0.95;
    fx.shake = 0.5 + k * 2;
    fx.tint = [1.5, 0.75, 0.35];
    fx.tintAmt = 0.3 + k * 0.5;
    const b = this.phaseData.body!;
    const bv = this.view!.bodies[b];
    const sp = this.ship.position;
    const r = bv.body.radius;
    const up = _n.subVectors(sp, bv.group.position).normalize();
    // air braking: bleed speed hard, then glide down at a shallow angle
    const vel = this.flight.velocity;
    vel.multiplyScalar(Math.exp(-3 * dt));
    const inward = -vel.dot(up);
    const maxSink = 18 + 30 * (1 - k);
    if (inward > maxSink) vel.addScaledVector(up, inward - maxSink);
    if (vel.lengthSq() < 30 * 30) {
      // keep some forward glide so the view keeps moving
      const tan = _v2.copy(vel).addScaledVector(up, -vel.dot(up));
      if (tan.lengthSq() < 1) tan.set(1, 0, 0).addScaledVector(up, -up.x);
      vel.addScaledVector(tan.normalize(), 30 * dt * 3);
      vel.addScaledVector(up, -12 * dt);
    }
    sp.addScaledVector(vel, dt);
    // never sink into the planet mesh: the surface view takes over well above it
    const floor = r * 1.05;
    const d = sp.distanceTo(bv.group.position);
    if (d < floor) {
      sp.copy(bv.group.position).addScaledVector(up, floor);
      const into = vel.dot(up);
      if (into < 0) vel.addScaledVector(up, -into);
    }
    // nose follows the glide path
    if (vel.lengthSq() > 1) {
      _m.lookAt(_v.copy(sp).add(vel), sp, up);
      _q.setFromRotationMatrix(_m);
      this.ship.quaternion.slerp(_q, Math.min(1, dt * 3));
    }
    if (k >= 1) {
      const [u, v] = this.view!.entryUV(b, this.ship.position);
      this.ctx.switchMode({ mode: 'surface', kind: 'body', body: b, arrival: 'entry', u, v });
    }
  }

  private beginDock(station: number) {
    this.phase = 'dock';
    this.phaseT = 0;
    this.phaseData = { station, from: this.ship.position.clone(), fromQ: this.ship.quaternion.clone() };
    this.flight.reset();
    audio.play('accept');
    this.ctx.hud.toast('DOCKING CLEARANCE GRANTED. AUTOPILOT ENGAGED.', 'good', 2500);
  }

  private updateDock(dt: number) {
    this.phaseT += dt;
    const T = 3;
    const k = Math.min(1, this.phaseT / T);
    const s = this.phaseData.station!;
    this.view!.stationMouth(s, _v, _n);
    const approach = _v2.copy(_v).addScaledVector(_n, 12);
    const inside = new THREE.Vector3().copy(_v).addScaledVector(_n, -12);
    const e = k * k * (3 - 2 * k);
    if (e < 0.6) this.ship.position.lerpVectors(this.phaseData.from!, approach, e / 0.6);
    else this.ship.position.lerpVectors(approach, inside, (e - 0.6) / 0.4);
    _m.lookAt(_v.copy(this.ship.position).sub(_n), this.ship.position, new THREE.Vector3(0, 1, 0));
    _q.setFromRotationMatrix(_m);
    this.ship.quaternion.slerpQuaternions(this.phaseData.fromQ!, _q, Math.min(1, e * 1.6));
    this.ctx.fx.flash = Math.max(0, (k - 0.85) * 6);
    if (k >= 1) {
      audio.play('dock');
      this.ctx.switchMode({ mode: 'surface', kind: 'station', station: s, arrival: 'dock' });
    }
  }

  private updateWarpIn(dt: number) {
    this.phaseT += dt;
    const T = 2;
    const k = Math.min(1, this.phaseT / T);
    this.tunnel.update(dt, 1 - k);
    const fwd = _v.set(0, 0, 1).applyQuaternion(this.ship.quaternion);
    this.ship.position.addScaledVector(fwd, (1 - k) * 1200 * dt);
    this.ctx.fx.tintAmt = 0.5 * (1 - k);
    if (k >= 1) {
      this.phase = 'fly';
      this.tunnel.stop();
      this.flight.setVelocity(fwd.multiplyScalar(this.stats.topSpeed * 0.5));
      this.flight.throttle = 0.5;
    }
  }

  private beginFling() {
    this.phase = 'fling';
    this.phaseT = 0;
    this.tunnel.start();
    audio.play('jumpfar');
    this.ctx.hud.center('EVENT HORIZON', true);
    const st = this.ctx.state;
    const gal = galaxy(st.galaxySeed);
    const here = gal[st.systemId];
    const far = gal.filter((s) => s.id !== here.id && distanceLy(s, here) > 60);
    this.phaseData = { target: (far[Math.floor(Math.random() * far.length)] ?? gal[(here.id + 1) % gal.length]).id };
    this.discover(`horizon:${st.galaxySeed}:${here.id}`, 'anomaly', `${here.name} Event Horizon`, 500);
  }

  private updateFling(dt: number) {
    this.phaseT += dt;
    const k = Math.min(1, this.phaseT / 2.2);
    this.tunnel.update(dt, k);
    this.ship.rotateZ(dt * (2 + k * 8));
    const fx = this.ctx.fx;
    fx.glitch = 0.6 + k * 0.4;
    fx.flash = k * k;
    fx.shake = 1 + k * 2;
    if (k >= 1) {
      const st = this.ctx.state;
      const from = st.systemId;
      this.ctx.hud.center('');
      this.ctx.setSystem(this.phaseData.target!);
      this.ctx.hud.toast('FLUNG ACROSS THE GALAXY.', 'warn', 5000);
      this.ctx.switchMode({ mode: 'space', from: 'warp', fromSystem: from });
    }
  }

  // ---------------------------------------------------------------- targeting + HUD

  private targetList(): TargetRef[] {
    const v = this.view!;
    const sp = this.ship.position;
    const ships = this.npcs
      .filter((n) => !n.dead && n.obj.position.distanceTo(sp) < Math.max(3000, this.stats.scanRange * 4))
      .sort((a, b) => a.obj.position.distanceTo(sp) - b.obj.position.distanceTo(sp))
      .map((n) => ({ kind: 'npc' as const, id: n.id }));
    return [
      ...ships,
      ...v.stations.map((s) => ({ kind: 'station' as const, index: s.index })),
      ...v.bodies.map((b) => ({ kind: 'body' as const, index: b.body.index })),
      ...v.sys.asteroidBelts.map((b) => ({ kind: 'belt' as const, index: b.index })),
    ];
  }

  private sameTarget(a: TargetRef | null, b: TargetRef): boolean {
    if (!a || a.kind !== b.kind) return false;
    return a.kind === 'npc' ? a.id === (b as { id: number }).id : (a as { index: number }).index === (b as { index: number }).index;
  }

  private cycleTarget() {
    const list = this.targetList();
    if (!list.length) return;
    const i = list.findIndex((t) => this.sameTarget(this.target, t));
    this.target = list[(i + 1) % list.length];
    audio.play('lock');
  }

  private targetPos(t: TargetRef): THREE.Vector3 | null {
    const v = this.view!;
    if (t.kind === 'body') return v.bodies[t.index]?.group.position ?? null;
    if (t.kind === 'station') return v.stations[t.index]?.group.position ?? null;
    if (t.kind === 'belt') return v.sys.asteroidBelts[t.index] ? v.asteroids.nearestPoint(t.index, this.ship.position, this.beltMark) : null;
    return this.npcById(t.id)?.obj.position ?? null;
  }

  private beltMark = new THREE.Vector3();

  private drawHud(dockable: number, blockReason: string, hostilesNear: boolean) {
    const ctx = this.ctx;
    const st = ctx.state;
    const v = this.view!;
    const sys = v.sys;
    const sp = this.ship.position;
    const mode = this.flight.mode();
    const modeLabel = st.shipFuel <= 0 ? 'LIMP' : mode === 'pulse' ? 'PULSE' : mode === 'spooling' ? `SPOOL ${Math.round(this.flight.pulseCharge * 100)}%` : mode === 'boost' ? 'BOOST' : 'THRUST';
    const cap = cargoCapacity(this.stats.cargo);
    for (const t of this.jobs.check(st)) ctx.hud.toast(`JOB READY: ${t.toUpperCase()}. HAND IT IN AT A CANTINA.`, 'good', 4500);
    ctx.hud.setLeft(
      [
        `${sys.name.toUpperCase()}  ${this.starText(sys)}`,
        `${FACTIONS[sys.faction].name.toUpperCase()}  DANGER ${'#'.repeat(Math.round(sys.danger * 5)).padEnd(5, '.')}${this.wanted ? '  WANTED' : ''}`,
        `SPD ${Math.round(this.flight.speed()).toString().padStart(4)} u/s   ${modeLabel}${!blockReason || mode === 'pulse' ? '' : '  [' + blockReason + ']'}`,
        `CR ${Math.floor(st.credits)}   CARGO ${cargoUsed(st.inventory)}/${cap}   WARP ${st.warpCells}`,
        `W/S THR  SHIFT BOOST  TAB PULSE  T TARGET  G MAP  X DROP  RMB MINE${corvetteActive(st.ship, st.corvette) ? '  I WALK INSIDE' : ''}`,
        ...(this.jobs.line(st) ? [this.jobs.line(st)!] : []),
      ].join('\n'),
    );
    // target panel
    let right = '';
    let lead: THREE.Vector3 | null = null;
    const t = this.target;
    if (t) {
      const p = this.targetPos(t);
      if (!p) this.target = null;
      else {
        const d = sp.distanceTo(p);
        if (t.kind === 'body') {
          const b = v.bodies[t.index].body;
          right = `TARGET  ${b.name.toUpperCase()}\n${b.kind.toUpperCase()}  ${b.params.archetype.toUpperCase()}${b.rings ? '  RINGED' : ''}${cavernous(b.params) ? '  CAVES' : ''}\nGRAV ${b.params.gravity}  HAZARD ${b.params.hazard.toUpperCase()}\nDIST ${fmtD(d - b.radius)}`;
        } else if (t.kind === 'station') {
          const s = sys.stations[t.index];
          right = `TARGET  ${s.name.toUpperCase()}\nSTATION  ${s.economy.toUpperCase()}  ${s.archetype.toUpperCase()}\nREP ${Math.round(st.reputation[sys.faction] ?? 0)}\nDIST ${fmtD(d)}`;
        } else if (t.kind === 'belt') {
          const b = sys.asteroidBelts[t.index];
          const inside = v.asteroids.beltAt(sp) === t.index;
          right = `TARGET  ${b.name.toUpperCase()}\n${b.kind === 'ring' ? 'ASTEROID BELT' : 'ASTEROID CLUSTER'}\nORE ${this.beltOreText(b.ores)}\n${inside ? 'INSIDE' : 'DIST ' + fmtD(d)}`;
        } else {
          const n = this.npcById(t.id)!;
          right = `TARGET  ${n.name.toUpperCase()}\n${n.role.toUpperCase()}  ${FACTIONS[n.faction].name.toUpperCase()}\nHULL ${Math.round((n.hull / n.hullMax) * 100)}%  SHLD ${Math.round((n.shield / Math.max(1, n.shieldMax)) * 100)}%\n${n.hostileToPlayer && !n.satisfied ? 'HOSTILE' : 'NEUTRAL'}  DIST ${fmtD(d)}`;
          if (this.stats.firepower > 0 && d < 1500) lead = _v.copy(n.obj.position).addScaledVector(n.vel, d / PLAYER_BOLT_SPEED).clone();
        }
      }
    }
    ctx.hud.setRight(right || 'NO TARGET\n[T] cycle');
    const bars: [string, number, ('amber' | 'cyan' | 'red')?][] = [[`HULL ${Math.round(st.shipHull * 100)}%`, st.shipHull, 'red']];
    if (this.stats.shield > 0) bars.push([`SHIELD`, this.shield / this.stats.shield, 'cyan']);
    bars.push([`FUEL ${Math.floor(st.shipFuel)}/${this.stats.fuelCap}`, st.shipFuel / Math.max(1, this.stats.fuelCap)]);
    bars.push(['BOOST', this.flight.boostMeter]);
    ctx.hud.setBars(bars);
    if (this.phase === 'fly' && this.mineTarget) {
      const r = this.mineTarget;
      ctx.hud.prompt(`MINING ${goodName(r.a.ore).toUpperCase()}  ${'#'.repeat(Math.round(this.mineProgress * 10)).padEnd(10, '.')}`);
    } else if (this.phase === 'fly') {
      if (dockable >= 0) ctx.hud.prompt(`[E] Request docking: ${sys.stations[dockable].name}`);
      else if (this.boardable) ctx.hud.prompt(`[E] Board the derelict ${this.wreck!.info.name}`);
      else if (hostilesNear && cargoUsed(st.inventory) > 0) ctx.hud.prompt('[X] Jettison cargo');
      else {
        // nearest station mouth guidance
        let near = '';
        for (const s of v.stations) {
          v.stationMouth(s.index, _v, _n);
          const d = sp.distanceTo(_v);
          if (d < DOCK_RANGE * 3 && this.flight.speed() >= DOCK_SPEED) near = 'Slow below 30 u/s near the hangar to dock';
          else if (d < DOCK_RANGE * 3) near = 'Fly closer to the lit hangar to dock';
        }
        ctx.hud.prompt(near || null);
      }
    } else ctx.hud.prompt(null);

    // overlay
    const blips: Blip[] = [];
    if (this.wreck) {
      const d = this.wreck.group.position.distanceTo(sp);
      const clean = this.wreckClean();
      blips.push({ pos: this.wreck.group.position, color: '#c87a5a', label: d < 6000 ? `Derelict ${this.wreck.info.name}${clean ? ' (searched)' : ''} ${fmtD(d)}` : undefined, kind: 'station', mark: true });
    }
    for (const p of this.pods.list) {
      const d = p.obj.position.distanceTo(sp);
      blips.push({ pos: p.obj.position, color: '#ffd27a', label: d < 2500 ? `Cargo pod ${fmtD(d)}` : undefined, kind: 'ship', mark: d < 2500 });
    }
    // labels only for the target and things close enough to matter, so the view stays readable
    v.bodies.forEach((bv) => {
      const d = sp.distanceTo(bv.group.position) - bv.body.radius;
      const selected = this.sameTarget(t, { kind: 'body', index: bv.body.index });
      const label = selected || d < 2500 ? `${bv.body.name} ${fmtD(d)}` : undefined;
      blips.push({ pos: bv.group.position, color: bv.body.glitch ? '#7dff8a' : '#ffb340', label, kind: 'body', mark: true, selected });
    });
    v.stations.forEach((sv) => {
      const selected = this.sameTarget(t, { kind: 'station', index: sv.index });
      const label = selected || sp.distanceTo(sv.group.position) < 2500 ? sys.stations[sv.index].name : undefined;
      blips.push({ pos: sv.group.position, color: '#7dff8a', label, kind: 'station', mark: true, selected });
    });
    sys.asteroidBelts.forEach((b) => {
      const selected = this.sameTarget(t, { kind: 'belt', index: b.index });
      if (!selected) return;
      blips.push({ pos: v.asteroids.nearestPoint(b.index, sp, new THREE.Vector3()), color: '#c8b89a', label: b.name, kind: 'body', mark: true, selected });
    });
    for (const n of this.npcs) {
      if (n.dead) continue;
      const hostile = n.hostileToPlayer && !n.satisfied;
      const color = hostile ? '#ff4f4f' : n.role === 'police' ? '#5ae8ff' : '#e8d8b0';
      const d = n.obj.position.distanceTo(sp);
      if (n.distress) {
        blips.push({ pos: n.obj.position, color: '#ffa040', label: `DISTRESS ${n.name} ${fmtD(d)}`, kind: 'ship', mark: true, selected: this.sameTarget(t, { kind: 'npc', id: n.id }) });
        continue;
      }
      blips.push({ pos: n.obj.position, color, label: n.name, kind: 'ship', mark: d < 2500, hostile, selected: this.sameTarget(t, { kind: 'npc', id: n.id }) });
    }
    this.overlay?.draw(this.camera, this.ship, blips, 3000, { lead, warn: v.isBlackHole && sp.length() < sys.starRadius * 12 ? 'GRAVITY WELL' : hostilesNear ? 'HOSTILES' : undefined });
  }
}
