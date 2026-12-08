import type { MarketSite } from '../economy/market';
import type * as THREE from 'three';
import type { PixelRenderer } from './renderer';
import type { Input } from './input';
import type { Hud } from '../ui/hud';
import type { GameState } from './state';
import type { EditStore } from '../save/edits';
import type { StarSystem } from './universe';

// Mode contract. Each top-level game screen is a Mode; main.ts owns the loop and switches between them.

export type ModeName = 'surface' | 'space' | 'galaxy' | 'shipyard';

/** Arguments for entering each mode. */
export type ModeArgs =
  | { mode: 'surface'; kind: 'body'; body: number; arrival: 'entry' | 'load'; /** 0..1 coords on the planet sphere where the ship came in */ u?: number; v?: number }
  | { mode: 'surface'; kind: 'station'; station: number; arrival: 'dock' | 'load' }
  | { mode: 'surface'; kind: 'ship'; arrival: 'helm' } // walking around inside your corvette
  | { mode: 'surface'; kind: 'derelict'; seed: number; name: string; arrival: 'board' } // a dead freighter
  | { mode: 'space'; from: 'body'; body: number } // leaving a planet's atmosphere
  | { mode: 'space'; from: 'station'; station: number } // undocking
  | { mode: 'space'; from: 'warp'; fromSystem: number } // arriving from a warp jump
  | { mode: 'space'; from: 'load' }
  | { mode: 'galaxy' }
  | { mode: 'shipyard'; station: number };

export interface Mode {
  readonly name: ModeName;
  /** Scene + camera to draw this frame. */
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  enter(args: ModeArgs): void | Promise<void>;
  exit(): void;
  update(dt: number): void;
  /** Called on ESC when no panel is open. Return true if handled. */
  onEscape?(): boolean;
}

export interface GameCtx {
  renderer: PixelRenderer;
  input: Input;
  hud: Hud;
  state: GameState;
  edits: EditStore;
  /** Current star system detail (regenerated after each warp). */
  system(): StarSystem;
  switchMode(args: ModeArgs): void;
  /** Persist now (IndexedDB). Cheap; call after important events. */
  save(): void;
  /** Change current system (after a warp). */
  setSystem(id: number): void;
  /** Open station UIs (implemented by the station/economy module, wired in main). */
  /** a station index, or a market site such as a planet outpost */
  openTrade(station: number | MarketSite): void;
  /** Effects bus for post-processing (entry flash, glitch...). */
  fx: { flash: number; glitch: number; tint: [number, number, number]; tintAmt: number; shake: number };
}
