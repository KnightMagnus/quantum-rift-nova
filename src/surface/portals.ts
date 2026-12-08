import * as THREE from 'three';
import type { PlanetParams } from '../world/planet';
import { TerrainGen } from '../world/terrain';
import { hashFloat } from '../core/rng';
import { applyCurvature } from '../world/voxelMaterial';

// Rift gates: old stone rings left on some planets. Wake one with lumite and it joins your gate network;
// step through any woken gate to any other, across systems. Placement is pure and seeded from the planet.

export const PORTAL_CHANCE = 0.45;
export const WAKE_COST = 5; // lumite to wake a gate

export interface PortalSite {
  id: string;
  x: number;
  z: number;
  y: number;
}

export interface KnownPortal {
  system: number;
  body: number;
  x: number;
  z: number;
  name: string; // planet name, for the destination list
}

export function portalSite(p: PlanetParams): PortalSite | null {
  if (p.special === 'ringworld') return null;
  if (hashFloat('portal', p.seed) >= PORTAL_CHANCE) return null;
  const gen = new TerrainGen(p);
  const W = gen.W;
  for (let t = 0; t < 40; t++) {
    const x = Math.floor(hashFloat('portal-x', p.seed, t) * W) + 0.5,
      z = Math.floor(hashFloat('portal-z', p.seed, t) * W) + 0.5;
    const c = gen.column(x, z);
    if (c.height <= p.seaLevel + 2) continue;
    // flat enough for a ring to stand on
    const sl = [gen.column(x + 4, z).height, gen.column(x - 4, z).height, gen.column(x, z + 4).height, gen.column(x, z - 4).height];
    if (Math.max(...sl) - Math.min(...sl) > 4) continue;
    if (gen.caveShaft(x, z, 5)) continue; // not over a cave shaft
    return { id: `portal:${p.seed}`, x, z, y: c.height };
  }
  return null;
}

const wrap = (d: number, W: number) => d - Math.round(d / W) * W;

/** Where you stand when you arrive through a gate: a few steps in front of the ring. */
export const portalArrival = (k: { x: number; z: number }): [number, number] => [k.x, k.z + 8];

const RING_R = 4.2;
const SEGS = 18;

export class PortalGate {
  readonly group = new THREE.Group();
  private ring: THREE.InstancedMesh;
  private runes: THREE.InstancedMesh;
  private disc: THREE.Mesh;
  private discMat: THREE.MeshBasicMaterial;
  private stoneMat: THREE.MeshLambertMaterial;
  private runeMat: THREE.MeshBasicMaterial;
  private tex: THREE.CanvasTexture;
  private placedY = false;

  constructor(
    readonly site: PortalSite,
    private W: number,
    public awake: boolean,
  ) {
    this.stoneMat = new THREE.MeshLambertMaterial({ color: 0x4a4458 });
    this.runeMat = new THREE.MeshBasicMaterial({ color: 0x6a5a80 });
    applyCurvature(this.stoneMat);
    applyCurvature(this.runeMat);
    const box = new THREE.BoxGeometry(1, 1, 1);
    this.ring = new THREE.InstancedMesh(box, this.stoneMat, SEGS + 6);
    this.runes = new THREE.InstancedMesh(box, this.runeMat, SEGS);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const v = new THREE.Vector3();
    for (let i = 0; i < SEGS; i++) {
      const a = (i / SEGS) * Math.PI * 2;
      q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), a);
      v.set(Math.sin(a) * RING_R, RING_R + 0.6 - Math.cos(a) * RING_R, 0);
      this.ring.setMatrixAt(i, m.compose(v, q, s.set(1.5, 1.2, 1.4)));
      v.z = 0.75;
      this.runes.setMatrixAt(i, m.compose(v, q, s.set(0.5, 0.5, 0.15)));
    }
    // base steps
    const steps: [number, number, number, number, number, number][] = [
      [0, 0.2, 0, 9, 0.6, 3],
      [0, 0.2, 2.2, 6, 0.4, 1.6],
      [0, 0.2, -2.2, 6, 0.4, 1.6],
      [-3.6, 0.9, 0, 1.6, 1.4, 1.8],
      [3.6, 0.9, 0, 1.6, 1.4, 1.8],
      [0, 9.6, 0, 1.2, 1.2, 1.2],
    ];
    steps.forEach(([x, y, z, sx, sy, sz], j) => this.ring.setMatrixAt(SEGS + j, m.compose(v.set(x, y, z), q.identity(), s.set(sx, sy, sz))));
    // swirl texture for the gate surface
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    for (let y = 0; y < 64; y += 4)
      for (let x = 0; x < 64; x += 4) {
        const dx = x - 30,
          dy = y - 30,
          r = Math.hypot(dx, dy),
          a = Math.atan2(dy, dx);
        const k = 0.5 + 0.5 * Math.sin(a * 3 + r * 0.35);
        g.fillStyle = `rgb(${Math.round(90 + 120 * k)},${Math.round(60 + 60 * k)},${Math.round(200 + 55 * k)})`;
        g.fillRect(x, y, 4, 4);
      }
    this.tex = new THREE.CanvasTexture(c);
    this.tex.magFilter = THREE.NearestFilter;
    this.tex.minFilter = THREE.NearestFilter;
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.discMat = new THREE.MeshBasicMaterial({ map: this.tex, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, fog: false });
    applyCurvature(this.discMat);
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(RING_R - 0.7, 24), this.discMat);
    this.disc.position.set(0, RING_R + 0.6, 0);
    this.group.add(this.ring, this.runes, this.disc);
    this.setAwake(awake);
  }

  setAwake(on: boolean) {
    this.awake = on;
    this.disc.visible = on;
    this.runeMat.color.set(on ? 0xb48cff : 0x6a5a80);
  }

  update(px: number, pz: number, time: number, groundAt: (x: number, z: number) => number) {
    const dx = wrap(this.site.x - px, this.W),
      dz = wrap(this.site.z - pz, this.W);
    if (!this.placedY) {
      const g = groundAt(this.site.x, this.site.z);
      if (g > 0) {
        this.site.y = g;
        this.placedY = true;
      }
    }
    this.group.position.set(px + dx, this.site.y + 1, pz + dz);
    this.group.visible = Math.hypot(dx, dz) < 400;
    if (this.awake) {
      this.disc.rotation.z = -time * 1.4;
      this.discMat.opacity = 0.7 + 0.15 * Math.sin(time * 3);
    }
  }

  distance(px: number, pz: number): number {
    return Math.hypot(wrap(this.site.x - px, this.W), wrap(this.site.z - pz, this.W));
  }

  bearing(px: number, pz: number): { bearing: number; dist: number } {
    const dx = wrap(this.site.x - px, this.W),
      dz = wrap(this.site.z - pz, this.W);
    return { bearing: Math.atan2(dx, -dz), dist: Math.hypot(dx, dz) };
  }

  dispose() {
    this.group.removeFromParent();
    this.ring.geometry.dispose();
    this.stoneMat.dispose();
    this.runeMat.dispose();
    this.discMat.dispose();
    this.disc.geometry.dispose();
    this.tex.dispose();
  }
}

/** Stable gate id for a planet, used as the key in GameState.portals. */
export const portalKey = (system: number, body: number) => `${system}:${body}`;
