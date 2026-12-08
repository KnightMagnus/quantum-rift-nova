import * as THREE from 'three';
import { PixelRenderer } from './core/renderer';
import { quality } from './core/quality';
import { Input } from './core/input';
import { Hud } from './ui/hud';
import { audio } from './core/audio';
import type { GameCtx, Mode, ModeArgs, ModeName } from './core/game';
import type { GameState } from './core/state';
import { systemDetail, galaxy, type StarSystem } from './core/universe';
import { EditStore } from './save/edits';
import { saveGame, loadGame } from './save/save';
import { SurfaceMode } from './surface/surfaceMode';
import { B } from './core/blocks';
import { hash32 } from './core/rng';
import { makeMode, openTrade, defaultShip, shipStats } from './integration';

const SLOT = 'slot1';
const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new PixelRenderer(canvas);
const input = new Input(canvas);
const hud = new Hud();
hud.root.style.display = 'none';

let state: GameState;
let edits = new EditStore();
let sysCache: StarSystem | null = null;
const modes = new Map<ModeName, Mode | null>();
let current: Mode | null = null;
let saveTimer = 0;
let saving = false;

const ctx: GameCtx = {
  renderer,
  input,
  hud,
  get state() {
    return state;
  },
  get edits() {
    return edits;
  },
  system() {
    if (!sysCache || sysCache.id !== state.systemId) sysCache = systemDetail(state.galaxySeed, state.systemId);
    return sysCache;
  },
  setSystem(id: number) {
    state.systemId = id;
    sysCache = null;
    if (!state.visitedSystems.includes(id)) state.visitedSystems.push(id);
  },
  switchMode,
  save() {
    if (saving || !state) return;
    saving = true;
    saveGame(SLOT, state, edits)
      .catch((e) => console.warn('save failed', e))
      .finally(() => (saving = false));
  },
  openTrade(station: number) {
    openTrade(ctx, station);
  },
  fx: { flash: 0, glitch: 0, tint: [1, 1, 1], tintAmt: 0, shake: 0 },
};

function getMode(name: ModeName): Mode | null {
  if (!modes.has(name)) modes.set(name, name === 'surface' ? new SurfaceMode(ctx) : makeMode(name, ctx));
  return modes.get(name) ?? null;
}

function switchMode(args: ModeArgs) {
  const next = getMode(args.mode);
  if (!next) {
    hud.toast(`${args.mode.toUpperCase()} MODE NOT AVAILABLE YET`, 'warn');
    // keep playing: bounce back to the planet if we were trying to leave it
    if (args.mode === 'space' && current?.name === 'surface') {
      const body = args.from === 'body' ? args.body : 0;
      current.exit();
      current.enter({ mode: 'surface', kind: 'body', body, arrival: 'entry', u: Math.random(), v: Math.random() });
    }
    return;
  }
  hud.closePanel();
  current?.exit();
  hud.prompt(null);
  hud.center('');
  current = next;
  input.consume();
  ctx.fx.flash = Math.max(ctx.fx.flash, args.mode === 'surface' ? ctx.fx.flash : 0);
  void next.enter(args);
  ctx.save();
}

// ---------- new game ----------
function newGame(seed: number): GameState {
  const ship = defaultShip();
  const stats = shipStats(ship);
  const st: GameState = {
    version: 1,
    galaxySeed: seed,
    systemId: 0,
    time: 0,
    credits: 500,
    inventory: { [B.HULL]: 24, [B.LAMP]: 8, [B.GLASS]: 12, [B.LUMITE]: 3, [B.CONCRETE]: 24, [B.LAMP_AMBER]: 4, [B.DOOR]: 1, [B.BASE_COMPUTER]: 1 },
    ship,
    shipFuel: stats.fuelCap,
    shipHull: 1,
    warpCells: 2,
    suit: { energy: 1, shield: 1, jet: 1, upgrades: 0 },
    reputation: [0, 0, 0, -20],
    discoveries: {},
    visitedSystems: [0],
    market: {},
    location: { mode: 'surface', body: 0, pos: [0, 0, 0], shipPos: null, inShip: false },
    stats: { mined: 0, placed: 0, jumps: 0, scans: 0, kills: 0 },
  };
  // start in a system that has a friendly world
  const gal = galaxy(seed);
  let sysId = 0,
    body = 0;
  outer: for (let i = 0; i < 40; i++) {
    const id = (hash32('start', seed, i) >>> 0) % gal.length;
    if (gal[id].anomaly !== 'none' || gal[id].faction === 3 || gal[id].danger > 0.25) continue;
    const sys = systemDetail(seed, id);
    for (const b of sys.bodies) {
      if (['Verdant', 'Coral', 'Crystal', 'Fungal'].includes(b.params.archetype) && b.kind === 'planet') {
        sysId = id;
        body = b.index;
        break outer;
      }
    }
  }
  st.systemId = sysId;
  st.visitedSystems = [sysId];
  st.location = { mode: 'surface', body, pos: [0, 0, 0], shipPos: null, inShip: false };
  return st;
}

