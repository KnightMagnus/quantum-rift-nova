import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng, hash32 } from '../core/rng';
import type { StationArchetype } from '../core/universe';
import { glowTexture } from './planetTexture';
import { rockGeometry } from './asteroids';

// Chunky exterior models for stations, one family per archetype:
//   wheel (spinning habitat ring on an axle), spire (tall tower), cluster (modules on struts),
//   frame (open girder yard with cranes and containers), rock (hollowed asteroid base).
// Every model has a lit hangar module whose mouth faces local -X.
// userData: mouth (local point), mouthNormal, blinkers (lamps to flash), radius (bounding), core (solid hub radius).
// Static parts are merged per material so a station is a handful of draw calls.

let panelTex: THREE.CanvasTexture | null = null;
export function panelTexture(): THREE.CanvasTexture {
  if (panelTex) return panelTex;
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d')!;
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const seam = x % 8 === 0 || y % 8 === 0;
      const rivet = (x % 8 === 2 && y % 8 === 2) || (x % 8 === 5 && y % 8 === 5);
      const v = seam ? 92 : rivet ? 110 : 160 + ((x * 7 + y * 13) % 5) * 4;
      g.fillStyle = `rgb(${v},${v + 4},${v + 14})`;
      g.fillRect(x, y, 1, 1);
    }
  panelTex = new THREE.CanvasTexture(c);
  panelTex.magFilter = panelTex.minFilter = THREE.NearestFilter;
  panelTex.generateMipmaps = false;
  panelTex.wrapS = panelTex.wrapT = THREE.RepeatWrapping;
  panelTex.colorSpace = THREE.SRGBColorSpace;
  return panelTex;
}

/** Window strip texture: dark band with lit pixel windows. */
let winTex: THREE.CanvasTexture | null = null;
function windowTexture(): THREE.CanvasTexture {
  if (winTex) return winTex;
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 8;
  const g = c.getContext('2d')!;
  g.fillStyle = '#2a2a34';
  g.fillRect(0, 0, 16, 8);
  for (let x = 0; x < 16; x += 2) {
    const lit = (x * 7) % 5 !== 0;
    g.fillStyle = lit ? '#ffe9a0' : '#3a3a48';
    g.fillRect(x, 3, 1, 2);
  }
  winTex = new THREE.CanvasTexture(c);
  winTex.magFilter = winTex.minFilter = THREE.NearestFilter;
  winTex.generateMipmaps = false;
  winTex.wrapS = winTex.wrapT = THREE.RepeatWrapping;
  winTex.colorSpace = THREE.SRGBColorSpace;
  return winTex;
}

const ACCENTS = [0xffb340, 0x5ae8ff, 0xff5a78, 0x7dff8a, 0xc04dff];
const CONTAINER = [0xc8502a, 0x2a7ac8, 0xd8b030, 0x3a9a5a, 0x8a4ac8, 0xd0d0c8];

/** Collects geometry per material and merges it at the end. */
class Kit {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private o = new THREE.Object3D();
  constructor(readonly g: THREE.Group) {}
  add(geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    this.o.position.set(x, y, z);
    this.o.rotation.set(rx, ry, rz);
    this.o.updateMatrix();
    geo.applyMatrix4(this.o.matrix);
    let list = this.parts.get(m);
    if (!list) this.parts.set(m, (list = []));
    list.push(geo);
  }
  box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    this.add(new THREE.BoxGeometry(w, h, d), m, x, y, z, rx, ry, rz);
  }
  cyl(r0: number, r1: number, h: number, seg: number, m: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    this.add(new THREE.CylinderGeometry(r0, r1, h, seg), m, x, y, z, rx, ry, rz);
  }
  /** Beam between two points (square section). */
  beam(a: THREE.Vector3, b: THREE.Vector3, t: number, m: THREE.Material) {
    const len = a.distanceTo(b);
    const geo = new THREE.BoxGeometry(t, len, t);
    const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3().subVectors(b, a).normalize());
    geo.applyQuaternion(q);
    geo.translate(mid.x, mid.y, mid.z);
    let list = this.parts.get(m);
    if (!list) this.parts.set(m, (list = []));
    list.push(geo);
  }
  finish() {
    for (const [m, list] of this.parts) {
      const nonIdx = list.map((g) => (g.index ? g.toNonIndexed() : g));
      const merged = mergeGeometries(nonIdx, false);
      for (const g of list) g.dispose();
      if (merged) this.g.add(new THREE.Mesh(merged, m));
    }
    this.parts.clear();
  }
}

