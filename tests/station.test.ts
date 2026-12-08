import { describe, it, expect } from 'vitest';
import { systemDetail } from '../src/core/universe';
import { StationGen, stationLayout, stationParams, type StationParams } from '../src/station/stationGen';
import type { StationArchetype } from '../src/core/universe';
import { B, isSolid } from '../src/core/blocks';
import { CHUNK, HEIGHT } from '../src/world/planet';

const at = (x: number, y: number, z: number) => (y * CHUNK + z) * CHUNK + x;

function worldOf(gen: StationGen, size: number) {
  const chunks = new Map<string, Uint8Array>();
  for (let cz = 0; cz < size; cz++) for (let cx = 0; cx < size; cx++) chunks.set(cx + ',' + cz, gen.generate(cx, cz));
  const get = (x: number, y: number, z: number) => {
    const c = chunks.get(Math.floor(x / CHUNK) + ',' + Math.floor(z / CHUNK));
    return c ? c[at(x % CHUNK, y, z % CHUNK)] : 0;
  };
  return { chunks, get };
}

function checkStation(p: StationParams) {
  const L = stationLayout(p);
  const W = p.sizeChunks * CHUNK;
  const { get, chunks } = worldOf(new StationGen(p), p.sizeChunks);
  for (const pt of [L.spawn, L.pad]) {
    expect(pt[0]).toBeGreaterThan(0);
    expect(pt[2]).toBeGreaterThan(0);
    expect(pt[0]).toBeLessThan(W);
    expect(pt[2]).toBeLessThan(W);
    const [x, y, z] = pt.map(Math.floor);
    expect(get(x, y, z)).toBe(B.AIR);
    expect(get(x, y + 1, z)).toBe(B.AIR);
    expect(isSolid(get(x, y - 1, z))).toBe(true);
  }
  expect(get(Math.floor(L.pad[0]), Math.floor(L.pad[1]) - 1, Math.floor(L.pad[2]))).toBe(B.PAD);
  for (const t of L.terminals) expect(get(t[0], t[1], t[2])).toBe(B.TERMINAL);
  for (const s of L.shipyards) expect(get(s[0], s[1], s[2])).toBe(B.SHIPYARD);
  let term = 0,
    yard = 0,
    pad = 0;
  for (const c of chunks.values())
    for (let i = 0; i < c.length; i++) {
      if (c[i] === B.TERMINAL) term++;
      else if (c[i] === B.SHIPYARD) yard++;
      else if (c[i] === B.PAD) pad++;
    }
  expect(term).toBeGreaterThanOrEqual(1);
  expect(yard).toBeGreaterThanOrEqual(1);
  expect(pad).toBeGreaterThanOrEqual(1);
  // the hangar door is open to space: air just outside the door at standing height
  const hangar = L.rooms.find((r) => r.kind === 'hangar')!;
  expect(get(hangar.x0, Math.floor(L.pad[1]) + 2, Math.floor(L.pad[2]))).toBe(B.AIR);
  expect(L.rooms.some((r) => r.kind === 'playerhab')).toBe(true);
  // open hangar: visitor pads, kiosks with room to stand, nothing walled in
  expect(L.visitorPads.length).toBeGreaterThanOrEqual(2);
  for (const vp of L.visitorPads) {
    expect(get(Math.floor(vp[0]), Math.floor(vp[1]) - 1, Math.floor(vp[2]))).toBe(B.PAD);
    expect(vp).not.toEqual(L.pad);
  }
  expect(L.kiosks.map((k) => k.kind)).toEqual(expect.arrayContaining(['trade', 'ships', 'suit']));
  for (const k of L.kiosks)
    for (const pt of [k.front, k.vendor]) {
      const [x, y, z] = pt.map(Math.floor);
      expect(get(x, y, z)).toBe(B.AIR);
      expect(get(x, y + 1, z)).toBe(B.AIR);
      expect(isSolid(get(x, y - 1, z))).toBe(true);
    }
  // the hangar runs the full length of the station's -x side
  expect(hangar.z1 - hangar.z0).toBeGreaterThan(60);
  // out of bounds chunks are empty
  expect(new StationGen(p).generate(-1, 0).some((v) => v !== 0)).toBe(false);
}

describe('station generator', () => {
  const systems = [0, 5, 77, 300].map((id) => systemDetail(99, id));

  it('is deterministic', () => {
    const sys = systems[0];
    const p = stationParams(sys.stations[0], sys);
    const a = new StationGen(p).generate(1, 1);
    const b = new StationGen(stationParams(sys.stations[0], sys)).generate(1, 1);
    expect(a.length).toBe(CHUNK * CHUNK * HEIGHT);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(stationLayout(p)).toEqual(stationLayout(p));
  });

  it('layout points are in bounds, spawn is air above floor, consoles exist', () => {
    for (const sys of systems) for (const info of sys.stations) checkStation(stationParams(info, sys));
  });

  it('every archetype builds a valid station and the archetypes differ', () => {
    const archs: StationArchetype[] = ['wheel', 'spire', 'cluster', 'frame', 'rock'];
    const sigs = new Set<string>();
    for (const archetype of archs)
      for (const sys of systems.slice(0, 3)) {
        const info = { ...sys.stations[0], archetype };
        const p = stationParams(info, sys);
        expect(p.archetype).toBe(archetype);
        checkStation(p);
        const L = stationLayout(p);
        sigs.add(archetype + ':' + p.grid);
        // rooms stay inside the station footprint and decks stay low enough to stand in
        for (const r of L.rooms) {
          expect(r.x0).toBeGreaterThan(0);
          expect(r.x1).toBeLessThan(p.sizeChunks * CHUNK);
          expect(r.y ?? 0).toBeLessThanOrEqual(10);
        }
        if (archetype === 'spire' && L.rooms.some((r) => (r.y ?? 0) > 0)) sigs.add('spire-decks');
      }
    expect(sigs.has('spire-decks')).toBe(true);
    // room shapes differ between archetypes for the same seed
    const sys = systems[0];
    const shapes = archs.map((archetype) => JSON.stringify(stationLayout(stationParams({ ...sys.stations[0], archetype }, sys)).rooms.map((r) => [r.kind, r.x0, r.z0, r.y])));
    expect(new Set(shapes).size).toBeGreaterThanOrEqual(4);
  }, 20_000); // builds every station archetype: about 2 s locally, slower on shared CI runners
});
