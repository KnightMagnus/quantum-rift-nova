import { makeSource, type VoxelSource, type WorldParams } from './source';
import { greedyMesh } from './mesher';
import { computeLight } from './light';

let source: VoxelSource | null = null;
let worldId = -1;
let skyEnabled = true;

export type WorkerRequest =
  | { type: 'init'; worldId: number; params: WorldParams }
  | { type: 'gen'; worldId: number; key: string; cx: number; cz: number }
  | { type: 'mesh'; worldId: number; key: string; rev: number; vol: Uint8Array; sx: number; sy: number; sz: number; pad: number };

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const m = e.data;
  if (m.type === 'init') {
    source = makeSource(m.params);
    worldId = m.worldId;
    skyEnabled = m.params.kind === 'planet';
    return;
  }
  if (m.worldId !== worldId || !source) return; // stale request from a previous world
  if (m.type === 'gen') {
    const voxels = source.generate(m.cx, m.cz);
    (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage({ type: 'gen', worldId, key: m.key, voxels }, [voxels.buffer]);
  } else if (m.type === 'mesh') {
    const light = computeLight(m.vol, m.sx + 2 * m.pad, m.sy, m.sz + 2 * m.pad, skyEnabled);
    const r = greedyMesh(m.vol, m.sx, m.sy, m.sz, { pad: m.pad, light });
    const bufs = [r.opaque, r.transparent].flatMap((d) => [d.positions.buffer, d.st.buffer, d.info.buffer, d.light.buffer, d.indices.buffer]);
    (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage({ type: 'mesh', worldId, key: m.key, rev: m.rev, mesh: r }, bufs as ArrayBuffer[]);
  }
};
