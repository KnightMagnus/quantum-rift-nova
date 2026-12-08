import type { GameState } from './state';

// First steps: a short list of goals that walks a new player through the core loop.
// Each step is checked against the save, so it also ticks off steps a player found on their own.

export interface GuideStep {
  id: string;
  text: string;
  hint: string;
  done: (st: GameState) => boolean;
  /** where the step can be done; the HUD card skips steps that do not fit the current place */
  where: Where[];
}

export type Where = 'planet' | 'space' | 'station';
const P: Where[] = ['planet'], S: Where[] = ['space'], ST: Where[] = ['station'];

const flag = (st: GameState, k: string) => !!st.flags?.[k];

export const GUIDE: GuideStep[] = [
  { id: 'scan', text: 'Scan a creature or plant', hint: 'Look at it and press F', done: (st) => Object.values(st.discoveries).some((d) => d.kind === 'species'), where: P },
  { id: 'mine', text: 'Mine 10 blocks', hint: 'Hold the left mouse button on a block', done: (st) => st.stats.mined >= 10, where: P },
  { id: 'pulse', text: 'Find ore with the scanner pulse', hint: 'Press Q, then follow the diamond markers', done: (st) => flag(st, 'pulse'), where: P },
  { id: 'recharge', text: 'Recharge your suit', hint: 'Carry Lumite ore and press R', done: (st) => flag(st, 'recharge'), where: P },
  { id: 'base', text: 'Claim a base', hint: 'Place your Base Computer (Tab opens the catalogue)', done: (st) => flag(st, 'base'), where: P },
  { id: 'board', text: 'Board your ship', hint: 'Walk up to it and press E', done: (st) => flag(st, 'boarded'), where: P },
  { id: 'orbit', text: 'Fly to orbit', hint: 'Climb above altitude 150', done: (st) => flag(st, 'orbit'), where: P },
  { id: 'dock', text: 'Dock at a station', hint: 'Target it with T, cruise with Tab, fly slowly into the hangar and press E', done: (st) => flag(st, 'docked'), where: S },
  { id: 'job', text: 'Take a job at the cantina', hint: 'The cantina kiosk is on the back wall of the hangar', done: (st) => (st.missions?.length ?? 0) > 0 || (st.stats.jobs ?? 0) > 0, where: ST },
  { id: 'warp', text: 'Warp to another system', hint: 'Press G in space, pick a star in range, spend a warp cell', done: (st) => st.stats.jumps > 0, where: S },
];

export const GUIDE_REWARD = 60;

/** The first unfinished step, or null when the guide is complete. */
export function nextStep(st: GameState, where?: Where): GuideStep | null {
  const open = GUIDE.filter((g) => !g.done(st));
  return (where ? open.find((g) => g.where.includes(where)) : undefined) ?? open[0] ?? null;
}

export function setFlag(st: GameState, k: string) {
  st.flags = st.flags ?? {};
  st.flags[k] = true;
}

/** Pays out steps finished since the last call and returns them. */
export function collectGuide(st: GameState): GuideStep[] {
  st.guidePaid = st.guidePaid ?? [];
  const out: GuideStep[] = [];
  for (const g of GUIDE)
    if (!st.guidePaid.includes(g.id) && g.done(st)) {
      st.guidePaid.push(g.id);
      st.credits += GUIDE_REWARD;
      out.push(g);
    }
  return out;
}

// ---------- milestones ----------
// Long-running goals with tiers. Each tier reached pays once; the journal lists progress toward the next one.

export interface Milestone {
  id: string;
  name: string;
  unit: string;
  tiers: number[];
  value: (st: GameState) => number;
}

export const MILESTONES: Milestone[] = [
  { id: 'miner', name: 'Excavator', unit: 'blocks mined', tiers: [100, 1000, 10000], value: (st) => st.stats.mined },
  { id: 'builder', name: 'Architect', unit: 'blocks placed', tiers: [50, 500, 5000], value: (st) => st.stats.placed },
  { id: 'bio', name: 'Naturalist', unit: 'species logged', tiers: [5, 25, 100], value: (st) => Object.values(st.discoveries).filter((d) => d.kind === 'species').length },
  { id: 'worlds', name: 'Cartographer', unit: 'worlds discovered', tiers: [3, 15, 60], value: (st) => Object.values(st.discoveries).filter((d) => d.kind === 'planet').length },
  { id: 'landmarks', name: 'Explorer', unit: 'landmarks found', tiers: [5, 25, 100], value: (st) => Object.values(st.discoveries).filter((d) => d.kind === 'landmark').length },
  { id: 'voyager', name: 'Voyager', unit: 'systems visited', tiers: [3, 10, 30], value: (st) => st.visitedSystems.length },
  { id: 'jobs', name: 'Contractor', unit: 'jobs done', tiers: [1, 10, 50], value: (st) => st.stats.jobs ?? 0 },
  { id: 'bounty', name: 'Bounty Hunter', unit: 'pirates destroyed', tiers: [1, 10, 50], value: (st) => st.stats.pirates ?? 0 },
  { id: 'salvage', name: 'Scavenger', unit: 'wrecks salvaged or claimed', tiers: [1, 5, 20], value: (st) => Object.keys(st.sites ?? {}).filter((k) => !k.startsWith('derelict:')).length + (st.stats.derelicts ?? 0) },
  { id: 'rich', name: 'Magnate', unit: 'credits held', tiers: [5000, 50000, 500000], value: (st) => Math.floor(st.credits) },
];

export const TIER_NAMES = ['Bronze', 'Silver', 'Gold'];
export const tierReward = (tier: number) => [250, 1500, 8000][tier] ?? 0;

/** How many tiers of m are reached. */
export function tierOf(m: Milestone, st: GameState): number {
  const v = m.value(st);
  return m.tiers.filter((t) => v >= t).length;
}

/** Pays out newly reached tiers and returns them as [milestone, tier index]. */
export function collectMilestones(st: GameState): [Milestone, number][] {
  st.milestones = st.milestones ?? {};
  const out: [Milestone, number][] = [];
  for (const m of MILESTONES) {
    const have = st.milestones[m.id] ?? 0;
    const now = tierOf(m, st);
    for (let t = have; t < now; t++) {
      st.credits += tierReward(t);
      out.push([m, t]);
    }
    if (now > have) st.milestones[m.id] = now;
  }
  return out;
}
