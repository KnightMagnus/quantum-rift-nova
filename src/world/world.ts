import * as THREE from 'three';
import { CHUNK, HEIGHT } from './planet';
import { VOL, idx } from './terrain';
import type { MeshData, MeshResult } from './mesher';
import { LIGHT_PAD } from './light';
import { worldWraps, type WorldParams } from './source';
import { EditStore } from '../save/edits';
import { BLOCKS, isSolid, OPAQUE, LIGHT_R, LIGHT_G, LIGHT_B } from '../core/blocks';
import { makeAtlasTexture } from '../core/textures';
import { makeVoxelMaterial } from './voxelMaterial';
import type { WorkerRequest } from './chunkWorker';

interface Chunk {
  key: string;
  cx: number; // wrapped
  cz: number;
  voxels: Uint8Array | null;
  requested: boolean;
  rev: number; // bumps on every edit
  meshedRev: number;
  meshing: boolean;
  opaque: THREE.Mesh | null;
  trans: THREE.Mesh | null;
}

export interface RayHit {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  block: number;
  dist: number;
}

let nextWorldId = 1;

/**
 * Main-thread voxel world: streams chunks around a focus point using a worker pool,
 * applies player edits, and handles wrap-around for planets.
 */
export class VoxelWorld {
  readonly group = new THREE.Group();
  readonly params: WorldParams;
  readonly key: string; // used for save diffs
  readonly wraps: boolean;
  readonly sizeChunks: number;
  readonly W: number; // size in blocks
  viewRadius: number;
  private chunks = new Map<string, Chunk>();
  private workers: Worker[] = [];
  private rr = 0;
  private id = nextWorldId++;
  private matOpaque: THREE.ShaderMaterial;
  private matTrans: THREE.ShaderMaterial;
  readonly atlas: THREE.Texture;
  private focusCx = 0;
  private focusCz = 0;
  private disposed = false;
  onChunkReady?: (cx: number, cz: number) => void;

