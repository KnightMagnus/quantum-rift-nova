import { Rng, hash32, hashFloat } from '../core/rng';
import { ITEM, type GameState } from '../core/state';
import type { Economy, StarSystem } from '../core/universe';
import { GOODS, goodById, cargoUsed, type Good } from './goods';

// Pure market maths. Prices come from four simple inputs that combine:
//   economy (produces = cheap, consumes = dear) x seeded station variance x supply/demand x reputation.
// Player trades push supply away from baseline; it relaxes back as universe time passes.

export interface MarketSite {
  key: string;
  seed: number;
  economy: Economy;
  faction: number;
  name: string;
}

export interface Quote {
  id: number;
  buy: number; // what you pay per unit
  sell: number; // what you get per unit
  stock: number; // units the station will sell you
  canBuy: boolean;
  canSell: boolean;
}

export interface TradeResult {
  ok: boolean;
  qty: number;
  total: number;
  reason?: string;
}

export const HOSTILE_REP = -50;
export const RECOVERY_SECONDS = 900; // e-folding time for prices to drift back
const ELASTICITY = 0.018; // price change per unit of surplus
const INF_STOCK = 999;

export const stationKey = (systemId: number, station: number) => `s${systemId}:st${station}`;

export function marketSite(sys: StarSystem, station: number): MarketSite {
  const st = sys.stations[station];
  return { key: stationKey(sys.id, station), seed: st.seed, economy: st.economy, faction: sys.faction, name: st.name };
}

export function repOf(state: GameState, faction: number): number {
  return state.reputation[faction] ?? 0;
}

export function tradeRefusal(state: GameState, site: MarketSite): string | null {
  return repOf(state, site.faction) < HOSTILE_REP ? 'Your reputation here is hostile. Trade refused.' : null;
}

/** Goods this station deals in (everything can be sold here; this is what it lists). */
export function marketGoods(site: MarketSite): Good[] {
  return GOODS.filter((g) => g.everywhere || g.produced.includes(site.economy) || g.consumed.includes(site.economy) || g.kind === 'trade' || g.kind === 'ore' || g.kind === 'organic');
}

/** Baseline price before supply and reputation. */
export function basePrice(site: MarketSite, id: number): number {
  const g = goodById(id);
  if (!g) return 0;
  let p = g.base;
  if (g.produced.includes(site.economy)) p *= 0.65;
  else if (g.consumed.includes(site.economy)) p *= 1.45;
  if (id === ITEM.WARP_CELL && site.economy !== 'Rift Research') p *= 1.6;
  p *= 0.85 + hashFloat('price', site.seed, id) * 0.3;
  return p;
}

/** Baseline stock the station keeps of a good (units it will sell). */
export function baseStock(site: MarketSite, id: number): number {
  const g = goodById(id);
  if (!g) return 0;
  if (g.everywhere) return INF_STOCK;
  const r = new Rng(hash32('stock', site.seed, id));
  if (g.produced.includes(site.economy)) return r.int(60, 160);
  if (g.consumed.includes(site.economy)) return r.int(0, 6);
  return g.kind === 'trade' ? r.int(0, 24) : 0;
}

/** Current surplus from player trading (+ = player sold units here), decayed by elapsed time. */
export function surplus(state: GameState, site: MarketSite, id: number): number {
  const m = state.market?.[site.key];
  if (!m) return 0;
  const d = m[String(id)] ?? 0;
  if (!d) return 0;
  const t = m[id + '@t'] ?? state.time;
  return d * Math.exp(-Math.max(0, state.time - t) / RECOVERY_SECONDS);
}

function setSurplus(state: GameState, site: MarketSite, id: number, v: number) {
  if (!state.market) state.market = {};
  const m = (state.market[site.key] ??= {});
  m[String(id)] = Math.abs(v) < 0.01 ? 0 : v;
  m[id + '@t'] = state.time;
}

function supplyFactor(s: number): number {
  return Math.max(0.3, Math.min(3, Math.exp(-s * ELASTICITY)));
}

function repMul(rep: number): { buy: number; sell: number } {
  const r = Math.max(-100, Math.min(100, rep));
  return { buy: 1.12 - r * 0.0008, sell: 0.88 + r * 0.0008 };
}

function unitPrices(site: MarketSite, id: number, s: number, rep: number) {
  const p = basePrice(site, id) * supplyFactor(s);
  const m = repMul(rep);
  return { buy: Math.max(1, Math.round(p * m.buy)), sell: Math.max(1, Math.floor(p * m.sell)) };
}

export function quote(state: GameState, site: MarketSite, id: number): Quote {
  const s = surplus(state, site, id);
  const { buy, sell } = unitPrices(site, id, s, repOf(state, site.faction));
  const bs = baseStock(site, id);
  const stock = bs >= INF_STOCK ? INF_STOCK : Math.max(0, Math.floor(bs + s));
  const open = !tradeRefusal(state, site);
  return { id, buy, sell, stock, canBuy: open && stock > 0, canSell: open };
}

export function haveCount(state: GameState, id: number): number {
  if (id === ITEM.WARP_CELL) return state.warpCells;
  return state.inventory[id] ?? 0;
}

function addCount(state: GameState, id: number, n: number) {
  if (id === ITEM.WARP_CELL) {
    state.warpCells = Math.max(0, state.warpCells + n);
    return;
  }
  const v = (state.inventory[id] ?? 0) + n;
  if (v <= 0) delete state.inventory[id];
  else state.inventory[id] = v;
}