interface Mats {
  hull: THREE.MeshLambertMaterial;
  dark: THREE.MeshLambertMaterial;
  accent: THREE.MeshBasicMaterial;
  faction: THREE.MeshLambertMaterial;
  solar: THREE.MeshLambertMaterial;
  window: THREE.MeshBasicMaterial;
  winStrip: THREE.MeshLambertMaterial;
  mouth: THREE.MeshBasicMaterial;
  accentColor: number;
}

function makeMats(r: Rng, factionColor: string): Mats {
  const tex = panelTexture();
  const accent = r.pick(ACCENTS);
  const fc = new THREE.Color(factionColor);
  return {
    hull: new THREE.MeshLambertMaterial({ map: tex, color: 0xd8d4cc }),
    dark: new THREE.MeshLambertMaterial({ map: tex, color: 0x6a6e78 }),
    accent: new THREE.MeshBasicMaterial({ color: accent }),
    faction: new THREE.MeshLambertMaterial({ color: fc, emissive: fc.clone().multiplyScalar(0.25) }),
    solar: new THREE.MeshLambertMaterial({ color: 0x2b3f88, emissive: 0x0a1030 }),
    window: new THREE.MeshBasicMaterial({ color: 0xffe9a0 }),
    winStrip: new THREE.MeshLambertMaterial({ map: windowTexture(), emissive: 0xffffff, emissiveMap: windowTexture() }),
    mouth: new THREE.MeshBasicMaterial({ color: 0x1a0c04 }),
    accentColor: accent,
  };
}

/**
 * Hangar module centred at (cx, cy, cz) with its mouth on the -X face.
 * Returns the local mouth point. Adds blinking approach lights and a glow sprite.
 */
function hangar(k: Kit, g: THREE.Group, M: Mats, blinkers: THREE.Mesh[], cx: number, cy: number, cz: number, size = 1): THREE.Vector3 {
  const W = 18 * size,
    H = 16 * size,
    D = 22 * size;
  k.box(W, H, D, M.hull, cx, cy, cz);
  k.box(W + 1, 2, D + 1, M.faction, cx, cy + H / 2 + 1, cz);
  k.box(W * 0.6, 3, D * 0.5, M.dark, cx + W * 0.1, cy - H / 2 - 1.5, cz);
  const mouthX = cx - W / 2 - 0.05;
  const mw = 16 * size,
    mh = 11 * size;
  const mouth = new THREE.Mesh(new THREE.PlaneGeometry(mw, mh), M.mouth);
  mouth.position.set(mouthX, cy - 0.5, cz);
  mouth.rotation.y = -Math.PI / 2;
  g.add(mouth);
  // interior glow strips seen through the opening
  for (let i = 0; i < 4; i++) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(mw - 2, 0.8), M.accent);
    strip.position.set(mouthX + 0.02, cy - mh / 2 + 0.5 + i * (mh / 4), cz);
    strip.rotation.y = -Math.PI / 2;
    g.add(strip);
  }
  // frame
  k.box(1, mh + 2, 1, M.accent, mouthX - 0.5, cy - 0.5, cz - mw / 2 - 0.5);
  k.box(1, mh + 2, 1, M.accent, mouthX - 0.5, cy - 0.5, cz + mw / 2 + 0.5);
  k.box(1, 1, mw + 2, M.accent, mouthX - 0.5, cy + mh / 2 + 0.7, cz);
  k.box(1, 1, mw + 2, M.accent, mouthX - 0.5, cy - mh / 2 - 1.7, cz);
  // approach runway lights
  for (let s = 1; s <= 4; s++)
    for (const side of [-1, 1]) {
      const l = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.2), M.accent);
      l.position.set(mouthX - s * 8, cy - mh / 2 - 1.5, cz + side * (mw / 2 + 2));
      l.userData.seq = s;
      g.add(l);
      blinkers.push(l);
    }
  // soft lit halo so the mouth reads from far away
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('#' + new THREE.Color(M.accentColor).getHexString(), 16, true), depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 }));
  glow.position.set(mouthX - 2, cy - 0.5, cz);
  glow.scale.setScalar(mw * 1.6);
  g.add(glow);
  return new THREE.Vector3(mouthX, cy - 0.5, cz);
}

