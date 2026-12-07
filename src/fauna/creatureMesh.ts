import * as THREE from 'three';
import { hash32 } from '../core/rng';
import { applyCurvature } from '../world/voxelMaterial';
import type { Part, Species } from './species';

// Turns a Species into animated voxel models. Each part is rasterised into a small
// voxel grid and face-culled, so every part is one tiny mesh on its own pivot group.

export interface PartMeshData {
  lit: { positions: Float32Array; normals: Float32Array; colors: Float32Array };
  glow: { positions: Float32Array; normals: Float32Array; colors: Float32Array };
  voxels: number;
}

// +x, -x, +y, -y, +z, -z ; four corners each, counter-clockwise seen from outside
const FACES: { n: [number, number, number]; c: [number, number, number][]; shade: number }[] = [
  { n: [1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.82 },
  { n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.82 },
  { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1.0 },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.55 },
  { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.92 },
  { n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.72 },
];

function srgbToLinear(c: number): number {
  c /= 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** Pure mesher: rasterise boxes (later boxes paint over earlier ones), emit only exposed faces. */
export function meshPart(part: Part, sp: Pick<Species, 'colors' | 'glow' | 'glitch' | 'seed'>): PartMeshData {
  let x0 = Infinity,
    y0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity,
    z1 = -Infinity;
  for (const b of part.boxes) {
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    z0 = Math.min(z0, b.z);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
    z1 = Math.max(z1, b.z + b.d);
  }
  const empty = { positions: new Float32Array(0), normals: new Float32Array(0), colors: new Float32Array(0) };
  if (!isFinite(x0)) return { lit: empty, glow: empty, voxels: 0 };
  const sx = x1 - x0,
    sy = y1 - y0,
    sz = z1 - z0;
  const grid = new Int16Array(sx * sy * sz); // colour slot + 1
  const gi = (x: number, y: number, z: number) => (y * sz + z) * sx + x;
  for (const b of part.boxes) {
    for (let y = b.y; y < b.y + b.h; y++)
      for (let z = b.z; z < b.z + b.d; z++) for (let x = b.x; x < b.x + b.w; x++) grid[gi(x - x0, y - y0, z - z0)] = b.c + 1;
  }
  const at = (x: number, y: number, z: number) => (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz ? 0 : grid[gi(x, y, z)]);
  const lin = sp.colors.map((c) => [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])]);
  const glowSet = new Set(sp.glow);
  const lp: number[] = [],
    ln: number[] = [],
    lc: number[] = [];
  const gp: number[] = [],
    gn: number[] = [],
    gc: number[] = [];
  let voxels = 0;
  for (let y = 0; y < sy; y++)
    for (let z = 0; z < sz; z++)
      for (let x = 0; x < sx; x++) {
        const v = grid[gi(x, y, z)];
        if (!v) continue;
        voxels++;
        let slot = v - 1;
        const h = hash32(sp.seed, x + x0, y + y0, z + z0);
        if (sp.glitch && (h & 31) === 0) slot = (h >>> 5) % lin.length; // stray wrong-coloured voxels
        const col = lin[slot] ?? lin[0];
        const jitter = 0.93 + ((h >>> 8) & 15) / 15 * 0.14; // per-voxel grain for a pixel-art feel
        const glow = glowSet.has(slot);
        const P = glow ? gp : lp,
          N = glow ? gn : ln,
          Cc = glow ? gc : lc;
        for (const f of FACES) {
          if (at(x + f.n[0], y + f.n[1], z + f.n[2])) continue;
          const k = glow ? jitter : f.shade * jitter;
          const quad = f.c.map((c) => [x + x0 + c[0], y + y0 + c[1], z + z0 + c[2]]);
          for (const i of [0, 1, 2, 0, 2, 3]) {
            P.push(quad[i][0], quad[i][1], quad[i][2]);
            N.push(f.n[0], f.n[1], f.n[2]);
            Cc.push(col[0] * k, col[1] * k, col[2] * k);
          }
        }
      }
  return {
    lit: { positions: new Float32Array(lp), normals: new Float32Array(ln), colors: new Float32Array(lc) },
    glow: { positions: new Float32Array(gp), normals: new Float32Array(gn), colors: new Float32Array(gc) },
    voxels,
  };
}

export interface CreatureMaterials {
  lit: THREE.MeshLambertMaterial;
  glow: THREE.MeshBasicMaterial;
  dispose(): void;
}

export function makeCreatureMaterials(): CreatureMaterials {
  const lit = applyCurvature(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const glow = applyCurvature(new THREE.MeshBasicMaterial({ vertexColors: true }));
  return {
    lit,
    glow,
    dispose() {
      lit.dispose();
      glow.dispose();
    },
  };
}

export interface RigLeg {
  group: THREE.Group;
  side: number;
  phase: number;
}

export interface CreatureRig {
  /** Positioned at the creature's feet, rotation.y = heading. Units: blocks. */
  root: THREE.Group;
  /** Scaled to voxel units; offset for hops, bobs and sinking into the ground. */
  inner: THREE.Group;
  body: THREE.Group;
  head: THREE.Group | null;
  legs: RigLeg[];
  tails: { group: THREE.Group; phase: number }[];
  wings: { group: THREE.Group; side: number }[];
}

function geo(d: PartMeshData['lit']): THREE.BufferGeometry | null {
  if (d.positions.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3));
  g.setAttribute('color', new THREE.BufferAttribute(d.colors, 3));
  g.computeBoundingSphere();
  if (g.boundingSphere) g.boundingSphere.radius += 30; // curvature moves vertices
  return g;
}

