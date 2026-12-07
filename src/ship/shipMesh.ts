import * as THREE from 'three';
import type { ShipBlock, ShipBlueprint, ShipPartId } from './types';
import { PARTS, PART_ORDER, PAINTS, blockDir, bounds, dirVector } from './blueprint';
import { applyCurvature } from '../world/voxelMaterial';

// Procedural voxel ship meshes. One atlas of 16x16 pixel tiles (two per part: side + feature face),
// culled cube faces for the hull, and a few chunky extra pieces per part (nozzles, rings, barrels, canopy).
// Look: off-white hull panels, bold livery stripes, hazard bands and hot emissive bits.

const TILE = 16;
const COLS = 8;
const ROWS = 4;

type Ctx2 = CanvasRenderingContext2D;

const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');
function shade(c: number, f: number): number {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((c >> 8) & 255) * f));
  const b = Math.min(255, Math.round((c & 255) * f));
  return (r << 16) | (g << 8) | b;
}
function hash(a: number, b: number, c: number) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

interface Painter {
  r(x: number, y: number, w: number, h: number, c: number): void;
  p(x: number, y: number, c: number): void;
  /** emissive layer */
  g(x: number, y: number, w: number, h: number, c: number): void;
  noise(c: number, amt: number, seed: number): void;
  bevel(c: number): void;
}

function makePainter(col: Ctx2, emi: Ctx2, ox: number, oy: number): Painter {
  const P: Painter = {
    r(x, y, w, h, c) {
      col.fillStyle = hex(c);
      col.fillRect(ox + x, oy + y, w, h);
    },
    p(x, y, c) {
      P.r(x, y, 1, 1, c);
    },
    g(x, y, w, h, c) {
      emi.fillStyle = hex(c);
      emi.fillRect(ox + x, oy + y, w, h);
      P.r(x, y, w, h, c);
    },
    noise(c, amt, seed) {
      for (let y = 0; y < TILE; y++)
        for (let x = 0; x < TILE; x++) {
          const n = hash(x, y, seed);
          if (n < 0.25) P.p(x, y, shade(c, 1 - amt * (0.5 + n * 2)));
        }
    },
    bevel(c) {
      P.r(0, 0, TILE, 1, shade(c, 1.15));
      P.r(0, 0, 1, TILE, shade(c, 1.1));
      P.r(0, TILE - 1, TILE, 1, shade(c, 0.6));
      P.r(TILE - 1, 0, 1, TILE, shade(c, 0.7));
    },
  };
  return P;
}

const NEUTRAL = 0xeeeeee; // paintable parts are drawn light and tinted by vertex colour
const HAZ_Y = 0xf2c14e;
const HAZ_K = 0x2a2420;

function hazard(P: Painter, y: number, h: number) {
  for (let x = 0; x < TILE; x++) for (let j = 0; j < h; j++) P.p(x, y + j, ((x + j) >> 1) % 2 ? HAZ_K : HAZ_Y);
}