function beacon(g: THREE.Group, M: Mats, blinkers: THREE.Mesh[], x: number, y: number, z: number, s = 3) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), M.accent);
  b.position.set(x, y, z);
  g.add(b);
  blinkers.push(b);
}

/** True if a point would sit in the docking approach corridor (in front of a -X mouth at height my). */
const inApproach = (x: number, y: number, z: number, my: number, mx: number) => x < mx + 10 && Math.abs(y - my) < 16 && Math.abs(z) < 18;

// ------------------------------------------------------------------ archetypes

function buildWheel(r: Rng, k: Kit, g: THREE.Group, M: Mats, bl: THREE.Mesh[]) {
  const R = r.range(64, 90);
  const axleH = r.range(70, 96);
  k.cyl(7, 7, axleH, 8, M.dark, 0, 0, 0);
  k.cyl(14, 14, 12, 8, M.hull, 0, 0, 0);
  k.cyl(15, 15, 2, 8, M.faction, 0, 7, 0);
  // the wheel: chunky polygon torus with a window band
  const seg = r.pick([16, 20, 24]);
  const tube = r.range(6, 9);
  k.add(new THREE.TorusGeometry(R, tube, 4, seg), M.hull, 0, 0, 0, Math.PI / 2, 0, 0);
  k.add(new THREE.TorusGeometry(R + tube * 0.75, tube * 0.35, 3, seg), M.winStrip, 0, 0, 0, Math.PI / 2, 0, 0);
  const spokes = r.pick([3, 4, 6]);
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2 + 0.4;
    k.beam(new THREE.Vector3(Math.cos(a) * 14, 0, Math.sin(a) * 14), new THREE.Vector3(Math.cos(a) * (R - tube), 0, Math.sin(a) * (R - tube)), 3, M.dark);
    // pods on the rim
    k.box(12, tube * 2.4, 12, M.faction, Math.cos(a) * R, 0, Math.sin(a) * R, 0, -a, 0);
  }
  // counter-wheel / solar ring below
  if (r.chance(0.6)) {
    k.add(new THREE.TorusGeometry(R * 0.55, 2.5, 3, 12), M.dark, 0, -axleH * 0.32, 0, Math.PI / 2, 0, 0);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      k.box(24, 0.8, 9, M.solar, Math.cos(a) * R * 0.55, -axleH * 0.32, Math.sin(a) * R * 0.55, 0, -a, 0);
    }
  }
  beacon(g, M, bl, 0, axleH / 2 + 2, 0);
  beacon(g, M, bl, 0, -axleH / 2 - 2, 0);
  // hangar high on the axle, above the wheel plane so the approach is clear
  const hy = axleH * 0.32;
  k.box(10, 6, 6, M.dark, -9, hy, 0);
  const mouth = hangar(k, g, M, bl, -7 - 9 - 5, hy, 0);
  return { mouth, radius: R + tube + 6, core: 16 };
}

