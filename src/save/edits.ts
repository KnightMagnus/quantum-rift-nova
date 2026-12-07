// Player edits are the only world data we persist. Everything else is regenerated from seeds.
// Layout: worldKey -> chunkKey -> (voxel index -> block id)

export type EditsJSON = Record<string, Record<string, [number, number][]>>;

export class EditStore {
  private worlds = new Map<string, Map<string, Map<number, number>>>();
  dirty = false;

  set(worldKey: string, chunkKey: string, index: number, block: number) {
    let w = this.worlds.get(worldKey);
    if (!w) this.worlds.set(worldKey, (w = new Map()));
    let c = w.get(chunkKey);
    if (!c) w.set(chunkKey, (c = new Map()));
    c.set(index, block);
    this.dirty = true;
  }

  /** Edits for one chunk, or undefined. */
  chunk(worldKey: string, chunkKey: string): Map<number, number> | undefined {
    return this.worlds.get(worldKey)?.get(chunkKey);
  }

  /** Apply stored edits onto freshly generated voxels (in place). */
  apply(worldKey: string, chunkKey: string, voxels: Uint8Array): Uint8Array {
    const c = this.chunk(worldKey, chunkKey);
    if (c) for (const [i, b] of c) voxels[i] = b;
    return voxels;
  }

  /** Every stored edit that set `block` (optionally in one world). */
  find(block: number, worldKey?: string): { worldKey: string; chunkKey: string; index: number }[] {
    const out: { worldKey: string; chunkKey: string; index: number }[] = [];
    for (const [wk, w] of this.worlds) {
      if (worldKey && wk !== worldKey) continue;
      for (const [ck, c] of w) for (const [i, b] of c) if (b === block) out.push({ worldKey: wk, chunkKey: ck, index: i });
    }
    return out;
  }

  count(worldKey?: string): number {
    let n = 0;
    for (const [wk, w] of this.worlds) {
      if (worldKey && wk !== worldKey) continue;
      for (const c of w.values()) n += c.size;
    }
    return n;
  }

  toJSON(): EditsJSON {
    const out: EditsJSON = {};
    for (const [wk, w] of this.worlds) {
      const wo: Record<string, [number, number][]> = {};
      for (const [ck, c] of w) if (c.size) wo[ck] = [...c.entries()];
      out[wk] = wo;
    }
    return out;
  }

  static fromJSON(j: EditsJSON | undefined | null): EditStore {
    const s = new EditStore();
    if (!j) return s;
    for (const wk of Object.keys(j)) for (const ck of Object.keys(j[wk])) for (const [i, b] of j[wk][ck]) s.set(wk, ck, i, b);
    s.dirty = false;
    return s;
  }
}
