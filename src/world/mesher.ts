import { BLOCKS, isOpaque, tileFor } from '../core/blocks';

// Greedy mesher with per-vertex ambient occlusion.
// Input is a padded volume: (sx+2) x sy x (sz+2), with a one-voxel border of neighbour data on x/z.
// Faces with uniform AO merge into big quads; faces with AO gradients stay 1x1 so shading stays correct.

export interface MeshData {
  positions: Float32Array; // xyz
  st: Float32Array; // texture coords in block units
  info: Float32Array; // tile, shade, emissive
  indices: Uint32Array;
}

export interface MeshResult {
  opaque: MeshData;
  transparent: MeshData;
}

const FACE_SHADE = [0.8, 0.8, 1.0, 0.5, 0.65, 0.65]; // +x -x +y -y +z -z
const AO_CURVE = [0.45, 0.65, 0.82, 1.0];

class Builder {
  pos: number[] = [];
  st: number[] = [];
  info: number[] = [];
  ind: number[] = [];
  n = 0;
  finish(): MeshData {
    return {
      positions: new Float32Array(this.pos),
      st: new Float32Array(this.st),
      info: new Float32Array(this.info),
      indices: new Uint32Array(this.ind),
    };
  }
}

/**
 * @param vol padded voxel data, index = (y*(sz+2) + (z+1))*(sx+2) + (x+1)
 */
export function greedyMesh(vol: Uint8Array, sx: number, sy: number, sz: number): MeshResult {
  const PX = sx + 2,
    PZ = sz + 2;
  const get = (x: number, y: number, z: number): number => {
    if (y < 0 || y >= sy) return 0;
    return vol[(y * PZ + (z + 1)) * PX + (x + 1)];
  };
  const opaqueB = new Builder();
  const transB = new Builder();
  const dims = [sx, sy, sz];
  const pos = [0, 0, 0];
  const q = [0, 0, 0];

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3,
      v = (d + 2) % 3;
    const du = dims[u],
      dv = dims[v];
    const mask = new Int32Array(du * dv);
    for (let dir = 1; dir >= -1; dir -= 2) {
      const face = d * 2 + (dir === 1 ? 0 : 1);
      q[0] = q[1] = q[2] = 0;
      q[d] = dir;
      for (let slice = 0; slice < dims[d]; slice++) {
        // build mask
        let mi = 0;
        for (let j = 0; j < dv; j++) {
          for (let i = 0; i < du; i++, mi++) {
            pos[d] = slice;
            pos[u] = i;
            pos[v] = j;
            const a = get(pos[0], pos[1], pos[2]);
            mask[mi] = 0;
            if (a === 0) continue;
            const b = get(pos[0] + q[0], pos[1] + q[1], pos[2] + q[2]);
            const aOp = isOpaque(a);
            if (aOp) {
              if (isOpaque(b)) continue;
            } else {
              if (b === a || isOpaque(b)) continue;
            }
            // AO: sample the layer the face looks into
            const lx = pos[0] + q[0],
              ly = pos[1] + q[1],
              lz = pos[2] + q[2];
            let ao = 0;
            if (aOp) {
              const corner = (su: number, sv: number) => {
                const o1 = [0, 0, 0],
                  o2 = [0, 0, 0];
                o1[u] = su;
                o2[v] = sv;
                const s1 = isOpaque(get(lx + o1[0], ly + o1[1], lz + o1[2])) ? 1 : 0;
                const s2 = isOpaque(get(lx + o2[0], ly + o2[1], lz + o2[2])) ? 1 : 0;
                const c = isOpaque(get(lx + o1[0] + o2[0], ly + o1[1] + o2[1], lz + o1[2] + o2[2])) ? 1 : 0;
                return s1 && s2 ? 0 : 3 - (s1 + s2 + c);
              };
              ao = corner(-1, -1) | (corner(1, -1) << 2) | (corner(1, 1) << 4) | (corner(-1, 1) << 6);
            } else ao = 0xff;
            mask[mi] = ((a << 8) | ao) + 1;
          }
        }
        // greedy merge
        mi = 0;
        for (let j = 0; j < dv; j++) {
          for (let i = 0; i < du; ) {
            const key = mask[mi];
            if (key === 0) {
              i++;
              mi++;
              continue;
            }
            const ao = (key - 1) & 0xff;
            const uniform = ao === 0xff || ao === 0x00 || ao === 0x55 || ao === 0xaa;
            let w = 1;
            if (uniform) while (i + w < du && mask[mi + w] === key) w++;
            let h = 1;
            if (uniform) {
              outer: for (; j + h < dv; h++) {
                for (let k = 0; k < w; k++) if (mask[mi + k + h * du] !== key) break outer;
              }
            }
            const block = (key - 1) >> 8;
            const def = BLOCKS[block];
            const bld = def.transparent ? transB : opaqueB;
            emitQuad(bld, d, u, v, dir, slice, i, j, w, h, face, block, ao);
            for (let hh = 0; hh < h; hh++) for (let k = 0; k < w; k++) mask[mi + k + hh * du] = 0;
            i += w;
            mi += w;
          }
        }
      }
    }
  }
  return { opaque: opaqueB.finish(), transparent: transB.finish() };
}