function buildSpire(r: Rng, k: Kit, g: THREE.Group, M: Mats, bl: THREE.Mesh[]) {
  const H = r.range(120, 170);
  const base = r.range(14, 20);
  const tiers = r.int(4, 7);
  const y0 = -H * 0.45;
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const h = H / tiers;
    const w = base * (1 - t * 0.55);
    const y = y0 + h * (i + 0.5);
    const round = r.chance(0.5);
    if (round) k.cyl(w * 0.6, w * 0.7, h - 2, 8, i % 2 ? M.dark : M.hull, 0, y, 0);
    else k.box(w, h - 2, w, i % 2 ? M.dark : M.hull, 0, y, 0);
    k.box(w + 2, 1.5, w + 2, M.faction, 0, y + h / 2 - 1, 0);
    k.add(new THREE.CylinderGeometry(w * 0.72, w * 0.72, 1.4, 8, 1, true), M.winStrip, 0, y, 0);
    // balcony pods
    if (r.chance(0.6)) {
      const n = r.int(2, 4);
      for (let p = 0; p < n; p++) {
        const a = (p / n) * Math.PI * 2 + r.range(0, 1);
        const px = Math.cos(a) * (w * 0.6 + 8),
          pz = Math.sin(a) * (w * 0.6 + 8);
        if (inApproach(px, y, pz, 0, -20)) continue;
        k.box(10, 5, 10, M.hull, px, y, pz, 0, -a, 0);
        k.box(10.2, 1, 10.2, M.window, px, y + 0.5, pz, 0, -a, 0);
      }
    }
  }
  // antenna spike + crown ring
  k.cyl(0.8, 2, 40, 6, M.dark, 0, y0 + H + 20, 0);
  k.add(new THREE.TorusGeometry(base * 0.9, 1.2, 3, 12), M.faction, 0, y0 + H - 6, 0, Math.PI / 2, 0, 0);
  beacon(g, M, bl, 0, y0 + H + 41, 0);
  // root: thruster bells
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    k.cyl(3, 6, 10, 6, M.dark, Math.cos(a) * base * 0.4, y0 - 4, Math.sin(a) * base * 0.4);
  }
  // fins / solar vanes
  const vanes = r.int(2, 4);
  for (let i = 0; i < vanes; i++) {
    const a = (i / vanes) * Math.PI * 2 + Math.PI / 4;
    k.box(1, H * 0.4, 30, M.solar, Math.cos(a) * (base * 0.6 + 16), y0 + H * 0.35, Math.sin(a) * (base * 0.6 + 16), 0, -a + Math.PI / 2, 0);
  }
  const mouth = hangar(k, g, M, bl, -base * 0.5 - 9, 0, 0);
  return { mouth, radius: Math.max(H * 0.6, base + 40), core: base * 0.7 };
}

function buildCluster(r: Rng, k: Kit, g: THREE.Group, M: Mats, bl: THREE.Mesh[]) {
  const core = r.range(14, 20);
  k.box(core * 2, core * 1.4, core * 2, M.hull, 0, 0, 0);
  k.box(core * 2 + 1, 1.5, core * 2 + 1, M.faction, 0, core * 0.7, 0);
  const n = r.int(6, 11);
  let maxD = core * 2;
  const placed: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    let p: THREE.Vector3 | null = null;
    for (let tries = 0; tries < 12 && !p; tries++) {
      const d = r.range(core * 1.8, core * 3.6);
      const a = r.range(0, Math.PI * 2),
        e = r.range(-0.7, 0.7);
      const c = new THREE.Vector3(Math.cos(a) * Math.cos(e) * d, Math.sin(e) * d, Math.sin(a) * Math.cos(e) * d);
      if (inApproach(c.x, c.y, c.z, 0, -core - 18)) continue;
      if (placed.some((q) => q.distanceTo(c) < 18)) continue;
      p = c;
    }
    if (!p) continue;
    placed.push(p);
    const kind = r.int(0, 3);
    const s = r.range(8, 14);
    const m = r.chance(0.3) ? M.faction : r.chance(0.5) ? M.hull : M.dark;
    if (kind === 0) k.box(s * 1.4, s, s, m, p.x, p.y, p.z, 0, r.range(0, 3), 0);
    else if (kind === 1) k.cyl(s * 0.6, s * 0.6, s * 2, 8, m, p.x, p.y, p.z, r.chance(0.5) ? Math.PI / 2 : 0, r.range(0, 3), 0);
    else if (kind === 2) k.add(new THREE.IcosahedronGeometry(s * 0.8, 0), m, p.x, p.y, p.z);
    else {
      // tank pair
      k.cyl(s * 0.4, s * 0.4, s * 1.6, 6, M.dark, p.x - s * 0.45, p.y, p.z);
      k.cyl(s * 0.4, s * 0.4, s * 1.6, 6, M.dark, p.x + s * 0.45, p.y, p.z);
    }
    k.box(s * 0.9, 1, s * 0.9, M.window, p.x, p.y + s * 0.5 + 0.3, p.z);
    k.beam(new THREE.Vector3(0, 0, 0), p, 2.2, M.dark);
    if (r.chance(0.35)) beacon(g, M, bl, p.x, p.y + s * 0.7 + 2, p.z, 1.6);
    maxD = Math.max(maxD, p.length() + s);
  }
  // a few long solar booms
  for (let i = 0; i < 2; i++) {
    const side = i ? 1 : -1;
    k.box(2, 2, maxD * 1.2, M.dark, core * 0.3, side * (core * 0.7 + 4), side * maxD * 0.6);
    k.box(16, 0.8, maxD * 0.9, M.solar, core * 0.3, side * (core * 0.7 + 4), side * maxD * 0.75);
  }
  beacon(g, M, bl, 0, core * 0.7 + 6, 0);
  const mouth = hangar(k, g, M, bl, -core - 9, 0, 0);
  return { mouth, radius: maxD + 10, core: core * 1.1 };
}

