import * as THREE from 'three';
import type { GameCtx, Mode, ModeArgs } from '../core/game';
import type { ShipBlock, ShipBlueprint, ShipPartId, ShipShape, ShipStats } from './types';
import { audio } from '../core/audio';
import {
  CATEGORIES, LIMITS, PAINTS, PAINT_NAMES, PARTS, PART_ORDER, PREMADES, addBlock, blockAt, blockDir, blueprintValue, bounds,
  cloneBlueprint, fitsLimits, migrateBlueprint, removeBlock, shipStats,
} from './blueprint';
import { SHAPES, SHAPE_NAMES, defaultRot, mirrorRot, rotCount, rotLabel } from './shapes';
import { DEFAULT_SYMMETRY, type Symmetry, symmetricBlocks, symmetricCells } from './symmetry';
import {
  REFUND_RATE, decodeDesign, deleteDesign, encodeDesign, loadLibrary, putDesign, renameDesign, saveLibrary, swapCost,
} from './library';
import { buildShipMesh, disposeShipMesh, setExhaust } from './shipMesh';

// Block-by-block ship editor over a hangar floor. Orbit camera, raycast against block boxes, live stats.
// Sandbox tools: mirror planes, drag-to-place rows, paint brush/stripe/fill, shapes, undo/redo, a design library.
// Credits are spent on a working copy and committed when you leave with a valid ship.

const REFUND = REFUND_RATE;
const TRADE_IN = 0.7;
const DIR_NAMES = ['right', 'left', 'up', 'down', 'forward', 'back'];
const AXIS = ['X', 'Y', 'Z'];
type Cell = [number, number, number];
type Tool = 'build' | 'paint';

const CSS = `
#sy { position:absolute; inset:0; pointer-events:none; font-size:13px; }
#sy .box { pointer-events:auto; }
#sy .pal { position:absolute; left:12px; top:12px; bottom:64px; width:232px; overflow:auto; padding:4px 6px; }
#sy .pal .it { padding:1px 4px; cursor:pointer; display:flex; justify-content:space-between; gap:6px; }
#sy .pal .it:hover { background:rgba(255,179,64,.12); }
#sy .pal .it.sel { background:var(--amber); color:#140a02; text-shadow:none; }
#sy .pal .it.poor { opacity:.45; }
#sy .pal .cat { margin:6px 0 1px; font-size:11px; color:var(--cyan); letter-spacing:2px; border-bottom:1px dashed var(--amber-dim); }
#sy i.sw { display:inline-block; width:10px; height:10px; margin-right:6px; border:1px solid #000; vertical-align:-1px; }
#sy .st { position:absolute; right:12px; top:12px; width:272px; white-space:pre; line-height:1.3; max-height:calc(100% - 82px); overflow:auto; }
#sy .st .bad, #sy .tools .bad { color:var(--red); text-shadow:0 0 6px var(--red); white-space:normal; }
#sy .st .good { color:var(--green); }
#sy .st .cy { color:var(--cyan); }
#sy .st .muted { opacity:.6; white-space:normal; }
#sy .st .delta { white-space:normal; }
#sy .tools { position:absolute; left:258px; right:298px; top:12px; display:flex; flex-direction:column; align-items:center; gap:4px; pointer-events:none; }
#sy .tools .row { display:flex; flex-wrap:wrap; justify-content:center; gap:3px; align-items:center; pointer-events:auto; padding:3px 6px; }
#sy .tools .lbl { font-size:11px; opacity:.75; margin:0 3px; }
#sy .tools .sw { width:16px; height:16px; border:2px solid #000; cursor:pointer; box-shadow:1px 1px 0 #000; }
#sy .tools .sw.on { border-color:#fff; outline:2px solid var(--amber); }
#sy .tools .hint { font-size:11px; opacity:.8; text-align:center; }
#sy .bar { position:absolute; left:50%; bottom:12px; transform:translateX(-50%); width:max-content; display:flex; gap:4px; align-items:center; white-space:nowrap; flex-wrap:wrap; justify-content:center; max-width:calc(100% - 520px); }
#sy button { font:inherit; font-size:12px; color:#140a02; background:var(--amber); border:0; padding:3px 8px; cursor:pointer; box-shadow:2px 2px 0 #000; letter-spacing:1px; }
#sy button:hover { background:#ffd27a; }
#sy button.on { background:var(--cyan); }
#sy button.off { background:#5a4320; color:#d8b070; }
#sy .help { font-size:11px; opacity:.7; margin-top:6px; line-height:1.4; }
#panel textarea { width:100%; height:64px; font:11px monospace; background:#120a04; color:var(--amber); border:1px solid var(--amber-dim); resize:vertical; word-break:break-all; }
#panel input.nm { font:inherit; background:#120a04; color:var(--amber); border:1px solid var(--amber-dim); padding:3px 6px; width:200px; }
`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n0 = (v: number) => Math.round(v).toLocaleString('en-US');
const n1 = (v: number) => (Math.round(v * 10) / 10).toString();
const hexc = (c: number) => '#' + c.toString(16).padStart(6, '0');
const ckey = (c: Cell) => `${c[0]},${c[1]},${c[2]}`;

interface Hover {
  block: Cell;
  place: Cell;
  normal: Cell;
}

/** stat rows for the hover delta readout: [key, label, higher-is-better, decimals] */
const DELTA_KEYS: [keyof ShipStats, string, boolean, number][] = [
  ['thrust', 'thrust', true, 0], ['accel', 'accel', true, 1], ['topSpeed', 'speed', true, 0], ['boostSpeed', 'boost', true, 0],
  ['boostTime', 'burn s', true, 1], ['turnRate', 'turn', true, 2], ['atmoTurnRate', 'air turn', true, 2], ['lift', 'lift', true, 2],
  ['pulseSpeed', 'pulse', true, 0], ['warpRange', 'warp ly', true, 1], ['cargo', 'cargo', true, 0], ['fuelCap', 'fuel', true, 0],
  ['shield', 'shield', true, 0], ['firepower', 'guns', true, 0], ['hullHp', 'hull', true, 0], ['scanRange', 'scan', true, 0],
  ['miningPower', 'mining', true, 2], ['fuelScoop', 'scoop', true, 2], ['power', 'power', true, 1], ['powerUse', 'draw', false, 1],
  ['mass', 'mass', false, 1],
];

export function statDeltas(a: ShipStats, b: ShipStats): { text: string; good: boolean }[] {
  const out: { text: string; good: boolean }[] = [];
  for (const [k, label, up, dec] of DELTA_KEYS) {
    const d = ((b[k] as number) ?? 0) - ((a[k] as number) ?? 0);
    const r = Math.round(d * 10 ** dec) / 10 ** dec;
    if (!r) continue;
    out.push({ text: `${r > 0 ? '+' : ''}${r} ${label}`, good: up ? r > 0 : r < 0 });
  }
  return out;
}

