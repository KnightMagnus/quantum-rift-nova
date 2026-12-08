import * as THREE from 'three';
import { Rng, hash32 } from '../core/rng';
import { applyCurvature } from '../world/voxelMaterial';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Blocky figures for the player's suit and station crowds. Every part is a box with flat Lambert colour,
// pivoted at the joint so a single walk phase swings arms and legs. Height is about 1.8 blocks.

export type Species = 'human' | 'tall' | 'stout' | 'drone';

export interface HumanoidLook {
  species: Species;
  suit: number; // main colour
  trim: number; // stripes, boots, gloves
  skin: number; // face / head for unhelmeted figures
  visor: number;
  helmet: boolean;
  pack: boolean;
}

export interface Humanoid {
  root: THREE.Group;
  /** Advance the walk cycle: speed in blocks/s (0 = idle breathing). */
  animate(dt: number, speed: number): void;
  dispose(): void;
}

const SUITS = [0xe8e4da, 0xd96a2a, 0x3a6ea8, 0x5a7a3a, 0x8a4a8a, 0xc9a227, 0x4a4a52, 0xa83a3a];
const SKINS = [0xe0b090, 0xb07850, 0x704830, 0x9ac070, 0x80a0d0, 0xc080b0, 0xd0c090];

/** Seeded look for a crowd member. */
export function crowdLook(seed: number): HumanoidLook {
  const r = new Rng(hash32('crowd', seed));
  const species = r.pick<Species>(['human', 'human', 'human', 'tall', 'stout', 'drone']);
  return {
    species,
    suit: r.pick(SUITS),
    trim: r.pick([0x2a2a2a, 0xf2c14e, 0x5ae8ff, 0xffffff]),
    skin: r.pick(SKINS),
    visor: r.pick([0x5ae8ff, 0xffb040, 0x7dff8a]),
    helmet: species === 'drone' ? true : r.chance(0.3),
    pack: r.chance(0.35),
  };
}

/** The player's starting suit: white astronaut shell, orange stripes, cyan visor, life-support pack. */
export const ASTRONAUT: HumanoidLook = { species: 'human', suit: 0xeeeae0, trim: 0xe8742a, skin: 0xe0b090, visor: 0x5ae8ff, helmet: true, pack: true };