function emitQuad(b: Builder, d: number, u: number, v: number, dir: number, slice: number, i: number, j: number, w: number, h: number, face: number, block: number, ao: number) {
  const def = BLOCKS[block];
  const tile = tileFor(block, face);
  const em = def.emissive ? 1 : 0;
  const base = slice + (dir === 1 ? 1 : 0);
  const corners: [number, number][] = [
    [i, j],
    [i + w, j],
    [i + w, j + h],
    [i, j + h],
  ];
  const aos = [ao & 3, (ao >> 2) & 3, (ao >> 4) & 3, (ao >> 6) & 3];
  // liquids sit a little lower on top
  const drop = def.liquid && face === 2 ? -0.12 : 0;
  for (let c = 0; c < 4; c++) {
    const p = [0, 0, 0];
    p[d] = base + drop;
    p[u] = corners[c][0];
    p[v] = corners[c][1];
    b.pos.push(p[0], p[1], p[2]);
    // texture coords: s horizontal, t vertical (y up on side faces)
    if (d === 0) b.st.push(p[2], p[1]);
    else if (d === 1) b.st.push(p[0], p[2]);
    else b.st.push(p[0], p[1]);
    const shade = FACE_SHADE[face] * (def.transparent ? 1 : AO_CURVE[aos[c]]);
    b.info.push(tile, shade, em);
  }
  const n = b.n;
  // flip the diagonal for AO anisotropy
  const flip = aos[0] + aos[2] < aos[1] + aos[3];
  if (dir === 1) {
    if (flip) b.ind.push(n + 1, n + 2, n + 3, n + 1, n + 3, n);
    else b.ind.push(n, n + 1, n + 2, n, n + 2, n + 3);
  } else {
    if (flip) b.ind.push(n + 1, n + 3, n + 2, n + 1, n, n + 3);
    else b.ind.push(n, n + 2, n + 1, n, n + 3, n + 2);
  }
  b.n += 4;
}

/** Build a padded volume from a chunk + neighbour lookup. Used on the main thread before meshing. */
export function padChunk(
  sx: number,
  sy: number,
  sz: number,
  getCenter: (x: number, y: number, z: number) => number,
  getOutside: (x: number, y: number, z: number) => number,
): Uint8Array {
  const PX = sx + 2,
    PZ = sz + 2;
  const out = new Uint8Array(PX * PZ * sy);
  for (let y = 0; y < sy; y++)
    for (let z = -1; z <= sz; z++)
      for (let x = -1; x <= sx; x++) {
        const inside = x >= 0 && z >= 0 && x < sx && z < sz;
        out[(y * PZ + (z + 1)) * PX + (x + 1)] = inside ? getCenter(x, y, z) : getOutside(x, y, z);
      }
  return out;
}
