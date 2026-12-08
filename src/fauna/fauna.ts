import * as THREE from 'three';
import { Rng, hash32, hashFloat } from '../core/rng';
import { B, BLOCKS } from '../core/blocks';
import { Names } from '../core/names';
import { CHUNK, type PlanetParams } from '../world/planet';
import { TerrainGen } from '../world/terrain';
import type { VoxelWorld } from '../world/world';
import { speciesForPlanet, type Species } from './species';
import { CreatureModel, animateRig, makeCreatureMaterials, type CreatureMaterials, type CreatureRig, type Pose } from './creatureMesh';

export { speciesForPlanet } from './species';
export type { Species } from './species';

// Creatures: herds spawn in loaded chunks near the player, run a tiny state machine,
// and despawn when left behind. Each rule is small; together they make a living place.

export interface ScanResult {
  kind: 'species' | 'flora' | 'mineral';
  /** Unique per planet + thing, for discovery bookkeeping. */
  key: string;
  name: string;
  description: string;
  value: number;
  species?: Species;
  block?: number;
  dist: number;
  position: THREE.Vector3;
}

type State = 'idle' | 'wander' | 'graze' | 'flee' | 'chase' | 'circle' | 'burrowed' | 'emerge' | 'sleep' | 'follow' | 'ridden';

interface Herd {
  id: number;
  key: string; // wrapped chunk key it was spawned from
  sp: Species;
  home: THREE.Vector3;
  members: Creature[];
}

interface Creature {
  sp: Species;
  rig: CreatureRig;
  herd: Herd;
  leader: boolean;
  pos: THREE.Vector3;
  vy: number;
  yaw: number;
  state: State;
  timer: number;
  target: THREE.Vector3;
  moveNow: number; // current speed, blocks/s
  t: number; // anim clock
  rng: Rng;
  highlight: number;
  nipCd: number;
  sink: number; // burrowers: 0 above ground .. 1 fully under
  angle: number; // flyers: circle angle
  alt: number;
  /** seconds of mining-beam exposure; past a threshold the creature bolts */
  stun?: number;
  /** seconds left during which it will not chase the player */
  scared?: number;
  /** fed by the player: follows them around and never attacks */
  tamed?: boolean;
}

/** Food a species takes from your hand: rock-eaters want Ferrox, everything else Caps. */
export function foodFor(sp: Species): number {
  return sp.diet === 'lithovore' ? B.FERROX : B.SHROOM;
}

/** Big enough to sit on. */
export function rideable(sp: Species): boolean {
  return !sp.flyer && !sp.burrower && sp.height >= 1.4 && sp.length >= 1.8;
}

const SPAWN_RADIUS = 4; // chunks
const DESPAWN_DIST = 6.5 * CHUNK; // blocks
const MAX_ALIVE = 40;

const FLORA_BLOCKS = new Set<number>([B.TRUNK0, B.CANOPY0, B.TRUNK1, B.CANOPY1, B.SHROOM]);
const MINERAL_BLOCKS = new Set<number>([B.FERROX, B.LUMITE, B.QUANTIUM, B.RIFT]);

export class FaunaManager {
  readonly species: Species[];
  private world: VoxelWorld;
  private planet: PlanetParams;
  private group = new THREE.Group();
  private mats: CreatureMaterials;
  private models = new Map<string, CreatureModel>();
  private terrain: TerrainGen;
  private herds = new Map<string, Herd>();
  private creatures: Creature[] = [];
  private W: number;
  private spawnTimer = 0;
  private damage = 0;
  private nextHerd = 1;
  private player = new THREE.Vector3();
  private time = 0;
  private tmp = new THREE.Vector3();

  constructor(opts: { world: VoxelWorld; planet: PlanetParams; scene: THREE.Object3D }) {
    this.world = opts.world;
    this.planet = opts.planet;
    this.species = speciesForPlanet(opts.planet);
    this.W = opts.planet.wrapChunks * CHUNK;
    this.mats = makeCreatureMaterials();
    this.terrain = new TerrainGen(opts.planet);
    this.group.name = 'fauna';
    opts.scene.add(this.group);
  }

  /** Number of live creatures (for debug HUDs). */
  get alive(): number {
    return this.creatures.length;
  }

  private model(sp: Species): CreatureModel {
    let m = this.models.get(sp.id);
    if (!m) {
      m = new CreatureModel(sp, this.mats);
      this.models.set(sp.id, m);
    }
    return m;
  }