export function buildHumanoid(look: HumanoidLook, curved = false): Humanoid {
  // one vertex-coloured material per figure, one merged mesh per moving part: ~6 draw calls a figure
  const lambert = new THREE.MeshLambertMaterial({ vertexColors: true });
  if (curved) applyCurvature(lambert);
  const geos: THREE.BufferGeometry[] = [];
  const parts = new Map<THREE.Object3D, THREE.BufferGeometry[]>();
  const col = new THREE.Color();
  const box = (w: number, h: number, d: number, c: number, x: number, y: number, z: number, parent: THREE.Object3D, emissive = false) => {
    const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
    g.translate(x, y, z);
    col.setHex(c);
    // Lambert under the scene's lights reads about half as bright as the voxels: lift the suit colours to match
    col.multiplyScalar(emissive ? 1.8 : 1.15);
    const n = g.getAttribute('position').count;
    const cs = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) cs.set([col.r, col.g, col.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(cs, 3));
    let list = parts.get(parent);
    if (!list) parts.set(parent, (list = []));
    list.push(g);
  };
  const s = look.species;
  const scale = s === 'tall' ? 1.15 : s === 'stout' ? 0.88 : 1;
  const wide = s === 'stout' ? 1.25 : s === 'tall' ? 0.85 : 1;
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.scale.setScalar(scale);
  root.add(body);
  const legH = s === 'tall' ? 0.85 : 0.75;
  const hip = new THREE.Group();
  hip.position.y = legH;
  body.add(hip);
  // legs pivot at the hip
  const legs: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(side * 0.13 * wide, 0, 0);
    hip.add(leg);
    if (s === 'drone') box(0.16, legH, 0.16, look.trim, 0, -legH / 2, 0, leg);
    else {
      box(0.22 * wide, legH - 0.12, 0.24, look.suit, 0, -(legH - 0.12) / 2, 0, leg);
      box(0.24 * wide, 0.14, 0.32, look.trim, 0, -legH + 0.07, 0.04, leg);
    }
    legs.push(leg);
  }
  // torso
  const torsoH = 0.62;
  box(0.5 * wide, torsoH, 0.3, look.suit, 0, torsoH / 2, 0, hip);
  box(0.52 * wide, 0.08, 0.32, look.trim, 0, torsoH * 0.55, 0, hip); // chest stripe
  box(0.18, 0.12, 0.04, look.visor, 0.1 * wide, torsoH * 0.75, -0.16, hip, true); // status light
  if (look.pack) {
    box(0.42 * wide, 0.5, 0.2, look.trim === 0xffffff ? 0x8a8a8a : 0xb8b4aa, 0, torsoH * 0.55, 0.24, hip);
    box(0.08, 0.08, 0.04, 0xff5040, -0.12, torsoH * 0.75, 0.35, hip, true);
  }
  // arms pivot at the shoulder
  const arms: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.position.set(side * (0.25 * wide + 0.09), torsoH - 0.06, 0);
    hip.add(arm);
    box(0.17, 0.56, 0.18, look.suit, 0, -0.28, 0, arm);
    box(0.18, 0.12, 0.19, look.trim, 0, -0.56, 0, arm); // glove
    arms.push(arm);
  }
  // head
  const head = new THREE.Group();
  head.position.y = torsoH;
  hip.add(head);
  if (s === 'drone') {
    box(0.38, 0.3, 0.34, look.suit, 0, 0.2, 0, head);
    box(0.3, 0.08, 0.04, look.visor, 0, 0.22, -0.18, head, true);
    box(0.03, 0.2, 0.03, look.trim, 0.12, 0.45, 0, head);
  } else if (look.helmet) {
    box(0.42, 0.4, 0.42, look.suit, 0, 0.24, 0, head);
    box(0.32, 0.18, 0.04, look.visor, 0, 0.26, -0.22, head, true);
    box(0.44, 0.06, 0.44, look.trim, 0, 0.06, 0, head);
  } else {
    const hw = s === 'tall' ? 0.3 : 0.34;
    const hh = s === 'tall' ? 0.46 : 0.34;
    box(hw, hh, 0.32, look.skin, 0, hh / 2 + 0.04, 0, head);
    box(0.07, 0.05, 0.02, 0x101010, -0.07, hh * 0.62, -0.165, head);
    box(0.07, 0.05, 0.02, 0x101010, 0.07, hh * 0.62, -0.165, head);
    if (s === 'stout') box(hw + 0.04, 0.06, 0.34, look.trim, 0, hh + 0.06, 0, head);
  }
  for (const [parent, list] of parts) {
    const merged = mergeGeometries(list);
    list.forEach((g) => g.dispose());
    if (!merged) continue;
    geos.push(merged);
    parent.add(new THREE.Mesh(merged, lambert));
  }
  let phase = 0;
  let breathe = Math.random() * 6;
  const animate = (dt: number, speed: number) => {
    breathe += dt;
    if (speed > 0.2) phase += dt * speed * 2.4;
    else phase *= Math.max(0, 1 - dt * 8);
    const swing = Math.sin(phase) * Math.min(0.8, speed * 0.16);
    legs[0].rotation.x = swing;
    legs[1].rotation.x = -swing;
    arms[0].rotation.x = -swing * 0.8;
    arms[1].rotation.x = swing * 0.8;
    hip.position.y = legH + Math.abs(Math.cos(phase)) * Math.min(0.06, speed * 0.01) + Math.sin(breathe * 1.8) * 0.008;
    head.rotation.y = speed < 0.2 ? Math.sin(breathe * 0.4) * 0.35 : 0;
  };
  return {
    root,
    animate,
    dispose() {
      root.removeFromParent();
      geos.forEach((g) => g.dispose());
      lambert.dispose();
    },
  };
}
