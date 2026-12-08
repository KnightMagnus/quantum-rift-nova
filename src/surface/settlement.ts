import { B } from '../core/blocks';
import { hash32 } from '../core/rng';

// Outpost settlements: take charge of a planet's trading outpost, grow it with building projects, settle
// the settlers' requests, and collect what it earns while you are away. Pure rules and building plans;
// the office panel and block placement live in SurfaceMode.

export const SETTLE_PRICE = 8000;
export const MAX_LEVEL = 5;
export const REQUEST_EVERY = 900; // seconds between settler requests
export const MAX_STORE_HOURS = 4;

export interface Settlement {
  name: string;
  level: number; // 1..5
  happiness: number; // 0..1
  since: number; // universe seconds of the last collection
  answered: number; // last request slot answered
  bonus: number; // flat income bonus per hour from past choices
}

export const upgradeCost = (level: number) => 3000 * level;

export const LEVEL_NAMES = ['', 'Outpost', 'Hamlet', 'Farmstead', 'Village', 'Township'];
export const LEVEL_PROJECT = ['', 'Dwelling block', 'Hydro farm', 'Second dwelling', 'Comms tower and market stall', ''];

export function newSettlement(name: string, now: number): Settlement {
  return { name, level: 1, happiness: 0.6, since: now, answered: Math.floor(now / REQUEST_EVERY), bonus: 0 };
}

export function incomePerHour(s: Settlement): number {
  return Math.max(0, Math.round(s.level * 150 * (0.4 + s.happiness) + s.bonus));
}

export function accrued(s: Settlement, now: number): number {
  const h = Math.min(MAX_STORE_HOURS, Math.max(0, now - s.since) / 3600);
  return Math.floor(h * incomePerHour(s));
}

export interface Choice {
  label: string;
  cost: number;
  happy: number;
  bonus: number;
}
export interface Request {
  text: string;
  a: Choice;
  b: Choice;
}

const REQUESTS: Request[] = [
  { text: 'A dust storm cracked the water recycler. The settlers want a new one.', a: { label: 'Buy a new recycler', cost: 1200, happy: 0.15, bonus: 0 }, b: { label: 'Patch it, ration water', cost: 0, happy: -0.12, bonus: 0 } },
  { text: 'A trader offers a cut-price deal on hydroponic racks.', a: { label: 'Buy the racks', cost: 1500, happy: 0.05, bonus: 40 }, b: { label: 'Pass', cost: 0, happy: 0, bonus: 0 } },
  { text: 'Two families are fighting over the last good plot of land.', a: { label: 'Split it evenly', cost: 0, happy: 0.05, bonus: -10 }, b: { label: 'Give it to the farmers', cost: 0, happy: -0.05, bonus: 30 } },
  { text: 'The settlers want a festival for the founding day.', a: { label: 'Fund the festival', cost: 800, happy: 0.2, bonus: 0 }, b: { label: 'Work comes first', cost: 0, happy: -0.1, bonus: 15 } },
  { text: 'A prospector says there is ore under the landing pad.', a: { label: 'Dig it up', cost: 1000, happy: -0.05, bonus: 60 }, b: { label: 'Leave the pad alone', cost: 0, happy: 0.03, bonus: 0 } },
  { text: 'Wild creatures keep raiding the food store at night.', a: { label: 'Build a fence', cost: 600, happy: 0.1, bonus: 0 }, b: { label: 'Hunt them down', cost: 0, happy: -0.05, bonus: 10 } },
  { text: 'A drifter asks to stay. Says they can fix anything.', a: { label: 'Take them in', cost: 0, happy: 0.04, bonus: 20 }, b: { label: 'Send them on', cost: 0, happy: -0.02, bonus: 0 } },
  { text: 'The beacon mast is rusting through. It could fall on someone.', a: { label: 'Replace it', cost: 900, happy: 0.12, bonus: 0 }, b: { label: 'Prop it up', cost: 100, happy: -0.06, bonus: 0 } },
];

/** The open request, if a new slot has come up since the last answer. */
export function openRequest(s: Settlement, key: string, now: number): { slot: number; req: Request } | null {
  const slot = Math.floor(now / REQUEST_EVERY);
  if (slot <= s.answered) return null;
  return { slot, req: REQUESTS[hash32('settle-req', key, slot) % REQUESTS.length] };
}

export function applyChoice(s: Settlement, c: Choice, slot: number) {
  s.happiness = Math.max(0, Math.min(1, s.happiness + c.happy));
  s.bonus += c.bonus;
  s.answered = slot;
}

/**
 * Blocks a building project adds, relative to the outpost anchor (dx, dy above the apron, dz).
 * Every plan fits inside the outpost's cleared apron (radius 11), away from the hut (x -7..-1, z -3..3)
 * and the pad (x 3..7, z -2..2).
 */
export function projectPlan(level: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const hut = (x0: number, z0: number, x1: number, z1: number, door: [number, number]) => {
    for (let z = z0; z <= z1; z++)
      for (let x = x0; x <= x1; x++) {
        const wall = x === x0 || x === x1 || z === z0 || z === z1;
        out.push([x, 0, z, B.FLOOR]);
        out.push([x, 4, z, wall ? B.TRIM : B.HULL_DARK]);
        for (let y = 1; y <= 3; y++) {
          const corner = (x === x0 || x === x1) && (z === z0 || z === z1);
          const isDoor = x === door[0] && z === door[1] && y <= 2;
          out.push([x, y, z, !wall || isDoor ? B.AIR : corner ? B.PILLAR : y === 2 && (x + z) % 2 === 0 ? B.GLASS_FRAMED : B.HULL_WHITE]);
        }
      }
    out.push([Math.round((x0 + x1) / 2), 3, Math.round((z0 + z1) / 2), B.LAMP]);
  };
  switch (level) {
    case 2:
      hut(-6, 5, -2, 9, [-4, 5]);
      out.push([-5, 1, 8, B.PLANKS], [-3, 1, 8, B.CRATE]);
      break;
    case 3:
      for (let x = 1; x <= 7; x++)
        for (let z = 5; z <= 8; z++) {
          const edge = x === 1 || x === 7 || z === 5 || z === 8;
          out.push([x, 0, z, edge ? B.PLANKS : B.SOIL]);
          if (!edge && (x + z) % 2 === 0) out.push([x, 1, z, B.PLANT_POT]);
        }
      out.push([1, 1, 5, B.LAMP], [7, 1, 8, B.LAMP]);
      break;
    case 4:
      hut(-6, -9, -2, -5, [-4, -5]);
      out.push([-5, 1, -8, B.PLANKS], [-3, 1, -8, B.PLANKS]);
      break;
    case 5:
      for (let y = 0; y <= 12; y++) out.push([5, y, -7, y === 12 ? B.LAMP_RED : B.PILLAR]);
      for (const [x, z] of [[4, -7], [6, -7], [5, -6], [5, -8]] as const) out.push([x, 0, z, B.CONCRETE]);
      for (let x = 1; x <= 3; x++) {
        out.push([x, 1, -6, B.CRATE]);
        out.push([x, 3, -6, B.SLAB_DECK]);
        out.push([x, 3, -7, B.SLAB_DECK]);
      }
      out.push([1, 2, -6, B.PILLAR], [3, 2, -6, B.PILLAR], [2, 1, -7, B.TERMINAL]);
      break;
  }
  return out;
}
