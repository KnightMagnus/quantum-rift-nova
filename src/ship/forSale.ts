import type { ShipBlueprint } from './types';
import { PARTS, PAINTS, blueprintValue, cloneBlueprint, validate, defaultShip, haulerShip, interceptorShip, explorerShip, racerShip, shipStats } from './blueprint';
import { npcBlueprint } from '../space/npc';
import { REFUND_RATE } from './library';
import { Rng, hash32 } from '../core/rng';

// Ships parked in a station hangar are for sale. Stock is seeded per pad visit, priced from the parts,
// and your current ship goes in part exchange at the shipyard refund rate.

export type SaleClass = 'Hauler' | 'Fighter' | 'Explorer' | 'Racer' | 'Shuttle' | 'Courier';

export interface SaleShip {
  bp: ShipBlueprint;
  cls: SaleClass;
  price: number;
}

const PREFIX = ['Dust', 'Iron', 'Lark', 'Cinder', 'Moth', 'Quill', 'Rook', 'Tern', 'Vesper', 'Ash', 'Brass', 'Comet', 'Drift', 'Echo', 'Flint', 'Gale'];
const SUFFIX = ['Runner', 'Mule', 'Wing', 'Hound', 'Skiff', 'Kite', 'Barge', 'Dart', 'Wren', 'Lance', 'Hopper', 'Spark'];

/** Repaint every paintable block from a seeded two-colour livery. */
function repaint(bp: ShipBlueprint, r: Rng): ShipBlueprint {
  const out = cloneBlueprint(bp);
  const n = PAINTS.length;
  const main = r.int(0, n - 1),
    accent = r.int(0, n - 1);
  for (const b of out.blocks) if (PARTS[b.part]?.paintable) b.color = (b.z + b.y) % 4 === 0 ? accent : main;
  return out;
}

export function saleShip(seed: number, faction = 0): SaleShip {
  const r = new Rng(hash32('for-sale', seed));
  const roll = r.next();
  let cls: SaleClass;
  let bp: ShipBlueprint;
  if (roll < 0.2) [cls, bp] = ['Hauler', haulerShip()];
  else if (roll < 0.38) [cls, bp] = ['Fighter', interceptorShip()];
  else if (roll < 0.54) [cls, bp] = ['Explorer', explorerShip()];
  else if (roll < 0.64) [cls, bp] = ['Racer', racerShip()];
  else if (roll < 0.8) [cls, bp] = ['Shuttle', defaultShip()];
  else {
    // traffic hulls are loose sketches: only sell the ones that would pass the shipyard's checks
    const npc = npcBlueprint(seed, r.chance(0.5) ? 'trader' : 'police', faction);
    [cls, bp] = validate(npc).length ? ['Shuttle', defaultShip()] : ['Courier', npc];
  }
  bp = repaint(bp, r);
  bp.name = `${r.pick(PREFIX)} ${r.pick(SUFFIX)}`;
  // sellers haggle: 5..30% over parts value
  const price = Math.round((blueprintValue(bp) * r.range(1.05, 1.3)) / 10) * 10;
  return { bp, cls, price };
}

/** What the yard pays for your current ship. */
export function tradeInValue(current: ShipBlueprint): number {
  // a corvette (or a shipyard copy of one) goes into storage, not to the dealer: selling it too paid twice
  if (current.kept) return 0;
  return Math.floor(blueprintValue(current) * REFUND_RATE);
}

/** Net cost of swapping into a ship for sale (negative = you are paid the difference). */
export function swapPrice(current: ShipBlueprint, offer: SaleShip): number {
  return offer.price - tradeInValue(current);
}

/** Short spec line for a shop listing. */
export function specLine(bp: ShipBlueprint): string {
  const s = shipStats(bp);
  return `cargo ${s.cargo} · speed ${Math.round(s.topSpeed)} · shield ${s.shield} · guns ${s.firepower} · warp ${s.warpRange ? s.warpRange.toFixed(0) + ' ly' : 'none'}`;
}
