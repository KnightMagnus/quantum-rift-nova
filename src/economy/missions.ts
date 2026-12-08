import { B } from '../core/blocks';
import { hash32, Rng } from '../core/rng';
import type { GameState } from '../core/state';
import type { StarSystem } from '../core/universe';
import { TG, goodName } from './goods';

// Cantina job board. Every station posts three jobs that change every ten minutes of universe time.
// Offers are pure functions of (station seed, time slot), so the board is stable while you stand at it.
// Accepted jobs live in GameState.missions and are checked against counters that already exist
// (inventory, discoveries, wreck sites, pirate kills), recorded at the moment you took the job.

export type MissionKind = 'deliver' | 'gather' | 'survey' | 'wreck' | 'bounty';

export interface Mission {
  id: string;
  kind: MissionKind;
  /** system the job was posted in; turn it in at any cantina there (deliveries: the target station) */
  system: number;
  giver: string; // station name
  title: string;
  /** what to fetch, scan or visit */
  item?: number; // deliver/gather: good or block id
  count: number;
  targetStation?: number; // deliver
  targetBody?: number; // wreck
  targetSeed?: number; // wreck: planet params seed (wreck ids are `wreck:<seed>:<n>`)
  /** counter value when the job was accepted (survey: species logged, bounty: pirates destroyed) */
  base?: number;
  reward: number;
  rep: number;
}

export const MAX_MISSIONS = 3;
const SLOT_SECONDS = 600;

const ORES: [number, number][] = [
  [B.FERROX, 8],
  [B.LUMITE, 14],
  [B.CRYSTAL, 12],
  [B.AURIC, 26],
  [B.QUANTIUM, 45],
];
const CARGO = [TG.MED_GEL, TG.COOLANT, TG.DATA_CORES, TG.HYDRO_SEEDS, TG.ION_CELLS, TG.SPORE_WINE];

const wrecksDone = (st: GameState, seed: number) => Object.keys(st.sites ?? {}).filter((k) => k.startsWith(`wreck:${seed}:`)).length;
const speciesCount = (st: GameState) => Object.values(st.discoveries).filter((d) => d.kind === 'species').length;

export function offersFor(sys: StarSystem, stationIndex: number, time: number): Mission[] {
  const station = sys.stations[stationIndex];
  if (!station) return [];
  const slot = Math.floor(time / SLOT_SECONDS);
  const r = new Rng(hash32('jobs', station.seed, slot));
  const out: Mission[] = [];
  const kinds: MissionKind[] = ['deliver', 'gather', 'survey', 'wreck', 'bounty'];
  // shuffle and keep three distinct kinds
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = r.int(0, i);
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  const danger = 1 + sys.danger;
  const planets = sys.bodies.filter((b) => b.kind !== 'ringworld');
  for (const kind of kinds) {
    if (out.length >= 3) break;
    const id = `job:${station.seed}:${slot}:${kind}`;
    const base = { id, kind, system: sys.id, giver: station.name, rep: 3 };
    if (kind === 'deliver') {
      const others = sys.stations.filter((s) => s.index !== stationIndex && !s.carrier);
      if (!others.length) continue;
      const to = others[r.int(0, others.length - 1)];
      const item = CARGO[r.int(0, CARGO.length - 1)];
      const count = r.int(2, 5);
      out.push({ ...base, title: `Run ${count} ${goodName(item)} to ${to.name}`, item, count, targetStation: to.index, reward: round10((180 + count * 60) * danger) });
    } else if (kind === 'gather') {
      const [item, v] = ORES[Math.min(ORES.length - 1, r.int(0, 3) + (r.chance(0.2) ? 1 : 0))];
      const count = Math.max(4, Math.round(r.int(8, 24) * (8 / v) ** 0.5));
      out.push({ ...base, title: `Bring in ${count} ${goodName(item)}`, item, count, reward: round10(count * v * 2.2 + 80) });
    } else if (kind === 'survey') {
      const count = r.int(2, 4);
      out.push({ ...base, title: `Log ${count} new species for the station archive`, count, reward: round10(120 + count * 90) });
    } else if (kind === 'wreck') {
      if (!planets.length) continue;
      const b = planets[r.int(0, planets.length - 1)];
      out.push({ ...base, title: `Recover the flight log from a crashed ship on ${b.name}`, count: 1, targetBody: b.index, targetSeed: b.params.seed, reward: round10(260 * danger) });
    } else {
      const count = r.int(1, 3);
      out.push({ ...base, title: `Destroy ${count} pirate${count > 1 ? 's' : ''} in this system`, count, reward: round10(count * 320 * danger), rep: 5 });
    }
  }
  return out;
}

const round10 = (v: number) => Math.round(v / 10) * 10;

/** Fill in the counters a job is measured against. Call when the player accepts. */
export function startMission(m: Mission, st: GameState): Mission {
  const out = { ...m };
  if (m.kind === 'survey') out.base = speciesCount(st);
  if (m.kind === 'bounty') out.base = st.stats.pirates ?? 0;
  if (m.kind === 'wreck') out.base = wrecksDone(st, m.targetSeed!);
  return out;
}

export function missionProgress(m: Mission, st: GameState): { have: number; done: boolean } {
  let have = 0;
  if (m.kind === 'deliver' || m.kind === 'gather') have = st.inventory[m.item!] ?? 0;
  else if (m.kind === 'survey') have = speciesCount(st) - (m.base ?? 0);
  else if (m.kind === 'bounty') have = (st.stats.pirates ?? 0) - (m.base ?? 0);
  else if (m.kind === 'wreck') have = wrecksDone(st, m.targetSeed!) - (m.base ?? 0);
  have = Math.max(0, Math.min(m.count, have));
  return { have, done: have >= m.count };
}

/** Can this job be handed in at this station? */
export function canTurnIn(m: Mission, systemId: number, stationIndex: number): boolean {
  if (m.system !== systemId) return false;
  return m.kind !== 'deliver' || m.targetStation === stationIndex;
}

export function cargoNote(m: Mission): string {
  return m.kind === 'deliver' ? `Takes ${m.count} cargo slots. The goods are loaded when you accept.` : '';
}

/** One HUD line for the first job, plus toasts when a job becomes ready to hand in. */
// shared across modes so a ready job is announced once, not again after every landing
const READY = new Set<string>();

export class MissionTracker {
  private ready = READY;
  line(st: GameState): string | null {
    const ms = st.missions ?? [];
    if (!ms.length) return null;
    const m = ms[0];
    const pr = missionProgress(m, st);
    const t = m.title.length > 34 ? m.title.slice(0, 33) + '…' : m.title;
    return `JOB ${pr.done ? 'READY' : `${pr.have}/${m.count}`}  ${t}${ms.length > 1 ? `  (+${ms.length - 1})` : ''}`;
  }
  /** Returns titles of jobs that just became complete. */
  check(st: GameState): string[] {
    const out: string[] = [];
    for (const m of st.missions ?? []) {
      const done = missionProgress(m, st).done;
      if (done && !this.ready.has(m.id)) {
        this.ready.add(m.id);
        if (m.kind !== 'deliver') out.push(m.title);
      } else if (!done) this.ready.delete(m.id);
    }
    return out;
  }
}
