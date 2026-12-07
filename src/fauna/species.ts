import { Rng, Seeds, hash32 } from '../core/rng';
import { Names } from '../core/names';
import type { PlanetParams } from '../world/planet';

// Species generation. Pure data, no THREE. Every creature on a planet comes from
// a small body-plan grammar: pick a plan, roll dimensions, bolt on parts.
// Parts are lists of voxel boxes around a pivot, so the mesher and animator stay dumb.

export type RGB = [number, number, number];
export type SizeClass = 'critter' | 'small' | 'medium' | 'large' | 'giant';
export type Temperament = 'grazer' | 'skittish' | 'territorial' | 'pack' | 'flyer' | 'burrower';
export type Diet = 'herbivore' | 'carnivore' | 'omnivore' | 'lithovore' | 'photovore';
export type Activity = 'diurnal' | 'nocturnal' | 'always';
export type BodyPlan = 'quad' | 'hexa' | 'biped' | 'blob' | 'serpent' | 'strider' | 'flyer' | 'shell';
export type PartKind = 'body' | 'head' | 'leg' | 'tail' | 'wing';

/** Colour slots. Boxes refer to these indices into Species.colors. */
export const C = { MAIN: 0, SECOND: 1, BELLY: 2, ACCENT: 3, EYE: 4, PUPIL: 5, DARK: 6, HORN: 7 } as const;

/** Axis-aligned voxel box in the part's local voxel space (relative to its pivot). */
export interface Box {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  c: number; // colour slot
}

export interface Part {
  kind: PartKind;
  /** Pivot in parent's local voxel space (or the creature root if no parent). */
  pivot: [number, number, number];
  parent?: number; // index into Species.parts
  boxes: Box[];
  side?: -1 | 0 | 1; // legs and wings: which side
  phase?: number; // animation phase offset (radians)
}

export interface Species {
  id: string;
  index: number;
  seed: number;
  name: string;
  plan: BodyPlan;
  parts: Part[];
  colors: RGB[];
  /** Colour slots that glow (rendered unlit). */
  glow: number[];
  size: SizeClass;
  voxelScale: number; // blocks per voxel
  /** Bounding size in blocks. */
  height: number;
  length: number;
  width: number;
  temperament: Temperament;
  diet: Diet;
  biome: number; // preferred biome index, -1 = anywhere
  activity: Activity;
  herd: [number, number];
  speed: number; // blocks/s
  damage: number; // per nip, aggressive ones
  aggressive: boolean;
  flyer: boolean;
  burrower: boolean;
  glitch: boolean;
  description: string;
  value: number; // scan reward, credits
  traits: string[];
}

