import * as THREE from 'three';
import { Rng, hash32 } from '../core/rng';
import { FACTIONS, bodyPosition, stationPosition, starPosition, nebulae, type StarSystem, type Body, type Rings } from '../core/universe';
import { bodyTextures, diskTexture, glowTexture } from './planetTexture';
import { buildStationModel, animateStation } from './stationModel';
import { skyPixels, SKY_W, SKY_H } from './nebulaSky';
import { AsteroidView } from './asteroids';
import { makePlanetLook, type PlanetLook } from './planetShader';
import { quality } from '../core/quality';

// Everything static-ish in a star system: star (or black hole), bodies, stations, starfield.
// Pure view: positions come from universe.ts + state.time.

const TAU = Math.PI * 2;

export interface BodyView {
  body: Body;
  group: THREE.Group; // at body position
  mesh: THREE.Mesh; // spinning surface (sphere) or ring segment
  clouds?: THREE.Mesh;
  atmo?: THREE.Mesh;
  look?: PlanetLook;
  spin: number; // rad/s
  ringR?: number; // ringworld: radius of the arc
  ringArc?: number;
  ringBand?: number;
  rings?: THREE.Mesh;
}

export interface StationView {
  index: number;
  group: THREE.Group;
  spin: number;
  radius: number;
  /** solid hub radius the ship is kept out of */
  core: number;
}

export class SystemView {
  readonly root = new THREE.Group();
  readonly bodies: BodyView[] = [];
  readonly stations: StationView[] = [];
  readonly starGroup = new THREE.Group();
  /** one group per central star (starGroups[0] === starGroup) */
  readonly starGroups: THREE.Group[] = [];
  readonly sky = new THREE.Group(); // follows the camera
  readonly light: THREE.PointLight;
  readonly lights: THREE.PointLight[] = [];
  readonly isBlackHole: boolean;
  readonly asteroids: AsteroidView;
  /** nebula haze for the scene (null in open space) */
  fog: THREE.FogExp2 | null = null;
  /** tint for speed dust */
  dustColor = 0xb8a890;
  horizon = 0; // event horizon radius
  private disk?: THREE.Mesh;
  private glitchFlip = 0;

  constructor(
    readonly sys: StarSystem,
    private galaxySeedValue: number,
  ) {
    this.isBlackHole = sys.star === 'X';
    this.root.add(this.sky);
    const multi = sys.starBodies.length;
    sys.starBodies.forEach((sb, i) => {
      const grp = i === 0 ? this.starGroup : new THREE.Group();
      this.starGroups.push(grp);
      this.root.add(grp);
      const l = new THREE.PointLight(this.isBlackHole ? 0xffb070 : new THREE.Color(sb.color), this.isBlackHole ? 1.6 : 2.6 / Math.sqrt(multi), 0, 0);
      this.lights.push(l);
      this.root.add(l);
    });
    this.light = this.lights[0];
    this.root.add(new THREE.AmbientLight(0x404058, this.isBlackHole ? 0.9 : 0.55));
    this.buildStar();
    this.buildSky();
    for (const b of sys.bodies) this.bodies.push(this.buildBody(b));
    sys.stations.forEach((s, i) => {
      const g = buildStationModel(s.seed, FACTIONS[sys.faction].color, s.archetype);
      this.root.add(g);
      this.stations.push({ index: i, group: g, spin: s.carrier ? 0 : 0.02 + (hash32('spin', s.seed) % 100) / 4000, radius: g.userData.radius as number, core: (g.userData.core as number) ?? (g.userData.radius as number) * 0.45 });
    });
    this.asteroids = new AsteroidView(sys);
    this.root.add(this.asteroids.group);
  }

