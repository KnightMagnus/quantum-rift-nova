import { expeditionDone, EXPEDITIONS } from './economy/expeditions';
import * as THREE from 'three';
import { PixelRenderer } from './core/renderer';
import { quality } from './core/quality';
import { Input } from './core/input';
import { Hud } from './ui/hud';
import { audio } from './core/audio';
import type { GameCtx, Mode, ModeArgs, ModeName } from './core/game';
import type { GameState } from './core/state';
import { systemDetail, galaxy, FACTIONS, withCarrier, type StarSystem } from './core/universe';
import { EditStore } from './save/edits';
import { saveGame, loadGame } from './save/save';
import { SurfaceMode } from './surface/surfaceMode';
import { B } from './core/blocks';
import { hash32 } from './core/rng';
import { makeMode, openTrade, defaultShip, shipStats } from './integration';
import { settings, saveSettings, onSettings } from './core/settings';
import { GUIDE, GUIDE_REWARD, nextStep, collectGuide, MILESTONES, TIER_NAMES, tierOf, tierReward, collectMilestones } from './core/guide';
import { missionProgress } from './economy/missions';
import { corvetteActive } from './ship/corvette';

const SLOTS = ['slot1', 'slot2', 'slot3'];
let SLOT = localStorage.getItem('qrnova.slot') ?? 'slot1';
if (!SLOTS.includes(SLOT)) SLOT = 'slot1';
const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new PixelRenderer(canvas);
const input = new Input(canvas);
const hud = new Hud();
hud.root.style.display = 'none';