function startFromState() {
  hud.root.style.display = '';
  const loc = state.location;
  if (loc.mode === 'surface') switchMode({ mode: 'surface', kind: 'body', body: loc.body, arrival: 'load' });
  else if (loc.mode === 'station') switchMode({ mode: 'surface', kind: 'station', station: loc.station, arrival: 'load' });
  else {
    switchMode({ mode: 'space', from: 'load' });
    if (!current) switchMode({ mode: 'surface', kind: 'body', body: 0, arrival: 'load' });
  }
  showControlsHint();
  audio.startRadio(0);
}

function showControlsHint() {
  hud.toast('CLICK TO CAPTURE MOUSE  ·  [H] CONTROLS', 'info', 6000);
}

// ---------- title ----------
async function title() {
  const el = document.getElementById('title')!;
  const saved = await loadGame(SLOT);
  el.innerHTML = `
    <h1>QUANTUM RIFT<br/>NOVA</h1>
    <p>A blocky galaxy, one seed deep. Land anywhere. Mine anything. Build the ship you fly.</p>
    <div>
      ${saved ? '<button id="t-continue">CONTINUE</button>' : ''}
      <button id="t-new">NEW GALAXY</button>
    </div>
    <p style="font-size:13px">SEED <input id="t-seed" style="font:inherit;width:120px;background:#140a02;color:#ffb340;border:2px solid #a8661a;padding:4px" placeholder="random"/></p>
    <p style="font-size:12px;opacity:.6">WASD move · mouse look · LMB mine · RMB place · E interact · F scan · H help</p>`;
  const go = (s: GameState, e: EditStore) => {
    audio.unlock();
    state = s;
    edits = e;
    el.style.display = 'none';
    startFromState();
    input.lock();
  };
  document.getElementById('t-continue')?.addEventListener('click', () => go(saved!.state, saved!.edits));
  document.getElementById('t-new')!.addEventListener('click', () => {
    const v = (document.getElementById('t-seed') as HTMLInputElement).value.trim();
    const seed = v ? (/^\d+$/.test(v) ? Number(v) >>> 0 : hash32(v)) : (Math.random() * 2 ** 31) >>> 0;
    go(newGame(seed), new EditStore());
  });
}