function buildFrame(r: Rng, k: Kit, g: THREE.Group, M: Mats, bl: THREE.Mesh[]) {
  const L = r.range(90, 130),
    Hh = r.range(36, 50),
    D = r.range(44, 60);
  const x0 = -L * 0.3,
    x1 = L * 0.7;
  const t = 3;
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const containerMats = CONTAINER.map((c) => new THREE.MeshLambertMaterial({ map: panelTexture(), color: c }));
  const ys = [-Hh / 2, Hh / 2],
    zs = [-D / 2, D / 2];
  // longitudinal beams
  for (const y of ys) for (const z of zs) k.beam(V(x0, y, z), V(x1, y, z), t, M.dark);
  // bays: rings + diagonal braces
  const bays = Math.round(L / 22);
  for (let i = 0; i <= bays; i++) {
    const x = x0 + ((x1 - x0) * i) / bays;
    k.beam(V(x, ys[0], zs[0]), V(x, ys[1], zs[0]), t, M.dark);
    k.beam(V(x, ys[0], zs[1]), V(x, ys[1], zs[1]), t, M.dark);
    k.beam(V(x, ys[1], zs[0]), V(x, ys[1], zs[1]), t, M.dark);
    k.beam(V(x, ys[0], zs[0]), V(x, ys[0], zs[1]), t, M.dark);
    if (i < bays) {
      const xn = x0 + ((x1 - x0) * (i + 1)) / bays;
      k.beam(V(x, ys[0], zs[0]), V(xn, ys[1], zs[0]), 1.6, M.faction);
      k.beam(V(x, ys[1], zs[1]), V(xn, ys[0], zs[1]), 1.6, M.faction);
      // stacked containers inside the bay
      const stacks = r.int(0, 3);
      for (let s = 0; s < stacks; s++) {
        const cz = r.range(-D / 2 + 8, D / 2 - 8);
        const n = r.int(1, 3);
        for (let h = 0; h < n; h++) {
          const cm = r.pick(containerMats);
          k.box(16, 7, 8, cm, (x + xn) / 2, ys[0] + 4 + h * 7.4, cz);
        }
      }
    }
  }
  // cranes on top
  const cranes = r.int(1, 3);
  for (let c = 0; c < cranes; c++) {
    const cx = x0 + 15 + r.range(0, L - 30),
      cz = r.pick(zs);
    const mh = r.range(18, 30);
    k.beam(V(cx, ys[1], cz), V(cx, ys[1] + mh, cz), 2.4, M.faction);
    const ang = r.range(0, Math.PI * 2);
    const jl = r.range(20, 34);
    const tip = V(cx + Math.cos(ang) * jl, ys[1] + mh, cz + Math.sin(ang) * jl);
    k.beam(V(cx - Math.cos(ang) * 8, ys[1] + mh, cz - Math.sin(ang) * 8), tip, 2, M.faction);
    k.box(5, 4, 5, M.dark, cx - Math.cos(ang) * 8, ys[1] + mh, cz - Math.sin(ang) * 8); // counterweight
    k.beam(tip, V(tip.x, tip.y - 12, tip.z), 0.5, M.dark);
    k.box(3, 2, 3, M.accent, tip.x, tip.y - 13, tip.z);
    beacon(g, M, bl, cx, ys[1] + mh + 2.5, cz, 1.8);
  }
  // reactor / office block at the far end
  k.box(18, Hh * 0.7, D * 0.6, M.hull, x1 + 9, 0, 0);
  k.add(new THREE.CylinderGeometry(D * 0.31, D * 0.31, 1.4, 8, 1, true), M.winStrip, x1 + 9, Hh * 0.2, 0, 0, 0, Math.PI / 2);
  k.cyl(5, 8, 14, 8, M.dark, x1 + 25, 0, 0, 0, 0, Math.PI / 2);
  // hangar bolted to the near end of the frame
  const mouth = hangar(k, g, M, bl, x0 - 9, 0, 0, 1.1);
  return { mouth, radius: Math.max(Math.abs(x0) + 30, x1 + 35, D), core: 14 };
}