  private buildStar() {
    const sys = this.sys;
    const R = sys.starRadius;
    if (this.isBlackHole) {
      this.horizon = R * 0.5;
      const hole = new THREE.Mesh(new THREE.SphereGeometry(this.horizon, 24, 16), new THREE.MeshBasicMaterial({ color: 0x000000 }));
      this.starGroup.add(hole);
      // photon ring: hard glow just outside the horizon
      const ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('#ffd7a0', 32, true), color: 0xffffff, depthWrite: false, blending: THREE.AdditiveBlending }));
      ring.scale.setScalar(this.horizon * 2.6);
      this.starGroup.add(ring);
      const hole2 = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0x000000, depthWrite: false }));
      hole2.scale.setScalar(this.horizon * 1.9);
      hole2.renderOrder = 3;
      this.starGroup.add(hole2);
      this.disk = new THREE.Mesh(
        new THREE.RingGeometry(this.horizon * 1.4, R * 6, 64, 1),
        new THREE.MeshBasicMaterial({ map: diskTexture(sys.seed), transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      // ring UVs: map radially by setting uv from position
      const pos = this.disk.geometry.attributes.position as THREE.BufferAttribute;
      const uv = this.disk.geometry.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (R * 12) + 0.5, pos.getY(i) / (R * 12) + 0.5);
      this.disk.rotation.x = -Math.PI / 2 + 0.35;
      this.starGroup.add(this.disk);
      // a second, tilted thin disk reads as the lensed back side
      const back = this.disk.clone();
      back.rotation.x = 0.25;
      back.scale.setScalar(0.55);
      this.starGroup.add(back);
    } else {
      sys.starBodies.forEach((sb, i) => {
        const grp = this.starGroups[i];
        const R = sb.radius;
        const core = new THREE.Mesh(new THREE.SphereGeometry(R, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(sb.color) }));
        grp.add(core);
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(sb.color, 32), depthWrite: false, blending: THREE.AdditiveBlending }));
        glow.scale.setScalar(R * 7);
        grp.add(glow);
        const corona = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(sb.color, 16, true), depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.6 }));
        corona.scale.setScalar(R * 3);
        grp.add(corona);
      });
      if (sys.starBodies.length > 1) {
        // a faint shared envelope: the stars are close enough to share a glow
        const reach = Math.max(...sys.starBodies.map((sb) => sb.orbitRadius + sb.radius));
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(sys.starColor, 32), depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.35 }));
        halo.scale.setScalar(reach * 5);
        this.root.add(halo);
      }
    }
  }

  private buildSky() {
    const r = new Rng(hash32('stars', this.sys.seed));
    const n = 1600;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const tints = [
      [1, 1, 1],
      [0.75, 0.85, 1],
      [1, 0.85, 0.6],
      [1, 0.6, 0.5],
      [0.8, 0.7, 1],
    ];
    for (let i = 0; i < n; i++) {
      // bias toward a galactic band
      const u = r.range(-1, 1) * (r.chance(0.6) ? 0.25 : 1);
      const th = r.range(0, TAU);
      const s = Math.sqrt(1 - u * u);
      const R = 30000;
      pos.set([Math.cos(th) * s * R, u * R, Math.sin(th) * s * R], i * 3);
      const t = r.pick(tints);
      const b = r.range(0.35, 1);
      col.set([t[0] * b, t[1] * b, t[2] * b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 1.5, sizeAttenuation: false, vertexColors: true, depthWrite: false, fog: false }));
    pts.frustumCulled = false;
    this.sky.add(pts);
    // a couple of big bright stars
    const geo2 = new THREE.BufferGeometry();
    const p2 = new Float32Array(40 * 3);
    for (let i = 0; i < 40; i++) {
      const v = new THREE.Vector3(r.range(-1, 1), r.range(-0.4, 0.4), r.range(-1, 1)).normalize().multiplyScalar(29000);
      p2.set([v.x, v.y, v.z], i * 3);
    }
    geo2.setAttribute('position', new THREE.BufferAttribute(p2, 3));
    const big = new THREE.Points(geo2, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, color: 0xfff2d0, depthWrite: false, fog: false }));
    big.frustumCulled = false;
    this.sky.add(big);
    // procedural nebula + galaxy band skybox
    const info = skyPixels(this.sys, nebulae(this.galaxySeed()));
    const c = document.createElement('canvas');
    c.width = SKY_W;
    c.height = SKY_H;
    const g = c.getContext('2d')!;
    const img = g.createImageData(SKY_W, SKY_H);
    img.data.set(info.pixels);
    g.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(32000, 48, 24), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false, fog: false }));
    // three's sphere puts u = 0 at -X; mirroring x makes u = longitude from +X toward +Z, matching skyDir
    dome.scale.x = -1;
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    this.sky.add(dome);
    if (info.fog) {
      const fc = new THREE.Color().setRGB(info.fog.color[0] / 255, info.fog.color[1] / 255, info.fog.color[2] / 255, THREE.SRGBColorSpace);
      this.fog = new THREE.FogExp2(fc, info.fog.density);
      const neb = nebulae(this.galaxySeed())[this.sys.nebula];
      this.dustColor = new THREE.Color(neb.color2).lerp(new THREE.Color(0xb8a890), 0.4).getHex();
    }
  }

  /** The galaxy seed is not stored on the system; recover it from the stub cache via the seed chain. */
  private galaxySeed(): number {
    return this.galaxySeedValue;
  }

  private buildBody(b: Body): BodyView {
    const group = new THREE.Group();
    this.root.add(group);
    const tex = bodyTextures(b.params);
    const spin = (TAU / b.params.dayLength) * 0.25;
    if (b.kind === 'ringworld') {
      const ringR = b.radius * 3.2;
      const band = b.radius * 0.9;
      const arc = 1.3;
      const geo = new THREE.CylinderGeometry(ringR, ringR, band, 48, 1, true, -arc / 2, arc);
      // habitat is on the inner face of the cylinder (normals point outward), so draw back faces
      const mat = new THREE.MeshLambertMaterial({ map: tex.surface, side: THREE.BackSide });
      const mesh = new THREE.Mesh(geo, mat);
      // cylinder theta 0 points +Z; the arc midpoint sits at +Z*ringR. Shift so the midpoint is at the group origin.
      mesh.position.set(0, 0, -ringR);
      const holder = new THREE.Group();
      holder.add(mesh);
      // outer hull walls + broken ends
      const shellMat = new THREE.MeshLambertMaterial({ color: 0x8a8e98 });
      const shell = new THREE.Mesh(new THREE.CylinderGeometry(ringR + 3, ringR + 3, band + 8, 48, 1, true, -arc / 2, arc), shellMat);
      shell.position.copy(mesh.position);
      holder.add(shell);
      const r = new Rng(hash32('ringbits', b.seed));
      for (const end of [-1, 1]) {
        for (let k = 0; k < 7; k++) {
          const a = end * (arc / 2 + r.range(0.02, 0.18));
          const s = r.range(6, 22);
          const chunk = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.6, s * 0.8), shellMat);
          chunk.position.set(Math.sin(a) * ringR, r.range(-band / 2, band / 2), Math.cos(a) * ringR - ringR);
          chunk.rotation.set(r.range(0, 3), r.range(0, 3), r.range(0, 3));
          holder.add(chunk);
        }
      }
      holder.rotation.x = 0.2;
      group.add(holder);
      return { body: b, group, mesh, spin: 0, ringR, ringArc: arc, ringBand: band };
    }
    // glitch worlds keep the plain material: their texture swaps every few frames
    const look = b.glitch ? null : makePlanetLook(b.params, tex.surface, b.seed);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(b.radius, 64, 32), look ? look.surface : new THREE.MeshLambertMaterial({ map: tex.surface }));
    group.add(mesh);
    const view: BodyView = { body: b, group, mesh, spin, look: look ?? undefined };
    if (b.rings) {
      view.rings = buildRings(b.rings);
      group.add(view.rings);
    }
    if (look?.clouds) {
      const cl = new THREE.Mesh(new THREE.SphereGeometry(b.radius * 1.02, 48, 24), look.clouds);
      group.add(cl);
      view.clouds = cl;
    } else if (tex.clouds && !look) {
      const cl = new THREE.Mesh(new THREE.SphereGeometry(b.radius * 1.025, 40, 20), new THREE.MeshLambertMaterial({ map: tex.clouds, transparent: true, depthWrite: false }));
      group.add(cl);
      view.clouds = cl;
    }
    if (b.params.liquid !== 'none' || b.kind === 'planet') {
      const c = new THREE.Color().setRGB(b.params.palette.sky[0] / 255, b.params.palette.sky[1] / 255, b.params.palette.sky[2] / 255);
      const atmo = new THREE.Mesh(
        new THREE.SphereGeometry(b.radius * 1.12, 32, 16),
        new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.16, side: THREE.BackSide, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      group.add(atmo);
      view.atmo = atmo;
    }
    return view;
  }

  /** Advance orbits and spins to universe time t. camPos keeps the sky centred on the viewer. */
  update(t: number, camPos: THREE.Vector3, dt: number) {
    const p: [number, number, number] = [0, 0, 0];
    for (const v of this.bodies) {
      bodyPosition(this.sys, v.body.index, t, p);
      v.group.position.set(p[0], p[1], p[2]);
      if (v.body.kind !== 'ringworld') {
        v.mesh.rotation.y = (t * v.spin) % TAU;
        if (v.clouds) v.clouds.rotation.y = (t * v.spin * 1.3) % TAU;
        v.look?.update(v.group.position, (t * v.spin * 0.3) % TAU + v.mesh.rotation.y, t, quality.high);
        if (v.clouds && v.look) v.clouds.visible = quality.high;
      } else {
        // ringworld segment: habitat side (local -Z, toward the arc's axis) faces the star
        v.group.rotation.y = Math.atan2(p[0], p[2]);
      }
      if (v.body.glitch) {
        this.glitchFlip -= dt;
        if (this.glitchFlip <= 0) {
          const tex = bodyTextures(v.body.params);
          const mat = v.mesh.material as THREE.MeshLambertMaterial;
          mat.map = mat.map === tex.surface && Math.random() < 0.5 ? tex.glitch! : tex.surface;
          mat.needsUpdate = true;
          v.mesh.position.x = mat.map === tex.surface ? 0 : (Math.random() - 0.5) * v.body.radius * 0.08;
          this.glitchFlip = mat.map === tex.surface ? 0.3 + Math.random() * 1.6 : 0.05 + Math.random() * 0.12;
        }
      }
    }
    for (const s of this.stations) {
      stationPosition(this.sys, s.index, t, p);
      s.group.position.set(p[0], p[1], p[2]);
      const info = this.sys.stations[s.index];
      s.group.rotation.y = info.carrier ? info.carrier.yaw : (t * s.spin) % TAU;
      animateStation(s.group, t);
    }
    if (this.disk) this.disk.rotation.z = (t * 0.15) % TAU;
    if (!this.isBlackHole)
      for (let i = 0; i < this.starGroups.length; i++) {
        starPosition(this.sys, i, t, p);
        this.starGroups[i].position.set(p[0], p[1], p[2]);
        this.lights[i].position.set(p[0], p[1], p[2]);
      }
    this.asteroids.update(t, camPos, t);
    this.sky.position.copy(camPos);
  }

  /** World position + outward normal of station i's hangar mouth. */
  stationMouth(i: number, outPos: THREE.Vector3, outNormal: THREE.Vector3) {
    const g = this.stations[i].group;
    g.updateMatrixWorld();
    outPos.copy(g.userData.mouth as THREE.Vector3).applyMatrix4(g.matrixWorld);
    outNormal.copy(g.userData.mouthNormal as THREE.Vector3).applyQuaternion(g.quaternion);
  }

  /** Equirectangular entry coords (u = longitude) of a world point on body i, accounting for spin. */
  entryUV(i: number, world: THREE.Vector3): [number, number] {
    const v = this.bodies[i];
    v.group.updateMatrixWorld();
    if (v.body.kind === 'ringworld') {
      const local = v.mesh.worldToLocal(world.clone());
      const ang = Math.atan2(local.x, local.z);
      const u = 0.5 + ang / (v.ringArc! * 2);
      const vv = 0.5 - (local.y / v.ringBand!) * 0.35;
      return [Math.min(0.999, Math.max(0, u)), Math.min(0.69, Math.max(0.31, vv))];
    }
    const d = v.mesh.worldToLocal(world.clone()).normalize();
    const vv = Math.acos(Math.max(-1, Math.min(1, d.y))) / Math.PI;
    let u = Math.atan2(d.z, -d.x) / TAU;
    u = ((u % 1) + 1) % 1;
    return [u, Math.min(0.999, vv)];
  }

  /** Inverse of entryUV: world direction from the body's centre for u,v. */
  surfaceDir(i: number, u: number, vv: number, out: THREE.Vector3): THREE.Vector3 {
    const v = this.bodies[i];
    v.group.updateMatrixWorld();
    const phi = u * TAU,
      th = vv * Math.PI;
    out.set(-Math.cos(phi) * Math.sin(th), Math.cos(th), Math.sin(phi) * Math.sin(th));
    if (v.body.kind === 'ringworld') out.set(0, 0, -1);
    return out.transformDirection(v.mesh.matrixWorld);
  }

  dispose() {
    this.asteroids.dispose();
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.root.removeFromParent();
  }
}

