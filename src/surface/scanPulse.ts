import * as THREE from 'three';
import { B, BLOCKS } from '../core/blocks';
import type { VoxelWorld } from '../world/world';
import { applyCurvature } from '../world/voxelMaterial';

// Suit scanner pulse (Q): a ring of light sweeps out from the player, then pixel markers hang over the
// nearest ore deposits for a while. Deposits are clustered into 4-block cells so a vein reads as one marker.

const BASE_RADIUS = 28;
/** Radius grows by 6 blocks per tool mark. */
export const pulseRadius = (toolMarks = 0) => BASE_RADIUS + 6 * toolMarks;
const LIFE = 24; // seconds the markers stay up
const SWEEP = 1.2; // seconds for the ring to reach full size
export const SCAN_COOLDOWN = 6;

const TARGETS: Record<number, string> = {
  [B.FERROX]: '#c8b8a8',
  [B.LUMITE]: '#ffd040',
  [B.QUANTIUM]: '#c070ff',
  [B.AURIC]: '#ffb020',
  [B.CRYSTAL]: '#9adfff',
};
const VALUE: Record<number, number> = { [B.FERROX]: 1, [B.LUMITE]: 2, [B.CRYSTAL]: 2, [B.AURIC]: 3, [B.QUANTIUM]: 4 };

const spriteCache = new Map<string, THREE.Texture>();
function markerTexture(color: string): THREE.Texture {
  let t = spriteCache.get(color);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = c.height = 9;
  const g = c.getContext('2d')!;
  // a hollow pixel diamond with a dark outline
  for (let y = 0; y < 9; y++)
    for (let x = 0; x < 9; x++) {
      const d = Math.abs(x - 4) + Math.abs(y - 4);
      if (d === 4) g.fillStyle = color;
      else if (d === 3 || d === 5) g.fillStyle = '#140a02';
      else if (d === 0) g.fillStyle = color;
      else continue;
      g.fillRect(x, y, 1, 1);
    }
  t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  spriteCache.set(color, t);
  return t;
}

export interface ScanResult {
  counts: Record<string, number>;
  markers: number;
}

export class ScanPulse {
  readonly group = new THREE.Group();
  private ring: THREE.Mesh;
  private ringMat: THREE.MeshBasicMaterial;
  private markers: THREE.Sprite[] = [];
  private t = Infinity;
  private origin = new THREE.Vector3();

  constructor() {
    this.ringMat = new THREE.MeshBasicMaterial({ color: 0x5ae8ff, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    applyCurvature(this.ringMat);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.92, 1, 48, 1), this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.visible = false;
    this.group.add(this.ring);
  }

  /** Fire a pulse from `origin`. Returns what was found (also shown as markers). */
  private radius = BASE_RADIUS;

  fire(world: VoxelWorld, origin: THREE.Vector3, radius = BASE_RADIUS): ScanResult {
    this.radius = radius;
    const RADIUS = radius;
    this.clearMarkers();
    this.origin.copy(origin);
    this.t = 0;
    const cells = new Map<string, { id: number; x: number; y: number; z: number; n: number }>();
    const ox = Math.floor(origin.x),
      oy = Math.floor(origin.y),
      oz = Math.floor(origin.z);
    const counts: Record<string, number> = {};
    for (let dy = -RADIUS; dy <= RADIUS; dy++) {
      const y = oy + dy;
      if (y < 1 || y > 126) continue;
      for (let dz = -RADIUS; dz <= RADIUS; dz++)
        for (let dx = -RADIUS; dx <= RADIUS; dx++) {
          if (dx * dx + dy * dy + dz * dz > RADIUS * RADIUS) continue;
          const id = world.getBlock(ox + dx, y, oz + dz);
          if (!(id in TARGETS)) continue;
          const name = BLOCKS[id].name;
          counts[name] = (counts[name] ?? 0) + 1;
          const k = `${(ox + dx) >> 2},${y >> 2},${(oz + dz) >> 2},${id}`;
          const c = cells.get(k);
          if (c) c.n++;
          else cells.set(k, { id, x: ox + dx, y, z: oz + dz, n: 1 });
        }
    }
    // keep the most valuable, then nearest, clusters
    const list = [...cells.values()].sort((a, b) => VALUE[b.id] - VALUE[a.id] || Math.hypot(a.x - ox, a.y - oy, a.z - oz) - Math.hypot(b.x - ox, b.y - oy, b.z - oz)).slice(0, 28);
    for (const c of list) {
      const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: markerTexture(TARGETS[c.id]), depthTest: false, transparent: true, fog: false }));
      m.position.set(c.x + 0.5, c.y + 1.4, c.z + 0.5);
      m.scale.setScalar(0.9);
      m.renderOrder = 10;
      m.visible = false;
      m.userData.dist = Math.hypot(c.x - ox, c.y - oy, c.z - oz);
      this.group.add(m);
      this.markers.push(m);
    }
    return { counts, markers: list.length };
  }

  update(dt: number, cam: THREE.Vector3) {
    if (this.t === Infinity) return;
    this.t += dt;
    const k = Math.min(1, this.t / SWEEP);
    this.ring.visible = k < 1;
    if (this.ring.visible) {
      const r = 1 + k * this.radius;
      this.ring.position.set(this.origin.x, this.origin.y + 0.2, this.origin.z);
      this.ring.scale.setScalar(r);
      this.ringMat.opacity = 0.65 * (1 - k);
    }
    const fade = this.t > LIFE - 3 ? Math.max(0, (LIFE - this.t) / 3) : 1;
    for (const m of this.markers) {
      // markers pop in as the ring passes them, then bob gently; size stays readable at range
      m.visible = m.userData.dist <= k * this.radius && fade > 0;
      const d = m.position.distanceTo(cam);
      m.scale.setScalar(Math.max(0.6, d * 0.045));
      m.material.opacity = fade * (Math.floor(this.t * 4) % 6 === 0 ? 0.6 : 1);
    }
    if (this.t > LIFE) {
      this.clearMarkers();
      this.t = Infinity;
    }
  }

  private clearMarkers() {
    for (const m of this.markers) {
      m.removeFromParent();
      m.material.dispose();
    }
    this.markers = [];
  }

  dispose() {
    this.clearMarkers();
    this.ring.geometry.dispose();
    this.ringMat.dispose();
    this.group.removeFromParent();
  }
}