function buildRock(r: Rng, k: Kit, g: THREE.Group, M: Mats, bl: THREE.Mesh[], seed: number) {
  const R = r.range(42, 58);
  const tint = r.pick<[number, number, number]>([
    [118, 106, 96],
    [100, 98, 108],
    [126, 98, 84],
  ]);
  // carve a docking notch on -X (unit-radius space)
  const trimmed = rockGeometry(hash32('station-rock', seed), { 1: tint, 2: [tint[0] * 0.65, tint[1] * 0.65, tint[2] * 0.65], 3: [196, 110, 70] }, 14, 0.08, (x, y, z) => x < -0.2 && Math.abs(y) < 0.3 && Math.abs(z) < 0.36);
  const rock = new THREE.Mesh(trimmed, new THREE.MeshLambertMaterial({ vertexColors: true }));
  rock.scale.setScalar(R);
  g.add(rock);
  // surface dressing: domes, antenna masts, lit windows, solar arrays, tanks
  const n = r.int(6, 10);
  for (let i = 0; i < n; i++) {
    const a = r.range(0, Math.PI * 2),
      e = r.range(-1.1, 1.1);
    const dir = new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e));
    const p = dir.clone().multiplyScalar(R * 0.82);
    if (inApproach(p.x, p.y, p.z, 0, -R * 0.4)) continue;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const eul = new THREE.Euler().setFromQuaternion(q);
    const kind = r.int(0, 3);
    if (kind === 0) {
      k.add(new THREE.SphereGeometry(r.range(6, 10), 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), M.window, p.x, p.y, p.z, eul.x, eul.y, eul.z);
    } else if (kind === 1) {
      const tip = dir.clone().multiplyScalar(R * 0.82 + r.range(16, 30));
      k.beam(p, tip, 1.2, M.dark);
      beacon(g, M, bl, tip.x, tip.y, tip.z, 1.6);
    } else if (kind === 2) {
      k.add(new THREE.BoxGeometry(10, 3, 6), M.faction, p.x, p.y, p.z, eul.x, eul.y, eul.z);
      k.add(new THREE.BoxGeometry(10.4, 1, 6.4), M.window, p.x + dir.x * 1.6, p.y + dir.y * 1.6, p.z + dir.z * 1.6, eul.x, eul.y, eul.z);
    } else {
      const tip = dir.clone().multiplyScalar(R * 0.82 + 10);
      k.beam(p, tip, 1.5, M.dark);
      k.add(new THREE.BoxGeometry(26, 0.8, 10), M.solar, tip.x, tip.y, tip.z, eul.x, eul.y, eul.z);
    }
  }
  // the hangar sits sunk in the notch, its mouth just inside the rock's silhouette
  const hx = -R * 0.72;
  const mouth = hangar(k, g, M, bl, hx, 0, 0, 1.05);
  // a lit collar around the notch
  k.box(2, 22, 2, M.accent, mouth.x - 1, 0, -14);
  k.box(2, 22, 2, M.accent, mouth.x - 1, 0, 14);
  return { mouth, radius: R + 12, core: R * 0.6 };
}

/**
 * The player's capital ship: a long hull along Z with a hangar bay opening on the -X flank,
 * a bridge tower aft, cargo pods along the spine and four big engine bells.
 */