/** Shared geometry for one species; instantiate() makes a cheap animated copy. */
export class CreatureModel {
  private geos: { lit: THREE.BufferGeometry | null; glow: THREE.BufferGeometry | null }[];

  constructor(
    readonly species: Species,
    private mats: CreatureMaterials,
  ) {
    this.geos = species.parts.map((p) => {
      const d = meshPart(p, species);
      return { lit: geo(d.lit), glow: geo(d.glow) };
    });
  }

  instantiate(): CreatureRig {
    const sp = this.species;
    const root = new THREE.Group();
    const inner = new THREE.Group();
    inner.scale.setScalar(sp.voxelScale);
    root.add(inner);
    const groups: THREE.Group[] = [];
    const rig: CreatureRig = { root, inner, body: inner, head: null, legs: [], tails: [], wings: [] };
    sp.parts.forEach((p, i) => {
      const g = new THREE.Group();
      g.position.set(p.pivot[0], p.pivot[1], p.pivot[2]);
      const { lit, glow } = this.geos[i];
      if (lit) g.add(new THREE.Mesh(lit, this.mats.lit));
      if (glow) g.add(new THREE.Mesh(glow, this.mats.glow));
      (p.parent !== undefined ? groups[p.parent] : inner).add(g);
      groups[i] = g;
      if (p.kind === 'body') rig.body = g;
      else if (p.kind === 'head') rig.head = g;
      else if (p.kind === 'leg') rig.legs.push({ group: g, side: p.side ?? 1, phase: p.phase ?? 0 });
      else if (p.kind === 'tail') rig.tails.push({ group: g, phase: p.phase ?? 0 });
      else if (p.kind === 'wing') rig.wings.push({ group: g, side: p.side ?? 1 });
    });
    return rig;
  }

  dispose() {
    for (const g of this.geos) {
      g.lit?.dispose();
      g.glow?.dispose();
    }
  }
}

export type Pose = 'idle' | 'walk' | 'run' | 'graze' | 'sleep' | 'fly' | 'burrowed';

/**
 * Procedural animation. t = seconds, move = 0..1 how fast it's moving relative to its top speed.
 * Writes local rotations only; the caller owns root position/heading.
 */
export function animateRig(rig: CreatureRig, sp: Species, t: number, move: number, pose: Pose) {
  const run = pose === 'run';
  const freq = (run ? 14 : 9) * (sp.size === 'giant' ? 0.55 : sp.size === 'large' ? 0.75 : sp.size === 'critter' ? 1.4 : 1);
  const swing = pose === 'sleep' ? 0 : Math.min(1, move) * (run ? 0.9 : 0.6);
  for (const l of rig.legs) {
    const a = Math.sin(t * freq + l.phase) * swing;
    l.group.rotation.x = pose === 'sleep' ? 0.9 * (l.phase < Math.PI ? 1 : -1) * 0.5 : a;
  }
  // body bob: two bumps per stride
  let bob = Math.abs(Math.sin(t * freq)) * swing * 0.6;
  if (sp.plan === 'blob' && move > 0.05) bob = Math.abs(Math.sin(t * freq * 0.5)) * 3 * Math.min(1, move);
  if (sp.plan === 'serpent') bob = 0;
  const breathe = Math.sin(t * 2.2) * 0.03;
  rig.inner.scale.set(sp.voxelScale, sp.voxelScale * (1 + breathe + (pose === 'sleep' ? -0.12 : 0)), sp.voxelScale);
  rig.inner.position.y = (bob * sp.voxelScale) - (pose === 'sleep' ? 0.1 * sp.height : 0);
  if (rig.head) {
    const target = pose === 'graze' ? 0.55 + Math.sin(t * 7) * 0.08 : pose === 'sleep' ? 0.4 : Math.sin(t * freq * 2) * 0.05 * swing;
    rig.head.rotation.x += (target - rig.head.rotation.x) * 0.2;
    rig.head.rotation.y = pose === 'idle' ? Math.sin(t * 0.7 + sp.seed) * 0.35 : 0;
  }
  for (const tl of rig.tails) {
    const wag = sp.plan === 'serpent' ? 0.35 + move * 0.25 : 0.25 + move * 0.25;
    const sp2 = sp.plan === 'serpent' ? freq * 0.6 : 3 + move * 6;
    tl.group.rotation.y = Math.sin(t * sp2 - tl.phase) * wag;
  }
  if (sp.plan === 'serpent') rig.body.rotation.y = Math.sin(t * freq * 0.6 + 0.8) * 0.15 * move;
  for (const w of rig.wings) {
    const flap = pose === 'fly' ? Math.sin(t * 11) * 0.75 + 0.15 : pose === 'sleep' ? -1.1 : -1.0;
    w.group.rotation.z = w.side * flap;
  }
}