  // ---------- spawning ----------
  private activeNow(sp: Species, daylight: number): boolean {
    if (sp.activity === 'diurnal') return daylight > 0.3;
    if (sp.activity === 'nocturnal') return daylight < 0.5;
    return true;
  }

  private spawnPass(daylight: number) {
    const pcx = Math.floor(this.player.x / CHUNK),
      pcz = Math.floor(this.player.z / CHUNK);
    const n = this.planet.wrapChunks;
    const density = Math.min(1.3, this.planet.faunaDensity);
    for (let dz = -SPAWN_RADIUS; dz <= SPAWN_RADIUS; dz++)
      for (let dx = -SPAWN_RADIUS; dx <= SPAWN_RADIUS; dx++) {
        if (this.creatures.length >= MAX_ALIVE) return;
        if (dx * dx + dz * dz > SPAWN_RADIUS * SPAWN_RADIUS) continue;
        if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) continue; // never pop into view right next to the player
        const ux = pcx + dx,
          uz = pcz + dz;
        const wcx = ((ux % n) + n) % n,
          wcz = ((uz % n) + n) % n;
        const key = wcx + ',' + wcz;
        if (this.herds.has(key)) continue;
        const h = hash32('fauna-spawn', this.planet.seed, wcx, wcz);
        if ((h % 1000) / 1000 > 0.22 * density) continue;
        const ox = ux * CHUNK + 2 + ((h >>> 10) % 12),
          oz = uz * CHUNK + 2 + ((h >>> 16) % 12);
        if (!this.world.isLoadedAt(ox, oz)) continue;
        const col = this.terrain.column(ox, oz);
        // pick a species: try a couple, first one whose biome and clock fit wins
        let sp: Species | null = null;
        for (let k = 0; k < 3 && !sp; k++) {
          const c = this.species[hash32(h, k) % this.species.length];
          if ((c.biome < 0 || c.biome === col.biome) && this.activeNow(c, daylight)) sp = c;
        }
        if (!sp) continue;
        const gy = this.groundAt(ox, oz);
        if (gy === null) continue;
        this.spawnHerd(sp, key, new THREE.Vector3(ox + 0.5, gy, oz + 0.5), h);
      }
  }

  private spawnHerd(sp: Species, key: string, home: THREE.Vector3, h: number) {
    const r = new Rng(hash32(h, 'herd'));
    const herd: Herd = { id: this.nextHerd++, key, sp, home, members: [] };
    const count = Math.min(r.int(sp.herd[0], sp.herd[1]), MAX_ALIVE - this.creatures.length);
    for (let i = 0; i < count; i++) {
      const p = home.clone();
      if (i > 0) {
        p.x += r.range(-4, 4);
        p.z += r.range(-4, 4);
      }
      const gy = this.groundAt(p.x, p.z);
      if (gy === null) continue;
      p.y = gy;
      const rig = this.model(sp).instantiate();
      const c: Creature = {
        sp,
        rig,
        herd,
        leader: herd.members.length === 0,
        pos: p,
        vy: 0,
        yaw: r.range(0, Math.PI * 2),
        state: sp.burrower ? 'burrowed' : sp.flyer ? 'circle' : 'idle',
        timer: r.range(0.5, 3),
        target: p.clone(),
        moveNow: 0,
        t: r.range(0, 10),
        rng: new Rng(hash32(h, i, 'ai')),
        highlight: 0,
        nipCd: 0,
        sink: sp.burrower ? 1 : 0,
        angle: r.range(0, Math.PI * 2),
        alt: sp.flyer ? r.range(7, 15) : 0,
      };
      if (sp.flyer) c.pos.y += c.alt;
      herd.members.push(c);
      this.creatures.push(c);
      this.group.add(rig.root);
    }
    if (herd.members.length) this.herds.set(key, herd);
  }

  private despawn(c: Creature) {
    this.group.remove(c.rig.root);
    const h = c.herd;
    h.members.splice(h.members.indexOf(c), 1);
    if (h.members.length === 0) this.herds.delete(h.key);
    else if (c.leader) h.members[0].leader = true;
  }

  // ---------- world queries ----------
  /** Standing height at a column, or null if unloaded / liquid. With fromY, the ground at or below it (so walkers pass under floating isles). */
  private groundAt(x: number, z: number, fromY?: number): number | null {
    const sy = fromY === undefined ? this.world.surfaceY(x, z) : this.world.groundBelow(x, z, fromY);
    if (sy < 0) return null;
    const b = this.world.getBlock(x, sy, z);
    if (b > 0 && BLOCKS[b]?.liquid) return null;
    return sy + 1;
  }

  private wrapNear(p: THREE.Vector3) {
    const half = this.W / 2;
    if (p.x - this.player.x > half) p.x -= this.W;
    else if (p.x - this.player.x < -half) p.x += this.W;
    if (p.z - this.player.z > half) p.z -= this.W;
    else if (p.z - this.player.z < -half) p.z += this.W;
  }

  // ---------- update ----------
  update(dt: number, playerPos: THREE.Vector3, daylight: number): void {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    this.damage = 0;
    this.player.copy(playerPos);
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 0.5;
      this.spawnPass(daylight);
    }
    for (let i = this.creatures.length - 1; i >= 0; i--) {
      const c = this.creatures[i];
      this.wrapNear(c.pos);
      for (const h of [c.herd.home, c.target]) this.wrapNear(h);
      const dx = c.pos.x - playerPos.x,
        dz = c.pos.z - playerPos.z;
      if (dx * dx + dz * dz > DESPAWN_DIST * DESPAWN_DIST && !c.tamed) {
        this.despawn(c);
        this.creatures.splice(i, 1);
        continue;
      }
      this.think(c, dt, daylight);
      this.move(c, dt);
      this.pose(c, dt);
    }
  }

  private think(c: Creature, dt: number, daylight: number) {
    const sp = c.sp;
    const r = c.rng;
    const pd = Math.hypot(c.pos.x - this.player.x, c.pos.z - this.player.z);
    const playerUp = this.player.y - c.pos.y;
    c.timer -= dt;
    c.nipCd -= dt;
    const awake = this.activeNow(sp, daylight);

    if (sp.flyer) {
      c.state = 'circle';
      return;
    }
    if (c.tamed) {
      if (c.state === 'ridden') return; // steered by ride()
      // trot after the player, settle when close
      if (pd > 3.5) {
        c.state = 'follow';
        c.target.set(this.player.x, c.pos.y, this.player.z);
      } else if (c.state === 'follow') {
        c.state = 'idle';
        c.timer = r.range(1, 3);
      } else if (c.timer <= 0) {
        c.state = r.chance(0.5) ? 'graze' : 'idle';
        c.timer = r.range(1, 4);
      }
      // a companion left far behind catches up
      if (pd > 40) {
        c.pos.set(this.player.x + 2, this.player.y + 1, this.player.z + 2);
        c.vy = 0;
      }
      return;
    }
    if (c.state === 'burrowed') {
      if (pd < 10 && pd > 3 && awake) {
        c.state = 'emerge';
        c.timer = 0.6;
      }
      return;
    }
    if (c.state === 'emerge') {
      if (c.timer <= 0) {
        c.state = sp.aggressive ? 'chase' : 'idle';
        c.timer = r.range(1, 3);
      }
      return;
    }
    if (!awake && c.state !== 'flee' && c.state !== 'chase') {
      if (c.state !== 'sleep') {
        c.state = 'sleep';
        c.timer = 999;
      }
      if (pd < 2.5) {
        c.state = 'flee';
        c.timer = 3;
      }
      return;
    }
    if (c.state === 'sleep' && awake) {
      c.state = 'idle';
      c.timer = r.range(0.5, 2);
    }

    // reactions to the player override routine
    const fleeR = sp.temperament === 'skittish' ? 11 : sp.temperament === 'grazer' ? 4.5 : sp.temperament === 'burrower' ? 3 : 0;
    if (c.scared) c.scared = Math.max(0, c.scared - dt);
    const chaseR = c.scared ? 0 : sp.temperament === 'pack' ? 15 : sp.aggressive ? 8 : 0;
    if (chaseR && pd < chaseR && Math.abs(playerUp) < 6) {
      c.state = 'chase';
      c.timer = 4;
    } else if (fleeR && pd < fleeR && c.state !== 'flee') {
      if (sp.burrower) {
        c.state = 'burrowed';
        return;
      }
      c.state = 'flee';
      c.timer = r.range(2.5, 4);
      // herd mates catch the panic
      for (const m of c.herd.members) if (m !== c && m.state !== 'flee' && m.state !== 'sleep') ((m.state = 'flee'), (m.timer = r.range(2, 3.5)));
    }

    switch (c.state) {
      case 'chase': {
        c.target.set(this.player.x, c.pos.y, this.player.z);
        const reach = 1.2 + sp.length * 0.5;
        if (pd < reach && c.nipCd <= 0 && Math.abs(playerUp) < 2.5) {
          this.damage += sp.damage;
          c.nipCd = 1.2;
          c.vy = 4; // little hop as it nips
        }
        if (pd > chaseR * 1.8 || c.timer <= 0) {
          if (pd > chaseR) {
            c.state = 'wander';
            c.timer = r.range(2, 5);
          } else c.timer = 2;
        }
        break;
      }
      case 'flee': {
        const ax = c.pos.x - this.player.x,
          az = c.pos.z - this.player.z;
        const l = Math.hypot(ax, az) || 1;
        c.target.set(c.pos.x + (ax / l) * 8, c.pos.y, c.pos.z + (az / l) * 8);
        if (c.timer <= 0 && pd > fleeR) {
          c.state = 'idle';
          c.timer = r.range(1, 3);
        }
        break;
      }
      case 'idle':
        if (c.timer <= 0) {
          const roll = r.next();
          if (roll < 0.5) {
            c.state = 'wander';
            this.pickWander(c);
            c.timer = r.range(3, 7);
          } else if (roll < 0.8 && sp.diet !== 'carnivore') {
            c.state = 'graze';
            c.timer = r.range(2, 5);
          } else c.timer = r.range(1, 3);
          if (sp.burrower && r.chance(0.15)) c.state = 'burrowed';
        }
        break;
      case 'graze':
        if (c.timer <= 0) {
          c.state = 'idle';
          c.timer = r.range(0.5, 2);
        }
        break;
      case 'wander': {
        const tx = c.target.x - c.pos.x,
          tz = c.target.z - c.pos.z;
        if (tx * tx + tz * tz < 0.5 || c.timer <= 0) {
          c.state = r.chance(0.5) ? 'graze' : 'idle';
          c.timer = r.range(1, 4);
        }
        break;
      }
    }
  }

  private pickWander(c: Creature) {
    const r = c.rng;
    const leader = c.herd.members.find((m) => m.leader);
    // followers drift toward the leader, leaders roam around home
    const anchor = !c.leader && leader ? leader.pos : c.herd.home;
    const rad = c.leader ? 10 : 4;
    c.target.set(anchor.x + r.range(-rad, rad), c.pos.y, anchor.z + r.range(-rad, rad));
  }

  private move(c: Creature, dt: number) {
    const sp = c.sp;
    if (sp.flyer) {
      const center = c.herd.home;
      const rad = 6 + (c.herd.members.indexOf(c) % 3) * 2;
      c.angle += (sp.speed / rad) * dt;
      // panic: climb when the player is right below
      const pd = Math.hypot(c.pos.x - this.player.x, c.pos.z - this.player.z);
      const tx = center.x + Math.cos(c.angle) * rad,
        tz = center.z + Math.sin(c.angle) * rad;
      const g = this.groundAt(tx, tz) ?? this.world.surfaceY(tx, tz) + 1;
      const ty = Math.max(g, 1) + c.alt + (pd < 6 ? 6 : 0) + Math.sin(this.time * 0.8 + c.angle) * 1.5;
      const ox = c.pos.x,
        oz = c.pos.z;
      c.pos.x += (tx - c.pos.x) * Math.min(1, dt * 2);
      c.pos.z += (tz - c.pos.z) * Math.min(1, dt * 2);
      c.pos.y += (ty - c.pos.y) * Math.min(1, dt * 1.2);
      const vx = c.pos.x - ox,
        vz = c.pos.z - oz;
      if (vx * vx + vz * vz > 1e-6) c.yaw = turn(c.yaw, Math.atan2(vx, vz), dt * 6);
      c.moveNow = Math.hypot(vx, vz) / Math.max(dt, 1e-4);
      return;
    }
    // burrow sink/emerge
    const wantSink = c.state === 'burrowed' ? 1 : 0;
    c.sink += Math.sign(wantSink - c.sink) * Math.min(Math.abs(wantSink - c.sink), dt * 1.8);

    let speed = 0;
    if (c.state === 'wander') speed = sp.speed * 0.45;
    else if (c.state === 'follow') speed = sp.speed * (Math.hypot(c.target.x - c.pos.x, c.target.z - c.pos.z) > 10 ? 1.6 : 0.9);
    else if (c.state === 'ridden') speed = this.rideSpeed;
    else if (c.state === 'flee') speed = sp.speed * 1.5;
    else if (c.state === 'chase') speed = sp.speed * 1.25;
    c.moveNow += (speed - c.moveNow) * Math.min(1, dt * 5);

    const reachY = c.pos.y + 2.5; // highest ledge a walker can reach
    const gHere = this.groundAt(c.pos.x, c.pos.z, reachY);
    if (c.moveNow > 0.05) {
      const tx = c.target.x - c.pos.x,
        tz = c.target.z - c.pos.z;
      const l = Math.hypot(tx, tz);
      if (l > 0.1) c.yaw = turn(c.yaw, Math.atan2(tx, tz), dt * (c.state === 'flee' ? 10 : 5));
      const step = c.moveNow * dt;
      const nx = c.pos.x + Math.sin(c.yaw) * step,
        nz = c.pos.z + Math.cos(c.yaw) * step;
      const g = this.groundAt(nx, nz, reachY);
      const climb = g === null ? Infinity : g - c.pos.y;
      const onGround = gHere !== null && c.pos.y <= gHere + 0.05;
      if (climb <= 1.05) {
        c.pos.x = nx;
        c.pos.z = nz;
      } else if (climb <= 2.05 && onGround) {
        c.vy = 7.5; // hop up the ledge
        c.pos.x = nx;
        c.pos.z = nz;
      } else {
        // wall or water: give up on this target
        c.yaw += Math.PI * (0.5 + c.rng.next());
        if (c.state === 'wander') this.pickWander(c);
        if (c.state === 'ridden') c.yaw -= Math.PI * (0.5 + c.rng.next()); // riders steer, don't spin
      }
    }
    // gravity + ground snap
    const g = this.groundAt(c.pos.x, c.pos.z, c.pos.y + 2.5);
    if (g === null) {
      c.vy = 0; // unloaded or liquid underfoot: hold still
      return;
    }
    c.vy -= this.planet.gravity * dt;
    c.pos.y += c.vy * dt;
    if (c.pos.y < g) {
      // stepped up or landed: ease onto the block instead of popping
      c.pos.y = Math.max(g - 0.6, Math.min(g, c.pos.y + dt * 10));
      if (c.vy < 0) c.vy = 0;
    }
  }

  private pose(c: Creature, dt: number) {
    const sp = c.sp;
    c.t += dt;
    c.highlight = Math.max(0, c.highlight - dt);
    const rel = Math.min(1.5, c.moveNow / Math.max(0.1, sp.speed));
    let pose: Pose = 'idle';
    if (sp.flyer) pose = 'fly';
    else if (c.state === 'sleep') pose = 'sleep';
    else if (c.state === 'graze') pose = 'graze';
    else if (c.state === 'burrowed') pose = 'burrowed';
    else if (rel > 0.9) pose = 'run';
    else if (rel > 0.05) pose = 'walk';
    animateRig(c.rig, sp, c.t, rel, pose);
    const root = c.rig.root;
    root.position.copy(c.pos);
    root.position.y -= c.sink * (sp.height + 0.2);
    root.visible = c.sink < 0.98;
    // scanned: a happy little bounce
    if (c.highlight > 0) root.position.y += Math.abs(Math.sin(c.highlight * 10)) * Math.max(0.25, sp.height * 0.3);
    // glitch fauna stutter now and then
    if (sp.glitch && hashFloat(Math.floor(this.time * 8), sp.seed, c.herd.id) < 0.04) root.position.x += 0.3;
    root.rotation.y = c.yaw;
    if (sp.flyer) root.rotation.z = -Math.sin(this.time + c.angle) * 0.2;
  }

  // ---------- scanning ----------
  /**
   * Mining beam on a creature: after ~0.6 s of exposure it panics and runs, and leaves the player alone for a while.
   * Returns true when the beam is on a creature (in front of any block).
   */
  private companion: Creature | null = null;
  private rideSpeed = 0;

  /** What the player is looking at, for feeding: name, food it wants, already tamed. */
  feedTarget(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): { name: string; food: number; tamed: boolean; rideable: boolean } | null {
    const c = this.pick(origin, dir, maxDist);
    if (!c || c.sp.flyer) return null;
    return { name: c.sp.name, food: foodFor(c.sp), tamed: !!c.tamed, rideable: rideable(c.sp) };
  }

  /** Feed the creature on the ray: it becomes your companion (replacing any earlier one). */
  feed(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): string | null {
    const c = this.pick(origin, dir, maxDist);
    if (!c || c.sp.flyer) return null;
    if (this.companion && this.companion !== c) {
      this.companion.tamed = false;
      this.companion.state = 'idle';
    }
    c.tamed = true;
    c.scared = 0;
    c.state = 'idle';
    c.timer = 1;
    c.vy = 4; // happy hop
    c.highlight = 1;
    this.companion = c;
    return c.sp.name;
  }

  /** Your companion, if it is big enough to ride and within reach. */
  mountable(p: THREE.Vector3, reach = 3): boolean {
    const c = this.companion;
    return !!c && rideable(c.sp) && Math.hypot(c.pos.x - p.x, c.pos.z - p.z) < reach + c.sp.length * 0.5 && Math.abs(c.pos.y - p.y) < 2.5;
  }

  /**
   * Steer the companion while riding: dir is a world-space heading (x, z), 0 length to stand.
   * Returns the saddle position for the rider, or null when there is no companion.
   */
  ride(dirX: number, dirZ: number, sprint: boolean, out: THREE.Vector3): THREE.Vector3 | null {
    const c = this.companion;
    if (!c) return null;
    c.state = 'ridden';
    const l = Math.hypot(dirX, dirZ);
    this.rideSpeed = l > 0.01 ? c.sp.speed * (sprint ? 2.4 : 1.4) + 2 : 0;
    if (l > 0.01) c.target.set(c.pos.x + (dirX / l) * 6, c.pos.y, c.pos.z + (dirZ / l) * 6);
    return out.set(c.pos.x, c.pos.y + c.sp.height + 0.2, c.pos.z);
  }

  dismount() {
    if (this.companion) {
      this.companion.state = 'idle';
      this.companion.timer = 2;
    }
    this.rideSpeed = 0;
  }

  get companionPos(): THREE.Vector3 | null {
    return this.companion?.pos ?? null;
  }

  get companionName(): string | null {
    return this.companion?.sp.name ?? null;
  }

  zap(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, dt: number): boolean {
    const c = this.pick(origin, dir, maxDist);
    if (!c) return false;
    c.highlight = 2;
    c.stun = (c.stun ?? 0) + dt;
    if (c.stun > 0.6) {
      c.stun = 0;
      c.state = 'flee';
      c.timer = 6;
      c.scared = 12;
    }
    return true;
  }

  private pick(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): Creature | null {
    const d = this.tmp.copy(dir).normalize();
    let best: Creature | null = null;
    let bestT = maxDist;
    const toC = new THREE.Vector3();
    for (const c of this.creatures) {
      if (c.sink > 0.9) continue;
      const rad = Math.max(0.6, Math.max(c.sp.length, c.sp.height, c.sp.width) * 0.5);
      toC.set(c.pos.x, c.pos.y + c.sp.height * 0.5 - c.sink * c.sp.height, c.pos.z);
      const half = this.W / 2;
      if (toC.x - origin.x > half) toC.x -= this.W;
      else if (toC.x - origin.x < -half) toC.x += this.W;
      if (toC.z - origin.z > half) toC.z -= this.W;
      else if (toC.z - origin.z < -half) toC.z += this.W;
      toC.sub(origin);
      const t = toC.dot(d);
      if (t < 0 || t > bestT) continue;
      if (toC.lengthSq() - t * t <= rad * rad) {
        best = c;
        bestT = t;
      }
    }
    const hit = this.world.raycast(origin, d, maxDist);
    return best && (!hit || hit.dist >= bestT - 0.5) ? best : null;
  }

  scan(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): ScanResult | null {
    const d = this.tmp.copy(dir).normalize();
    let best: Creature | null = null;
    let bestT = maxDist;
    const toC = new THREE.Vector3();
    for (const c of this.creatures) {
      if (c.sink > 0.9) continue;
      const rad = Math.max(0.6, Math.max(c.sp.length, c.sp.height, c.sp.width) * 0.5);
      toC.set(c.pos.x, c.pos.y + c.sp.height * 0.5 - c.sink * c.sp.height, c.pos.z);
      // shift creature centre into the same unwrapped copy as the ray origin
      const half = this.W / 2;
      if (toC.x - origin.x > half) toC.x -= this.W;
      else if (toC.x - origin.x < -half) toC.x += this.W;
      if (toC.z - origin.z > half) toC.z -= this.W;
      else if (toC.z - origin.z < -half) toC.z += this.W;
      toC.sub(origin);
      const t = toC.dot(d);
      if (t < 0 || t > bestT) continue;
      const perp2 = toC.lengthSq() - t * t;
      if (perp2 <= rad * rad) {
        best = c;
        bestT = t;
      }
    }
    const hit = this.world.raycast(origin, d, maxDist);
    if (best && (!hit || hit.dist >= bestT - 0.5)) {
      best.highlight = 2;
      const sp = best.sp;
      return {
        kind: 'species',
        key: `fauna:${this.planet.seed}:${sp.id}`,
        name: sp.name,
        description: sp.description,
        value: sp.value,
        species: sp,
        dist: bestT,
        position: best.pos.clone(),
      };
    }
    if (!hit) return null;
    const b = hit.block;
    const kind = FLORA_BLOCKS.has(b) ? 'flora' : MINERAL_BLOCKS.has(b) ? 'mineral' : null;
    if (!kind) return null;
    const h = hash32(kind, this.planet.seed, b);
    const r = new Rng(h);
    const name = Names.generic(h) + ' ' + (kind === 'flora' ? floraNoun(b, r) : mineralNoun(b, r));
    const value = kind === 'flora' ? 15 + (h % 26) : Math.round(BLOCKS[b].value * 2 + 10 + (h % 15));
    return {
      kind,
      key: `${kind}:${this.planet.seed}:${b}`,
      name,
      description: kind === 'flora' ? floraLine(b, r) : mineralLine(b, r),
      value,
      block: b,
      dist: hit.dist,
      position: new THREE.Vector3(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5),
    };
  }

  /** Damage dealt to the player by creatures during the last update(). 0 normally. */
  attackDamage(): number {
    return this.damage;
  }

  dispose(): void {
    for (const c of this.creatures) this.group.remove(c.rig.root);
    this.creatures.length = 0;
    this.herds.clear();
    for (const m of this.models.values()) m.dispose();
    this.models.clear();
    this.mats.dispose();
    this.group.removeFromParent();
  }
}

