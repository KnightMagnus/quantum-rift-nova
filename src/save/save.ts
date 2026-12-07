import type { GameState } from '../core/state';
import { EditStore, type EditsJSON } from './edits';

// IndexedDB persistence. One record for the game state, one for edits (diffs only).

const DB = 'quantum-rift-nova';
const STORE = 'saves';

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function put(key: string, value: unknown) {
  const db = await open();
  await new Promise<void>((res, rej) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  db.close();
}

async function get<T>(key: string): Promise<T | undefined> {
  const db = await open();
  const v = await new Promise<T | undefined>((res, rej) => {
    const tx = db.transaction(STORE, 'readonly');
    const r = tx.objectStore(STORE).get(key);
    r.onsuccess = () => res(r.result as T | undefined);
    r.onerror = () => rej(r.error);
  });
  db.close();
  return v;
}

export async function saveGame(slot: string, state: GameState, edits: EditStore) {
  await put(slot + ':state', JSON.parse(JSON.stringify(state)));
  if (edits.dirty) {
    await put(slot + ':edits', edits.toJSON());
    edits.dirty = false;
  }
}

export async function loadGame(slot: string): Promise<{ state: GameState; edits: EditStore } | null> {
  try {
    const state = await get<GameState>(slot + ':state');
    if (!state || state.version !== 1) return null;
    const edits = EditStore.fromJSON(await get<EditsJSON>(slot + ':edits'));
    return { state, edits };
  } catch {
    return null;
  }
}

export async function deleteGame(slot: string) {
  await put(slot + ':state', null);
  await put(slot + ':edits', null);
}