  constructor(params: WorldParams, key: string, readonly edits: EditStore, viewRadius = 7) {
    this.params = params;
    this.key = key;
    this.wraps = worldWraps(params);
    this.sizeChunks = params.kind === 'planet' ? params.wrapChunks : params.sizeChunks;
    this.W = this.sizeChunks * CHUNK;
    this.viewRadius = Math.min(viewRadius, Math.floor((this.sizeChunks - 1) / 2));
    if (!this.wraps) this.viewRadius = viewRadius;
    this.atlas = makeAtlasTexture(params.palette, params.seed);
    this.matOpaque = makeVoxelMaterial(this.atlas, false);
    this.matTrans = makeVoxelMaterial(this.atlas, true);
    const n = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./chunkWorker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e) => this.onWorker(e.data);
      w.postMessage({ type: 'init', worldId: this.id, params } satisfies WorkerRequest);
      this.workers.push(w);
    }
  }

  private post(m: WorkerRequest, transfer: Transferable[] = []) {
    const w = this.workers[this.rr++ % this.workers.length];
    w.postMessage(m, transfer);
  }

  wrapC(c: number): number {
    if (!this.wraps) return c;
    const n = this.sizeChunks;
    return ((c % n) + n) % n;
  }
  wrapB(v: number): number {
    if (!this.wraps) return v;
    return ((v % this.W) + this.W) % this.W;
  }
  inBounds(cx: number, cz: number): boolean {
    return this.wraps || (cx >= 0 && cz >= 0 && cx < this.sizeChunks && cz < this.sizeChunks);
  }
  static ckey(cx: number, cz: number) {
    return cx + ',' + cz;
  }

  // ---------- streaming ----------
  /** Call every frame with the focus (camera/player) position. */
  update(fx: number, fz: number) {
    if (this.disposed) return;
    const ucx = Math.floor(fx / CHUNK),
      ucz = Math.floor(fz / CHUNK);
    this.focusCx = ucx;
    this.focusCz = ucz;
    const R = this.viewRadius;
    let genBudget = 6,
      meshBudget = 4;
    const wanted = new Set<string>();
    // spiral-ish ordering: nearest first
    const order: [number, number, number][] = [];
    for (let dz = -R - 1; dz <= R + 1; dz++) for (let dx = -R - 1; dx <= R + 1; dx++) order.push([dx * dx + dz * dz, dx, dz]);
    order.sort((a, b) => a[0] - b[0]);
    for (const [d2, dx, dz] of order) {
      const ux = ucx + dx,
        uz = ucz + dz;
      const cx = this.wrapC(ux),
        cz = this.wrapC(uz);
      if (!this.inBounds(cx, cz)) continue;
      const key = VoxelWorld.ckey(cx, cz);
      wanted.add(key);
      let c = this.chunks.get(key);
      if (!c) {
        c = { key, cx, cz, voxels: null, requested: false, rev: 0, meshedRev: -1, meshing: false, opaque: null, trans: null };
        this.chunks.set(key, c);
      }
      if (!c.voxels && !c.requested && genBudget > 0) {
        c.requested = true;
        genBudget--;
        this.post({ type: 'gen', worldId: this.id, key, cx, cz });
      }
      const inner = d2 <= (R + 0.5) * (R + 0.5);
      if (inner && c.voxels && !c.meshing && c.meshedRev !== c.rev && meshBudget > 0 && this.neighboursReady(cx, cz)) {
        meshBudget--;
        this.requestMesh(c);
      }
      // place meshes at the unwrapped position nearest the focus
      if (c.opaque) c.opaque.position.set(ux * CHUNK, 0, uz * CHUNK);
      if (c.trans) c.trans.position.set(ux * CHUNK, 0, uz * CHUNK);
      const vis = inner;
      if (c.opaque) c.opaque.visible = vis;
      if (c.trans) c.trans.visible = vis;
    }
    // unload far chunks
    for (const [key, c] of this.chunks) {
      if (wanted.has(key)) continue;
      this.disposeChunk(c);
      this.chunks.delete(key);
    }
  }

  private neighboursReady(cx: number, cz: number): boolean {
    for (let dz = -1; dz <= 1; dz++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = this.wrapC(cx + dx),
          nz = this.wrapC(cz + dz);
        if (!this.inBounds(nx, nz)) continue;
        const n = this.chunks.get(VoxelWorld.ckey(nx, nz));
        if (!n || !n.voxels) return false;
      }
    return true;
  }

  private requestMesh(c: Chunk) {
    c.meshing = true;
    const vol = this.padVolume(c, LIGHT_PAD);
    this.post({ type: 'mesh', worldId: this.id, key: c.key, rev: c.rev, vol, sx: CHUNK, sy: HEIGHT, sz: CHUNK, pad: LIGHT_PAD }, [vol.buffer]);
  }

  /** Chunk voxels plus a P-wide border from the 3x3 neighbours (P < CHUNK), copied as x-runs. */
  padVolume(c: Chunk, P: number): Uint8Array {
    const PX = CHUNK + 2 * P,
      PZ = CHUNK + 2 * P;
    const out = new Uint8Array(PX * PZ * HEIGHT);
    // x segments: [-P,0) from left neighbour, [0,CHUNK) centre, [CHUNK,CHUNK+P) right neighbour
    const segs: [number, number, number][] = [
      [-1, CHUNK - P, CHUNK],
      [0, 0, CHUNK],
      [1, 0, P],
    ];
    for (let pz = 0; pz < PZ; pz++) {
      const wz = pz - P;
      const oz = wz < 0 ? -1 : wz >= CHUNK ? 1 : 0;
      const lz = wz - oz * CHUNK;
      let dst = 0;
      for (const [ox, x0, x1] of segs) {
        const nx = this.wrapC(c.cx + ox),
          nz = this.wrapC(c.cz + oz);
        const n = ox === 0 && oz === 0 ? c : this.inBounds(nx, nz) ? this.chunks.get(VoxelWorld.ckey(nx, nz)) : undefined;
        const v = n?.voxels;
        if (v) for (let y = 0; y < HEIGHT; y++) out.set(v.subarray(idx(x0, y, lz), idx(x0, y, lz) + (x1 - x0)), (y * PZ + pz) * PX + dst);
        dst += x1 - x0;
      }
    }
    return out;
  }

  private onWorker(m: { type: string; worldId: number; key: string; voxels?: Uint8Array; rev?: number; mesh?: MeshResult }) {
    if (m.worldId !== this.id || this.disposed) return;
    const c = this.chunks.get(m.key);
    if (!c) return;
    if (m.type === 'gen' && m.voxels) {
      c.voxels = this.edits.apply(this.key, m.key, m.voxels);
      this.onChunkReady?.(c.cx, c.cz);
    } else if (m.type === 'mesh' && m.mesh) {
      c.meshing = false;
      if (m.rev !== c.rev) return; // edited while meshing; will re-mesh
      c.meshedRev = m.rev!;
      this.setMesh(c, 'opaque', m.mesh.opaque, this.matOpaque);
      this.setMesh(c, 'trans', m.mesh.transparent, this.matTrans);
    }
  }

  private setMesh(c: Chunk, slot: 'opaque' | 'trans', data: MeshData, mat: THREE.Material) {
    const old = c[slot];
    if (old) {
      old.geometry.dispose();
      this.group.remove(old);
      c[slot] = null;
    }
    if (data.indices.length === 0) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    g.setAttribute('st', new THREE.BufferAttribute(data.st, 2));
    g.setAttribute('info', new THREE.BufferAttribute(data.info, 3));
    g.setAttribute('light', new THREE.BufferAttribute(data.light, 4, true));
    g.setIndex(new THREE.BufferAttribute(data.indices, 1));
    g.computeBoundingSphere();
    // curvature moves vertices, so give culling some slack
    if (g.boundingSphere) g.boundingSphere.radius += 40;
    const mesh = new THREE.Mesh(g, mat);
    mesh.matrixAutoUpdate = true;
    if (slot === 'trans') mesh.renderOrder = 1;
    c[slot] = mesh;
    this.group.add(mesh);
  }

  private disposeChunk(c: Chunk) {
    for (const m of [c.opaque, c.trans]) {
      if (m) {
        m.geometry.dispose();
        this.group.remove(m);
      }
    }
    c.opaque = c.trans = null;
  }

  dispose() {
    this.disposed = true;
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    for (const w of this.workers) w.terminate();
    this.matOpaque.dispose();
    this.matTrans.dispose();
    this.atlas.dispose();
  }

  // ---------- block access (world coordinates, may be unwrapped) ----------
  private locate(x: number, y: number, z: number): [Chunk | undefined, number] {
    if (y < 0 || y >= HEIGHT) return [undefined, -1];
    const bx = Math.floor(x),
      bz = Math.floor(z);
    const cx = this.wrapC(Math.floor(bx / CHUNK)),
      cz = this.wrapC(Math.floor(bz / CHUNK));
    const c = this.chunks.get(VoxelWorld.ckey(cx, cz));
    const lx = bx - Math.floor(bx / CHUNK) * CHUNK,
      lz = bz - Math.floor(bz / CHUNK) * CHUNK;
    return [c, idx(lx, Math.floor(y), lz)];
  }

  /** Returns block id, or -1 if the chunk isn't loaded yet. */
  getBlock(x: number, y: number, z: number): number {
    if (y >= HEIGHT) return 0;
    if (y < 0) return -1;
    const [c, i] = this.locate(x, y, z);
    if (!c || !c.voxels) {
      const cx = this.wrapC(Math.floor(Math.floor(x) / CHUNK)),
        cz = this.wrapC(Math.floor(Math.floor(z) / CHUNK));
      return this.inBounds(cx, cz) ? -1 : 0;
    }
    return c.voxels[i];
  }

  isLoadedAt(x: number, z: number): boolean {
    const [c] = this.locate(x, 1, z);
    return !!c?.voxels;
  }

  isMeshedAt(x: number, z: number): boolean {
    const [c] = this.locate(x, 1, z);
    return !!c && c.meshedRev === c.rev && c.meshedRev >= 0;
  }

  solidAt(x: number, y: number, z: number): boolean {
    const b = this.getBlock(x, y, z);
    return b === -1 ? y < 2 || this.wraps : isSolid(b);
  }

  setBlock(x: number, y: number, z: number, block: number): boolean {
    const [c, i] = this.locate(x, y, z);
    if (!c || !c.voxels || i < 0) return false;
    const old = c.voxels[i];
    c.voxels[i] = block;
    c.rev++;
    this.edits.set(this.key, c.key, i, block);
    // neighbours need remeshing if on a border (faces + AO), or within light range when light can change
    const bx = Math.floor(x),
      bz = Math.floor(z);
    const lx = bx - Math.floor(bx / CHUNK) * CHUNK,
      lz = bz - Math.floor(bz / CHUNK) * CHUNK;
    const relight = OPAQUE[old] !== OPAQUE[block] || LIGHT_R[old] + LIGHT_G[old] + LIGHT_B[old] + LIGHT_R[block] + LIGHT_G[block] + LIGHT_B[block] > 0;
    const R = relight ? LIGHT_PAD : 1;
    const dxs = [0],
      dzs = [0];
    if (lx < R) dxs.push(-1);
    if (lx >= CHUNK - R) dxs.push(1);
    if (lz < R) dzs.push(-1);
    if (lz >= CHUNK - R) dzs.push(1);
    for (const dx of dxs)
      for (const dz of dzs) {
        if (!dx && !dz) continue;
        const n = this.chunks.get(VoxelWorld.ckey(this.wrapC(c.cx + dx), this.wrapC(c.cz + dz)));
        if (n) n.rev++;
      }
    return true;
  }

  /** Highest solid block y at a column, or -1 if not loaded. */
  surfaceY(x: number, z: number): number {
    const [c] = this.locate(x, 0, z);
    if (!c || !c.voxels) return -1;
    for (let y = HEIGHT - 1; y > 0; y--) {
      const b = this.getBlock(x, y, z);
      if (isSolid(b) || BLOCKS[b]?.liquid) return y;
    }
    return 0;
  }

  /** Highest solid (or liquid) block at or below fromY, so things under an overhang see the ground beneath them. -1 if not loaded. */
  groundBelow(x: number, z: number, fromY: number): number {
    const [c] = this.locate(x, 0, z);
    if (!c || !c.voxels) return -1;
    for (let y = Math.min(HEIGHT - 1, Math.floor(fromY)); y > 0; y--) {
      const b = this.getBlock(x, y, z);
      if (isSolid(b) || BLOCKS[b]?.liquid) return y;
    }
    return 0;
  }

  /** Voxel DDA raycast. */
  raycast(o: THREE.Vector3, d: THREE.Vector3, maxDist: number, hitLiquid = false): RayHit | null {
    let x = Math.floor(o.x),
      y = Math.floor(o.y),
      z = Math.floor(o.z);
    const sx = Math.sign(d.x),
      sy = Math.sign(d.y),
      sz = Math.sign(d.z);
    const tdx = sx ? Math.abs(1 / d.x) : Infinity,
      tdy = sy ? Math.abs(1 / d.y) : Infinity,
      tdz = sz ? Math.abs(1 / d.z) : Infinity;
    let tmx = sx > 0 ? (x + 1 - o.x) * tdx : sx < 0 ? (o.x - x) * tdx : Infinity;
    let tmy = sy > 0 ? (y + 1 - o.y) * tdy : sy < 0 ? (o.y - y) * tdy : Infinity;
    let tmz = sz > 0 ? (z + 1 - o.z) * tdz : sz < 0 ? (o.z - z) * tdz : Infinity;
    let nx = 0,
      ny = 0,
      nz = 0,
      t = 0;
    while (t <= maxDist) {
      const b = this.getBlock(x, y, z);
      if (b > 0 && (!BLOCKS[b].liquid || hitLiquid)) return { x, y, z, nx, ny, nz, block: b, dist: t };
      if (tmx < tmy && tmx < tmz) {
        x += sx;
        t = tmx;
        tmx += tdx;
        nx = -sx;
        ny = nz = 0;
      } else if (tmy < tmz) {
        y += sy;
        t = tmy;
        tmy += tdy;
        ny = -sy;
        nx = nz = 0;
      } else {
        z += sz;
        t = tmz;
        tmz += tdz;
        nz = -sz;
        nx = ny = 0;
      }
    }
    return null;
  }

  get loadedCount() {
    let n = 0;
    for (const c of this.chunks.values()) if (c.meshedRev >= 0) n++;
    return n;
  }
  get focus() {
    return [this.focusCx, this.focusCz];
  }
}

export { VOL };
