import * as THREE from 'three';
import { Rng, hash32 } from '../core/rng';
import { FACTIONS, bodyPosition, stationPosition, type StarSystem, type Body } from '../core/universe';
import { bodyTextures, diskTexture, glowTexture } from './planetTexture';
import { buildStationModel, animateStation } from './stationModel';

// Everything static-ish in a star system: star (or black hole), bodies, stations, starfield.
// Pure view: positions come from universe.ts + state.time.

const TAU = Math.PI * 2;

export interface BodyView {
  body: Body;
  group: THREE.Group; // at body position
  mesh: THREE.Mesh; // spinning surface (sphere) or ring segment
  clouds?: THREE.Mesh;
  atmo?: THREE.Mesh;
  spin: number; // rad/s
  ringR?: number; // ringworld: radius of the arc
  ringArc?: number;
  ringBand?: number;
}

export interface StationView {
  index: number;
  group: THREE.Group;
  spin: number;
  radius: number;
}

export class SystemView {
  readonly root = new THREE.Group();
  readonly bodies: BodyView[] = [];
  readonly stations: StationView[] = [];
  readonly starGroup = new THREE.Group();
  readonly sky = new THREE.Group(); // follows the camera
  readonly light: THREE.PointLight;
  readonly isBlackHole: boolean;
  horizon = 0; // event horizon radius
  private disk?: THREE.Mesh;
  private glitchFlip = 0;

  constructor(readonly sys: StarSystem) {
    this.isBlackHole = sys.star === 'X';
    this.root.add(this.starGroup, this.sky);
    this.light = new THREE.PointLight(this.isBlackHole ? 0xffb070 : new THREE.Color(sys.starColor), this.isBlackHole ? 1.6 : 2.6, 0, 0);
    this.root.add(this.light);
    this.root.add(new THREE.AmbientLight(0x404058, this.isBlackHole ? 0.9 : 0.55));
    this.buildStar();
    this.buildSky();
    for (const b of sys.bodies) this.bodies.push(this.buildBody(b));
    sys.stations.forEach((s, i) => {
      const g = buildStationModel(s.seed, FACTIONS[sys.faction].color);
      this.root.add(g);
      this.stations.push({ index: i, group: g, spin: 0.02 + (hash32('spin', s.seed) % 100) / 4000, radius: g.userData.radius as number });
    });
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
      const core = new THREE.Mesh(new THREE.SphereGeometry(R, 24, 16), new THREE.MeshBasicMaterial({ color: new THREE.Color(sys.starColor) }));
      this.starGroup.add(core);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(sys.starColor, 32), depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.scale.setScalar(R * 7);
      this.starGroup.add(glow);
      const corona = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(sys.starColor, 16, true), depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.6 }));
      corona.scale.setScalar(R * 3);
      this.starGroup.add(corona);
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
    const big = new THREE.Points(geo2, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, color: 0xfff2d0, depthWrite: false }));
    big.frustumCulled = false;
    this.sky.add(big);
    // nebula smudges: big faint sprites
    for (let i = 0; i < 5; i++) {
      const hue = r.range(0, 1);
      const c = new THREE.Color().setHSL(hue, 0.7, 0.4);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('#' + c.getHexString(), 32), opacity: 0.07, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      const v = new THREE.Vector3(r.range(-1, 1), r.range(-0.3, 0.3), r.range(-1, 1)).normalize().multiplyScalar(26000);
      sp.position.copy(v);
      sp.scale.setScalar(r.range(6000, 14000));
      this.sky.add(sp);
    }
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
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(b.radius, 48, 24), new THREE.MeshLambertMaterial({ map: tex.surface }));
    group.add(mesh);
    const view: BodyView = { body: b, group, mesh, spin };
    if (tex.clouds) {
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
      s.group.rotation.y = (t * s.spin) % TAU;
      animateStation(s.group, t);
    }
    if (this.disk) this.disk.rotation.z = (t * 0.15) % TAU;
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
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.root.removeFromParent();
  }
}