let state: GameState;
let edits = new EditStore();
let sysCache: StarSystem | null = null;
let sysCarrier: unknown = null;
const modes = new Map<ModeName, Mode | null>();
let current: Mode | null = null;
let saveTimer = 0;
let guideTimer = 0;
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
    const c = state.carrier && state.carrier.system === state.systemId ? state.carrier : null;
    if (!sysCache || sysCache.id !== state.systemId || sysCarrier !== c) {
      sysCache = withCarrier(systemDetail(state.galaxySeed, state.systemId), c);
      sysCarrier = c;
    }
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
  openTrade(station) {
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
  const saves = await Promise.all(SLOTS.map((k) => loadGame(k).catch(() => null)));
  const summary = (i: number) => {
    const sv = saves[i]?.state;
    if (!sv) return 'EMPTY';
    const sys = systemDetail(sv.galaxySeed, sv.systemId);
    const hrs = Math.floor(sv.time / 3600),
      mins = Math.floor((sv.time % 3600) / 60);
    return `${sys.name.toUpperCase()} · ${Math.floor(sv.credits).toLocaleString()} CR · ${hrs ? hrs + 'H ' : ''}${mins}M`;
  };
  const render = () => {
    const i = SLOTS.indexOf(SLOT);
    const saved = saves[i];
    el.innerHTML = `
    <h1>QUANTUM RIFT<br/>NOVA</h1>
    <p>A blocky galaxy, one seed deep. Land anywhere. Mine anything. Build the ship you fly.</p>
    <div style="display:flex;flex-direction:column;gap:2px;margin-bottom:8px">
      ${SLOTS.map((k, j) => `<button class="t-slot" data-s="${k}" style="font-size:13px;padding:6px 14px;${k === SLOT ? '' : 'background:#5a4320;color:#ffb340;box-shadow:none'}">SLOT ${j + 1} · ${summary(j)}</button>`).join('')}
    </div>
    <div>
      ${saved ? '<button id="t-continue">CONTINUE</button>' : ''}
      <button id="t-new">${saved ? 'NEW GALAXY (REPLACES THIS SLOT)' : 'NEW GALAXY'}</button>
    </div>
    <p style="font-size:13px">SEED <input id="t-seed" style="font:inherit;width:120px;background:#140a02;color:#ffb340;border:2px solid #a8661a;padding:4px" placeholder="random"/></p>
    <p style="font-size:12px;opacity:.6">WASD move · mouse look · LMB mine · RMB place · E interact · F scan · P menu · H help</p>`;
    el.querySelectorAll<HTMLButtonElement>('.t-slot').forEach((b) => {
      b.onclick = () => {
        SLOT = b.dataset.s!;
        localStorage.setItem('qrnova.slot', SLOT);
        render();
      };
    });
    document.getElementById('t-continue')?.addEventListener('click', () => go(saved!.state, saved!.edits));
    document.getElementById('t-new')!.addEventListener('click', () => {
      const v = (document.getElementById('t-seed') as HTMLInputElement).value.trim();
      const seed = v ? (/^\d+$/.test(v) ? Number(v) >>> 0 : hash32(v)) : (Math.random() * 2 ** 31) >>> 0;
      go(newGame(seed), new EditStore());
    });
  };
  const go = (s: GameState, e: EditStore) => {
    audio.unlock();
    // saves from before corvettes were marked as kept hulls
    if (s.corvette && corvetteActive(s.ship, s.corvette)) s.ship.kept = true;
    state = s;
    edits = e;
    el.style.display = 'none';
    startFromState();
    input.lock();
  };
  render();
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
      <tr><td>R</td><td>recharge suit with Lumite ore or a Shield Cell</td></tr>
      <tr><td>E</td><td>board ship, use terminal or kiosk, inspect a ship for sale</td></tr>
      <tr><td>K</td><td>drop a waypoint on a planet (shown on the compass); K near it clears it</td></tr>
      <tr><td>G</td><td>feed the creature you look at (Caps, or Ferrox for rock-eaters): it follows you; E rides a big one</td></tr>
      <tr><td>X</td><td>cast a fishing line into water, acid or lava; X again when the bobber dips</td></tr><tr><td>O</td><td>overseer's office, when looking at a planet outpost's trade terminal</td></tr><tr><td>Z (hold)</td><td>binoculars with a rangefinder (on foot)</td></tr>
      <tr><td>U</td><td>call your parked ship to land beside you (2 fuel)</td></tr>
      <tr><td>Y</td><td>deploy your rover (buy one at the suit outfitter); E to drive, WASD, E to get out</td></tr>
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
      <tr><td>I</td><td>leave the helm and walk around inside your corvette</td></tr>
      <tr><td>Climb above 150</td><td>leave a planet's atmosphere</td></tr>
      <tr><th>GENERAL</th><th></th></tr>
      <tr><td>F2</td><td>hide / show the HUD (screenshots)</td></tr>
      <tr><td>P</td><td>pause menu and settings (or ESC with the mouse released)</td></tr>
      <tr><td>L</td><td>journal: jobs, first steps, discoveries</td></tr>
      <tr><td>M / N</td><td>mute / next radio station</td></tr>
      <tr><td>ESC</td><td>release mouse / close panel</td></tr>
    </table>`,
  );
}

onSettings(() => audio.setVolumes(settings.volume, settings.music));

// ---------- menu, settings, journal ----------
function menu() {
  if (hud.panelOpen) hud.closePanel();
  input.unlock();
  const el = hud.openPanel(
    'PAUSED',
    `<p><button id="m-resume">RESUME</button> <button id="m-journal">JOURNAL [L]</button> <button id="m-help">CONTROLS [H]</button> <button id="m-save">SAVE NOW</button> <button id="m-quit">SAVE AND QUIT TO TITLE</button></p>
     <h3>SETTINGS</h3>
     <table>
       <tr><td>Mouse sensitivity</td><td><input id="s-sens" type="range" min="0.3" max="2.5" step="0.05" value="${settings.sens}"/> <span id="v-sens"></span></td></tr>
       <tr><td>Invert mouse Y</td><td><input id="s-inv" type="checkbox" ${settings.invertY ? 'checked' : ''}/></td></tr>
       <tr><td>Field of view (on foot)</td><td><input id="s-fov" type="range" min="50" max="100" step="1" value="${settings.fov}"/> <span id="v-fov"></span></td></tr>
       <tr><td>Effects volume</td><td><input id="s-vol" type="range" min="0" max="1" step="0.05" value="${settings.volume}"/> <span id="v-vol"></span></td></tr>
       <tr><td>Radio volume</td><td><input id="s-mus" type="range" min="0" max="1" step="0.05" value="${settings.music}"/> <span id="v-mus"></span></td></tr>
       <tr><td>Graphics</td><td><button id="s-q">${quality.high ? 'HIGH' : 'LOW'}</button> <span class="muted">F4 toggles too</span></td></tr>
       <tr><td>First-steps guide</td><td><input id="s-guide" type="checkbox" ${settings.guide ? 'checked' : ''}/></td></tr>
     </table>`,
  );
  const $ = <T extends HTMLElement>(id: string) => el.querySelector<T>('#' + id)!;
  const show = () => {
    $('v-sens').textContent = settings.sens.toFixed(2) + 'x';
    $('v-fov').textContent = settings.fov + '°';
    $('v-vol').textContent = Math.round(settings.volume * 100) + '%';
    $('v-mus').textContent = Math.round(settings.music * 100) + '%';
  };
  show();
  const bindRange = (id: string, key: 'sens' | 'fov' | 'volume' | 'music') =>
    ($<HTMLInputElement>(id).oninput = (e) => {
      settings[key] = Number((e.target as HTMLInputElement).value);
      show();
      saveSettings();
    });
  bindRange('s-sens', 'sens');
  bindRange('s-fov', 'fov');
  bindRange('s-vol', 'volume');
  bindRange('s-mus', 'music');
  $<HTMLInputElement>('s-inv').onchange = (e) => {
    settings.invertY = (e.target as HTMLInputElement).checked;
    saveSettings();
  };
  $<HTMLInputElement>('s-guide').onchange = (e) => {
    settings.guide = (e.target as HTMLInputElement).checked;
    saveSettings();
  };
  $('s-q').onclick = () => {
    quality.toggle();
    renderer.resize();
    $('s-q').textContent = quality.high ? 'HIGH' : 'LOW';
  };
  $('m-resume').onclick = () => {
    hud.closePanel();
    input.lock();
  };
  $('m-journal').onclick = () => journal();
  $('m-help').onclick = () => {
    hud.closePanel();
    help();
  };
  $('m-save').onclick = () => {
    ctx.save();
    hud.toast('GAME SAVED', 'good');
  };
  $('m-quit').onclick = async () => {
    hud.closePanel();
    await saveGame(SLOT, state, edits).catch(() => {});
    location.reload();
  };
}

function journal() {
  if (hud.panelOpen) hud.closePanel();
  input.unlock();
  const st = state;
  const sys = ctx.system();
  const steps = GUIDE.map((g) => `<tr><td>${g.done(st) ? '<span class="good">[x]</span>' : '[ ]'}</td><td style="min-width:230px">${g.text}</td><td class="muted">${g.done(st) ? '' : g.hint}</td></tr>`).join('');
  const jobs = (st.missions ?? [])
    .map((m) => {
      const pr = missionProgress(m, st);
      return `<tr><td>${m.title}</td><td>${pr.done ? '<span class="good">READY</span>' : `${pr.have}/${m.count}`}</td><td>${m.reward} cr</td><td class="muted">${m.giver}</td></tr>`;
    })
    .join('');
  const disc = Object.values(st.discoveries);
  const byKind = (k: string) => disc.filter((d) => d.kind === k);
  const recent = [...disc].sort((a, b) => b.at - a.at).slice(0, 12).map((d) => `<tr><td>${d.kind}</td><td>${d.name}</td><td>${d.value} cr</td></tr>`).join('');
  const rep = FACTIONS.map((f, i) => `${f.name} ${st.reputation[i] ?? 0}`).join(' · ');
  const s = st.stats;
  hud.openPanel(
    'JOURNAL',
    `<h3>JOBS</h3>${jobs ? `<table>${jobs}</table>` : '<p class="muted">No jobs. Every station cantina has a job board.</p>'}
     <h3>FIRST STEPS</h3><table>${steps}</table>
     <h3>MILESTONES</h3><table>${MILESTONES.map((m) => {
       const t = tierOf(m, st);
       const next = m.tiers[t];
       const medals = TIER_NAMES.map((n, i) => `<span class="${i < t ? 'good' : 'muted'}">${i < t ? '■' : '□'}</span>`).join('');
       return `<tr><td>${medals}</td><td>${m.name}</td><td class="muted">${next === undefined ? 'complete' : `${Math.min(m.value(st), next).toLocaleString()} / ${next.toLocaleString()} ${m.unit}`}</td></tr>`;
     }).join('')}</table>
     <h3>DISCOVERIES</h3><p>${byKind('planet').length} worlds · ${byKind('species').length} species · ${byKind('landmark').length} landmarks · ${byKind('anomaly').length} anomalies · ${st.visitedSystems.length} systems visited</p>
     ${recent ? `<table>${recent}</table>` : ''}
     <h3>RECORD</h3><p>Mined ${s.mined} · placed ${s.placed} · scans ${s.scans} · jumps ${s.jumps} · ships destroyed ${s.kills} (pirates ${s.pirates ?? 0}) · jobs done ${s.jobs ?? 0}</p>
     <p class="muted">Now in ${sys.name}. Reputation: ${rep}</p>`,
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
    else if (!current?.onEscape?.() && !input.locked) menu();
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
  if (current.name !== 'shipyard') {
    // P and L are paint and symmetry keys in the shipyard
    if (input.pressed('KeyP')) (hud.panelOpen ? hud.closePanel() : menu());
    if (input.pressed('KeyL')) (hud.panelOpen ? hud.closePanel() : journal());
  }
  guideTimer += dt;
  if (guideTimer > 0.5) {
    guideTimer = 0;
    const exp = state.carrier?.expedition;
    if (exp && !exp.told && expeditionDone(exp, state.time)) {
      exp.told = true;
      hud.toast(`${EXPEDITIONS[exp.kind].name.toUpperCase()} IS BACK · collect at the ${state.carrier!.name} command desk`, 'good', 6000);
      audio.play('complete');
    }
    for (const g of collectGuide(state)) hud.toast(`DONE: ${g.text.toUpperCase()}  +${GUIDE_REWARD} cr`, 'good', 3500);
    for (const [m, t] of collectMilestones(state)) {
      hud.toast(`MILESTONE: ${m.name.toUpperCase()} ${TIER_NAMES[t].toUpperCase()}  ·  ${m.tiers[t].toLocaleString()} ${m.unit}  +${tierReward(t)} cr`, 'good', 5000);
      audio.play('complete');
    }
    const where = current.name === 'space' ? 'space' : current.name === 'surface' ? ((current as SurfaceMode).inStation ? 'station' : 'planet') : undefined;
    const next = settings.guide && where ? nextStep(state, where) : null;
    hud.setGuide(next && !hud.panelOpen ? next.text : null, next?.hint);
  }
  if (input.pressed('KeyM')) hud.toast(audio.toggleMute() ? 'MUTED' : 'SOUND ON');
  if (input.pressed('KeyN')) hud.toast(audio.radioNext());
  if (input.pressed('F2')) {
    // photo mode: hide every HUD element (the game keeps running)
    hud.root.style.visibility = hud.root.style.visibility === 'hidden' ? '' : 'hidden';
  }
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