// ------------------------------------------------------------------ planetary rings

const ringTexCache = new Map<number, THREE.CanvasTexture>();

/** Banded ring texture: x = radial (inner -> outer), y = around. Dithered alpha gives hard pixel gaps. */
function ringTexture(r: Rings): THREE.CanvasTexture {
  const hit = ringTexCache.get(r.seed);
  if (hit) return hit;
  const W = 64,
    H = 64;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, H);
  const rng = new Rng(r.seed);
  // radial profile: bands with density and gaps
  const dens: number[] = [];
  const cols: THREE.Color[] = [];
  const nb = r.colors.length;
  let gapAt = rng.range(0.45, 0.75);
  const gapW = rng.range(0.03, 0.07);
  for (let x = 0; x < W; x++) {
    const t = x / (W - 1);
    const bi = Math.min(nb - 1, Math.floor(t * nb + Math.sin(t * 17 + r.seed) * 0.4));
    cols.push(new THREE.Color(r.colors[Math.max(0, bi)]));
    let d = 0.55 + 0.45 * Math.sin(t * rng.range(20, 40) + rng.range(0, 6));
    d *= Math.min(1, t * 6) * Math.min(1, (1 - t) * 5); // soft-ish edges
    if (Math.abs(t - gapAt) < gapW) d *= 0.08;
    if (rng.chance(0.08)) d *= 0.3;
    dens.push(Math.max(0, Math.min(1, d)));
  }
  gapAt = 0;
  const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const th = (bayer[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
      const clump = 0.85 + 0.3 * Math.sin(y * 0.7 + x * 0.3) * Math.sin(y * 0.23);
      const a = dens[x] * clump > th ? 255 : 0;
      const col = cols[x];
      const sh = 0.85 + ((x * 13 + y * 7) % 5) * 0.06;
      img.data[o] = Math.min(255, col.r * 255 * sh);
      img.data[o + 1] = Math.min(255, col.g * 255 * sh);
      img.data[o + 2] = Math.min(255, col.b * 255 * sh);
      img.data[o + 3] = a;
    }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapT = THREE.RepeatWrapping;
  ringTexCache.set(r.seed, tex);
  return tex;
}

function buildRings(r: Rings): THREE.Mesh {
  const seg = 72;
  const geo = new THREE.RingGeometry(r.inner, r.outer, seg, 6);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i);
    const rad = Math.hypot(x, y);
    uv.setXY(i, (rad - r.inner) / (r.outer - r.inner), ((i % (seg + 1)) / seg) * 6);
  }
  const tex = ringTexture(r);
  // rings scatter light through: a dim self-lit copy keeps the shadowed face readable
  const mat = new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide, alphaTest: 0.5, emissive: 0x3a3a3a, emissiveMap: tex });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.order = 'YXZ';
  mesh.rotation.y = r.yaw;
  mesh.rotation.x = -Math.PI / 2 + r.tilt;
  return mesh;
}