function bumpRep(state: GameState, faction: number, total: number) {
  const cur = repOf(state, faction);
  state.reputation[faction] = Math.max(-100, Math.min(100, cur + Math.min(0.5, total / 4000)));
}

/**
 * Buy up to qty units. Stops early at the credit, stock or cargo limit.
 * cargoCap = trade-good units the ship can hold (see goods.cargoCapacity).
 */
export function buy(state: GameState, site: MarketSite, id: number, qty: number, cargoCap = Infinity): TradeResult {
  const refuse = tradeRefusal(state, site);
  if (refuse) return { ok: false, qty: 0, total: 0, reason: refuse };
  const g = goodById(id);
  if (!g) return { ok: false, qty: 0, total: 0, reason: 'Unknown commodity.' };
  const rep = repOf(state, site.faction);
  let s = surplus(state, site, id);
  const bs = baseStock(site, id);
  let bought = 0,
    total = 0,
    reason: string | undefined;
  const free = g.cargo ? Math.max(0, cargoCap - cargoUsed(state.inventory)) : Infinity;
  while (bought < qty) {
    if (bs < INF_STOCK && bs + s < 1) {
      reason = 'Out of stock.';
      break;
    }
    if (bought >= free) {
      reason = 'Cargo hold full.';
      break;
    }
    const p = unitPrices(site, id, s, rep).buy;
    if (state.credits < total + p) {
      reason = 'Not enough credits.';
      break;
    }
    total += p;
    bought++;
    if (bs < INF_STOCK) s -= 1;
  }
  if (bought > 0) {
    state.credits -= total;
    addCount(state, id, bought);
    if (bs < INF_STOCK) setSurplus(state, site, id, s);
    bumpRep(state, site.faction, total);
  }
  return { ok: bought > 0, qty: bought, total, reason };
}

/** Units of a good loaded for accepted delivery jobs. They belong to the client, so they can't be sold. */
export function jobCargo(state: GameState, id: number): number {
  let n = 0;
  for (const m of state.missions ?? []) if (m.kind === 'deliver' && m.item === id) n += m.count;
  return n;
}

/** Sell up to qty units (limited by what you have, minus delivery job cargo). */
export function sell(state: GameState, site: MarketSite, id: number, qty: number): TradeResult {
  const refuse = tradeRefusal(state, site);
  if (refuse) return { ok: false, qty: 0, total: 0, reason: refuse };
  if (!goodById(id)) return { ok: false, qty: 0, total: 0, reason: 'They will not take that.' };
  const have = haveCount(state, id);
  const n = Math.min(qty, have - jobCargo(state, id));
  if (n <= 0) return { ok: false, qty: 0, total: 0, reason: have > 0 ? 'That cargo belongs to a delivery job.' : 'You have none.' };
  const rep = repOf(state, site.faction);
  let s = surplus(state, site, id);
  let total = 0;
  for (let i = 0; i < n; i++) {
    total += unitPrices(site, id, s, rep).sell;
    s += 1;
  }
  state.credits += total;
  addCount(state, id, -n);
  setSurplus(state, site, id, s);
  bumpRep(state, site.faction, total);
  return { ok: true, qty: n, total };
}

/** Price to top the ship's fuel up to fuelCap (fuel units are cheap; a fuel cell = 25 units). */
export function refuelQuote(state: GameState, site: MarketSite, fuelCap: number): { units: number; cost: number } {
  const units = Math.max(0, Math.ceil(fuelCap - state.shipFuel));
  const perUnit = quote(state, site, ITEM.FUEL_CELL).buy / 25;
  return { units, cost: Math.ceil(units * perUnit) };
}

export function refuel(state: GameState, site: MarketSite, fuelCap: number): TradeResult {
  const refuse = tradeRefusal(state, site);
  if (refuse) return { ok: false, qty: 0, total: 0, reason: refuse };
  const q = refuelQuote(state, site, fuelCap);
  if (q.units <= 0) return { ok: false, qty: 0, total: 0, reason: 'Tank already full.' };
  let units = q.units,
    cost = q.cost;
  if (cost > state.credits) {
    units = Math.floor((state.credits / q.cost) * q.units);
    cost = Math.ceil((units / q.units) * q.cost);
    if (units <= 0) return { ok: false, qty: 0, total: 0, reason: 'Not enough credits.' };
  }
  state.credits -= cost;
  state.shipFuel = Math.min(fuelCap, state.shipFuel + units);
  return { ok: true, qty: units, total: cost };
}

/** Hull repair: 1 credit per 0.5% hull (cheaper with good rep). */
export function repairQuote(state: GameState, site: MarketSite): number {
  const missing = Math.max(0, 1 - state.shipHull);
  return Math.ceil(missing * 200 * repMul(repOf(state, site.faction)).buy);
}

export function repair(state: GameState, site: MarketSite): TradeResult {
  const refuse = tradeRefusal(state, site);
  if (refuse) return { ok: false, qty: 0, total: 0, reason: refuse };
  const cost = repairQuote(state, site);
  if (cost <= 0) return { ok: false, qty: 0, total: 0, reason: 'Hull is intact.' };
  if (cost > state.credits) return { ok: false, qty: 0, total: 0, reason: 'Not enough credits.' };
  state.credits -= cost;
  state.shipHull = 1;
  return { ok: true, qty: 1, total: cost };
}
