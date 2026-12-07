import type { ShipBlueprint, ShipPartId } from './types';
import { PARTS, migrateBlueprint } from './blueprint';

// Design library: named blueprints kept in localStorage, plus copy-paste design codes.
// A design code is "QRN1:" + base64 of compact JSON: {n: name, b: [[x,y,z,part,dir?,color?,shape?,rot?], ...]}.

export const LIBRARY_KEY = 'qrnova.shipDesigns.v1';
export const CODE_PREFIX = 'QRN1:';
export const REFUND_RATE = 0.7;
const MAX_DESIGNS = 60;

export interface SavedDesign {
  name: string;
  savedAt: number;
  bp: ShipBlueprint;
}

/** The bit of Storage we need (so tests can pass a fake). */
export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

function store(kv?: KV): KV | null {
  if (kv) return kv;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function loadLibrary(kv?: KV): SavedDesign[] {
  try {
    const raw = store(kv)?.getItem(LIBRARY_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter((d) => d && typeof d === 'object' && d.bp)
      .map((d) => ({ name: String(d.name ?? d.bp.name ?? 'Unnamed').slice(0, 24), savedAt: Number(d.savedAt) || 0, bp: migrateBlueprint(d.bp) }));
  } catch {
    return [];
  }
}

export function saveLibrary(list: SavedDesign[], kv?: KV): boolean {
  try {
    const s = store(kv);
    if (!s) return false;
    s.setItem(LIBRARY_KEY, JSON.stringify(list.slice(0, MAX_DESIGNS)));
    return true;
  } catch {
    return false;
  }
}

/** Save (or overwrite by name) a design. Returns the new list. */
export function putDesign(list: SavedDesign[], name: string, bp: ShipBlueprint, now = Date.now()): SavedDesign[] {
  const nm = name.trim().slice(0, 24) || 'Unnamed';
  const entry: SavedDesign = { name: nm, savedAt: now, bp: migrateBlueprint({ ...bp, name: nm }) };
  return [entry, ...list.filter((d) => d.name !== nm)];
}

export function renameDesign(list: SavedDesign[], from: string, to: string): SavedDesign[] {
  const nm = to.trim().slice(0, 24);
  if (!nm) return list;
  return list
    .filter((d) => d.name === from || d.name !== nm)
    .map((d) => (d.name === from ? { ...d, name: nm, bp: { ...d.bp, name: nm } } : d));
}

export function deleteDesign(list: SavedDesign[], name: string): SavedDesign[] {
  return list.filter((d) => d.name !== name);
}

// ---------- codes ----------

function b64encode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
function b64decode(s: string): string {
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeDesign(bp: ShipBlueprint): string {
  const b = bp.blocks.map((k) => {
    const row: (number | string | null)[] = [k.x, k.y, k.z, k.part, k.dir ?? null, k.color ?? null, k.shape ?? null, k.rot ?? null];
    while (row.length > 4 && row[row.length - 1] === null) row.pop();
    return row;
  });
  return CODE_PREFIX + b64encode(JSON.stringify({ n: bp.name, b }));
}

/** Parse a design code (or raw blueprint JSON). Returns null when it is not a design. */
export function decodeDesign(code: string): ShipBlueprint | null {
  try {
    let text = code.trim().replace(/\s+/g, '');
    if (!text) return null;
    if (text.startsWith(CODE_PREFIX)) text = b64decode(text.slice(CODE_PREFIX.length));
    else if (!text.startsWith('{')) text = b64decode(text);
    const raw = JSON.parse(text);
    const bp = migrateBlueprint(raw);
    return bp.blocks.length ? bp : null;
  } catch {
    return null;
  }
}

// ---------- swapping designs ----------

function counts(bp: ShipBlueprint): Map<ShipPartId, number> {
  const m = new Map<ShipPartId, number>();
  for (const b of bp.blocks) if (PARTS[b.part]) m.set(b.part, (m.get(b.part) ?? 0) + 1);
  return m;
}

/**
 * What it costs to rebuild `from` into `to`: parts you keep are reused, parts you add are bought at full price,
 * parts you drop are refunded at 70%. Positive = you pay, negative = you get credits back.
 */
export function swapCost(from: ShipBlueprint, to: ShipBlueprint): { buy: number; refund: number; net: number } {
  const a = counts(from), b = counts(to);
  let buy = 0, removed = 0;
  for (const id of new Set([...a.keys(), ...b.keys()])) {
    const d = (b.get(id) ?? 0) - (a.get(id) ?? 0);
    if (d > 0) buy += d * PARTS[id].cost;
    else removed += -d * PARTS[id].cost;
  }
  const refund = Math.floor(removed * REFUND_RATE);
  return { buy, refund, net: buy - refund };
}