/** Draw one tile. feature = the special face (nozzle end, canopy, top). */
function paintTile(part: ShipPartId, feature: boolean, P: Painter, seed: number) {
  const [c0, c1] = PARTS[part].colors;
  switch (part) {
    case 'hull': {
      P.r(0, 0, TILE, TILE, NEUTRAL);
      P.noise(NEUTRAL, 0.08, seed);
      P.r(0, 7, TILE, 1, 0xb8b8b8);
      P.r(8, 0, 1, 7, 0xc4c4c4);
      for (const [x, y] of [[2, 2], [13, 2], [2, 12], [13, 12]]) P.p(x, y, 0x9a9a9a);
      if (feature) {
        P.r(0, 10, TILE, 3, 0xff9a50); // livery stripe
        P.r(0, 13, TILE, 1, 0x9a6040);
        P.r(11, 2, 3, 3, 0x8a8a8a); // vent
        P.r(12, 3, 1, 1, 0x5a5a5a);
      }
      P.bevel(NEUTRAL);
      break;
    }
    case 'armor': {
      P.r(0, 0, TILE, TILE, 0xd8d8d8);
      P.noise(0xd8d8d8, 0.15, seed);
      P.r(1, 1, 6, 6, 0xc4c4c4);
      P.r(9, 1, 6, 6, 0xc8c8c8);
      P.r(1, 9, 14, 6, 0xbcbcbc);
      for (const [x, y] of [[1, 1], [6, 1], [9, 1], [14, 1], [1, 14], [14, 14]]) P.p(x, y, 0x808080);
      if (feature) hazard(P, 11, 3);
      P.bevel(0xd8d8d8);
      break;
    }
    case 'glass': {
      P.r(0, 0, TILE, TILE, c0);
      P.r(2, 2, 3, 1, c1);
      P.r(2, 3, 1, 3, c1);
      P.r(10, 11, 4, 1, shade(c0, 1.2));
      P.bevel(shade(c0, 0.8));
      break;
    }
    case 'cockpit': {
      P.r(0, 0, TILE, TILE, c0);
      P.noise(c0, 0.2, seed);
      if (feature) {
        P.r(1, 3, 14, 8, 0x0e1a24);
        P.g(2, 4, 12, 6, 0x1f6f8a);
        P.g(3, 4, 4, 1, 0x9af6ff);
        P.g(3, 5, 1, 2, 0x9af6ff);
        P.r(7, 3, 2, 8, c0); // canopy frame
        P.r(0, 12, TILE, 2, 0xe8742a);
      } else {
        P.g(3, 5, 4, 3, 0x2a8aa8);
        P.g(9, 5, 4, 3, 0x2a8aa8);
        P.r(0, 12, TILE, 2, 0xe8742a);
        P.p(13, 2, 0x7dff8a);
      }
      P.bevel(c0);
      break;
    }
    case 'thruster': {
      P.r(0, 0, TILE, TILE, c0);
      P.noise(c0, 0.25, seed);
      if (feature) {
        P.r(1, 1, 14, 14, 0x222020);
        P.r(3, 3, 10, 10, 0x3a3634);
        P.g(4, 4, 8, 8, 0xc84a10);
        P.g(5, 5, 6, 6, c1);
        P.g(7, 7, 2, 2, 0xffe8a0);
      } else {
        for (let y = 2; y < 14; y += 3) P.r(2, y, 12, 1, shade(c0, 0.6)); // cooling fins
        P.r(0, 13, TILE, 2, 0xe8742a);
      }
      P.bevel(c0);
      break;
    }
    case 'reactor': {
      P.r(0, 0, TILE, TILE, c0);
      P.noise(c0, 0.2, seed);
      if (feature) {
        P.r(3, 3, 10, 10, 0x141c1c);
        P.g(5, 5, 6, 6, c1);
        P.g(7, 7, 2, 2, 0xeafff8);
        hazard(P, 0, 2);
      } else {
        for (const x of [3, 7, 11]) {
          P.r(x - 1, 2, 3, 12, 0x141c1c);
          P.g(x, 3, 1, 10, c1);
        }
      }
      P.bevel(c0);
      break;
    }
    case 'fuel': {
      P.r(0, 0, TILE, TILE, c0);
      P.noise(c0, 0.15, seed);
      if (feature) {
        P.r(4, 4, 8, 8, shade(c0, 0.7));
        P.r(6, 6, 4, 4, 0x3a3634); // cap
        P.p(7, 7, 0x888888);
      } else {
        for (let x = 0; x < TILE; x++) for (let y = 0; y < 3; y++) P.p(x, y, ((x + y) >> 1) % 2 ? c1 : c0);
        P.r(11, 5, 3, 8, 0x1a1a1a); // gauge
        P.g(12, 9, 1, 3, 0x7dff8a);
        P.r(2, 6, 6, 1, shade(c0, 0.65));
        P.r(2, 9, 4, 1, shade(c0, 0.65));
      }
      P.bevel(c0);
      break;
    }
    case 'cargo': {
      P.r(0, 0, TILE, TILE, c0);
      for (let y = 0; y < TILE; y += 4) P.r(0, y, TILE, 1, shade(c0, 0.7)); // planks
      P.noise(c0, 0.2, seed);
      P.r(0, 0, 2, TILE, shade(c0, 0.6));
      P.r(14, 0, 2, TILE, shade(c0, 0.6));
      if (feature) {
        P.r(5, 5, 6, 6, shade(c0, 0.8));
        P.r(6, 7, 4, 2, c1); // stencil arrow
        P.p(8, 6, c1);
      } else {
        hazard(P, 12, 3);
        P.r(4, 5, 2, 2, c1);
        P.r(7, 5, 5, 1, c1);
      }
      break;
    }
    case 'wing': {
      P.r(0, 0, TILE, TILE, NEUTRAL);
      P.noise(NEUTRAL, 0.06, seed);
      for (let i = 0; i < TILE; i++) P.r(i, Math.max(0, 11 - (i >> 1)), 1, 2, 0xff6a50); // swept stripe
      P.r(0, 14, TILE, 2, 0xb0b0b0);
      break;
    }
    case 'pulse': {
      P.r(0, 0, TILE, TILE, c0);
      P.noise(c0, 0.2, seed);
      if (feature) {
        P.r(2, 2, 12, 12, 0x14121f);
        P.g(4, 4, 8, 8, shade(c1, 0.6));
        P.r(6, 6, 4, 4, 0x14121f);
      } else {
        for (const y of [3, 8, 12]) P.g(1, y, 14, 1, c1);
        P.r(0, 0, TILE, 2, 0x5a5480);
      }
      P.bevel(c0);
      break;
    }
    case 'warp': {
      P.r(0, 0, TILE, TILE, c0);
      P.noise(c0, 0.2, seed);
      for (let i = 2; i < 14; i++) P.g(i, 2 + ((i * 5) % 11), 1, 1, c1); // coil windings
      if (feature) {
        P.r(5, 5, 6, 6, 0x120812);
        P.g(6, 6, 4, 4, c1);
        P.g(7, 7, 2, 2, 0xffd8f6);
      } else {
        for (const x of [4, 11]) P.g(x, 1, 1, 14, shade(c1, 0.8));
      }
      P.bevel(c0);
      break;
    }
    case 'shield': {
      P.r(0, 0, TILE, TILE, c0);
      P.noise(c0, 0.2, seed);
      for (const [x, y] of [[4, 4], [10, 4], [7, 9], [4, 13], [10, 13]]) P.g(x, y, 2, 2, c1);
      if (feature) P.g(6, 6, 4, 4, 0xbfe0ff);
      P.bevel(c0);
      break;
    }
    case 'laser': {
      P.r(0, 0, TILE, TILE, c0);
      P.noise(c0, 0.25, seed);
      if (feature) {
        P.r(4, 4, 8, 8, 0x1a1818);
        P.g(6, 6, 4, 4, c1);
      } else {
        P.r(0, 6, TILE, 4, shade(c0, 0.7));
        P.g(13, 2, 1, 1, c1);
        hazard(P, 13, 2);
      }
      P.bevel(c0);
      break;
    }
    case 'scanner': {
      P.r(0, 0, TILE, TILE, c0);
      P.noise(c0, 0.15, seed);
      P.r(2, 3, 12, 6, 0x2a3a2a); // little CRT
      P.g(3, 4, 10, 4, 0x1c5a28);
      P.g(4, 5, 5, 1, c1);
      P.g(4, 7, 3, 1, c1);
      P.r(3, 11, 2, 2, 0xe8742a);
      P.r(7, 11, 2, 2, 0x5ae8ff);
      P.bevel(c0);
      break;
    }
    case 'light': {
      P.r(0, 0, TILE, TILE, 0x3a3634);
      P.g(3, 3, 10, 10, c0);
      P.g(5, 5, 4, 4, c1);
      break;
    }
  }
}