// ---------- help ----------
function help() {
  if (hud.panelOpen) return hud.closePanel();
  input.unlock();
  hud.openPanel(
    'CONTROLS',
    `<table>
      <tr><th>ON FOOT</th><th></th></tr>
      <tr><td>WASD / Shift</td><td>move / sprint</td></tr>
      <tr><td>Space</td><td>jump, hold in air for jetpack</td></tr>
      <tr><td>LMB hold / RMB</td><td>mine / place block (hold RMB to keep placing)</td></tr>
      <tr><td>1-9 / wheel</td><td>select block</td></tr>
      <tr><td>Tab or C</td><td>build catalogue + crafting</td></tr>
      <tr><td>Middle click</td><td>pick the block you look at</td></tr>
      <tr><td>E / RMB on door</td><td>open / close doors, airlocks, hatches (Shift+RMB places)</td></tr>
      <tr><td>B</td><td>bases (place a Base Computer to claim one)</td></tr>
      <tr><td>W / Space on ladder</td><td>climb (S to go down)</td></tr>
      <tr><td>F</td><td>scan creature, plant or mineral</td></tr>
      <tr><td>Q</td><td>scanner pulse: mark nearby ore deposits</td></tr>
      <tr><td>R</td><td>recharge suit with Lumite ore</td></tr>
      <tr><td>E</td><td>board ship, use terminal or kiosk, inspect a ship for sale</td></tr>
      <tr><td>V</td><td>first / third person camera</td></tr>
      <tr><td>F4</td><td>graphics quality high / low</td></tr>
      <tr><th>SHIP</th><th></th></tr>
      <tr><td>Mouse / W S</td><td>steer / throttle</td></tr>
      <tr><td>Space / Ctrl, A D</td><td>climb / descend, strafe</td></tr>
      <tr><td>Shift</td><td>boost (thrusters)</td></tr>
      <tr><td>E</td><td>land (near ground) / request docking (space)</td></tr>
      <tr><th>SPACE</th><th></th></tr>
      <tr><td>A D</td><td>roll</td></tr>
      <tr><td>Hold Tab or J</td><td>pulse drive (in-system cruise)</td></tr>
      <tr><td>LMB</td><td>fire lasers (if fitted)</td></tr>
      <tr><td>T / G / X</td><td>cycle target / galaxy map + warp / jettison cargo</td></tr>
      <tr><td>Climb above 150</td><td>leave a planet's atmosphere</td></tr>
      <tr><th>GENERAL</th><th></th></tr>
      <tr><td>M / N</td><td>mute / next radio station</td></tr>
      <tr><td>ESC</td><td>release mouse / close panel</td></tr>
    </table>`,
  );
}

// ---------- loop ----------
canvas.addEventListener('click', () => {
  audio.unlock();
  if (!hud.panelOpen && current) input.lock();
});
addEventListener('keydown', (e) => {
  if (!state) return;
  if (e.code === 'Escape') {
    if (hud.panelOpen) hud.closePanel();
    else current?.onEscape?.();
  }
});

let last = performance.now();
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0.0001, (now - last) / 1000));
  last = now;
  if (!state || !current) {
    input.endFrame();
    return;
  }
  if (input.pressed('KeyH')) help();
  if (input.pressed('KeyM')) hud.toast(audio.toggleMute() ? 'MUTED' : 'SOUND ON');
  if (input.pressed('KeyN')) hud.toast(audio.radioNext());
  if (input.pressed('F4')) {
    hud.toast(quality.toggle() ? 'GRAPHICS: HIGH (finer pixels, glow, clouds)' : 'GRAPHICS: LOW (chunkier pixels, faster)');
    renderer.resize();
  }
  state.time += dt;
  const before = current;
  try {
    current.update(dt);
  } catch (err) {
    // keep the loop alive: one bad frame must not freeze input or rendering
    console.error('[qrn] update failed', err);
  }
  if (current !== before) hud.prompt(null);

  // fx bus -> post shader
  const u = renderer.uniforms;
  const fx = ctx.fx;
  u.uFlash.value = Math.min(1, fx.flash);
  u.uGlitch.value = fx.glitch;
  u.uTint.value.setRGB(fx.tint[0], fx.tint[1], fx.tint[2]);
  u.uTintAmt.value = fx.tintAmt;
  u.uTime.value = now / 1000;

  const cam = current.camera;
  const shake = fx.shake;
  const off = new THREE.Vector3();
  if (shake > 0) {
    off.set((Math.random() - 0.5) * shake * 0.6, (Math.random() - 0.5) * shake * 0.6, 0);
    cam.position.add(off);
  }
  renderer.render(current.scene, cam);
  if (shake > 0) cam.position.sub(off);

  saveTimer += dt;
  if (saveTimer > 15) {
    saveTimer = 0;
    ctx.save();
  }
  input.endFrame();
}
requestAnimationFrame(frame);
addEventListener('beforeunload', () => state && ctx.save());
void title();

// debug handle for tests / console tinkering
(window as unknown as { qrn: unknown }).qrn = { ctx, get mode() { return current; }, switchMode, galaxy, systemDetail };