// ---------- colour helpers ----------
function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b),
    mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  let h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function hsl(h: number, s: number, l: number): RGB {
  h = ((h % 1) + 1) % 1;
  s = Math.max(0, Math.min(1, s));
  l = Math.max(0, Math.min(1, l));
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

function shift(c: RGB, dh: number, ds: number, dl: number): RGB {
  const [h, s, l] = rgbToHsl(c);
  return hsl(h + dh, s + ds, l + dl);
}

// ---------- tables ----------
const SIZE_SCALE: Record<SizeClass, number> = { critter: 0.07, small: 0.1, medium: 0.14, large: 0.22, giant: 0.36 };
const SIZE_SPEED: Record<SizeClass, number> = { critter: 3.4, small: 4, medium: 4.4, large: 4, giant: 3.4 };
const SIZE_VALUE: Record<SizeClass, number> = { critter: 60, small: 90, medium: 130, large: 200, giant: 320 };
const SIZE_DAMAGE: Record<SizeClass, number> = { critter: 2, small: 4, medium: 7, large: 11, giant: 16 };
const SIZES: SizeClass[] = ['critter', 'small', 'medium', 'large', 'giant'];

const SIZE_WEIGHTS: Record<Temperament, number[]> = {
  grazer: [1, 2, 3, 2, 1],
  skittish: [3, 3, 2, 0.5, 0],
  territorial: [0, 1, 2, 3, 2],
  pack: [0.5, 3, 3, 1, 0],
  flyer: [3, 3, 1.5, 0.5, 0],
  burrower: [2, 3, 2, 0.5, 0],
};

const HERD: Record<Temperament, [number, number]> = {
  grazer: [3, 7],
  skittish: [2, 5],
  territorial: [1, 2],
  pack: [3, 5],
  flyer: [1, 4],
  burrower: [1, 3],
};

const MOOD: Record<Temperament, string[]> = {
  grazer: ['Docile.', 'Placid.', 'Gentle.', 'Unbothered.'],
  skittish: ['Skittish.', 'Nervous.', 'Timid.', 'Jumpy.'],
  territorial: ['Territorial.', 'Irritable.', 'Hostile.', 'Proud and bad-tempered.'],
  pack: ['Hunts in packs.', 'Pack hunter.', 'Travels in hungry groups.'],
  flyer: ['Airborne.', 'Rides the thermals.', 'Never seems to land.'],
  burrower: ['Burrows.', 'Lives underground.', 'Digs constantly.'],
};

const FLORA_FOOD: Record<string, string[]> = {
  tree: ['frond', 'stalk bark', 'fallen frond'],
  shroom: ['caps', 'cap spores', 'soft gills'],
  spire: ['shard moss', 'crystal lichen'],
  coral: ['reef polyps', 'coral buds'],
  bulb: ['bulbs', 'marsh roots'],
  none: ['dust lichen', 'mineral crust'],
  flattop: ['flat-crown leaves', 'dry seed pods'],
  stalk: ['stalk pith', 'glow bulbs'],
  giantshroom: ['glow gills', 'cap flesh'],
  mangrove: ['root shoots', 'vine tips'],
  crystal: ['crystal lichen', 'geode dust'],
  ribs: ['bone marrow moss', 'mineral crust'],
  column: ['basalt lichen', 'ash crust'],
  kelp: ['kelp fronds', 'drift bulbs'],
  shrub: ['shrub buds', 'frost berries'],
  boulder: ['rock moss', 'lichen'],
  saltpillar: ['salt crust', 'brine algae'],
  shard: ['glass lichen', 'mineral crust'],
  snag: ['dead bark', 'grubs'],
};

const QUIRKS = [
  'Emits a low hum.',
  'Sleeps standing up.',
  'Smells faintly of copper.',
  'Blinks out of sync.',
  'Its call carries for kilometres.',
  'Collects shiny pebbles.',
  'Hates the rain.',
  'Leaves spiral tracks.',
  'Clicks its teeth when curious.',
  'Warm to the touch.',
  'Rolls in dust to clean itself.',
  'Follows bright lights.',
  'Sneezes when scanned.',
  'Mates for life.',
  'Hoards seeds it never eats.',
];
const NIGHT_QUIRKS = ['Eyes glow in the dark.', 'Purrs at night.', 'Sleeps through the day.'];
const GLITCH_QUIRKS = [
  'Occasionally exists twice.',
  'Its shadow lags behind.',
  'Renders at the wrong scale.',
  'Fails to load its own name.',
  'Walks backwards in time.',
  'Its colours are not its own.',
];

// ---------- body-plan grammar ----------
interface Built {
  parts: Part[];
}

function even(n: number): number {
  return n % 2 === 0 ? n : n + 1;
}

function box(x: number, y: number, z: number, w: number, h: number, d: number, c: number): Box {
  return { x, y, z, w, h, d, c };
}

/** Eyes + mouth on a front face. x range [-fw/2, fw/2), y from yBottom up fh, face at z = zFront (the front voxel layer). */
function face(r: Rng, boxes: Box[], fw: number, yBottom: number, fh: number, zFront: number, eyeSize: number, eyes: number, glitch: boolean) {
  const es = eyeSize;
  const top = yBottom + fh;
  const ey = Math.max(yBottom + 1, top - es - (fh > es + 2 ? 1 : 0));
  const pupil = (x0: number, inward: 1 | -1) => {
    const ps = es >= 3 ? 2 : 1;
    const px = inward > 0 ? x0 + es - ps : x0;
    boxes.push(box(px, ey, zFront, ps, ps, 1, C.PUPIL));
    if (es >= 3) boxes.push(box(inward > 0 ? x0 : x0 + es - 1, ey + es - 1, zFront, 1, 1, 1, C.EYE));
  };
  const eye = (x0: number, y0: number, s: number) => boxes.push(box(x0, y0, zFront, s, s, 1, C.EYE));
  if (eyes === 1) {
    const s = es + 1;
    const x0 = -Math.floor(s / 2);
    const y0 = Math.max(yBottom + 1, top - s - 1);
    eye(x0, y0, s);
    boxes.push(box(x0 + Math.floor(s / 2) - (s >= 3 ? 1 : 0), y0, zFront, s >= 3 ? 2 : 1, s >= 3 ? 2 : 1, 1, C.PUPIL));
  } else {
    const sep = Math.max(0, Math.floor(fw / 2) - es - 1);
    const lx = -es - sep,
      rx = sep;
    eye(lx, ey, es);
    eye(rx, ey, es);
    pupil(lx, 1);
    pupil(rx, -1);
    if (eyes >= 3) {
      // a little third eye above, centred
      boxes.push(box(-1, top, zFront - 1, 2, 2, 1, C.EYE));
      boxes.push(box(glitch ? 0 : -1, top, zFront - 1, 1, 1, 1, C.PUPIL));
    }
    if (eyes >= 4) {
      boxes.push(box(lx - 1, ey - 2, zFront, 1, 1, 1, C.EYE));
      boxes.push(box(rx + es, ey - 2, zFront, 1, 1, 1, C.EYE));
    }
  }
  // mouth: a small dark line below the eyes
  if (ey - yBottom >= 2) {
    const mw = r.pick([2, 2, 4]);
    boxes.push(box(-mw / 2, ey - 2 >= yBottom ? ey - 2 : yBottom, zFront, mw, 1, 1, C.DARK));
  }
}

interface Dims {
  bw: number;
  bh: number;
  bl: number;
  legLen: number;
  legs: number;
  hw: number;
  hh: number;
  hd: number;
}

function planDims(r: Rng, plan: BodyPlan, size: SizeClass): Dims {
  const critterish = size === 'critter' || size === 'small';
  switch (plan) {
    case 'quad':
      return { bw: even(r.int(4, 8)), bh: r.int(3, 6), bl: even(r.int(6, 11)), legLen: r.int(2, 5), legs: 4, hw: even(r.int(4, 6)), hh: r.int(4, 6), hd: r.int(3, 5) };
    case 'hexa':
      return { bw: even(r.int(4, 7)), bh: r.int(2, 4), bl: even(r.int(8, 12)), legLen: r.int(1, 3), legs: 6, hw: even(r.int(4, 6)), hh: r.int(3, 4), hd: r.int(3, 4) };
    case 'biped':
      return { bw: even(r.int(4, 6)), bh: r.int(5, 8), bl: even(r.int(4, 6)), legLen: r.int(3, 6), legs: 2, hw: even(r.int(4, 7)), hh: r.int(4, 6), hd: even(r.int(4, 6)) };
    case 'blob':
      return { bw: even(r.int(6, 8)), bh: r.int(4, 7), bl: even(r.int(6, 8)), legLen: 0, legs: 0, hw: 0, hh: 0, hd: 0 };
    case 'serpent':
      return { bw: 4, bh: r.int(3, 4), bl: even(r.int(4, 6)), legLen: 0, legs: 0, hw: even(r.int(4, 6)), hh: r.int(4, 5), hd: r.int(4, 5) };
    case 'strider':
      return { bw: 4, bh: r.int(3, 4), bl: even(r.int(4, 6)), legLen: r.int(6, 10), legs: r.pick([2, 4]), hw: 4, hh: r.int(3, 4), hd: r.int(3, 4) };
    case 'flyer':
      return { bw: 4, bh: 3, bl: even(r.int(4, 6)), legLen: 1, legs: 2, hw: 4, hh: r.int(3, 4), hd: r.int(3, 4) };
    case 'shell':
    default:
      return { bw: even(r.int(6, 8)), bh: r.int(3, 4), bl: even(r.int(6, 9)), legLen: critterish ? 1 : r.int(1, 2), legs: r.pick([4, 6]), hw: 4, hh: r.int(3, 4), hd: r.int(3, 4) };
  }
}

function buildBody(r: Rng, plan: BodyPlan, size: SizeClass, glitch: boolean, flyer: boolean): Built {
  const d = planDims(r, plan, size);
  const parts: Part[] = [];
  const critter = size === 'critter';
  const { bw, bh, bl, legLen } = d;
  const bodyY = legLen;

  // --- body ---
  const body: Box[] = [box(-bw / 2, 0, -bl / 2, bw, bh, bl, C.MAIN)];
  // rounded look: shave the top edges of chunky bodies
  if (bw >= 6 && bh >= 4) {
    body.length = 0;
    body.push(box(-bw / 2, 0, -bl / 2 + 1, bw, bh - 1, bl - 2, C.MAIN));
    body.push(box(-bw / 2 + 1, 0, -bl / 2, bw - 2, bh, bl, C.MAIN));
  }
  body.push(box(-bw / 2 + 1, 0, -bl / 2 + 1, bw - 2, 1, bl - 2, C.BELLY));
  const pattern = r.pick(['none', 'stripes', 'spots', 'saddle', 'none']);
  if (pattern === 'stripes') {
    for (let z = -bl / 2 + 1; z < bl / 2 - 1; z += 2) body.push(box(-bw / 2, 1, z, bw, bh - 1, 1, C.SECOND));
  } else if (pattern === 'spots') {
    const n = r.int(3, 7);
    for (let i = 0; i < n; i++) {
      const top = r.chance(0.5);
      if (top) body.push(box(r.int(-bw / 2, bw / 2 - 1), bh - 1, r.int(-bl / 2 + 1, bl / 2 - 2), 1, 1, 1, C.SECOND));
      else body.push(box(r.chance(0.5) ? -bw / 2 : bw / 2 - 1, r.int(1, bh - 1), r.int(-bl / 2 + 1, bl / 2 - 2), 1, 1, 1, C.SECOND));
    }
  } else if (pattern === 'saddle') {
    body.push(box(-bw / 2, bh - 1, -Math.floor(bl / 4), bw, 1, Math.max(2, Math.floor(bl / 2)), C.SECOND));
  }
  if (plan === 'shell') {
    const sh = r.int(3, 5);
    body.push(box(-bw / 2 - 1, bh - 1, -bl / 2 - 1, bw + 2, sh, bl + 2, C.SECOND));
    body.push(box(-bw / 2, bh - 1 + sh, -bl / 2, bw, 1, bl, C.SECOND));
    for (let z = -bl / 2; z < bl / 2; z += 3) body.push(box(-bw / 2 - 1, bh - 1, z, bw + 2, sh, 1, C.DARK));
  }
  if (plan !== 'shell' && r.chance(0.28)) {
    // back plates
    for (let z = -bl / 2 + 1; z < bl / 2 - 1; z += 2) body.push(box(-1, bh, z, 2, r.int(1, 3), 1, C.ACCENT));
  } else if (plan !== 'shell' && r.chance(0.25)) {
    // fuzzy crest along the spine
    body.push(box(-1, bh, -bl / 2 + 1, 2, 1, bl - 2, C.SECOND));
  }
  if (plan === 'biped' && r.chance(0.6)) {
    // stubby arms
    const ay = Math.floor(bh * 0.55);
    body.push(box(-bw / 2 - 1, ay, 0, 1, 2, 2, C.MAIN));
    body.push(box(bw / 2, ay, 0, 1, 2, 2, C.MAIN));
  }
  parts.push({ kind: 'body', pivot: [0, bodyY, 0], boxes: body });

  // --- legs ---
  if (d.legs > 0) {
    const zs: number[] = d.legs === 2 ? [plan === 'flyer' ? 0 : -1] : d.legs === 4 ? [bl / 2 - 2, -bl / 2 + 2] : [bl / 2 - 2, 0, -bl / 2 + 2];
    const lw = critter ? 2 : r.pick([2, 2, 3]);
    let j = 0;
    for (const lz of zs) {
      for (const side of [-1, 1] as const) {
        const lx = side * (bw / 2 - Math.ceil(lw / 2));
        let len = legLen;
        if (glitch && r.chance(0.25)) len = Math.max(1, len + r.int(-1, 2));
        const lb: Box[] = [box(-Math.floor(lw / 2), -len, -Math.floor(lw / 2), lw, len + 1, lw, C.MAIN)];
        if (len >= 3) lb.push(box(-Math.floor(lw / 2), -len + 1, -Math.floor(lw / 2), lw, 1, lw, C.SECOND)); // knee band
        lb.push(box(-Math.floor(lw / 2), -len, -Math.floor(lw / 2), lw, 1, lw + 1, C.DARK)); // foot
        parts.push({ kind: 'leg', pivot: [lx, bodyY, lz], boxes: lb, side, phase: (side > 0 ? 0 : Math.PI) + j * Math.PI });
      }
      j++;
    }
  }

  // --- head ---
  const eyeSize = critter || r.chance(0.35) ? 3 : 2;
  let eyes = r.chance(0.12) ? 1 : r.chance(0.08) ? r.pick([3, 4]) : 2;
  if (glitch && r.chance(0.4)) eyes = r.pick([1, 3, 4]);
  let headIndex = -1;
  if (plan === 'blob') {
    // eyes sit straight on the body's front; the "head" is just a face that bobs
    const hb: Box[] = [];
    face(r, hb, bw, 0, bh, 0, Math.min(3, Math.floor(bh / 2) + 1), eyes, glitch);
    headIndex = parts.length;
    parts.push({ kind: 'head', pivot: [0, bodyY, bl / 2], boxes: hb });
  } else {
    let { hw, hh, hd } = d;
    if (critter) {
      hw += 2;
      hh += 1;
    }
    hh = Math.max(hh, eyeSize + 2);
    hw = Math.max(hw, 4);
    const upright = plan === 'biped';
    const z0 = upright ? -hd / 2 : -1;
    const y0 = upright ? 0 : -1;
    const hb: Box[] = [box(-hw / 2, y0, z0, hw, hh, hd, C.MAIN)];
    const zFront = z0 + hd - 1;
    face(r, hb, hw, y0, hh, zFront + 1, eyeSize, eyes, glitch);
    // snout
    if (r.chance(0.35) && hh >= 4) {
      const sw = Math.min(hw, r.pick([2, 4]));
      hb.push(box(-sw / 2, y0, zFront + 1, sw, 2, 2, C.BELLY));
      hb.push(box(-sw / 2, y0 + 1, zFront + 2, 1, 1, 1, C.DARK));
      hb.push(box(sw / 2 - 1, y0 + 1, zFront + 2, 1, 1, 1, C.DARK));
    }
    const topY = y0 + hh;
    const roll = r.next();
    if (roll < 0.3) {
      // horns: up then out
      const hl = r.int(2, 4);
      for (const s of [-1, 1]) {
        const hx = s < 0 ? -hw / 2 : hw / 2 - 1;
        hb.push(box(hx, topY, z0 + 1, 1, hl, 1, C.HORN));
        hb.push(box(hx + s, topY + hl - 1, z0 + 1, 1, 1, 1, C.HORN));
      }
    } else if (roll < 0.55) {
      // antennae with glowing bulbs
      const al = r.int(2, 5);
      for (const s of [-1, 1]) {
        const ax = s < 0 ? -hw / 2 + 1 : hw / 2 - 2;
        hb.push(box(ax, topY, zFront - 1, 1, al, 1, C.DARK));
        hb.push(box(ax - (s < 0 ? 1 : 0), topY + al, zFront - 1, 2, 2, 2, C.ACCENT));
      }
    } else if (roll < 0.75) {
      // ears
      const floppy = r.chance(0.5);
      for (const s of [-1, 1]) {
        const ex = s < 0 ? -hw / 2 - (floppy ? 1 : 0) : hw / 2 - (floppy ? 1 : 2) + (floppy ? 1 : 0);
        if (floppy) hb.push(box(ex, topY - 3, z0 + 1, 1, 3, 2, C.SECOND));
        else hb.push(box(ex, topY, z0 + 1, 2, r.int(2, 3), 1, C.SECOND));
      }
    } else if (roll < 0.88) {
      // head crest
      hb.push(box(-1, topY, z0, 2, r.int(2, 3), hd - 1, C.ACCENT));
    }
    headIndex = parts.length;
    let pivot: [number, number, number] = upright ? [0, bodyY + bh, 0] : [0, bodyY + Math.max(1, Math.floor(bh * 0.6)), bl / 2];
    if (glitch && r.chance(0.3)) pivot = [0, bodyY + bh + r.int(1, 3), r.int(-2, 2)]; // head floats a bit off the body
    parts.push({ kind: 'head', pivot, boxes: hb });
  }

  // --- tail ---
  const tailY = bodyY + Math.max(1, Math.floor(bh * 0.6));
  if (plan === 'serpent') {
    // a chain of body segments trailing behind, each its own pivot
    const segs = r.int(4, 7);
    let parent = 0;
    for (let i = 0; i < segs; i++) {
      const t = Math.max(2, bw - Math.floor(i / 2) * 2 + (i === 0 ? 0 : 0));
      const sl = 3;
      const sb: Box[] = [box(-t / 2, -Math.floor(t / 2) - (i === 0 ? 0 : 0), -sl, t, t, sl, i % 2 === 0 ? C.MAIN : C.SECOND)];
      sb.push(box(-t / 2 + (t > 2 ? 1 : 0), -Math.floor(t / 2), -sl, Math.max(1, t - 2), 1, sl, C.BELLY));
      if (i === segs - 1) sb.push(box(-1, -1, -sl - 1, 2, 2, 1, C.ACCENT));
      const pivot: [number, number, number] = i === 0 ? [0, bodyY + Math.floor(bh / 2), -bl / 2] : [0, 0, -sl];
      parts.push({ kind: 'tail', pivot, parent: i === 0 ? undefined : parent, boxes: sb, phase: i * 0.8 });
      parent = parts.length - 1;
    }
  } else if (plan === 'flyer' || r.chance(plan === 'blob' ? 0.2 : 0.7)) {
    const style = plan === 'flyer' ? 'fan' : r.pick(['thin', 'thin', 'club', 'fan', 'curl', 'fluff']);
    const tl = r.int(3, 7);
    const tw = style === 'thin' || style === 'curl' ? 1 : 2;
    const tb: Box[] = [box(-tw / 2 - (tw === 1 ? 0 : 0), -1, -tl, tw === 1 ? 1 : 2, tw === 1 ? 1 : 2, tl, C.MAIN)];
    if (tw === 1) tb[0].x = 0;
    if (style === 'club') tb.push(box(-2, -2, -tl - 2, 4, 3, 3, C.ACCENT));
    if (style === 'fan') tb.push(box(-2, -1, -tl - 1, 4, 1, 2, C.ACCENT), box(-3, -1, -tl - 2, 6, 1, 1, C.SECOND));
    if (style === 'curl') tb.push(box(0, 0, -tl, 1, 3, 1, C.MAIN), box(0, 2, -tl + 1, 1, 1, 1, C.ACCENT));
    if (style === 'fluff') tb.push(box(-2, -2, -tl - 2, 4, 4, 3, C.BELLY));
    if (style === 'thin') tb.push(box(0, -1, -tl - 1, 1, 1, 1, C.ACCENT));
    parts.push({ kind: 'tail', pivot: [0, tailY, -bl / 2], boxes: tb });
    // segmented second tail piece for long tails, so wags look springy
    if (tl >= 6 && style === 'thin') {
      const idx = parts.length - 1;
      parts.push({ kind: 'tail', pivot: [0, 0, -tl], parent: idx, boxes: [box(0, -1, -3, 1, 1, 3, C.SECOND)], phase: 0.9 });
    }
  }

  // --- wings ---
  if (flyer) {
    const ww = r.int(5, 10);
    const wd = Math.max(3, Math.min(bl, r.int(3, 6)));
    for (const side of [-1, 1] as const) {
      const wb: Box[] = [];
      const x0 = side > 0 ? 0 : -ww;
      wb.push(box(x0, 0, -wd / 2, ww, 1, wd, C.SECOND));
      // feathered trailing edge
      for (let i = 0; i < ww; i += 2) wb.push(box(x0 + i, 0, -wd / 2 - 1, 1, 1, 1, C.ACCENT));
      wb.push(box(side > 0 ? ww - 1 : -ww, 0, -wd / 2, 1, 1, wd, C.ACCENT));
      parts.push({ kind: 'wing', pivot: [side * (bw / 2), bodyY + bh - 1, 0], boxes: wb, side });
    }
  }

  // glitch: duplicate a leg on the back, pointing up
  if (glitch && r.chance(0.5)) {
    parts.push({ kind: 'leg', pivot: [0, bodyY + bh, 0], boxes: [box(-1, 0, -1, 2, r.int(2, 4), 2, C.ACCENT)], side: 1, phase: 1.3 });
  }
  void headIndex;
  return { parts };
}

/** Absolute bounds (in voxels) of all boxes, walking parent pivots. */
export function partBounds(parts: Part[]): { min: [number, number, number]; max: [number, number, number] } {
  const abs: [number, number, number][] = [];
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  parts.forEach((p, i) => {
    const base = p.parent !== undefined ? abs[p.parent] : [0, 0, 0];
    const o: [number, number, number] = [base[0] + p.pivot[0], base[1] + p.pivot[1], base[2] + p.pivot[2]];
    abs[i] = o;
    for (const b of p.boxes) {
      min[0] = Math.min(min[0], o[0] + b.x);
      min[1] = Math.min(min[1], o[1] + b.y);
      min[2] = Math.min(min[2], o[2] + b.z);
      max[0] = Math.max(max[0], o[0] + b.x + b.w);
      max[1] = Math.max(max[1], o[1] + b.y + b.h);
      max[2] = Math.max(max[2], o[2] + b.z + b.d);
    }
  });
  return { min, max };
}

// ---------- species ----------
function pickTemperament(r: Rng, i: number, harsh: boolean): Temperament {
  if (i === 0) return 'grazer'; // every world gets something gentle to find first
  const t: Temperament[] = ['grazer', 'skittish', 'territorial', 'pack', 'flyer', 'burrower'];
  const w = harsh ? [1.5, 1, 1.5, 1, 0.6, 1.8] : [2, 2, 1.2, 0.9, 1.2, 0.8];
  return r.weighted(t, w);
}

function pickPlan(r: Rng, temp: Temperament, glitch: boolean): BodyPlan {
  if (temp === 'flyer') return 'flyer';
  if (glitch && r.chance(0.3)) return r.pick(['blob', 'serpent', 'strider', 'hexa'] as const);
  if (temp === 'burrower') return r.weighted(['blob', 'serpent', 'hexa', 'shell'] as const, [2, 2, 1.5, 1]);
  const plans: BodyPlan[] = ['quad', 'hexa', 'biped', 'blob', 'serpent', 'strider', 'shell'];
  const w = temp === 'pack' ? [4, 2, 2, 0.5, 1, 1, 0.3] : temp === 'territorial' ? [3, 2, 2, 0.5, 1, 1, 2] : [3, 1.2, 1.5, 1.5, 0.6, 1.2, 1.2];
  return r.weighted(plans, w);
}

function makeColors(r: Rng, planet: PlanetParams, glitch: boolean): RGB[] {
  const p = planet.palette;
  const sources: RGB[] = [...p.tops, ...p.canopies, ...p.trunks, p.soil, p.sand, p.stone];
  let main = shift(r.pick(sources), r.range(-0.06, 0.06), r.range(-0.05, 0.2), r.range(-0.05, 0.12));
  let second = r.chance(0.5) ? shift(main, r.range(0.05, 0.2) * (r.chance(0.5) ? 1 : -1), 0.05, r.range(-0.2, -0.08)) : shift(r.pick(sources), r.range(-0.1, 0.1), 0.1, r.range(-0.05, 0.1));
  let accent = r.chance(0.5) ? r.pick([p.lumite, p.quantium, p.rift, p.ore]) : hsl(r.next(), r.range(0.7, 1), r.range(0.55, 0.7));
  if (glitch) {
    main = hsl(r.pick([0.83, 0.5, 0.33, 0.95]), 1, 0.55);
    second = hsl(r.next(), 1, 0.35);
    accent = hsl(r.next(), 1, 0.7);
  }
  const belly = shift(main, 0, -0.1, 0.18);
  const dark = shift(main, 0, -0.1, -0.22);
  const eye: RGB = glitch ? hsl(r.next(), 0.6, 0.9) : r.chance(0.8) ? [244, 240, 226] : shift(accent, 0, 0, 0.2);
  const pupil: RGB = r.chance(0.85) ? [22, 18, 30] : shift(accent, 0, 0.2, -0.35);
  const horn: RGB = r.chance(0.6) ? shift([226, 212, 178], r.range(-0.05, 0.05), 0, r.range(-0.1, 0.05)) : shift(second, 0, 0, -0.15);
  return [main, second, belly, accent, eye, pupil, dark, horn];
}

function sentence(r: Rng, s: Species, planet: PlanetParams): string {
  const out: string[] = [];
  if (s.glitch) out.push('Unstable.');
  out.push(r.pick(MOOD[s.temperament]));
  const biome = s.biome >= 0 ? planet.biomes[s.biome] : r.pick(planet.biomes);
  switch (s.diet) {
    case 'herbivore':
      out.push(`Grazes on ${r.pick(FLORA_FOOD[biome?.flora ?? 'none'] ?? FLORA_FOOD.none)}.`);
      break;
    case 'carnivore':
      out.push(r.pick(['Hunts smaller fauna.', 'Eats meat. Possibly yours.', 'Stalks anything that moves.']));
      break;
    case 'omnivore':
      out.push(r.pick(['Eats almost anything.', 'Scavenges carcasses and roots.', 'Not a picky eater.']));
      break;
    case 'lithovore':
      out.push(r.pick(['Chews on ferrox ore.', 'Grinds stone with its teeth.', 'Licks lumite seams.']));
      break;
    case 'photovore':
      out.push(r.pick(['Feeds on starlight.', 'Basks to eat.', 'Drinks sunlight through its skin.']));
      break;
  }
  if (s.glitch) out.push(r.pick(GLITCH_QUIRKS));
  else if (s.activity === 'nocturnal' && r.chance(0.5)) out.push(r.pick(NIGHT_QUIRKS));
  else out.push(r.pick(QUIRKS));
  return out.join(' ');
}

export function makeSpecies(planet: PlanetParams, index: number, temperament: Temperament): Species {
  const seed = Seeds.creature(planet.seed, index);
  const r = new Rng(seed);
  const glitch = planet.special === 'glitch';
  const size = r.weighted(SIZES, SIZE_WEIGHTS[temperament]);
  const plan = pickPlan(r, temperament, glitch);
  const flyer = temperament === 'flyer';
  const burrower = temperament === 'burrower';
  const { parts } = buildBody(r, plan, size, glitch, flyer);
  const colors = makeColors(r, planet, glitch);
  let voxelScale = SIZE_SCALE[size] * r.range(0.9, 1.1);
  if (glitch && r.chance(0.3)) voxelScale *= r.pick([0.6, 1.8]);
  const bounds = partBounds(parts);
  // keep giants big but not taller than a small hill
  voxelScale = Math.min(voxelScale, 8 / Math.max(1, bounds.max[1] - Math.min(0, bounds.min[1])));
  voxelScale = Math.round(voxelScale * 1000) / 1000;
  const aggressive = temperament === 'territorial' || temperament === 'pack' || (burrower && r.chance(0.3));
  const diet: Diet =
    temperament === 'grazer' || temperament === 'skittish'
      ? r.chance(0.85)
        ? 'herbivore'
        : 'photovore'
      : temperament === 'pack' || temperament === 'territorial'
        ? r.chance(0.7)
          ? 'carnivore'
          : 'omnivore'
        : temperament === 'burrower'
          ? r.chance(0.6)
            ? 'lithovore'
            : 'omnivore'
          : r.pick(['herbivore', 'carnivore', 'photovore', 'omnivore'] as const);
  const activity: Activity = r.weighted(['diurnal', 'nocturnal', 'always'] as const, [5, 3, 2]);
  const biome = flyer || r.chance(0.2) ? -1 : r.int(0, planet.biomes.length - 1);
  let [hMin, hMax] = HERD[temperament];
  if (size === 'giant' || size === 'large') hMax = Math.min(hMax, 3);
  hMin = Math.min(hMin, hMax);
  let speed = SIZE_SPEED[size] * r.range(0.8, 1.2);
  if (temperament === 'skittish') speed *= 1.5;
  if (temperament === 'pack') speed *= 1.3;
  if (flyer) speed = r.range(6, 9);
  if (burrower) speed *= 0.8;
  const glow: number[] = [];
  if (activity === 'nocturnal') glow.push(C.EYE);
  if (r.chance(activity === 'nocturnal' ? 0.6 : 0.2) || glitch) glow.push(C.ACCENT);
  let value = SIZE_VALUE[size] * r.range(0.8, 1.25);
  if (aggressive) value *= 1.4;
  if (flyer) value *= 1.2;
  if (burrower) value *= 1.3;
  if (glitch) value *= 3;
  value = Math.round(value / 5) * 5;
  const traits: string[] = [plan, size, temperament, activity];
  if (glitch) traits.push('glitched');
  const s: Species = {
    id: `sp${index}-${(seed >>> 0).toString(36)}`,
    index,
    seed,
    name: Names.creature(planet.seed, seed),
    plan,
    parts,
    colors,
    glow,
    size,
    voxelScale,
    height: round2((bounds.max[1] - Math.min(0, bounds.min[1])) * voxelScale),
    length: round2((bounds.max[2] - bounds.min[2]) * voxelScale),
    width: round2((bounds.max[0] - bounds.min[0]) * voxelScale),
    temperament,
    diet,
    biome,
    activity,
    herd: [hMin, hMax],
    speed: round2(speed),
    damage: aggressive ? SIZE_DAMAGE[size] : 0,
    aggressive,
    flyer,
    burrower,
    glitch,
    description: '',
    value,
    traits,
  };
  s.description = sentence(new Rng(hash32('fauna-desc', seed)), s, planet);
  return s;
}

function round2(v: number) {
  return Math.round(v * 100) / 100;
}

const HARSH = new Set(['Extreme heat', 'Cold', 'Vacuum edge', 'Quantum flux']);

/** 3-7 species per planet, fewer on harsh or barren worlds. Deterministic from planet.seed. */
export function speciesForPlanet(planet: PlanetParams): Species[] {
  const r = new Rng(hash32('fauna-count', planet.seed));
  const harsh = HARSH.has(planet.hazard);
  let n = r.range(3, 8) * Math.min(1.15, Math.max(0.3, planet.faunaDensity));
  if (harsh) n -= 1;
  const count = Math.max(3, Math.min(7, Math.floor(n)));
  const out: Species[] = [];
  for (let i = 0; i < count; i++) out.push(makeSpecies(planet, i, pickTemperament(r, i, harsh)));
  return out;
}