interface ShipAssets {
  atlas: THREE.CanvasTexture;
  emissive: THREE.CanvasTexture;
}
let assets: ShipAssets | null = null;

function getAssets(): ShipAssets {
  if (assets) return assets;
  const mk = () => {
    const c = document.createElement('canvas');
    c.width = COLS * TILE;
    c.height = ROWS * TILE;
    return c;
  };
  const colC = mk();
  const emiC = mk();
  const col = colC.getContext('2d')!;
  const emi = emiC.getContext('2d')!;
  emi.fillStyle = '#000';
  emi.fillRect(0, 0, emiC.width, emiC.height);
  PART_ORDER.forEach((part, i) => {
    for (const f of [0, 1]) {
      const t = i * 2 + f;
      paintTile(part, f === 1, makePainter(col, emi, (t % COLS) * TILE, Math.floor(t / COLS) * TILE), t * 31 + 7);
    }
  });
  const tex = (c: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(c);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  assets = { atlas: tex(colC), emissive: tex(emiC) };
  return assets;
}

// ---------- materials ----------

const matCache = new Map<string, THREE.Material>();
function mat(keyName: string, curved: boolean, make: () => THREE.Material): THREE.Material {
  const k = keyName + (curved ? ':c' : '');
  let m = matCache.get(k);
  if (!m) {
    m = make();
    if (curved) applyCurvature(m);
    matCache.set(k, m);
  }
  return m;
}
const flat = (c: number, curved: boolean) => mat('flat' + c, curved, () => new THREE.MeshLambertMaterial({ color: c, flatShading: true }));
const glowMat = (c: number, curved: boolean, glow: boolean) =>
  glow ? mat('glow' + c, curved, () => new THREE.MeshBasicMaterial({ color: c })) : flat(shade(c, 0.6), curved);
const flameMat = (c: number, curved: boolean) =>
  mat('flame' + c, curved, () => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));

