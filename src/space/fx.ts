import * as THREE from 'three';

// Space VFX: pixel particle bursts, laser bolts, speed dust and the warp tunnel. Math.random is fine here.

interface Burst {
  pts: THREE.Points;
  vel: Float32Array;
  life: number;
  max: number;
}

export class Particles {
  readonly group = new THREE.Group();
  private bursts: Burst[] = [];

  burst(at: THREE.Vector3, color: number, count = 40, speed = 30, life = 1.2, size = 3) {
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const base = new THREE.Color(color);
    const hot = new THREE.Color(0xfff2c0);
    const tmp = new THREE.Color();
    for (let i = 0; i < count; i++) {
      pos.set([at.x, at.y, at.z], i * 3);
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.3 + Math.random()));
      vel.set([v.x, v.y, v.z], i * 3);
      tmp.copy(base).lerp(hot, Math.random() * 0.6);
      col.set([tmp.r, tmp.g, tmp.b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false }));
    pts.frustumCulled = false;
    this.group.add(pts);
    this.bursts.push({ pts, vel, life, max: life });
  }

  /** Big multi-stage explosion. */
  explosion(at: THREE.Vector3, scale = 1) {
    this.burst(at, 0xff8a2a, Math.round(70 * scale), 40 * scale, 1.4, 4);
    this.burst(at, 0xffe066, Math.round(30 * scale), 18 * scale, 0.8, 5);
    this.burst(at, 0x777777, Math.round(30 * scale), 12 * scale, 2.2, 3);
  }

  update(dt: number) {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      b.life -= dt;
      const pos = b.pts.geometry.attributes.position as THREE.BufferAttribute;
      const a = pos.array as Float32Array;
      const drag = Math.exp(-1.2 * dt);
      for (let k = 0; k < a.length; k++) {
        a[k] += b.vel[k] * dt;
        b.vel[k] *= drag;
      }
      pos.needsUpdate = true;
      (b.pts.material as THREE.PointsMaterial).opacity = Math.max(0, Math.round((b.life / b.max) * 4) / 4);
      if (b.life <= 0) {
        b.pts.geometry.dispose();
        (b.pts.material as THREE.Material).dispose();
        this.group.remove(b.pts);
        this.bursts.splice(i, 1);
      }
    }
  }

  clear() {
    for (const b of this.bursts) {
      b.pts.geometry.dispose();
      this.group.remove(b.pts);
    }
    this.bursts = [];
  }
}

export interface Bolt {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  damage: number;
  owner: number; // -1 = player, else npc id
}

const boltGeo = new THREE.BoxGeometry(0.5, 0.5, 6);

export class Bolts {
  readonly group = new THREE.Group();
  readonly list: Bolt[] = [];
  private mats = new Map<number, THREE.MeshBasicMaterial>();

  fire(from: THREE.Vector3, dir: THREE.Vector3, speed: number, color: number, damage: number, owner: number, inherit?: THREE.Vector3) {
    let m = this.mats.get(color);
    if (!m) this.mats.set(color, (m = new THREE.MeshBasicMaterial({ color })));
    const mesh = new THREE.Mesh(boltGeo, m);
    mesh.position.copy(from);
    mesh.lookAt(from.clone().add(dir));
    this.group.add(mesh);
    const vel = dir.clone().multiplyScalar(speed);
    if (inherit) vel.add(inherit);
    this.list.push({ mesh, vel, life: 1.6, damage, owner });
  }

  /** Move bolts; hit(bolt, prevPos) returns true if it struck something. */
  update(dt: number, hit: (b: Bolt, from: THREE.Vector3) => boolean) {
    const prev = new THREE.Vector3();
    for (let i = this.list.length - 1; i >= 0; i--) {
      const b = this.list[i];
      prev.copy(b.mesh.position);
      b.mesh.position.addScaledVector(b.vel, dt);
      b.life -= dt;
      if (b.life <= 0 || hit(b, prev)) {
        this.group.remove(b.mesh);
        this.list.splice(i, 1);
      }
    }
  }