function turn(a: number, b: number, k: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * Math.min(1, k);
}

function floraNoun(b: number, r: Rng): string {
  if (b === B.SHROOM) return r.pick(['Cap', 'Puffcap', 'Gillstool']);
  if (b === B.CANOPY0 || b === B.CANOPY1) return r.pick(['Frond', 'Leafcrown', 'Canopy']);
  return r.pick(['Stalk', 'Reedtree', 'Spine']);
}
function floraLine(b: number, r: Rng): string {
  const a = r.pick(['Slow-growing.', 'Hardy.', 'Seasonal.', 'Thirsty.', 'Sun-tracking.']);
  const c =
    b === B.SHROOM
      ? r.pick(['Releases spores at dusk.', 'Spongy and faintly warm.', 'Glows when bruised.'])
      : r.pick(['Roots reach the bedrock.', 'Sap tastes of iron.', 'Grazers love it.', 'Hums in strong wind.']);
  return `${a} ${c}`;
}
function mineralNoun(b: number, r: Rng): string {
  if (b === B.QUANTIUM) return 'Lattice';
  if (b === B.RIFT) return r.pick(['Shard', 'Prism', 'Geode']);
  if (b === B.LUMITE) return r.pick(['Glowstone', 'Lode']);
  return r.pick(['Ore', 'Vein', 'Seam']);
}
function mineralLine(b: number, r: Rng): string {
  const base = BLOCKS[b]?.name ?? 'Mineral';
  const extra =
    b === B.QUANTIUM
      ? 'Bends local spacetime. Warp-grade.'
      : b === B.RIFT
        ? 'Resonates near rift zones.'
        : b === B.LUMITE
          ? 'Stores sunlight as heat. Good fuel.'
          : r.pick(['Common, useful.', 'Dense and magnetic.', 'Smelts clean.']);
  return `${base}. ${extra}`;
}
