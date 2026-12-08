import type { GameState } from './state';

// First steps: a short list of goals that walks a new player through the core loop.
// Each step is checked against the save, so it also ticks off steps a player found on their own.

export interface GuideStep {
  id: string;
  text: string;
  hint: string;
  done: (st: GameState) => boolean;
}

const flag = (st: GameState, k: string) => !!st.flags?.[k];

export const GUIDE: GuideStep[] = [
  { id: 'scan', text: 'Scan a creature or plant', hint: 'Look at it and press F', done: (st) => Object.values(st.discoveries).some((d) => d.kind === 'species') },
  { id: 'mine', text: 'Mine 10 blocks', hint: 'Hold the left mouse button on a block', done: (st) => st.stats.mined >= 10 },
  { id: 'pulse', text: 'Find ore with the scanner pulse', hint: 'Press Q, then follow the diamond markers', done: (st) => flag(st, 'pulse') },
  { id: 'recharge', text: 'Recharge your suit', hint: 'Carry Lumite ore and press R', done: (st) => flag(st, 'recharge') },
  { id: 'base', text: 'Claim a base', hint: 'Place your Base Computer (Tab opens the catalogue)', done: (st) => flag(st, 'base') },
  { id: 'board', text: 'Board your ship', hint: 'Walk up to it and press E', done: (st) => flag(st, 'boarded') },
  { id: 'orbit', text: 'Fly to orbit', hint: 'Climb above altitude 150', done: (st) => flag(st, 'orbit') },
  { id: 'dock', text: 'Dock at a station', hint: 'Target it with T, cruise with Tab, fly slowly into the hangar and press E', done: (st) => flag(st, 'docked') },
  { id: 'job', text: 'Take a job at the cantina', hint: 'The cantina kiosk is on the back wall of the hangar', done: (st) => (st.missions?.length ?? 0) > 0 || (st.stats.jobs ?? 0) > 0 },
  { id: 'warp', text: 'Warp to another system', hint: 'Press G in space, pick a star in range, spend a warp cell', done: (st) => st.stats.jumps > 0 },
];

export const GUIDE_REWARD = 60;

/** The first unfinished step, or null when the guide is complete. */
export function nextStep(st: GameState): GuideStep | null {
  return GUIDE.find((g) => !g.done(st)) ?? null;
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