function buildCarrier(r: Rng, k: Kit, g: THREE.Group, M: Mats, bl: THREE.Mesh[]) {
  const L = 230,
    W = 34,
    H = 26;
  // main hull: a stepped block with a tapered prow
  k.box(W, H, L * 0.7, M.hull, W * 0.1, 0, 10);
  k.box(W * 0.8, H * 0.75, L * 0.18, M.hull, W * 0.1, -1, -L * 0.36);
  k.box(W * 0.5, H * 0.5, L * 0.1, M.dark, W * 0.1, -2, -L * 0.48);
  k.box(W + 2, 2, L * 0.7, M.faction, W * 0.1, H / 2 + 1, 10);
  k.box(W + 1, 3, L * 0.6, M.dark, W * 0.1, -H / 2 - 1.5, 14);
  // window bands down both flanks
  for (const side of [-1, 1]) k.box(0.6, 3, L * 0.6, M.winStrip, W * 0.1 + side * (W / 2 + 0.3), 4, 14);
  // spine cargo pods
  for (let i = 0; i < 6; i++) {
    const z = -40 + i * 22;
    k.box(10, 8, 18, r.chance(0.5) ? M.faction : M.dark, W * 0.1 - 9, H / 2 + 6, z);
    k.box(10, 8, 18, r.chance(0.5) ? M.faction : M.dark, W * 0.1 + 9, H / 2 + 6, z);
  }
  // bridge tower aft
  k.box(16, 22, 20, M.hull, W * 0.1, H / 2 + 11, 74);
  k.box(17, 3, 21, M.winStrip, W * 0.1, H / 2 + 18, 74);
  k.box(4, 14, 4, M.dark, W * 0.1, H / 2 + 29, 78);
  beacon(g, M, bl, W * 0.1, H / 2 + 37, 78, 2.5);
  // engines
  for (const ex of [-9, 9])
    for (const ey of [-6, 6]) {
      k.cyl(6, 8, 14, 8, M.dark, W * 0.1 + ex, ey, L * 0.35 + 22, Math.PI / 2, 0, 0);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('#7ad8ff', 16, true), depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.8 }));
      glow.position.set(W * 0.1 + ex, ey, L * 0.35 + 31);
      glow.scale.setScalar(16);
      g.add(glow);
    }
  // running lights on the prow and tail
  beacon(g, M, bl, W * 0.1, 0, -L * 0.53, 2);
  beacon(g, M, bl, W * 0.1 - W / 2, -H / 2, 80, 2);
  beacon(g, M, bl, W * 0.1 + W / 2, -H / 2, 80, 2);
  // hangar bay bulging from the port flank, mouth facing -X
  const mouth = hangar(k, g, M, bl, W * 0.1 - W / 2 - 8, -2, 0, 1.05);
  return { mouth, radius: L * 0.55, core: W * 0.6 };
}

export function buildStationModel(seed: number, factionColor: string, archetype: StationArchetype = 'cluster'): THREE.Group {
  const r = new Rng(hash32('station-model', seed));
  const g = new THREE.Group();
  const k = new Kit(g);
  const M = makeMats(r, factionColor);
  const blinkers: THREE.Mesh[] = [];
  const res =
    archetype === 'wheel'
      ? buildWheel(r, k, g, M, blinkers)
      : archetype === 'spire'
        ? buildSpire(r, k, g, M, blinkers)
        : archetype === 'frame'
          ? buildFrame(r, k, g, M, blinkers)
          : archetype === 'rock'
            ? buildRock(r, k, g, M, blinkers, seed)
            : archetype === 'carrier'
              ? buildCarrier(r, k, g, M, blinkers)
              : buildCluster(r, k, g, M, blinkers);
  k.finish();
  g.userData.mouth = res.mouth;
  g.userData.mouthNormal = new THREE.Vector3(-1, 0, 0);
  g.userData.blinkers = blinkers;
  g.userData.radius = res.radius;
  g.userData.core = res.core;
  g.userData.archetype = archetype;
  return g;
}

/** Animate approach lights and beacons. */
export function animateStation(g: THREE.Group, time: number) {
  const list = g.userData.blinkers as THREE.Mesh[];
  for (const l of list) {
    const seq = l.userData.seq as number | undefined;
    l.visible = seq ? Math.floor(time * 4) % 5 !== 5 - seq : Math.floor(time * 1.5) % 2 === 0;
  }
}
