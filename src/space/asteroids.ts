import * as THREE from 'three';
import { Rng, hash32 } from '../core/rng';
import { beltCenter, type StarSystem, type AsteroidBelt } from '../core/universe';
import { asteroidVoxels, voxelMesh, asteroidsNear, beltDensityAt, beltBounds, ORE_COLORS, SHAPE_ORES, SHAPES_PER_ORE, VOX, type Asteroid } from './asteroidField';

// Asteroid belts in a system view. One InstancedMesh per rock template (few draw calls); instances are
// streamed from deterministic cells around the camera, so a belt of thousands only costs what is near.
// A static dot cloud per belt shows its shape from far away.

const NEAR = 900; // every rock within this radius
const FAR = 2400; // big rocks out to here
const FAR_MIN_SCALE = 16;
const CAP = 900; // instances per template

export interface ActiveRock {
  a: Asteroid;
  belt: AsteroidBelt;
  scale: number; // current (shrinks when mined)
  pos: THREE.Vector3; // world, refreshed each frame
}

export interface RockHit {
  rock: ActiveRock;
  dist: number;
  point: THREE.Vector3;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _c = new THREE.Color();

function rockPalette(sysSeed: number, ore: number): Record<number, [number, number, number]> {
  const r = new Rng(hash32('rockpal', sysSeed));
  const tints: [number, number, number][] = [
    [120, 110, 100],
    [104, 100, 112],
    [128, 100, 86],
    [96, 92, 84],
  ];
  const rock = r.pick(tints);
  if (ore === 8)
    return { [VOX.ROCK]: [176, 196, 214], [VOX.DARK]: [120, 140, 160], [VOX.ORE]: ORE_COLORS[8] };
  const dark: [number, number, number] = [rock[0] * 0.66, rock[1] * 0.66, rock[2] * 0.66];
  if (ore === 1) return { [VOX.ROCK]: rock, [VOX.DARK]: dark, [VOX.ORE]: [rock[0] * 1.25, rock[1] * 1.2, rock[2] * 1.15] };
  if (ore === 16) return { [VOX.ROCK]: [70, 60, 84], [VOX.DARK]: [44, 36, 56], [VOX.ORE]: ORE_COLORS[16] };
  return { [VOX.ROCK]: rock, [VOX.DARK]: dark, [VOX.ORE]: ORE_COLORS[ore] ?? rock };
}

/** Geometry for one rock template (G^3 voxel blob normalised to radius ~1). */
export function rockGeometry(seed: number, palette: Record<number, [number, number, number]>, G = 9, oreFrac = 0.18, carve?: (x: number, y: number, z: number) => boolean): THREE.BufferGeometry {
  const v = asteroidVoxels(seed, G, oreFrac);
  if (carve)
    for (let i = 0; i < v.length; i++) {
      const x = i % G,
        y = Math.floor(i / G) % G,
        z = Math.floor(i / (G * G));
      if (carve(((x + 0.5) / G) * 2 - 1, ((y + 0.5) / G) * 2 - 1, ((z + 0.5) / G) * 2 - 1)) v[i] = 0;
    }
  const d = voxelMesh(v, G, palette, seed);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(d.colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

export class AsteroidView {
  readonly group = new THREE.Group();
  readonly active: ActiveRock[] = [];
  private meshes: THREE.InstancedMesh[] = [];
  private far: { belt: AsteroidBelt; pts: THREE.Points }[] = [];
  private lastCenter = new THREE.Vector3(1e9, 0, 0);
  private lastBuild = -1;
  private damage = new Map<string, number>(); // key -> remaining scale
  private dead = new Set<string>();
  private byKey = new Map<string, ActiveRock>();
  private centers: THREE.Vector3[] = [];

  constructor(readonly sys: StarSystem) {
    if (!sys.asteroidBelts.length) return;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    for (let o = 0; o < SHAPE_ORES.length; o++)
      for (let k = 0; k < SHAPES_PER_ORE; k++) {
        const ore = SHAPE_ORES[o];
        const geo = rockGeometry(hash32('rock', sys.seed, o, k), rockPalette(sys.seed, ore), k === 0 ? 9 : 8, ore === 1 ? 0.1 : 0.22);
        const m = new THREE.InstancedMesh(geo, mat, CAP);
        m.count = 0;
        m.frustumCulled = false;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        m.setColorAt(0, _c.set(0xffffff));
        this.meshes.push(m);
        this.group.add(m);
      }
    for (const b of sys.asteroidBelts) {
      this.far.push({ belt: b, pts: this.buildFar(b) });
      this.centers.push(new THREE.Vector3());
    }
  }

  /** Static distant dot cloud for a belt (local frame). */
  private buildFar(b: AsteroidBelt): THREE.Points {
    const r = new Rng(hash32('beltdots', b.seed));
    const { r: R, h } = beltBounds(b);
    const n = b.kind === 'ring' ? Math.min(3500, Math.round((Math.PI * 2 * b.radius * b.width) / 2400)) : 900;
    const pos: number[] = [];
    const col: number[] = [];
    let guard = 0;
    while (pos.length < n * 3 && guard++ < n * 30) {
      let x: number, y: number, z: number;
      if (b.kind === 'ring') {
        const a = r.range(0, Math.PI * 2);
        const rho = b.radius + r.range(-0.5, 0.5) * b.width;
        x = Math.cos(a) * rho;
        z = Math.sin(a) * rho;
        y = r.range(-h, h);
      } else {
        x = r.range(-R, R);
        y = r.range(-h, h);
        z = r.range(-R, R);
      }
      const d = beltDensityAt(b, x, y, z);
      if (r.next() > d * 1.4) continue;
      pos.push(x, y, z);
      const g = r.range(0.025, 0.075); // very dim (the post pass gamma-lifts it): from afar a belt is a faint dusty lane, not a stripe
      const warm = r.range(0.9, 1.1);
      col.push(g * warm, g, g / warm);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: true, depthWrite: false }));
    pts.frustumCulled = false;
    this.group.add(pts);
    return pts;
  }

  /** Stream instances around the camera and spin them. */
  update(t: number, camPos: THREE.Vector3, time: number) {
    if (!this.meshes.length) return;
    const tmp: [number, number, number] = [0, 0, 0];
    this.sys.asteroidBelts.forEach((b, i) => {
      beltCenter(this.sys, b, t, tmp);
      this.centers[i].set(tmp[0], tmp[1], tmp[2]);
      this.far[i].pts.position.copy(this.centers[i]);
    });
    // rebuild the active set when the camera has moved a bit (or fields drifted)
    if (camPos.distanceTo(this.lastCenter) > 60 || time - this.lastBuild > 1.5) {
      this.lastCenter.copy(camPos);
      this.lastBuild = time;
      this.active.length = 0;
      // keep the same ActiveRock objects for rocks still in range (mining targets stay valid)
      const prev = new Map(this.byKey);
      this.byKey.clear();
      const list: Asteroid[] = [];
      this.sys.asteroidBelts.forEach((b, i) => {
        const c = this.centers[i];
        list.length = 0;
        asteroidsNear(b, camPos.x - c.x, camPos.y - c.y, camPos.z - c.z, NEAR, FAR, FAR_MIN_SCALE, list);
        for (const a of list) {
          if (this.dead.has(a.key)) continue;
          const rock: ActiveRock = prev.get(a.key) ?? { a, belt: b, scale: this.damage.get(a.key) ?? a.scale, pos: new THREE.Vector3() };
          this.active.push(rock);
          this.byKey.set(a.key, rock);
        }
      });
    }
    const counts = new Array(this.meshes.length).fill(0);
    for (const rock of this.active) {
      const mi = rock.a.shape;
      const m = this.meshes[mi];
      if (!m || counts[mi] >= CAP) continue;
      const c = this.centers[rock.belt.index];
      rock.pos.set(c.x + rock.a.x, c.y + rock.a.y, c.z + rock.a.z);
      const sp = rock.a.spin;
      _e.set(rock.a.phase + time * sp[0], rock.a.phase * 0.7 + time * sp[1], time * sp[2]);
      _q.setFromEuler(_e);
      _s.setScalar(rock.scale);
      _m.compose(rock.pos, _q, _s);
      const n = counts[mi]++;
      m.setMatrixAt(n, _m);
      const shade = 0.82 + (((rock.a.phase * 1000) | 0) % 37) / 100;
      m.setColorAt(n, _c.setRGB(shade, shade, shade));
    }
    this.meshes.forEach((m, i) => {
      m.count = counts[i];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
  }

  /** Nearest rock hit by a ray (within maxDist). */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): RockHit | null {
    let best: RockHit | null = null;
    for (const rock of this.active) {
      const rad = rock.scale * 0.95;
      const ox = rock.pos.x - origin.x,
        oy = rock.pos.y - origin.y,
        oz = rock.pos.z - origin.z;
      const along = ox * dir.x + oy * dir.y + oz * dir.z;
      if (along < -rad || along > maxDist + rad) continue;
      const perp2 = ox * ox + oy * oy + oz * oz - along * along;
      // generous aim cone: rock radius plus a little slack that grows with range
      const slack = rad + 2 + along * 0.03;
      if (perp2 > slack * slack) continue;
      const dist = Math.max(0, along - rad * 0.8);
      if (!best || dist < best.dist) best = { rock, dist, point: new THREE.Vector3().copy(origin).addScaledVector(dir, dist) };
    }
    return best;
  }

  /** Rocks overlapping a sphere. */
  overlapping(p: THREE.Vector3, radius: number, out: ActiveRock[] = []): ActiveRock[] {
    for (const rock of this.active) {
      const r = rock.scale * 0.85 + radius;
      if (Math.abs(rock.pos.x - p.x) > r || Math.abs(rock.pos.y - p.y) > r || Math.abs(rock.pos.z - p.z) > r) continue;
      if (rock.pos.distanceToSquared(p) < r * r) out.push(rock);
    }
    return out;
  }

  /** Take a chunk out of a rock. Returns true when it shattered completely. */
  chip(rock: ActiveRock): boolean {
    if (rock.scale < 11) {
      this.dead.add(rock.a.key);
      const i = this.active.indexOf(rock);
      if (i >= 0) this.active.splice(i, 1);
      this.byKey.delete(rock.a.key);
      return true;
    }
    rock.scale *= 0.72;
    this.damage.set(rock.a.key, rock.scale);
    return false;
  }

  /** Max belt packing at a world point (0 outside every belt). */
  densityAt(p: THREE.Vector3): number {
    let d = 0;
    this.sys.asteroidBelts.forEach((b, i) => {
      const c = this.centers[i];
      d = Math.max(d, beltDensityAt(b, p.x - c.x, p.y - c.y, p.z - c.z));
    });
    return d;
  }

  /** Belt index the point is inside of (-1 if none). */
  beltAt(p: THREE.Vector3): number {
    let best = -1,
      bd = 0;
    this.sys.asteroidBelts.forEach((b, i) => {
      const c = this.centers[i];
      const d = beltDensityAt(b, p.x - c.x, p.y - c.y, p.z - c.z);
      if (d > bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  }

  /** Closest point on belt i's centre line/volume to p (for navigation markers). */
  nearestPoint(i: number, p: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    const b = this.sys.asteroidBelts[i];
    const c = this.centers[i];
    if (b.kind === 'field') return out.copy(c);
    const dx = p.x - c.x,
      dz = p.z - c.z;
    const rho = Math.hypot(dx, dz) || 1;
    return out.set(c.x + (dx / rho) * b.radius, c.y, c.z + (dz / rho) * b.radius);
  }

  center(i: number): THREE.Vector3 {
    return this.centers[i];
  }

  dispose() {
    for (const m of this.meshes) m.geometry.dispose();
    for (const f of this.far) f.pts.geometry.dispose();
    this.group.removeFromParent();
  }
}
