import * as THREE from 'three';
import { Rng } from '../core/rng';
import { B } from '../core/blocks';
import { TG } from '../economy/goods';
import type { PlanetParams } from '../world/planet';
import { applyCurvature } from '../world/voxelMaterial';

// Fishing: cast a line into water, acid or lava with X, wait for the bobber to dip, press X again in time.
// What bites depends on the liquid. Pure rules up top, the line and bobber below.

export type FishLiquid = 'water' | 'acid' | 'lava';
export const REEL_WINDOW = 1.4; // seconds you have to react once something bites
export const CAST_RANGE = 14;

export const fishLiquid = (p: PlanetParams): FishLiquid | null => (p.liquid === 'water' || p.liquid === 'acid' || p.liquid === 'lava' ? p.liquid : null);

/** Seconds until a bite. Night and storms make fish bolder. */
export function biteDelay(seed: number, night: boolean): number {
  const r = new Rng(seed);
  return r.range(3, 9) * (night ? 0.7 : 1);
}

const TABLE: Record<FishLiquid, [number, number][]> = {
  // [item, weight]
  water: [[TG.SILVERFIN, 70], [TG.GLASSFIN, 18], [B.FERROX, 12]],
  acid: [[TG.ACID_EEL, 75], [TG.GLASSFIN, 8], [B.LUMITE, 17]],
  lava: [[TG.EMBER_CARP, 55], [B.FERROX, 30], [B.QUANTIUM, 15]],
};

export function catchFor(liquid: FishLiquid, seed: number): { id: number; count: number; fish: boolean } {
  const r = new Rng(seed);
  const t = TABLE[liquid];
  let roll = r.next() * t.reduce((a, [, w]) => a + w, 0);
  for (const [id, w] of t) {
    roll -= w;
    if (roll <= 0) {
      const fish = id >= 300;
      return { id, count: fish ? 1 : r.int(2, 5), fish };
    }
  }
  return { id: t[0][0], count: 1, fish: true };
}

export type LineState = 'idle' | 'cast' | 'bite';

/** The bobber and line drawn from the player's hand to the spot in the liquid. */
export class FishingLine {
  readonly group = new THREE.Group();
  state: LineState = 'idle';
  timer = 0;
  private bobber: THREE.Mesh;
  private line: THREE.Line;
  private lineGeo: THREE.BufferGeometry;
  readonly spot = new THREE.Vector3();

  constructor() {
    const bm = new THREE.MeshBasicMaterial({ color: 0xff5040 });
    applyCurvature(bm);
    this.bobber = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.35, 0.35), bm);
    this.lineGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
    const lm = new THREE.LineBasicMaterial({ color: 0xe8e8e8, transparent: true, opacity: 0.7 });
    applyCurvature(lm);
    this.line = new THREE.Line(this.lineGeo, lm);
    this.line.frustumCulled = false;
    this.group.add(this.bobber, this.line);
    this.group.visible = false;
  }

  cast(at: THREE.Vector3, delay: number) {
    this.spot.copy(at);
    this.state = 'cast';
    this.timer = delay;
    this.group.visible = true;
  }

  stop() {
    this.state = 'idle';
    this.group.visible = false;
  }

  /** Advance timers and redraw. Returns 'bite' the frame a fish bites, 'lost' when the window closes. */
  update(dt: number, time: number, hand: THREE.Vector3): 'bite' | 'lost' | null {
    if (this.state === 'idle') return null;
    this.timer -= dt;
    let ev: 'bite' | 'lost' | null = null;
    if (this.state === 'cast' && this.timer <= 0) {
      this.state = 'bite';
      this.timer = REEL_WINDOW;
      ev = 'bite';
    } else if (this.state === 'bite' && this.timer <= 0) {
      this.stop();
      return 'lost';
    }
    const dip = this.state === 'bite' ? -0.35 + Math.sin(time * 30) * 0.08 : Math.sin(time * 2.5) * 0.05;
    this.bobber.position.set(this.spot.x, this.spot.y + 0.1 + dip, this.spot.z);
    const a = this.lineGeo.attributes.position as THREE.BufferAttribute;
    a.setXYZ(0, hand.x, hand.y, hand.z);
    a.setXYZ(1, this.bobber.position.x, this.bobber.position.y + 0.1, this.bobber.position.z);
    a.needsUpdate = true;
    return ev;
  }

  dispose() {
    this.group.removeFromParent();
    this.bobber.geometry.dispose();
    (this.bobber.material as THREE.Material).dispose();
    this.lineGeo.dispose();
    (this.line.material as THREE.Material).dispose();
  }
}
