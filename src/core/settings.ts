// Player settings, kept in localStorage (not in the save: they belong to the machine, not the galaxy).

export interface Settings {
  /** mouse look multiplier */
  sens: number;
  invertY: boolean;
  /** on-foot field of view, degrees */
  fov: number;
  /** effects volume 0..1 */
  volume: number;
  /** radio volume 0..1 */
  music: number;
  /** show the first-steps guide on the HUD */
  guide: boolean;
}

const KEY = 'qrnova.settings';
export const DEFAULTS: Settings = { sens: 1, invertY: false, fov: 60, volume: 0.7, music: 0.35, guide: true };

function load(): Settings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    return { ...DEFAULTS, ...(raw ? (JSON.parse(raw) as Partial<Settings>) : {}) };
  } catch {
    return { ...DEFAULTS };
  }
}

export const settings: Settings = load();
const listeners: (() => void)[] = [];

export function saveSettings() {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* private mode: settings last for the session */
  }
  for (const f of listeners) f();
}

export function onSettings(f: () => void) {
  listeners.push(f);
  f();
}
