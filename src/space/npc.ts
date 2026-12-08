import * as THREE from 'three';
import { Rng, hash32 } from '../core/rng';
import { Names } from '../core/names';
import type { ShipBlueprint, ShipBlock, ShipPartId } from '../ship/types';
import { buildShipMesh, disposeShipMesh, setExhaust } from '../ship/shipMesh';

// NPC ships. Three roles that combine into emergent fights:
//   trader  - flies station <-> planet routes, flees when shot
//   pirate  - hunts the player (or traders when the player is far), hails first
//   police  - patrols near stations, attacks pirates and anyone flagged as wanted
// Each ship is a seeded mini-blueprint built from real ship parts.

export type NpcRole = 'trader' | 'pirate' | 'police';

export interface Npc {
  id: number;
  role: NpcRole;
  name: string;
  faction: number;
  obj: THREE.Group;
  vel: THREE.Vector3;
  hull: number;
  hullMax: number;
  shield: number;
  shieldMax: number;
  speed: number; // cruise
  turn: number; // rad/s
  firepower: number;
  cooldown: number;
  radius: number;
  target: number | 'player' | null; // npc id or player
  dest: THREE.Vector3; // route destination
  destKind: 'station' | 'body' | 'patrol' | 'none';
  destIndex: number;
  hostileToPlayer: boolean;
  hailed: boolean;
  fleeing: number; // seconds left
  lastHit: number;
  cargoValue: number;
  dead: boolean;
  satisfied: boolean; // pirates who got your cargo leave
  /** A trader stalled and calling for help (holds position until rescued). */
  distress?: boolean;
  /** Fighter swinging out after a strafing pass, before turning in for the next one. */
  breakOff?: boolean;
}

// paint indices into ship/blueprint PAINTS: bone, tangerine, teal, mustard, brick, navy, olive, white, graphite, violet
const FACTION_PAINT = [5, 1, 6, 9];

function mirror(cells: ShipBlock[]): ShipBlock[] {
  const out = cells.slice();
  for (const c of cells) {
    if (c.x === 0) continue;
    let dir = c.dir;
    if (dir === 0) dir = 1;
    else if (dir === 1) dir = 0;
    out.push({ ...c, x: -c.x, dir });
  }
  return out;
}

/** A small seeded ship. Traders are long and boxy, pirates spiky with guns, police sleek with shields. */
export function npcBlueprint(seed: number, role: NpcRole, faction: number): ShipBlueprint {
  const r = new Rng(hash32('npc-bp', seed));
  const paint = role === 'pirate' ? r.pick([4, 8, 9]) : role === 'police' ? FACTION_PAINT[faction] ?? 5 : r.pick([0, 2, 3, 7, 1]);
  const accent = role === 'pirate' ? 8 : r.pick([0, 7, 3]);
  const cells: ShipBlock[] = [];
  const add = (x: number, y: number, z: number, part: ShipPartId, dir?: number, color?: number) => cells.push({ x, y, z, part, dir, color });
  const len = role === 'trader' ? r.int(5, 8) : r.int(4, 6);
  const nose = len - 1;
  for (let z = 0; z < len; z++) add(0, 0, z, z === nose && role !== 'trader' ? 'armor' : 'hull', undefined, z % 3 === 0 ? accent : paint);
  add(0, 1, nose - 1, 'cockpit');
  add(0, 1, nose - 2, 'reactor');
  add(0, -1, 0, 'fuel');
  add(0, 0, -1, 'thruster', 5);
  if (role === 'trader') {
    const w = r.int(1, 2);
    for (let z = 1; z < len - 2; z++) for (let x = 1; x <= w; x++) add(x, 0, z, 'cargo');
    for (let z = 1; z < len - 3; z++) add(0, 1, z, 'cargo');
    add(1, 0, 0, 'hull', undefined, paint);
    add(1, 0, -1, 'thruster', 5);
    add(w + 1, 0, 2, 'light');
  } else {
    const span = role === 'pirate' ? r.int(2, 4) : r.int(2, 3);
    for (let x = 1; x <= span; x++) add(x, 0, Math.max(0, 2 - x + r.int(0, 1)), 'wing', undefined, x === span ? accent : paint);
    add(1, 0, nose, 'laser', 4);
    add(1, 0, 0, 'hull', undefined, paint);
    add(1, 0, -1, 'thruster', 5);
    if (role === 'police') {
      add(0, 2, nose - 2, 'shield');
      add(span + 1, 0, 1, 'light');
    } else {
      add(0, 2, 1, 'wing', undefined, accent);
      if (r.chance(0.5)) add(2, 1, 1, 'laser', 4);
    }
  }
  return { name: role, blocks: mirror(cells) };
}