// ---------- geometry ----------

// per face: normal, u tangent, v tangent (u x v = n), brightness
const FACES: { n: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3; light: number }[] = [
  { n: new THREE.Vector3(1, 0, 0), u: new THREE.Vector3(0, 0, -1), v: new THREE.Vector3(0, 1, 0), light: 0.82 },
  { n: new THREE.Vector3(-1, 0, 0), u: new THREE.Vector3(0, 0, 1), v: new THREE.Vector3(0, 1, 0), light: 0.82 },
  { n: new THREE.Vector3(0, 1, 0), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, -1), light: 1 },
  { n: new THREE.Vector3(0, -1, 0), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 0, 1), light: 0.58 },
  { n: new THREE.Vector3(0, 0, 1), u: new THREE.Vector3(1, 0, 0), v: new THREE.Vector3(0, 1, 0), light: 0.92 },
  { n: new THREE.Vector3(0, 0, -1), u: new THREE.Vector3(-1, 0, 0), v: new THREE.Vector3(0, 1, 0), light: 0.72 },
];

class GeoBuilder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  /** Add one quad of an axis-aligned box. half = half extents. */
  face(cx: number, cy: number, cz: number, f: number, half: THREE.Vector3, tile: number, tint: THREE.Color) {
    const F = FACES[f];
    const base = this.pos.length / 3;
    const tu = (tile % COLS) / COLS;
    const tv = 1 - (Math.floor(tile / COLS) + 1) / ROWS;
    const e = 0.4 / (COLS * TILE); // inset against bleeding
    const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [su, sv] of corners) {
      const x = cx + (F.n.x + su * F.u.x + sv * F.v.x) * half.x;
      const y = cy + (F.n.y + su * F.u.y + sv * F.v.y) * half.y;
      const z = cz + (F.n.z + su * F.u.z + sv * F.v.z) * half.z;
      this.pos.push(x, y, z);
      this.nor.push(F.n.x, F.n.y, F.n.z);
      const fu = (su + 1) / 2, fv = (sv + 1) / 2;
      this.uv.push(tu + e + fu * (1 / COLS - 2 * e), tv + e + fv * (1 / ROWS - 2 * e));
      this.col.push(tint.r * F.light, tint.g * F.light, tint.b * F.light);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  build(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

function tileOf(part: ShipPartId, feature: boolean) {
  return PART_ORDER.indexOf(part) * 2 + (feature ? 1 : 0);
}
function isFeatureFace(b: ShipBlock, f: number): boolean {
  const p = PARTS[b.part];
  if (p.directional) return f === blockDir(b);
  if (b.part === 'cockpit') return f === 2 || f === 4;
  return f === 2;
}

const HALF = new THREE.Vector3(0.5, 0.5, 0.5);
const WHITE = new THREE.Color(1, 1, 1);

export interface ShipMeshOptions {
  curved?: boolean;
  glow?: boolean;
}

/**
 * Build a ship. Nose +Z, origin at the centre of the bottom face.
 * userData: exhausts (Object3D[] whose scale.z is flame length), size (Vector3 blocks), offset (blueprint coords of origin), radius.
 */
export function buildShipMesh(bp: ShipBlueprint, opts: ShipMeshOptions = {}): THREE.Group {
  const curved = !!opts.curved;
  const glow = opts.glow !== false;
  const { atlas, emissive } = getAssets();
  const group = new THREE.Group();
  group.name = 'ship:' + bp.name;
  const body = new THREE.Group();
  group.add(body);

  const bb = bounds(bp);
  const offset = new THREE.Vector3((bb.minX + bb.maxX) / 2, bb.minY - 0.5, (bb.minZ + bb.maxZ) / 2);
  body.position.copy(offset).multiplyScalar(-1);

  const cells = new Map<string, ShipBlock>();
  for (const b of bp.blocks) if (PARTS[b.part]) cells.set(`${b.x},${b.y},${b.z}`, b);
  const at = (x: number, y: number, z: number) => cells.get(`${x},${y},${z}`);

  const opaque = new GeoBuilder();
  const glass = new GeoBuilder();
  const exhausts: THREE.Object3D[] = [];
  const tint = new THREE.Color();

  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    body.add(mesh);
    return mesh;
  };
  // put a piece on face f of the block: local +z of the holder points out of that face
  const onFace = (b: ShipBlock, f: number) => {
    const holder = new THREE.Object3D();
    const [dx, dy, dz] = dirVector(f);
    holder.position.set(b.x + dx * 0.5, b.y + dy * 0.5, b.z + dz * 0.5);
    holder.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(dx, dy, dz));
    body.add(holder);
    return holder;
  };
  const free = (b: ShipBlock, f: number) => {
    const [dx, dy, dz] = dirVector(f);
    const n = at(b.x + dx, b.y + dy, b.z + dz);
    return !n || !PARTS[n.part].solid;
  };

  for (const b of cells.values()) {
    const p = PARTS[b.part];
    if (p.paintable) tint.setHex(b.color !== undefined ? PAINTS[b.color % PAINTS.length] : p.colors[0]);
    else tint.copy(WHITE);

    if (b.part === 'wing') {
      // vertical fin if it sits on top of / under something with nothing beside it, else a flat wing
      const vert = (!!at(b.x, b.y - 1, b.z) || !!at(b.x, b.y + 1, b.z)) && !at(b.x - 1, b.y, b.z) && !at(b.x + 1, b.y, b.z);
      const half = vert ? new THREE.Vector3(0.12, 0.5, 0.5) : new THREE.Vector3(0.5, 0.12, 0.5);
      for (let f = 0; f < 6; f++) opaque.face(b.x, b.y, b.z, f, half, tileOf('wing', false), tint);
      continue;
    }
    if (b.part === 'light') {
      const base = [3, 0, 1, 4, 5, 2].find((f) => {
        const [dx, dy, dz] = dirVector(f);
        return !!at(b.x + dx, b.y + dy, b.z + dz);
      }) ?? 3;
      const h = onFace(b, base);
      // stub pointing back toward the neighbour, lamp at the tip
      const stub = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.4), flat(0x3a3634, curved));
      stub.position.z = -0.2;
      h.add(stub);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), glowMat(p.colors[0], curved, glow));
      lamp.position.z = -0.5;
      h.add(lamp);
      continue;
    }

    const target = b.part === 'glass' ? glass : opaque;
    for (let f = 0; f < 6; f++) {
      const [dx, dy, dz] = dirVector(f);
      const n = at(b.x + dx, b.y + dy, b.z + dz);
      if (n && PARTS[n.part].solid && (n.part !== 'glass' || b.part === 'glass')) continue;
      target.face(b.x, b.y, b.z, f, HALF, tileOf(b.part, isFeatureFace(b, f)), tint);
    }

    // extras
    const [, c1] = p.colors;
    switch (b.part) {
      case 'cockpit':
        if (free(b, 2)) {
          const canopy = box(0.7, 0.3, 0.75, glassMat(curved), b.x, b.y + 0.62, b.z + 0.05);
          canopy.renderOrder = 2;
          box(0.16, 0.34, 0.8, flat(0xe8742a, curved), b.x, b.y + 0.62, b.z + 0.05);
        }
        break;
      case 'thruster': {
        const d = blockDir(b);
        const h = onFace(b, d);
        const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.32, 0.3, 6), flat(0x2a2624, curved));
        bell.rotation.x = Math.PI / 2;
        bell.position.z = 0.15;
        h.add(bell);
        const core = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 6), glowMat(c1, curved, glow));
        core.rotation.x = Math.PI / 2;
        core.position.z = 0.28;
        h.add(core);
        // flame: pivot at nozzle mouth, flame grows along local +z
        const ex = new THREE.Object3D();
        ex.position.z = 0.3;
        const outer = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1, 5), flameMat(0xff7a1a, curved));
        outer.rotation.x = -Math.PI / 2;
        outer.position.z = 0.5;
        const inner = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.7, 4), flameMat(0xfff0a0, curved));
        inner.rotation.x = -Math.PI / 2;
        inner.position.z = 0.35;
        ex.add(outer, inner);
        ex.scale.set(1, 1, 0.3);
        ex.userData.dir = d;
        h.add(ex);
        exhausts.push(ex);
        break;
      }
      case 'laser': {
        const h = onFace(b, blockDir(b));
        const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.75), flat(0x302c2a, curved));
        barrel.position.z = 0.37;
        const shroud = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.25), flat(0x6a6660, curved));
        shroud.position.z = 0.12;
        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.08), glowMat(c1, curved, glow));
        tip.position.z = 0.78;
        h.add(barrel, shroud, tip);
        break;
      }
      case 'warp': {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.08, 4, 8), glowMat(c1, curved, glow));
        ring.position.set(b.x, b.y, b.z);
        ring.rotation.z = Math.PI / 8;
        body.add(ring);
        break;
      }
      case 'pulse':
        for (const dz of [-0.28, 0.28]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(0.58, 0.06, 4, 8), glowMat(c1, curved, glow));
          ring.position.set(b.x, b.y, b.z + dz);
          ring.rotation.z = Math.PI / 8;
          body.add(ring);
        }
        break;
      case 'scanner':
        if (free(b, 2)) {
          const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.1, 0.2, 6), flat(0xd8d4c4, curved));
          dish.position.set(b.x, b.y + 0.72, b.z);
          dish.rotation.x = -0.4;
          body.add(dish);
          box(0.08, 0.3, 0.08, flat(0x55524e, curved), b.x, b.y + 0.62, b.z);
          box(0.1, 0.1, 0.1, glowMat(c1, curved, glow), b.x, b.y + 0.95, b.z - 0.1);
        }
        break;
      case 'shield':
        if (free(b, 2)) {
          box(0.5, 0.12, 0.5, flat(0x3a4a66, curved), b.x, b.y + 0.56, b.z);
          box(0.3, 0.14, 0.3, glowMat(c1, curved, glow), b.x, b.y + 0.68, b.z);
        }
        break;
      case 'reactor':
        if (free(b, 2)) box(0.3, 0.12, 0.3, glowMat(c1, curved, glow), b.x, b.y + 0.56, b.z);
        break;
      case 'fuel':
        if (free(b, 2)) box(0.24, 0.14, 0.24, flat(0x3a3634, curved), b.x + 0.2, b.y + 0.57, b.z - 0.2);
        break;
      case 'cargo':
        if (free(b, 2) && hash(b.x, b.y, b.z) < 0.4) box(0.4, 0.1, 0.4, flat(0x6a5230, curved), b.x, b.y + 0.55, b.z);
        break;
      case 'hull':
      case 'armor':
        // sparse greebles: vents and boxes on exposed tops/sides
        for (const f of [0, 1, 2]) {
          if (!free(b, f) || hash(b.x * 3 + f, b.y, b.z) > 0.18) continue;
          const h = onFace(b, f);
          const gm = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.1), flat(shade(tint.getHex(), 0.6), curved));
          gm.position.set(hash(b.z, f, b.x) * 0.4 - 0.2, 0, 0.05);
          h.add(gm);
        }
        break;
    }
  }

  const og = opaque.build();
  if (og) {
    const m = mat('ship' + (glow ? 'g' : ''), curved, () =>
      new THREE.MeshLambertMaterial({
        map: atlas,
        vertexColors: true,
        emissive: glow ? 0xffffff : 0x000000,
        emissiveMap: glow ? emissive : null,
      }),
    );
    body.add(new THREE.Mesh(og, m));
  }
  const gg = glass.build();
  if (gg) {
    const gm = new THREE.Mesh(gg, glassMat(curved));
    gm.renderOrder = 2;
    body.add(gm);
  }

  group.userData.exhausts = exhausts;
  group.userData.size = new THREE.Vector3(bb.sx, bb.sy, bb.sz);
  group.userData.offset = offset;
  group.userData.radius = 0.5 * Math.hypot(bb.sx, bb.sy, bb.sz);
  return group;
}