export class ShipyardMode implements Mode {
  readonly name = 'shipyard' as const;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 600);

  private bp: ShipBlueprint = { name: '', blocks: [] };
  private stats!: ShipStats;
  private credits = 0;
  private station = 0;
  private tool: Tool = 'build';
  private selected: ShipPartId = 'hull';
  private dirs: Partial<Record<ShipPartId, number>> = {};
  private shape: ShipShape = 'cube';
  private rots: Partial<Record<ShipShape, number>> = {};
  private paint = 0;
  private stripeAxis: 0 | 1 | 2 = 0;
  private sym: Symmetry = { ...DEFAULT_SYMMETRY };
  private history: { bp: ShipBlueprint; credits: number }[] = [];
  private future: { bp: ShipBlueprint; credits: number }[] = [];
  private testFire = false;

  private shipObj: THREE.Group | null = null;
  private ghostObj: THREE.Group | null = null;
  private ghostKey = '';
  private ghostBlocks: ShipBlock[] = [];
  private ghostOk = false;
  private ghostBoxes: THREE.InstancedMesh;
  private outline: THREE.LineSegments;
  private hover: Hover | null = null;
  private floor: THREE.Mesh;
  private grid: THREE.LineSegments | null = null;
  private envelope: THREE.LineSegments | null = null;
  private planes: THREE.Group = new THREE.Group();
  private drag: { start: Cell; cells: Cell[] } | null = null;
  private stroke: { pushed: boolean; done: Set<string> } | null = null;
  private deltaHtml = '';
  private paletteHover: ShipPartId | null = null;

  private yaw = 2.4;
  private pitch = 0.45;
  private dist = 18;
  private camGoal: { yaw: number; pitch: number } | null = null;
  private target = new THREE.Vector3();
  private mouse = new THREE.Vector2(0, 0);
  private mouseIn = false;
  private dragging = false;
  private raycaster = new THREE.Raycaster();

  private ui: HTMLDivElement | null = null;
  private style: HTMLStyleElement | null = null;
  private palEl!: HTMLDivElement;
  private stEl!: HTMLDivElement;
  private toolsEl!: HTMLDivElement;
  private listeners: [EventTarget, string, EventListener, boolean][] = [];

  constructor(private ctx: GameCtx) {
    this.scene.background = new THREE.Color(0x0d0a12);
    this.scene.add(new THREE.AmbientLight(0xfff0e0, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.7);
    sun.position.set(6, 12, 8);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0x8fa8ff, 0.6);
    fill.position.set(-8, 4, -6);
    this.scene.add(fill);

    this.floor = this.buildHangar();

    this.ghostBoxes = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.06, 1.06, 1.06),
      new THREE.MeshBasicMaterial({ color: 0x7dff8a, transparent: true, opacity: 0.3, depthWrite: false }),
      LIMITS.x * LIMITS.y * LIMITS.z,
    );
    this.ghostBoxes.count = 0;
    this.ghostBoxes.renderOrder = 5;
    this.ghostBoxes.frustumCulled = false;
    this.scene.add(this.ghostBoxes);

    this.outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.06, 1.06, 1.06)),
      new THREE.LineBasicMaterial({ color: 0xffb340 }),
    );
    this.scene.add(this.outline);
    this.scene.add(this.planes);
  }

  private buildHangar(): THREE.Mesh {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const g = c.getContext('2d')!;
    g.fillStyle = '#2a2622';
    g.fillRect(0, 0, 32, 32);
    g.fillStyle = '#34302a';
    g.fillRect(1, 1, 14, 14);
    g.fillRect(17, 17, 14, 14);
    g.fillStyle = '#1a1714';
    g.fillRect(0, 15, 32, 2);
    g.fillRect(15, 0, 2, 32);
    g.fillStyle = '#4a443c';
    for (const [x, y] of [[3, 3], [12, 3], [3, 12], [12, 12], [19, 19], [28, 28]]) g.fillRect(x, y, 1, 1);
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(40, 40);
    tex.colorSpace = THREE.SRGBColorSpace;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshLambertMaterial({ map: tex }));
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);

    // hazard ring pad
    const pad = new THREE.Group();
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const seg = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.06, 0.6), new THREE.MeshBasicMaterial({ color: i % 2 ? 0x2a2420 : 0xf2c14e }));
      seg.position.set(Math.cos(a) * 12, 0.03, Math.sin(a) * 12);
      seg.rotation.y = -a + Math.PI / 2;
      pad.add(seg);
    }
    floor.userData.pad = pad;
    this.scene.add(pad);

    // pillars with amber light strips, gantry arms
    const pillarMat = new THREE.MeshLambertMaterial({ color: 0x4a4540 });
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xffb340 });
    const cyanMat = new THREE.MeshBasicMaterial({ color: 0x5ae8ff });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = Math.cos(a) * 26, z = Math.sin(a) * 26;
      const p = new THREE.Mesh(new THREE.BoxGeometry(2, 22, 2), pillarMat);
      p.position.set(x, 11, z);
      this.scene.add(p);
      for (const y of [3, 9, 15]) {
        const s = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.3, 2.1), i % 3 ? stripMat : cyanMat);
        s.position.set(x, y, z);
        this.scene.add(s);
      }
      const arm = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 8), pillarMat);
      arm.position.set(Math.cos(a) * 22, 18, Math.sin(a) * 22);
      arm.lookAt(0, 18, 0);
      this.scene.add(arm);
    }
    return floor;
  }

  // ---------- lifecycle ----------

  enter(args: ModeArgs) {
    if (args.mode === 'shipyard') this.station = args.station;
    this.bp = migrateBlueprint(cloneBlueprint(this.ctx.state.ship));
    this.credits = this.ctx.state.credits;
    this.history = [];
    this.future = [];
    this.drag = null;
    this.stroke = null;
    this.ghostKey = '';
    this.sym = { ...DEFAULT_SYMMETRY };
    this.ctx.input.unlock();
    this.ctx.hud.clear();
    this.ctx.hud.showCross(false);
    this.ctx.hud.showHotbar(false);
    this.buildUI();
    this.rebuild(true);
    audio.setAmbient('station');

    const canvas = this.ctx.input.canvas;
    // the editor needs a free cursor: swallow the canvas click before the game grabs pointer lock
    this.on(canvas, 'click', (e) => {
      e.stopImmediatePropagation();
      audio.unlock();
    }, true);
    this.on(canvas, 'mousemove', (e) => {
      const m = e as MouseEvent;
      const r = canvas.getBoundingClientRect();
      this.mouse.set(((m.clientX - r.left) / r.width) * 2 - 1, -((m.clientY - r.top) / r.height) * 2 + 1);
      this.mouseIn = true;
      if (this.dragging) {
        this.camGoal = null;
        this.yaw -= m.movementX * 0.008;
        this.pitch = THREE.MathUtils.clamp(this.pitch + m.movementY * 0.006, -0.2, 1.55);
      }
    });
    this.on(canvas, 'mouseleave', () => (this.mouseIn = false));
    this.on(canvas, 'mousedown', (e) => {
      const m = e as MouseEvent;
      if (m.button === 1 || (m.button === 0 && m.altKey)) {
        this.dragging = true;
        m.preventDefault();
      }
    });
    this.on(window, 'mouseup', () => (this.dragging = false));
  }

  exit() {
    for (const [t, n, f, cap] of this.listeners) t.removeEventListener(n, f, cap);
    this.listeners = [];
    this.ui?.remove();
    this.style?.remove();
    this.ui = null;
    this.style = null;
    this.ctx.input.enabled = true;
    if (this.shipObj) {
      this.scene.remove(this.shipObj);
      disposeShipMesh(this.shipObj);
      this.shipObj = null;
    }
    this.clearGhostMesh();
    this.ctx.hud.showCross(true);
    this.ctx.hud.showHotbar(true);
  }

  onEscape(): boolean {
    if (this.drag) {
      this.drag = null;
      return true;
    }
    this.tryExit();
    return true;
  }

  private on(t: EventTarget, n: string, f: EventListener, capture = false) {
    t.addEventListener(n, f, capture);
    this.listeners.push([t, n, f, capture]);
  }

  // ---------- UI ----------

  private buildUI() {
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.appendChild(this.style);
    const ui = document.createElement('div');
    ui.id = 'sy';
    ui.innerHTML = `<div class="pal box"></div><div class="st box"></div><div class="tools"></div>
      <div class="bar box">
        <button data-a="undo">[Z] Undo</button><button data-a="redo">[Y] Redo</button><button data-a="test">[Space] Test fire</button>
        <button data-a="clear">Clear</button><button data-a="library">Designs</button><button data-a="premade">Stock ships</button>
        <button data-a="rename">Rename</button><button data-a="exit">[ESC] Launch bay</button>
      </div>`;
    this.ctx.hud.root.appendChild(ui);
    this.ui = ui;
    this.palEl = ui.querySelector('.pal') as HTMLDivElement;
    this.stEl = ui.querySelector('.st') as HTMLDivElement;
    this.toolsEl = ui.querySelector('.tools') as HTMLDivElement;
    this.palEl.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest('[data-p]')?.getAttribute('data-p') as ShipPartId | null;
      if (id) this.select(id);
    });
    this.palEl.addEventListener('mouseover', (e) => {
      const id = (e.target as HTMLElement).closest('[data-p]')?.getAttribute('data-p') as ShipPartId | null;
      if (id !== this.paletteHover) {
        this.paletteHover = id;
        this.updatePaletteDelta();
      }
    });
    this.palEl.addEventListener('mouseleave', () => {
      this.paletteHover = null;
      this.updatePaletteDelta();
    });
    this.toolsEl.addEventListener('click', (e) => {
      const el = (e.target as HTMLElement).closest('[data-t]') as HTMLElement | null;
      if (!el) return;
      const [kind, val] = (el.getAttribute('data-t') ?? '').split(':');
      if (kind === 'tool') this.setTool(val as Tool);
      else if (kind === 'sym') this.toggleSym(Number(val) as 0 | 1 | 2);
      else if (kind === 'shape') this.setShape(val as ShipShape);
      else if (kind === 'paint') this.setPaint(Number(val));
      else if (kind === 'stripe') this.cycleStripe();
      else if (kind === 'fillall') this.fillAll();
      else if (kind === 'rot') this.rotate();
    });
    ui.querySelector('.bar')!.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).getAttribute('data-a');
      if (a === 'undo') this.undo();
      else if (a === 'redo') this.redo();
      else if (a === 'test') this.testFire = !this.testFire;
      else if (a === 'clear') this.openClear();
      else if (a === 'library') this.openLibrary();
      else if (a === 'premade') this.openPremades();
      else if (a === 'rename') this.openRename();
      else if (a === 'exit') this.tryExit();
    });
  }

  private renderPalette() {
    const parts = (cat: string) =>
      PART_ORDER.filter((id) => PARTS[id].category === cat).map((id) => {
        const p = PARTS[id];
        const i = PART_ORDER.indexOf(id);
        const key = i < 9 ? `${i + 1}` : i === 9 ? '0' : '&nbsp;';
        const sw = p.paintable ? PAINTS[this.paint] : p.colors[p.id === 'strip' ? 0 : 0];
        const cls = ['it', id === this.selected && this.tool === 'build' ? 'sel' : '', p.cost > this.credits ? 'poor' : ''].join(' ');
        return `<div data-p="${id}" class="${cls}"><span>${key} <i class="sw" style="background:${hexc(sw)}"></i>${p.name}</span><span>${p.cost}</span></div>`;
      }).join('');
    this.palEl.innerHTML =
      `<div class="muted" style="display:flex;justify-content:space-between"><span>PARTS</span><span class="cy">${n0(this.credits)} cr</span></div>` +
      CATEGORIES.map((c) => `<div class="cat">${c.name}</div>${parts(c.id)}`).join('') +
      `<div class="help">LMB place (drag for a row) · RMB remove (${REFUND * 100}% back)<br>Q/E or 1-0 part · R turn · X shape · Shift+R turn hovered<br>B build · V paint · C / [ ] colour · P paint hovered<br>L mirror X · Z undo · Y redo<br>MMB / Alt+drag orbit · wheel zoom · WASD orbit<br>F front · G side · U top · I three-quarter</div>`;
  }

  private renderTools() {
    const p = PARTS[this.selected];
    const btn = (t: string, label: string, on: boolean, title = '') => `<button data-t="${t}" class="${on ? 'on' : ''}" title="${title}">${label}</button>`;
    const rows: string[] = [];
    rows.push(
      `<div class="row box">${btn('tool:build', '[B] Build', this.tool === 'build')}${btn('tool:paint', '[V] Paint', this.tool === 'paint')}` +
      `<span class="lbl">MIRROR</span>${btn('sym:0', 'X', this.sym.x, 'Left/right mirror [L]')}${btn('sym:1', 'Y', this.sym.y, 'Top/bottom mirror')}${btn('sym:2', 'Z', this.sym.z, 'Front/back mirror')}</div>`,
    );
    if (this.tool === 'build') {
      let r = `<span class="cy">${p.name}</span>`;
      if (p.shapeable) {
        r += `<span class="lbl">[X] SHAPE</span>` + SHAPES.map((s) => btn(`shape:${s}`, SHAPE_NAMES[s], this.shape === s)).join('');
        if (this.shape !== 'cube') r += btn('rot', `[R] ${rotLabel(this.shape, this.rotFor(this.shape))}`, false);
      } else if (p.directional) r += btn('rot', `[R] faces ${DIR_NAMES[this.dirFor(this.selected)]}`, false);
      rows.push(`<div class="row box">${r}</div>`);
    }
    if (this.tool === 'paint' || p.paintable) {
      rows.push(
        `<div class="row box"><span class="lbl">PAINT</span>` +
          PAINTS.map((c, i) => `<span class="sw ${i === this.paint ? 'on' : ''}" data-t="paint:${i}" title="${PAINT_NAMES[i]}" style="background:${hexc(c)}"></span>`).join('') +
          `</div>`,
      );
    }
    if (this.tool === 'paint') {
      rows.push(
        `<div class="row box hint">LMB brush (drag) · Shift+LMB stripe ${btn('stripe', `[T] along ${AXIS[this.stripeAxis]}`, false)} · Ctrl+LMB all of a part · RMB pick colour ${btn('fillall', 'Fill all', false)}</div>`,
      );
    }
    this.toolsEl.innerHTML = rows.join('');
  }

  private renderStats() {
    const s = this.stats;
    const p = PARTS[this.selected];
    const bb = bounds(this.bp);
    let partLine = `<span class="cy">${p.name}</span> ${p.cost} cr`;
    if (p.directional) partLine += ` · faces ${DIR_NAMES[this.dirFor(this.selected)]}`;
    if (p.shapeable && this.shape !== 'cube') partLine += ` · ${SHAPE_NAMES[this.shape]}`;
    const lines = [
      `<span class="cy">${esc(this.bp.name || 'Unnamed')}</span>`,
      `value      ${n0(s.value)} cr`,
      `blocks     ${s.blockCount}   size ${bb.sx}x${bb.sy}x${bb.sz}`,
      `<span class="muted">max ${LIMITS.x}x${LIMITS.y}x${LIMITS.z}</span>`,
      `mass       ${n1(s.mass)} t`,
      `power      ${n1(s.powerUse)} / ${n1(s.power)}${s.powerFactor < 1 ? ' <span class="bad">LOW</span>' : ''}`,
      `thrust     ${n0(s.thrust)}   accel ${n1(s.accel)}`,
      `speed      ${n0(s.topSpeed)}   boost ${n0(s.boostSpeed)}`,
      `afterburn  ${n1(s.boostTime)} s`,
      `pulse      ${s.pulseSpeed ? `${n0(s.pulseSpeed)} u/s  spool ${n1(s.pulseSpool)}s` : '<span class="bad">none</span>'}`,
      `warp       ${s.warpRange ? `${n1(s.warpRange)} ly` : '<span class="bad">none</span>'}`,
      `turn       ${n1(s.turnRate)}   in air ${n1(s.atmoTurnRate)}`,
      `hover lift ${Math.round(s.lift * 100)}%${s.softLanding ? '  <span class="good">soft land</span>' : ''}`,
      `cargo ${s.cargo}  fuel ${s.fuelCap}  hull ${s.hullHp}`,
      `shield ${n0(s.shield)}  guns ${n0(s.firepower)}  scan ${n0(s.scanRange)}`,
      `mining x${n1(s.miningPower ?? 1)}  scoop ${s.fuelScoop ? n1(s.fuelScoop) + '/s' : '-'}`,
      '',
      s.valid ? '<span class="good">FLIGHT READY</span>' : '<span class="bad">CANNOT LAUNCH</span>',
      ...s.problems.map((pr) => `<div class="bad">! ${esc(pr)}</div>`),
      this.deltaHtml ? `\n${this.deltaHtml}` : '',
      '',
      partLine,
      `<div class="muted">${esc(p.description)}</div>`,
    ];
    this.stEl.innerHTML = lines.join('\n');
  }

  private setDelta(title: string, next: ShipStats | null, extra = '') {
    let html = '';
    if (next) {
      const ds = statDeltas(this.stats, next);
      html = `<span class="cy">${title}</span>${extra}\n<div class="delta">${
        ds.length ? ds.map((d) => `<span class="${d.good ? 'good' : 'bad'}">${d.text}</span>`).join(', ') : '<span class="muted">no stat change</span>'
      }</div>`;
    }
    if (html !== this.deltaHtml) {
      this.deltaHtml = html;
      this.renderStats();
    }
  }

  private updatePaletteDelta() {
    if (!this.paletteHover) {
      this.ghostKey = ''; // let the 3D ghost re-publish its delta
      this.setDelta('', null);
      return;
    }
    const id = this.paletteHover;
    const p = PARTS[id];
    const bb = bounds(this.bp);
    // stats do not depend on where a part sits, only on its facing: try one at a free spot
    const next = shipStats(addBlock(this.bp, { x: 0, y: bb.maxY + 1, z: 0, part: id, dir: p.directional ? this.dirFor(id) : undefined }));
    this.setDelta(`+1 ${p.name}`, next, ` <span class="muted">${p.cost} cr</span>`);
  }

  private refreshUI() {
    this.renderPalette();
    this.renderTools();
    this.renderStats();
  }

  // ---------- tool state ----------

  private dirFor(part: ShipPartId) {
    return this.dirs[part] ?? PARTS[part].defaultDir ?? 5;
  }
  private rotFor(shape: ShipShape) {
    return this.rots[shape] ?? defaultRot(shape);
  }

  private select(id: ShipPartId) {
    if (this.selected === id && this.tool === 'build') return;
    this.selected = id;
    this.tool = 'build';
    audio.play('tab');
    this.refreshUI();
  }

  private setTool(t: Tool) {
    if (this.tool === t) return;
    this.tool = t;
    this.drag = null;
    audio.play('tab');
    this.refreshUI();
  }

  private setShape(s: ShipShape) {
    if (!PARTS[this.selected].shapeable) {
      this.warn(`${PARTS[this.selected].name} only comes as a cube. Try hull, armour or window.`);
      return;
    }
    this.shape = s;
    audio.play('click');
    this.refreshUI();
  }

  private cycleShape() {
    this.setShape(SHAPES[(SHAPES.indexOf(this.shape) + 1) % SHAPES.length]);
  }

  private rotate() {
    const p = PARTS[this.selected];
    if (p.shapeable && this.shape !== 'cube') this.rots[this.shape] = (this.rotFor(this.shape) + 1) % rotCount(this.shape);
    else if (p.directional) this.dirs[this.selected] = (this.dirFor(this.selected) + 1) % 6;
    else return;
    audio.play('click');
    this.renderTools();
    this.renderStats();
  }

  private setPaint(i: number) {
    this.paint = ((i % PAINTS.length) + PAINTS.length) % PAINTS.length;
    audio.play('click');
    this.renderPalette();
    this.renderTools();
  }

  private cycleStripe() {
    this.stripeAxis = ((this.stripeAxis + 1) % 3) as 0 | 1 | 2;
    audio.play('click');
    this.renderTools();
  }

  private toggleSym(axis: 0 | 1 | 2) {
    const bb = bounds(this.bp);
    if (axis === 0) this.sym.x = !this.sym.x;
    if (axis === 1) {
      this.sym.y = !this.sym.y;
      this.sym.py2 = bb.minY + bb.maxY;
    }
    if (axis === 2) {
      this.sym.z = !this.sym.z;
      this.sym.pz2 = bb.minZ + bb.maxZ;
    }
    audio.play('click');
    this.ghostKey = '';
    this.updateGuides();
    this.renderTools();
  }

  // ---------- history ----------

  private pushHistory() {
    this.history.push({ bp: cloneBlueprint(this.bp), credits: this.credits });
    if (this.history.length > 200) this.history.shift();
    this.future = [];
  }

  private undo() {
    const h = this.history.pop();
    if (!h) return;
    this.future.push({ bp: cloneBlueprint(this.bp), credits: this.credits });
    this.bp = h.bp;
    this.credits = h.credits;
    audio.play('close');
    this.rebuild();
  }

  private redo() {
    const h = this.future.pop();
    if (!h) return;
    this.history.push({ bp: cloneBlueprint(this.bp), credits: this.credits });
    this.bp = h.bp;
    this.credits = h.credits;
    audio.play('open');
    this.rebuild();
  }

  // ---------- building ----------

  private templateBlock(cell: Cell): ShipBlock {
    const p = PARTS[this.selected];
    const b: ShipBlock = { x: cell[0], y: cell[1], z: cell[2], part: this.selected };
    if (p.directional) b.dir = this.dirFor(this.selected);
    if (p.paintable) b.color = this.paint;
    if (p.shapeable && this.shape !== 'cube') {
      b.shape = this.shape;
      b.rot = this.rotFor(this.shape);
    }
    return b;
  }

  /** Blocks a placement over these cells would add (mirrors included, occupied cells skipped). */
  private blocksFor(cells: Cell[]): ShipBlock[] {
    const out = new Map<string, ShipBlock>();
    for (const c of cells)
      for (const b of symmetricBlocks(this.templateBlock(c), this.sym)) {
        const k = `${b.x},${b.y},${b.z}`;
        if (!out.has(k) && !blockAt(this.bp, b.x, b.y, b.z)) out.set(k, b);
      }
    return [...out.values()];
  }

  private placeBlocks(blocks: ShipBlock[]) {
    if (!blocks.length) return;
    const p = PARTS[this.selected];
    const cost = p.cost * blocks.length;
    if (cost > this.credits) {
      this.warn(`Need ${n0(cost)} cr for ${blocks.length} x ${p.name}`);
      return;
    }
    let next = this.bp;
    for (const b of blocks) next = addBlock(next, b);
    if (!fitsLimits(next)) {
      this.warn(`Frame limit is ${LIMITS.x}x${LIMITS.y}x${LIMITS.z}`);
      return;
    }
    this.pushHistory();
    this.bp = next;
    this.credits -= cost;
    audio.play('place');
    this.rebuild();
  }

  private remove(cell: Cell) {
    const cells = symmetricCells(cell, this.sym).filter((c) => blockAt(this.bp, ...c));
    if (!cells.length) return;
    if (this.bp.blocks.length - cells.length < 1) {
      this.warn('Keep at least one block');
      return;
    }
    this.pushHistory();
    let refund = 0;
    for (const c of cells) {
      const b = blockAt(this.bp, ...c)!;
      refund += Math.floor(PARTS[b.part].cost * REFUND);
      this.bp = removeBlock(this.bp, ...c);
    }
    this.credits += refund;
    audio.play('mine');
    this.rebuild();
  }

  /** Turn the hovered block (facing or shape orientation); its mirror copies turn the mirrored way. */
  private turnHovered() {
    if (!this.hover) return;
    const b = blockAt(this.bp, ...this.hover.block);
    if (!b) return;
    const p = PARTS[b.part];
    let nb: ShipBlock;
    if (b.shape && b.shape !== 'cube') nb = { ...b, rot: ((b.rot ?? 0) + 1) % rotCount(b.shape) };
    else if (p.directional) nb = { ...b, dir: (blockDir(b) + 1) % 6 };
    else return;
    this.pushHistory();
    for (const m of symmetricBlocks(nb, this.sym)) {
      const cur = blockAt(this.bp, m.x, m.y, m.z);
      if (cur && cur.part === b.part) this.bp = addBlock(this.bp, { ...cur, dir: m.dir, rot: m.rot });
    }
    audio.play('click');
    this.rebuild();
  }

  // ---------- painting ----------

  private paintTargets(cell: Cell, mode: 'brush' | 'stripe' | 'part'): Cell[] {
    const hit = blockAt(this.bp, ...cell);
    if (!hit) return [];
    let seeds: Cell[] = symmetricCells(cell, this.sym);
    if (mode === 'part') return this.bp.blocks.filter((b) => b.part === hit.part && PARTS[b.part].paintable).map((b) => [b.x, b.y, b.z]);
    if (mode === 'stripe') {
      const a = this.stripeAxis;
      const out: Cell[] = [];
      for (const s of seeds)
        for (const b of this.bp.blocks) {
          const c: Cell = [b.x, b.y, b.z];
          if ([0, 1, 2].every((i) => i === a || c[i] === s[i])) out.push(c);
        }
      seeds = out;
    }
    const seen = new Set<string>();
    return seeds.filter((c) => {
      const b = blockAt(this.bp, ...c);
      if (!b || !PARTS[b.part].paintable || seen.has(ckey(c))) return false;
      seen.add(ckey(c));
      return true;
    });
  }

  /** Paint cells; returns true if anything changed. History is pushed once per stroke. */
  private paintCells(cells: Cell[], pushOnce: () => void): boolean {
    let changed = false;
    for (const c of cells) {
      const b = blockAt(this.bp, ...c);
      if (!b || !PARTS[b.part].paintable || b.color === this.paint) continue;
      if (!changed) pushOnce();
      changed = true;
      this.bp = addBlock(this.bp, { ...b, color: this.paint });
    }
    return changed;
  }

  private paintNow(cells: Cell[]) {
    if (this.paintCells(cells, () => this.pushHistory())) {
      audio.play('click');
      this.rebuild();
    }
  }

  private fillAll() {
    this.paintNow(this.bp.blocks.filter((b) => PARTS[b.part].paintable).map((b) => [b.x, b.y, b.z]));
  }

  private pickColour(cell: Cell) {
    const b = blockAt(this.bp, ...cell);
    if (!b || !PARTS[b.part].paintable) return;
    this.setPaint(b.color ?? 0);
    this.ctx.hud.toast(`Picked ${PAINT_NAMES[this.paint]}`);
  }

  // ---------- panels ----------

  private watchTyping(panel: HTMLElement) {
    const input = this.ctx.input;
    panel.querySelectorAll('input, textarea').forEach((el) => {
      el.addEventListener('focus', () => (input.enabled = false));
      el.addEventListener('blur', () => (input.enabled = true));
    });
    const prev = this.ctx.hud.onPanelClose;
    this.ctx.hud.onPanelClose = () => {
      input.enabled = true;
      prev?.();
    };
  }

  private openRename() {
    const panel = this.ctx.hud.openPanel(
      'RENAME SHIP',
      `<p><input class="nm" maxlength="24" value="${esc(this.bp.name)}"> <button data-ok>Set name</button></p>`,
    );
    this.watchTyping(panel);
    const inp = panel.querySelector('input') as HTMLInputElement;
    inp.focus();
    inp.select();
    const ok = () => {
      const name = inp.value.trim().slice(0, 24);
      if (name) this.bp = { ...this.bp, name };
      this.ctx.hud.closePanel();
      this.renderStats();
    };
    panel.querySelector('[data-ok]')!.addEventListener('click', ok);
    inp.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
  }

  private openClear() {
    const keep = this.bp.blocks.find((b) => b.part === 'cockpit') ?? this.bp.blocks[0];
    const refund = Math.floor((blueprintValue(this.bp) - PARTS[keep.part].cost) * REFUND);
    const panel = this.ctx.hud.openPanel(
      'CLEAR FRAME',
      `<p>Strip everything except the ${PARTS[keep.part].name.toLowerCase()} and get <span class="good">${n0(refund)} cr</span> back (${REFUND * 100}%).</p>
       <p class="muted">Undo [Z] brings it all back at no cost.</p><button data-ok>Clear it</button>`,
    );
    audio.play('open');
    panel.querySelector('[data-ok]')!.addEventListener('click', () => {
      this.pushHistory();
      this.bp = { name: this.bp.name, blocks: [{ ...keep }] };
      this.credits += refund;
      audio.play('mine');
      this.ctx.hud.closePanel();
      this.rebuild(true);
    });
  }

  /** Swap the frame for another design: kept parts are reused, new ones bought, dropped ones refunded at 70%. */
  private loadDesign(bp: ShipBlueprint): boolean {
    const cost = swapCost(this.bp, bp);
    if (cost.net > this.credits) {
      this.warn(`Need ${n0(cost.net - this.credits)} more cr to build ${bp.name}`);
      return false;
    }
    this.pushHistory();
    this.bp = cloneBlueprint(bp);
    this.credits -= cost.net;
    audio.play('buy');
    this.ctx.hud.toast(`${bp.name} rebuilt on the pad${cost.net < 0 ? ` (+${n0(-cost.net)} cr back)` : cost.net > 0 ? ` (${n0(cost.net)} cr)` : ''}`, 'good');
    this.rebuild(true);
    return true;
  }

  private openLibrary() {
    const lib = loadLibrary();
    const costCell = (bp: ShipBlueprint) => {
      const c = swapCost(this.bp, bp);
      const ok = c.net <= this.credits;
      const txt = c.net > 0 ? `${n0(c.net)} cr` : c.net < 0 ? `+${n0(-c.net)} back` : 'free';
      return { ok, html: `<span class="${ok ? (c.net < 0 ? 'good' : '') : 'bad'}">${txt}</span>` };
    };
    const rows = lib.length
      ? lib.map((d, i) => {
          const s = shipStats(d.bp);
          const c = costCell(d.bp);
          return `<tr data-i="${i}"><td class="cy nmcell">${esc(d.name)}</td><td>${d.bp.blocks.length}</td><td>${n0(s.value)}</td>
            <td>${s.valid ? '<span class="good">ok</span>' : '<span class="bad">wip</span>'}</td><td>${c.html}</td>
            <td><button data-load="${i}" ${c.ok ? '' : 'disabled'}>Load</button><button data-ren="${i}">Rename</button><button data-del="${i}">Delete</button></td></tr>`;
        }).join('')
      : `<tr><td colspan="6" class="muted">No saved designs yet. Save the one on the pad below.</td></tr>`;
    const code = encodeDesign(this.bp);
    const panel = this.ctx.hud.openPanel(
      'DESIGN LIBRARY',
      `<p>Save as <input class="nm" id="sy-save-name" maxlength="24" value="${esc(this.bp.name)}"> <button data-save>Save design</button>
       <span class="muted">same name overwrites</span></p>
       <table><tr><th>Design</th><th>Blocks</th><th>Value</th><th></th><th>To build</th><th></th></tr>${rows}</table>
       <p class="muted">Loading rebuilds your frame: parts you keep are reused, new parts are bought, dropped parts refund ${REFUND * 100}%.</p>
       <p>Design code for <span class="cy">${esc(this.bp.name)}</span> <button data-copy>Copy</button></p>
       <textarea id="sy-code" readonly>${code}</textarea>
       <p>Paste a design code <button data-import>Build from code</button> <span id="sy-imp-msg"></span></p>
       <textarea id="sy-import" placeholder="QRN1:..."></textarea>`,
    );
    audio.play('open');
    this.watchTyping(panel);
    const persist = (list: typeof lib, msg: string) => {
      if (!saveLibrary(list)) this.warn('Could not write to browser storage');
      else this.ctx.hud.toast(msg, 'good');
      this.openLibrary();
    };
    const saveInp = panel.querySelector('#sy-save-name') as HTMLInputElement;
    const save = () => persist(putDesign(lib, saveInp.value, this.bp), `Saved "${saveInp.value.trim() || 'Unnamed'}"`);
    panel.querySelector('[data-save]')!.addEventListener('click', save);
    saveInp.addEventListener('keydown', (e) => e.key === 'Enter' && save());
    panel.querySelectorAll('[data-load]').forEach((b) =>
      b.addEventListener('click', () => {
        const d = lib[Number(b.getAttribute('data-load'))];
        if (d && this.loadDesign(d.bp)) this.ctx.hud.closePanel();
      }),
    );
    panel.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', () => {
        const d = lib[Number(b.getAttribute('data-del'))];
        if (d) persist(deleteDesign(lib, d.name), `Deleted "${d.name}"`);
      }),
    );
    panel.querySelectorAll('[data-ren]').forEach((b) =>
      b.addEventListener('click', () => {
        const i = Number(b.getAttribute('data-ren'));
        const d = lib[i];
        const cell = panel.querySelector(`tr[data-i="${i}"] .nmcell`) as HTMLElement | null;
        if (!d || !cell) return;
        cell.innerHTML = `<input class="nm" maxlength="24" style="width:130px" value="${esc(d.name)}"><button>OK</button>`;
        const inp = cell.querySelector('input') as HTMLInputElement;
        inp.addEventListener('focus', () => (this.ctx.input.enabled = false));
        inp.addEventListener('blur', () => (this.ctx.input.enabled = true));
        inp.focus();
        inp.select();
        const ok = () => persist(renameDesign(lib, d.name, inp.value), `Renamed to "${inp.value.trim()}"`);
        cell.querySelector('button')!.addEventListener('click', ok);
        inp.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
      }),
    );
    panel.querySelector('[data-copy]')!.addEventListener('click', () => {
      const ta = panel.querySelector('#sy-code') as HTMLTextAreaElement;
      ta.select();
      const done = () => this.ctx.hud.toast('Design code copied', 'good');
      if (navigator.clipboard?.writeText) navigator.clipboard.writeText(ta.value).then(done, () => document.execCommand('copy') && done());
      else if (document.execCommand('copy')) done();
    });
    panel.querySelector('[data-import]')!.addEventListener('click', () => {
      const text = (panel.querySelector('#sy-import') as HTMLTextAreaElement).value;
      const msg = panel.querySelector('#sy-imp-msg') as HTMLElement;
      const bp = decodeDesign(text);
      if (!bp) {
        msg.innerHTML = '<span class="bad">Not a design code</span>';
        audio.play('error');
        return;
      }
      if (this.loadDesign(bp)) this.ctx.hud.closePanel();
      else msg.innerHTML = `<span class="bad">Costs ${n0(swapCost(this.bp, bp).net)} cr, you have ${n0(this.credits)}</span>`;
    });
  }

  private openPremades() {
    const tradeIn = Math.floor(blueprintValue(this.bp) * TRADE_IN);
    const rows = PREMADES.map((pm) => {
      const bp = pm.make();
      const s = shipStats(bp);
      const net = s.value - tradeIn;
      const ok = net <= this.credits;
      return `<tr><td class="cy">${esc(bp.name)}</td><td>${esc(pm.role)}</td>
        <td>${n0(s.topSpeed)} / ${n0(s.pulseSpeed)}</td><td>${n1(s.warpRange)} ly</td><td>${s.cargo}</td><td>${n0(s.firepower)}</td>
        <td>${n0(s.value)}</td><td class="${ok ? '' : 'bad'}">${net >= 0 ? n0(net) : '+' + n0(-net)}</td>
        <td><button data-buy="${pm.id}" ${ok ? '' : 'disabled'}>Buy</button></td></tr>`;
    }).join('');
    const panel = this.ctx.hud.openPanel(
      'SHIPYARD STOCK',
      `<p class="muted">Your current frame trades in for ${n0(tradeIn)} cr. You can rebuild any of these block by block afterwards.</p>
      <table><tr><th>Hull</th><th>Role</th><th>Speed / pulse</th><th>Warp</th><th>Cargo</th><th>Guns</th><th>Price</th><th>You pay</th><th></th></tr>${rows}</table>`,
    );
    audio.play('open');
    panel.querySelectorAll('[data-buy]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const pm = PREMADES.find((p) => p.id === btn.getAttribute('data-buy'));
        if (!pm) return;
        const bp = pm.make();
        const net = blueprintValue(bp) - tradeIn;
        if (net > this.credits) return;
        this.pushHistory();
        this.bp = bp;
        this.credits -= net;
        audio.play('buy');
        this.ctx.hud.closePanel();
        this.ctx.hud.toast(`${bp.name} rolled onto the pad`, 'good');
        this.rebuild(true);
      }),
    );
  }

  private tryExit() {
    if (this.ctx.hud.panelOpen) {
      this.ctx.hud.closePanel();
      return;
    }
    if (!this.stats.valid) {
      this.warn(this.stats.problems[0] ?? 'Ship cannot fly');
      return;
    }
    const st = this.ctx.state;
    st.ship = cloneBlueprint(this.bp);
    st.credits = this.credits;
    st.shipFuel = Math.min(st.shipFuel, this.stats.fuelCap);
    this.ctx.save();
    audio.play('accept');
    this.ctx.switchMode({ mode: 'surface', kind: 'station', station: this.station, arrival: 'load' });
  }

  private warn(msg: string) {
    this.ctx.hud.toast(msg, 'warn');
    audio.play('error');
  }

  // ---------- scene ----------

  /** The 15x9x21 window the ship may grow into, placed around the current frame. */
  private envelopeBox() {
    const bb = bounds(this.bp);
    const win = (min: number, max: number, L: number, centre: number) => {
      let lo = Math.round(centre - (L - 1) / 2);
      lo = Math.min(min, Math.max(max - L + 1, lo));
      return [lo - 0.5, lo + L - 0.5] as const;
    };
    const [x0, x1] = win(bb.minX, bb.maxX, LIMITS.x, this.sym.x ? this.sym.px2 / 2 : (bb.minX + bb.maxX) / 2);
    const [y0, y1] = win(bb.minY, bb.maxY, LIMITS.y, bb.minY + (LIMITS.y - 1) / 2 - 1);
    const [z0, z1] = win(bb.minZ, bb.maxZ, LIMITS.z, (bb.minZ + bb.maxZ) / 2);
    return { x0, x1, y0, y1, z0, z1, floorY: bb.minY - 0.5 };
  }

  private updateGuides() {
    const e = this.envelopeBox();
    for (const o of [this.grid, this.envelope]) {
      if (!o) continue;
      this.scene.remove(o);
      o.geometry.dispose();
    }
    // build grid under the ship
    const pts: number[] = [];
    for (let x = e.x0; x <= e.x1 + 1e-6; x++) pts.push(x, e.floorY, e.z0, x, e.floorY, e.z1);
    for (let z = e.z0; z <= e.z1 + 1e-6; z++) pts.push(e.x0, e.floorY, z, e.x1, e.floorY, z);
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.grid = new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x6a4a1a, transparent: true, opacity: 0.55 }));
    this.scene.add(this.grid);
    // frame limit box
    const box = new THREE.BoxGeometry(e.x1 - e.x0, e.y1 - e.y0, e.z1 - e.z0);
    this.envelope = new THREE.LineSegments(new THREE.EdgesGeometry(box), new THREE.LineBasicMaterial({ color: 0xffb340, transparent: true, opacity: 0.5 }));
    box.dispose();
    this.envelope.position.set((e.x0 + e.x1) / 2, (e.y0 + e.y1) / 2, (e.z0 + e.z1) / 2);
    this.scene.add(this.envelope);

    // mirror planes
    for (const c of [...this.planes.children]) {
      this.planes.remove(c);
      c.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    }
    const plane = (w: number, h: number, color: number) => {
      const g = new THREE.PlaneGeometry(w, h);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.09, side: THREE.DoubleSide, depthWrite: false }));
      m.add(new THREE.LineSegments(new THREE.EdgesGeometry(g), new THREE.LineBasicMaterial({ color })));
      m.renderOrder = 4;
      this.planes.add(m);
      return m;
    };
    const cx = (e.x0 + e.x1) / 2, cy = (e.y0 + e.y1) / 2, cz = (e.z0 + e.z1) / 2;
    if (this.sym.x) {
      const m = plane(e.z1 - e.z0, e.y1 - e.y0, 0x5ae8ff);
      m.rotation.y = Math.PI / 2;
      m.position.set(this.sym.px2 / 2, cy, cz);
    }
    if (this.sym.y) {
      const m = plane(e.x1 - e.x0, e.z1 - e.z0, 0x7dff8a);
      m.rotation.x = -Math.PI / 2;
      m.position.set(cx, this.sym.py2 / 2, cz);
    }
    if (this.sym.z) {
      const m = plane(e.x1 - e.x0, e.y1 - e.y0, 0xff4fd8);
      m.position.set(cx, cy, this.sym.pz2 / 2);
    }
  }

  private rebuild(recenter = false) {
    this.stats = shipStats(this.bp);
    if (this.shipObj) {
      this.scene.remove(this.shipObj);
      disposeShipMesh(this.shipObj);
    }
    this.shipObj = buildShipMesh(this.bp);
    // place so blueprint coords == world coords
    this.shipObj.position.copy(this.shipObj.userData.offset as THREE.Vector3);
    this.shipObj.userData.base = this.shipObj.position.clone();
    this.scene.add(this.shipObj);
    const bb = bounds(this.bp);
    this.floor.position.y = bb.minY - 2.5;
    (this.floor.userData.pad as THREE.Object3D).position.y = this.floor.position.y;
    if (recenter) {
      this.target.set((bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2, (bb.minZ + bb.maxZ) / 2);
      this.dist = THREE.MathUtils.clamp(Math.hypot(bb.sx, bb.sy, bb.sz) * 1.6 + 4, 8, 60);
    }
    this.ghostKey = '';
    this.deltaHtml = '';
    this.updateGuides();
    this.refreshUI();
  }

  private clearGhostMesh() {
    if (this.ghostObj) {
      this.scene.remove(this.ghostObj);
      disposeShipMesh(this.ghostObj);
      this.ghostObj = null;
    }
  }

  /** Show translucent boxes over cells (+ a real mesh of the part for build previews). */
  private showGhost(blocks: ShipBlock[], color: number, mesh: boolean, key: string) {
    if (key === this.ghostKey) return;
    this.ghostKey = key;
    const m = new THREE.Matrix4();
    const n = Math.min(blocks.length, this.ghostBoxes.instanceMatrix.count);
    for (let i = 0; i < n; i++) {
      m.makeTranslation(blocks[i].x, blocks[i].y, blocks[i].z);
      this.ghostBoxes.setMatrixAt(i, m);
    }
    this.ghostBoxes.count = n;
    this.ghostBoxes.instanceMatrix.needsUpdate = true;
    (this.ghostBoxes.material as THREE.MeshBasicMaterial).color.setHex(color);
    this.clearGhostMesh();
    if (mesh && blocks.length && blocks.length <= 80) {
      this.ghostObj = buildShipMesh({ name: 'ghost', blocks });
      this.ghostObj.position.copy(this.ghostObj.userData.offset as THREE.Vector3);
      this.scene.add(this.ghostObj);
    }
  }

  // ---------- per frame ----------

  private pick(): Hover | null {
    if (!this.mouseIn || this.dragging) return null;
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const ray = this.raycaster.ray;
    const box = new THREE.Box3();
    const hit = new THREE.Vector3();
    let best: Hover | null = null;
    let bestD = Infinity;
    for (const b of this.bp.blocks) {
      box.min.set(b.x - 0.5, b.y - 0.5, b.z - 0.5);
      box.max.set(b.x + 0.5, b.y + 0.5, b.z + 0.5);
      if (!ray.intersectBox(box, hit)) continue;
      const d = hit.distanceToSquared(ray.origin);
      if (d >= bestD) continue;
      bestD = d;
      const dx = hit.x - b.x, dy = hit.y - b.y, dz = hit.z - b.z;
      const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
      const n: Cell = ax >= ay && ax >= az ? [Math.sign(dx), 0, 0] : ay >= az ? [0, Math.sign(dy), 0] : [0, 0, Math.sign(dz)];
      best = { block: [b.x, b.y, b.z], place: [b.x + n[0], b.y + n[1], b.z + n[2]], normal: n };
    }
    return best;
  }

  /** Cells of a drag line: from the start cell along whichever axis the cursor ray passes closest to. */
  private dragLine(start: Cell): Cell[] {
    if (!this.mouseIn) return [start];
    this.raycaster.setFromCamera(this.mouse, this.camera);
    const ray = this.raycaster.ray;
    const s = new THREE.Vector3(...start);
    let bestAxis = -1, bestT = 0, bestD = Infinity;
    const pOnRay = new THREE.Vector3(), pOnAxis = new THREE.Vector3();
    for (let a = 0; a < 3; a++) {
      const dir = new THREE.Vector3(a === 0 ? 1 : 0, a === 1 ? 1 : 0, a === 2 ? 1 : 0);
      // closest points between the ray and the axis line through the start cell
      const w0 = ray.origin.clone().sub(s);
      const b = ray.direction.dot(dir), d = ray.direction.dot(w0), e = dir.dot(w0);
      const den = 1 - b * b;
      if (den < 1e-4) continue;
      const tRay = (b * e - d) / den;
      const tAx = (e - b * d) / den;
      if (tRay < 0) continue;
      pOnRay.copy(ray.origin).addScaledVector(ray.direction, tRay);
      pOnAxis.copy(s).addScaledVector(dir, tAx);
      const dist = pOnRay.distanceTo(pOnAxis);
      if (dist < bestD) {
        bestD = dist;
        bestAxis = a;
        bestT = THREE.MathUtils.clamp(Math.round(tAx), -LIMITS.z, LIMITS.z);
      }
    }
    if (bestAxis < 0 || bestD > 1.2 || bestT === 0) return [start];
    const out: Cell[] = [];
    const step = Math.sign(bestT);
    for (let i = 0; i !== bestT + step; i += step) {
      const c: Cell = [...start];
      c[bestAxis] += i;
      out.push(c);
    }
    return out;
  }

  update(dt: number) {
    const input = this.ctx.input;
    const typing = this.ctx.hud.panelOpen;
    const shift = input.down('ShiftLeft') || input.down('ShiftRight');
    const ctrl = input.down('ControlLeft') || input.down('ControlRight') || input.down('MetaLeft');
    const alt = input.down('AltLeft') || input.down('AltRight');

    if (!typing) {
      // part selection
      for (let i = 0; i < 10; i++) if (input.pressed(`Digit${(i + 1) % 10}`) && PART_ORDER[i]) this.select(PART_ORDER[i]);
      const idx = PART_ORDER.indexOf(this.selected);
      if (input.pressed('KeyQ')) this.select(PART_ORDER[(idx + PART_ORDER.length - 1) % PART_ORDER.length]);
      if (input.pressed('KeyE')) this.select(PART_ORDER[(idx + 1) % PART_ORDER.length]);
      if (input.pressed('KeyB')) this.setTool('build');
      if (input.pressed('KeyV')) this.setTool('paint');
      if (input.pressed('KeyR')) shift ? this.turnHovered() : this.rotate();
      if (input.pressed('KeyX')) this.cycleShape();
      if (input.pressed('KeyC') || input.pressed('BracketRight')) this.setPaint(this.paint + 1);
      if (input.pressed('BracketLeft')) this.setPaint(this.paint - 1);
      if (input.pressed('KeyT')) this.cycleStripe();
      if (input.pressed('KeyL')) this.toggleSym(0);
      if (input.pressed('KeyP') && this.hover) this.paintNow(this.paintTargets(this.hover.block, 'brush'));
      if (input.pressed('KeyZ')) shift ? this.redo() : this.undo();
      if (input.pressed('KeyY')) this.redo();
      // camera presets
      if (input.pressed('KeyF') || input.pressed('Numpad1')) this.camGoal = { yaw: 0, pitch: 0.08 };
      if (input.pressed('KeyG') || input.pressed('Numpad3')) this.camGoal = { yaw: Math.PI / 2, pitch: 0.08 };
      if (input.pressed('KeyU') || input.pressed('Numpad7')) this.camGoal = { yaw: Math.PI, pitch: 1.55 };
      if (input.pressed('KeyI') || input.pressed('Numpad5')) this.camGoal = { yaw: 2.4, pitch: 0.45 };

      // camera keys
      const k = (c: string) => (input.down(c) ? 1 : 0);
      const dyaw = (k('ArrowLeft') + k('KeyA') - k('ArrowRight') - k('KeyD')) * dt * 1.6;
      const dpitch = (k('ArrowUp') + k('KeyW') - k('ArrowDown') - k('KeyS')) * dt * 1.2;
      if (dyaw || dpitch) this.camGoal = null;
      this.yaw += dyaw;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dpitch, -0.2, 1.55);
      if (input.wheel) this.dist = THREE.MathUtils.clamp(this.dist * (1 + input.wheel * 0.1), 5, 70);
    }
    if (this.camGoal) {
      // shortest way round
      let dy = this.camGoal.yaw - this.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      const f = 1 - Math.exp(-8 * dt);
      this.yaw += dy * f;
      this.pitch += (this.camGoal.pitch - this.pitch) * f;
      if (Math.abs(dy) < 1e-3 && Math.abs(this.camGoal.pitch - this.pitch) < 1e-3) this.camGoal = null;
    }

    // camera
    const cam = this.camera;
    cam.aspect = this.ctx.renderer.aspect;
    cam.updateProjectionMatrix();
    cam.position.set(
      this.target.x + Math.sin(this.yaw) * Math.cos(this.pitch) * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      this.target.z + Math.cos(this.yaw) * Math.cos(this.pitch) * this.dist,
    );
    cam.lookAt(this.target);
    cam.updateMatrixWorld();

    // hover
    this.hover = typing ? null : this.pick();
    const lmbHeld = input.held(0) && !alt;

    if (!typing && this.tool === 'build') {
      // drag-to-place rows
      if (!this.drag && this.hover && input.clicked(0) && !alt) this.drag = { start: this.hover.place, cells: [this.hover.place] };
      if (this.drag) {
        this.drag.cells = this.dragLine(this.drag.start);
        if (!lmbHeld) {
          const blocks = this.blocksFor(this.drag.cells);
          this.drag = null;
          this.placeBlocks(blocks);
        }
      } else if (this.hover && input.clicked(2)) this.remove(this.hover.block);
    }
    if (!typing && this.tool === 'paint') {
      if (this.hover && input.clicked(2)) this.pickColour(this.hover.block);
      if (this.hover && input.clicked(0) && !alt) {
        const mode = shift ? 'stripe' : ctrl ? 'part' : 'brush';
        if (mode === 'brush') this.stroke = { pushed: false, done: new Set() };
        else this.paintNow(this.paintTargets(this.hover.block, mode));
      }
      if (this.stroke) {
        if (!lmbHeld) this.stroke = null;
        else if (this.hover && !this.stroke.done.has(ckey(this.hover.block))) {
          const st = this.stroke;
          st.done.add(ckey(this.hover.block));
          const changed = this.paintCells(this.paintTargets(this.hover.block, 'brush'), () => {
            if (!st.pushed) this.pushHistory();
            st.pushed = true;
          });
          if (changed) {
            audio.play('click', 0.5);
            this.rebuild();
          }
        }
      }
    }

    // ghost + outline
    const p = PARTS[this.selected];
    if (typing) {
      this.showGhost([], 0, false, 'none');
      this.outline.visible = false;
    } else if (this.tool === 'build' && (this.drag || this.hover)) {
      const cells = this.drag ? this.drag.cells : [this.hover!.place];
      const blocks = this.blocksFor(cells);
      let next = this.bp;
      for (const b of blocks) next = addBlock(next, b);
      const ok = blocks.length > 0 && p.cost * blocks.length <= this.credits && fitsLimits(next);
      const key = `b|${ok}|${JSON.stringify(blocks)}`;
      if (key !== this.ghostKey) {
        this.ghostBlocks = blocks;
        this.ghostOk = ok;
        this.showGhost(blocks, ok ? 0x7dff8a : 0xff4f4f, true, key);
        if (!this.paletteHover) {
          const cost = p.cost * blocks.length;
          this.setDelta(
            blocks.length > 1 ? `Place ${blocks.length} x ${p.name}` : `Place ${p.name}`,
            blocks.length ? shipStats(next) : null,
            ` <span class="${cost > this.credits ? 'bad' : 'muted'}">${n0(cost)} cr</span>`,
          );
        }
      }
      this.outline.visible = !!this.hover;
      if (this.hover) this.outline.position.set(...this.hover.block);
    } else if (this.tool === 'paint' && this.hover) {
      const mode = shift ? 'stripe' : ctrl ? 'part' : 'brush';
      const cells = this.paintTargets(this.hover.block, mode);
      this.showGhost(cells.map(([x, y, z]) => ({ x, y, z, part: 'hull' })), PAINTS[this.paint], false, `p|${mode}|${this.paint}|${JSON.stringify(cells)}`);
      this.outline.visible = true;
      this.outline.position.set(...this.hover.block);
    } else {
      if (this.ghostKey !== 'none' && !this.paletteHover) this.setDelta('', null);
      this.showGhost([], 0, false, 'none');
      this.outline.visible = false;
    }

    // slowly re-aim at the ship centre as it grows
    const bb = bounds(this.bp);
    const c = new THREE.Vector3((bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2, (bb.minZ + bb.maxZ) / 2);
    this.target.lerp(c, 1 - Math.exp(-2 * dt));

    // thruster test: hold Space (or toggle the button) to light the engines; Shift for afterburner
    const firing = this.testFire || (!typing && input.down('Space'));
    if (this.shipObj) {
      const t = performance.now() / 1000;
      const base = this.shipObj.userData.base as THREE.Vector3;
      if (firing) {
        setExhaust(this.shipObj, 1, shift ? 1 : 0, t);
        this.shipObj.position.set(base.x + Math.sin(t * 31) * 0.015, base.y + 0.25 + Math.sin(t * 2.2) * 0.12, base.z);
      } else {
        const exhausts = this.shipObj.userData.exhausts as THREE.Object3D[] | undefined;
        if (exhausts) for (const ex of exhausts) {
          ex.visible = true;
          ex.scale.set(1, 1, 0.2 + Math.random() * 0.08);
        }
        this.shipObj.position.lerp(base, 1 - Math.exp(-6 * dt));
      }
    }
  }

  /** Debug/test hooks (used by the browser smoke checks). */
  debug() {
    return { bp: this.bp, credits: this.credits, sym: this.sym, tool: this.tool, ghost: this.ghostBlocks, ghostOk: this.ghostOk };
  }
}