let nextId = 1;

export function spawnNpc(role: NpcRole, faction: number, seed: number, danger: number): Npc {
  const bp = npcBlueprint(seed, role, faction);
  const obj = buildShipMesh(bp);
  const radius = Math.max(3, (obj.userData.radius as number) ?? 4);
  const r = new Rng(hash32('npc-stats', seed));
  const base = role === 'trader' ? { hull: 90, shield: 20, speed: 55, turn: 1.0, fire: 0 } : role === 'pirate' ? { hull: 60, shield: 30, speed: 75, turn: 1.6, fire: 7 } : { hull: 110, shield: 70, speed: 80, turn: 1.7, fire: 9 };
  const scale = role === 'pirate' ? 0.8 + danger * 0.7 : 1;
  const lang = Names.generic(seed);
  const name = role === 'trader' ? `${lang} Freight` : role === 'pirate' ? `${lang} the ${r.pick(['Grim', 'Red', 'Hungry', 'Loud', 'Bent', 'Quiet'])}` : `Patrol ${lang}`;
  return {
    id: nextId++,
    role,
    name,
    faction,
    obj,
    vel: new THREE.Vector3(),
    hull: base.hull * scale,
    hullMax: base.hull * scale,
    shield: base.shield * scale,
    shieldMax: base.shield * scale,
    speed: base.speed * r.range(0.9, 1.15),
    turn: base.turn,
    firepower: base.fire * scale,
    cooldown: r.range(0.5, 1.5),
    radius,
    target: null,
    dest: new THREE.Vector3(),
    destKind: 'none',
    destIndex: -1,
    hostileToPlayer: role === 'pirate',
    hailed: false,
    fleeing: 0,
    lastHit: -99,
    cargoValue: role === 'trader' ? r.int(150, 600) : role === 'pirate' ? r.int(80, 300) : 50,
    dead: false,
    satisfied: false,
  };
}

const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _up = new THREE.Vector3(0, 1, 0);
const _fwd = new THREE.Vector3();
const _to = new THREE.Vector3();

/** Steer toward a point at a given speed; returns distance to it. */
export function steer(n: Npc, goal: THREE.Vector3, speed: number, dt: number): number {
  _to.subVectors(goal, n.obj.position);
  const dist = _to.length();
  if (dist > 0.001) {
    // look rotation: +Z toward goal
    _m.lookAt(goal, n.obj.position, _up);
    _q.setFromRotationMatrix(_m);
    const ang = n.obj.quaternion.angleTo(_q);
    if (ang > 1e-4) n.obj.quaternion.rotateTowards(_q, n.turn * dt);
  }
  _fwd.set(0, 0, 1).applyQuaternion(n.obj.quaternion);
  const desired = _fwd.multiplyScalar(speed);
  n.vel.lerp(desired, 1 - Math.exp(-1.5 * dt));
  n.obj.position.addScaledVector(n.vel, dt);
  setExhaust(n.obj, Math.min(1, n.vel.length() / Math.max(1, n.speed)), speed > n.speed * 1.5 ? 1 : 0);
  return dist;
}

export function forwardOf(n: Npc, out = new THREE.Vector3()): THREE.Vector3 {
  return out.set(0, 0, 1).applyQuaternion(n.obj.quaternion);
}

export function disposeNpc(n: Npc) {
  n.obj.removeFromParent();
  disposeShipMesh(n.obj);
}