function glassMat(curved: boolean) {
  return mat('glass', curved, () => {
    const { atlas } = getAssets();
    return new THREE.MeshLambertMaterial({ map: atlas, vertexColors: true, transparent: true, opacity: 0.6, depthWrite: false, color: 0xbff4ff });
  });
}

/**
 * Scale thruster flames. level 0..1 (throttle), boost 0..1 adds a long hot tail.
 * Only rear-facing (dir 5) flames follow throttle; other thrusters get a small idle flicker.
 */
export function setExhaust(obj: THREE.Object3D, level: number, boost = 0, time = performance.now() / 1000) {
  const list = obj.userData.exhausts as THREE.Object3D[] | undefined;
  if (!list) return;
  list.forEach((ex, i) => {
    const main = ex.userData.dir === 5;
    const l = main ? level : level * 0.25;
    const flick = 0.85 + 0.15 * Math.sin(time * 41 + i * 2.3) * Math.sin(time * 17 + i);
    const len = (0.15 + l * 1.5 + (main ? boost * 1.6 : 0)) * flick;
    ex.visible = l > 0.02 || boost > 0;
    ex.scale.set(0.8 + l * 0.3 + boost * 0.3, 0.8 + l * 0.3 + boost * 0.3, len);
  });
}

/** Dispose geometries of a ship group (materials and atlas are shared and kept). */
export function disposeShipMesh(g: THREE.Object3D) {
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
  });
}