  clear() {
    for (const b of this.list) this.group.remove(b.mesh);
    this.list.length = 0;
  }
}

/** Segment-sphere test: did the segment a->b pass within r of c? */
export function segmentHits(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, r: number): boolean {
  const abx = b.x - a.x,
    aby = b.y - a.y,
    abz = b.z - a.z;
  const len2 = abx * abx + aby * aby + abz * abz || 1e-6;
  let t = ((c.x - a.x) * abx + (c.y - a.y) * aby + (c.z - a.z) * abz) / len2;
  t = Math.max(0, Math.min(1, t));
  const dx = a.x + abx * t - c.x,
    dy = a.y + aby * t - c.y,
    dz = a.z + abz * t - c.z;
  return dx * dx + dy * dy + dz * dz <= r * r;
}

/** Dust motes in a box around the viewer: they wrap so there is always something streaming past. */
export class Dust {
  readonly points: THREE.Points;
  private size = 160;
  private base: Float32Array;
  constructor(count = 260) {
    this.base = new Float32Array(count * 3);
    for (let i = 0; i < this.base.length; i++) this.base[i] = Math.random() * this.size;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, color: 0xb8a890, transparent: true, opacity: 0.7, depthWrite: false }));
    this.points.frustumCulled = false;
  }
  update(center: THREE.Vector3, speed: number) {
    const s = this.size;
    const a = (this.points.geometry.attributes.position as THREE.BufferAttribute).array as Float32Array;
    const c = [center.x, center.y, center.z];
    for (let i = 0; i < a.length; i++) {
      const k = i % 3;
      const lo = c[k] - s / 2;
      a[i] = lo + ((((this.base[i] - lo) % s) + s) % s);
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    (this.points.material as THREE.PointsMaterial).opacity = Math.min(0.9, 0.25 + speed / 120);
  }
}

/** Streaking star tunnel used for warp arrival / departure and black hole flings. */
export class WarpTunnel {
  readonly lines: THREE.LineSegments;
  private n = 220;
  private data: Float32Array; // per streak: angle, radius, z
  t = 0;
  active = false;
  constructor(color = 0xbfe6ff) {
    this.data = new Float32Array(this.n * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.n * 6), 3));
    this.lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, transparent: true, depthWrite: false }));
    this.lines.frustumCulled = false;
    this.lines.visible = false;
  }
  start() {
    for (let i = 0; i < this.n; i++) this.data.set([Math.random() * Math.PI * 2, 6 + Math.random() * 40, Math.random() * 400 - 50], i * 3);
    this.t = 0;
    this.active = true;
    this.lines.visible = true;
  }
  /** strength 0..1 controls streak length and opacity. Positioned/oriented by the caller: local +Z is the travel direction, streaks rush toward -Z. */
  update(dt: number, strength: number) {
    if (!this.active) return;
    this.t += dt;
    const a = (this.lines.geometry.attributes.position as THREE.BufferAttribute).array as Float32Array;
    const len = 10 + strength * 160;
    for (let i = 0; i < this.n; i++) {
      const ang = this.data[i * 3],
        r = this.data[i * 3 + 1];
      let z = this.data[i * 3 + 2] - dt * (200 + strength * 1400);
      if (z < -60) z += 460;
      this.data[i * 3 + 2] = z;
      const x = Math.cos(ang) * r,
        y = Math.sin(ang) * r;
      a.set([x, y, z, x, y, z + len], i * 6);
    }
    this.lines.geometry.attributes.position.needsUpdate = true;
    (this.lines.material as THREE.LineBasicMaterial).opacity = Math.min(1, strength * 1.5);
    if (strength <= 0.001) this.stop();
  }
  stop() {
    this.active = false;
    this.lines.visible = false;
  }
}
