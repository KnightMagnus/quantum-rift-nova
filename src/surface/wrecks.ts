import * as THREE from 'three';
import type { PlanetParams } from '../world/planet';
import { TerrainGen } from '../world/terrain';
import { hash32, hashFloat, Rng } from '../core/rng';
import { saleShip, type SaleShip } from '../ship/forSale';
import { buildShipMesh, disposeShipMesh } from '../ship/shipMesh';
import { applyCurvature } from '../world/voxelMaterial';

// Crashed ships: a handful of seeded wreck sites per planet. Each throws a tall beacon you can spot from far
// off. Walk up to one to salvage it for credits and cells, or claim the hull as your own ship.
// Pure placement (wreckSites) is deterministic from the planet seed; what you did with a site is saved in
// GameState.sites under its id.

export interface WreckSite {
  id: string;
  x: number;
  z: number;
  /** ground height from the terrain generator (the hull rests one block above) */
  y: number;
  seed: number;
}

export function wreckSites(p: PlanetParams): WreckSite[] {
  if (p.special === 'ringworld') return [];
  const gen = new TerrainGen(p);
  const W = gen.W;
  const n = Math.max(3, Math.round(W / 128)); // 2..8 depending on planet size
  const out: WreckSite[] = [];
  for (let i = 0, tries = 0; out.length < n && tries < n * 12; tries++) {
    const x = Math.floor(hashFloat('wreck-x', p.seed, tries) * W) + 0.5,
      z = Math.floor(hashFloat('wreck-z', p.seed, tries) * W) + 0.5;
    const c = gen.column(x, z);
    if (c.height <= p.seaLevel + 1) continue;
    // keep sites apart
    if (out.some((s) => Math.hypot(wrap(s.x - x, W), wrap(s.z - z, W)) < W / (n + 1))) continue;
    out.push({ id: `wreck:${p.seed}:${i++}`, x, z, y: c.height, seed: hash32('wreck', p.seed, tries) });
  }
  return out;
}

const wrap = (d: number, W: number) => d - Math.round(d / W) * W;

export interface Salvage {
  credits: number;
  fuelCells: number;
  warpCells: number;
}

export function salvageFor(site: WreckSite): Salvage {
  const r = new Rng(hash32('salvage', site.seed));
  return { credits: r.int(15, 60) * 10, fuelCells: r.int(0, 3), warpCells: r.chance(0.3) ? 1 : 0 };
}

interface Live {
  site: WreckSite;
  obj: THREE.Group;
  beam: THREE.Mesh;
  offer: SaleShip;
  settled: boolean;
}

export class Wrecks {
  readonly group = new THREE.Group();
  readonly sites: WreckSite[];
  private live = new Map<string, Live>();
  private beamMat: THREE.MeshBasicMaterial;
  private beamGeo = new THREE.BoxGeometry(0.6, 70, 0.6);

  constructor(
    p: PlanetParams,
    private W: number,
    private faction: number,
    private done: (id: string) => boolean,
  ) {
    this.sites = wreckSites(p);
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    applyCurvature(this.beamMat);
  }

  /** Spawn hulls near the player, drop far ones. groundAt returns the top solid block y (or -1 if unloaded). */
  update(px: number, pz: number, time: number, groundAt: (x: number, z: number) => number) {
    for (const s of this.sites) {
      const dx = wrap(s.x - px, this.W),
        dz = wrap(s.z - pz, this.W);
      const d = Math.hypot(dx, dz);
      let l = this.live.get(s.id);
      const gone = this.done(s.id);
      if (!l && d < 260 && !gone) {
        const offer = saleShip(s.seed, this.faction);
        const obj = buildShipMesh(offer.bp, { curved: true });
        const r = new Rng(hash32('wreck-pose', s.seed));
        obj.rotation.set(r.range(-0.25, 0.25), r.range(0, Math.PI * 2), r.range(-0.35, 0.35));
        const beam = new THREE.Mesh(this.beamGeo, this.beamMat);
        this.group.add(obj, beam);
        l = { site: s, obj, beam, offer, settled: false };
        this.live.set(s.id, l);
      }
      if (!l) continue;
      if (gone || d > 320) {
        this.remove(s.id);
        continue;
      }
      // wrap-aware placement next to the player
      const wx = px + dx,
        wz = pz + dz;
      if (!l.settled) {
        const g = groundAt(s.x, s.z);
        if (g > 0) {
          l.site.y = g;
          l.settled = true;
        }
      }
      l.obj.position.set(wx, l.site.y + 0.6, wz);
      l.beam.position.set(wx, l.site.y + 36, wz);
      l.beam.visible = d > 12;
      // the beacon pulses in hard steps
      l.beam.scale.set(1, 1, 1);
      this.beamMat.opacity = Math.floor(time * 2) % 2 ? 0.55 : 0.35;
    }
  }

  /** The wreck the player is standing at, if any. */
  near(px: number, py: number, pz: number): { site: WreckSite; offer: SaleShip } | null {
    for (const l of this.live.values()) {
      const d = Math.hypot(wrap(l.site.x - px, this.W), wrap(l.site.z - pz, this.W));
      if (d < 7 && Math.abs(py - l.site.y) < 6) return { site: l.site, offer: l.offer };
    }
    return null;
  }

  /** Nearest site not yet dealt with, for the HUD. */
  nearestSignal(px: number, pz: number): { dist: number; bearing: number } | null {
    let best: { dist: number; bearing: number } | null = null;
    for (const s of this.sites) {
      if (this.done(s.id)) continue;
      const dx = wrap(s.x - px, this.W),
        dz = wrap(s.z - pz, this.W);
      const dist = Math.hypot(dx, dz);
      if (!best || dist < best.dist) best = { dist, bearing: Math.atan2(dx, -dz) };
    }
    return best;
  }

  remove(id: string) {
    const l = this.live.get(id);
    if (!l) return;
    l.obj.removeFromParent();
    l.beam.removeFromParent();
    disposeShipMesh(l.obj);
    this.live.delete(id);
  }

  dispose() {
    for (const id of [...this.live.keys()]) this.remove(id);
    this.beamGeo.dispose();
    this.beamMat.dispose();
    this.group.removeFromParent();
  }
}
