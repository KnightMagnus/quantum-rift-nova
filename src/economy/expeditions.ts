import { Rng } from '../core/rng';
import { B } from '../core/blocks';
import { ITEM } from '../core/state';
import { TG, goodById } from './goods';

// Carrier expeditions: send your crew off in the carrier's shuttles for a few minutes of real time,
// then collect what they bring back. Pure rules here; the UI lives with the carrier's command desk.

export type ExpeditionKind = 'mining' | 'trade' | 'salvage' | 'survey';

export interface ExpeditionInfo {
  name: string;
  desc: string;
  minutes: number;
  cost: number; // credits up front (fuel and supplies)
  risk: number; // 0..1 chance the run comes back empty-handed
}

export const EXPEDITIONS: Record<ExpeditionKind, ExpeditionInfo> = {
  mining: { name: 'Mining run', desc: 'Strip an asteroid field for ore.', minutes: 5, cost: 300, risk: 0.08 },
  trade: { name: 'Trade run', desc: 'Haul goods to a neighbouring system and back.', minutes: 10, cost: 900, risk: 0.12 },
  salvage: { name: 'Salvage sweep', desc: 'Pick over a battlefield for hull scrap and cells.', minutes: 8, cost: 500, risk: 0.2 },
  survey: { name: 'Deep survey', desc: 'Chart unexplored space. Data sells well.', minutes: 15, cost: 1200, risk: 0.15 },
};

export const MAX_CREW = 6;
/** Price of the next crew member when you have `crew` already. */
export const crewCost = (crew: number) => 2000 * (crew + 1);

export interface Expedition {
  kind: ExpeditionKind;
  start: number; // universe seconds
  seed: number;
  crew: number;
  told?: boolean; // the return toast has been shown
}

export interface ExpeditionReward {
  ok: boolean;
  credits: number;
  goods: [number, number][]; // item or block id, count
  note: string;
}

export const expeditionDone = (e: Expedition, now: number) => now - e.start >= EXPEDITIONS[e.kind].minutes * 60;

/** What a run brings back. More crew means bigger hauls and fewer failures. Deterministic from the seed. */
export function expeditionReward(e: Expedition): ExpeditionReward {
  const r = new Rng(e.seed);
  const info = EXPEDITIONS[e.kind];
  const crew = Math.max(1, Math.min(MAX_CREW, e.crew));
  const k = 0.7 + crew * 0.3; // haul multiplier
  if (r.next() < info.risk / Math.sqrt(crew)) return { ok: false, credits: 0, goods: [], note: 'They ran into trouble and came back with nothing but stories.' };
  const n = (a: number, b: number) => Math.max(1, Math.round(r.range(a, b) * k));
  switch (e.kind) {
    case 'mining':
      return { ok: true, credits: 0, goods: [[B.FERROX, n(10, 20)], [B.LUMITE, n(4, 10)], ...(r.next() < 0.35 ? ([[B.QUANTIUM, n(1, 3)]] as [number, number][]) : [])], note: 'The ore bins are full.' };
    case 'trade':
      return { ok: true, credits: n(1400, 2400), goods: [], note: 'A good margin on the cargo.' };
    case 'salvage':
      return { ok: true, credits: n(200, 500), goods: [[TG.SALVAGE, n(2, 5)], [ITEM.FUEL_CELL, n(1, 2)], ...(r.next() < 0.3 ? ([[ITEM.SHIELD_CELL, 1]] as [number, number][]) : [])], note: 'Plenty of scrap out there.' };
    case 'survey':
      return { ok: true, credits: n(1600, 3000), goods: r.next() < 0.5 ? [[TG.DATA_CORES, n(1, 2)]] : [], note: 'New charts for the guild.' };
  }
}

/**
 * Fit a reward into the ship's hold: trade goods beyond the free cargo space are sold on the spot at
 * half their base price. Items and ore are not cargo and always fit.
 */
export function stowReward(r: ExpeditionReward, freeCargo: number): { goods: [number, number][]; sold: number; soldUnits: number } {
  let free = Math.max(0, freeCargo);
  let sold = 0,
    soldUnits = 0;
  const goods: [number, number][] = [];
  for (const [id, n] of r.goods) {
    const g = goodById(id);
    if (!g?.cargo) {
      goods.push([id, n]);
      continue;
    }
    const keep = Math.min(n, free);
    free -= keep;
    if (keep > 0) goods.push([id, keep]);
    if (n > keep) {
      soldUnits += n - keep;
      sold += Math.round((n - keep) * g.base * 0.5);
    }
  }
  return { goods, sold, soldUnits };
}
