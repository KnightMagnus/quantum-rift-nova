import * as THREE from 'three';
import type { GameCtx, Mode, ModeArgs } from '../core/game';
import type { ShipBlueprint, ShipPartId, ShipStats } from './types';
import { audio } from '../core/audio';
import {
  LIMITS, PAINTS, PARTS, PART_ORDER, PREMADES, addBlock, blockAt, blockDir, blueprintValue, bounds, cloneBlueprint,
  dirVector, removeBlock, shipStats,
} from './blueprint';
import { buildShipMesh, disposeShipMesh } from './shipMesh';

// Block-by-block ship editor over a hangar floor. Orbit camera, raycast against block boxes,
// live stats. Credits are spent on a working copy and committed when you leave with a valid ship.

const REFUND = 0.7;
const TRADE_IN = 0.7;
const DIR_NAMES = ['right', 'left', 'up', 'down', 'forward', 'back'];

const CSS = `
#sy { position:absolute; inset:0; pointer-events:none; }
#sy .box { pointer-events:auto; }
#sy .pal { position:absolute; left:12px; top:12px; width:250px; max-height:calc(100vh - 90px); overflow:auto; }
#sy .pal div { padding:2px 4px; cursor:pointer; display:flex; justify-content:space-between; gap:6px; }
#sy .pal div:hover { background:rgba(255,179,64,.12); }
#sy .pal div.sel { background:var(--amber); color:#140a02; text-shadow:none; }
#sy .pal div.poor { opacity:.45; }
#sy .pal i { display:inline-block; width:10px; height:10px; margin-right:6px; border:1px solid #000; vertical-align:-1px; }
#sy .st { position:absolute; right:12px; top:12px; width:290px; white-space:pre; line-height:1.35; max-height:calc(100vh - 90px); overflow:auto; }
#sy .st .bad { color:var(--red); text-shadow:0 0 6px var(--red); white-space:normal; }
#sy .st .good { color:var(--green); }
#sy .st .cy { color:var(--cyan); }
#sy .st .muted { opacity:.6; white-space:normal; }
#sy .bar { position:absolute; left:50%; bottom:12px; transform:translateX(-50%); display:flex; gap:4px; align-items:center; white-space:nowrap; }
#sy button { font:inherit; color:#140a02; background:var(--amber); border:0; padding:4px 10px; cursor:pointer; box-shadow:2px 2px 0 #000; letter-spacing:1px; }
#sy button:hover { background:#ffd27a; }
#sy .help { font-size:11px; opacity:.75; }
`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n0 = (v: number) => Math.round(v).toLocaleString('en-US');
const n1 = (v: number) => (Math.round(v * 10) / 10).toString();

interface Hover {
  block: [number, number, number];
  place: [number, number, number];
}

export class ShipyardMode implements Mode {
  readonly name = 'shipyard' as const;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 600);

  private bp: ShipBlueprint = { name: '', blocks: [] };
  private stats!: ShipStats;
  private credits = 0;
  private station = 0;
  private selected: ShipPartId = 'hull';
  private dirs: Partial<Record<ShipPartId, number>> = {};
  private paint = 0;
  private history: { bp: ShipBlueprint; credits: number }[] = [];

  private shipObj: THREE.Group | null = null;
  private ghost: THREE.Group;
  private ghostBox: THREE.Mesh;
  private ghostArrow: THREE.Mesh;
  private outline: THREE.LineSegments;
  private hover: Hover | null = null;
  private floor: THREE.Mesh;

  private yaw = 2.4;
  private pitch = 0.45;
  private dist = 18;
  private target = new THREE.Vector3();
  private mouse = new THREE.Vector2(0, 0);
  private mouseIn = false;
  private dragging = false;
  private raycaster = new THREE.Raycaster();

  private ui: HTMLDivElement | null = null;
  private style: HTMLStyleElement | null = null;
  private palEl!: HTMLDivElement;
  private stEl!: HTMLDivElement;
  private listeners: [EventTarget, string, EventListener][] = [];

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

    this.ghost = new THREE.Group();
    this.ghostBox = new THREE.Mesh(
      new THREE.BoxGeometry(1.04, 1.04, 1.04),
      new THREE.MeshBasicMaterial({ color: 0x7dff8a, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    this.ghostBox.add(new THREE.LineSegments(new THREE.EdgesGeometry(this.ghostBox.geometry), new THREE.LineBasicMaterial({ color: 0xffffff })));
    this.ghostArrow = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 0.5), new THREE.MeshBasicMaterial({ color: 0xff8a2a }));
    this.ghost.add(this.ghostBox, this.ghostArrow);
    this.ghost.renderOrder = 5;
    this.scene.add(this.ghost);

    this.outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(1.06, 1.06, 1.06)),
      new THREE.LineBasicMaterial({ color: 0xffb340 }),
    );
    this.scene.add(this.outline);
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
      seg.position.set(Math.cos(a) * 10, 0.03, Math.sin(a) * 10);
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
    this.bp = cloneBlueprint(this.ctx.state.ship);
    this.credits = this.ctx.state.credits;
    this.history = [];
    this.ctx.input.unlock();
    this.ctx.hud.clear();
    this.ctx.hud.showCross(false);
    this.ctx.hud.showHotbar(false);
    this.buildUI();
    this.rebuild(true);
    audio.setAmbient('station');

    const canvas = this.ctx.input.canvas;
    this.on(canvas, 'mousemove', (e) => {
      const m = e as MouseEvent;
      const r = canvas.getBoundingClientRect();
      this.mouse.set(((m.clientX - r.left) / r.width) * 2 - 1, -((m.clientY - r.top) / r.height) * 2 + 1);
      this.mouseIn = true;
      if (this.dragging) {
        this.yaw -= m.movementX * 0.008;
        this.pitch = THREE.MathUtils.clamp(this.pitch + m.movementY * 0.006, -0.2, 1.45);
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
    for (const [t, n, f] of this.listeners) t.removeEventListener(n, f);
    this.listeners = [];
    this.ui?.remove();
    this.style?.remove();
    this.ui = null;
    this.style = null;
    if (this.shipObj) {
      this.scene.remove(this.shipObj);
      disposeShipMesh(this.shipObj);
      this.shipObj = null;
    }
    this.ctx.hud.showCross(true);
    this.ctx.hud.showHotbar(true);
  }

  onEscape(): boolean {
    this.tryExit();
    return true;
  }

  private on(t: EventTarget, n: string, f: EventListener) {
    t.addEventListener(n, f);
    this.listeners.push([t, n, f]);
  }

  // ---------- UI ----------

  private buildUI() {
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.appendChild(this.style);
    const ui = document.createElement('div');
    ui.id = 'sy';
    ui.innerHTML = `<div class="pal box"></div><div class="st box"></div>
      <div class="bar box">
        <button data-a="rotate">[R] Rotate</button><button data-a="paint">[C] Paint</button><button data-a="undo">[Z] Undo</button>
        <button data-a="premade">Shipyard stock</button><button data-a="rename">Rename</button><button data-a="exit">[ESC] Launch bay</button>
      </div>`;
    this.ctx.hud.root.appendChild(ui);
    this.ui = ui;
    this.palEl = ui.querySelector('.pal') as HTMLDivElement;
    this.stEl = ui.querySelector('.st') as HTMLDivElement;
    this.palEl.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest('[data-p]')?.getAttribute('data-p') as ShipPartId | null;
      if (id) this.select(id);
    });
    ui.querySelector('.bar')!.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).getAttribute('data-a');
      if (a === 'rotate') this.rotate();
      else if (a === 'paint') this.cyclePaint();
      else if (a === 'undo') this.undo();
      else if (a === 'premade') this.openPremades();
      else if (a === 'rename') this.rename();
      else if (a === 'exit') this.tryExit();
    });
  }

  private renderPalette() {
    this.palEl.innerHTML =
      `<div class="muted" style="cursor:default">PARTS  <span>credits ${n0(this.credits)}</span></div>` +
      PART_ORDER.map((id, i) => {
        const p = PARTS[id];
        const key = i < 9 ? `${i + 1}` : i === 9 ? '0' : ' ';
        const sw = p.paintable ? PAINTS[this.paint] : p.colors[0];
        const cls = [id === this.selected ? 'sel' : '', p.cost > this.credits ? 'poor' : ''].join(' ');
        return `<div data-p="${id}" class="${cls}"><span>${key} <i style="background:#${sw.toString(16).padStart(6, '0')}"></i>${p.name}</span><span>${p.cost}</span></div>`;
      }).join('') +
      `<div class="help" style="cursor:default;display:block">LMB place · RMB remove (${REFUND * 100}% back)<br>MMB / Alt+drag orbit · wheel zoom<br>Q/E part · Shift+R turn hovered · P paint hovered</div>`;
  }

  private renderStats() {
    const s = this.stats;
    const p = PARTS[this.selected];
    const bb = bounds(this.bp);
    const dir = p.directional ? ` · faces ${DIR_NAMES[this.dirFor(this.selected)]}` : '';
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
      `hover lift ${Math.round(s.lift * 100)}%`,
      `cargo ${s.cargo}  fuel ${s.fuelCap}  hull ${s.hullHp}`,
      `shield ${n0(s.shield)}  guns ${n0(s.firepower)}  scan ${n0(s.scanRange)}`,
      '',
      s.valid ? '<span class="good">FLIGHT READY</span>' : '<span class="bad">CANNOT LAUNCH</span>',
      ...s.problems.map((pr) => `<div class="bad">! ${esc(pr)}</div>`),
      '',
      `<span class="cy">${p.name}</span> ${p.cost} cr${dir}`,
      `<div class="muted">${esc(p.description)}</div>`,
    ];
    this.stEl.innerHTML = lines.join('\n');
  }

  // ---------- editing ----------

  private dirFor(part: ShipPartId) {
    return this.dirs[part] ?? PARTS[part].defaultDir ?? 5;
  }

  private select(id: ShipPartId) {
    if (this.selected === id) return;
    this.selected = id;
    audio.play('tab');
    this.renderPalette();
    this.renderStats();
  }

  private rotate() {
    if (!PARTS[this.selected].directional) return;
    this.dirs[this.selected] = (this.dirFor(this.selected) + 1) % 6;
    audio.play('click');
    this.renderStats();
  }

  private cyclePaint() {
    this.paint = (this.paint + 1) % PAINTS.length;
    audio.play('click');
    this.renderPalette();
  }

  private pushHistory() {
    this.history.push({ bp: cloneBlueprint(this.bp), credits: this.credits });
    if (this.history.length > 100) this.history.shift();
  }

  private undo() {
    const h = this.history.pop();
    if (!h) return;
    this.bp = h.bp;
    this.credits = h.credits;
    audio.play('close');
    this.rebuild();
  }

  private place(cell: [number, number, number]) {
    const p = PARTS[this.selected];
    if (blockAt(this.bp, ...cell)) return;
    if (p.cost > this.credits) {
      this.warn(`Need ${p.cost} cr for a ${p.name}`);
      return;
    }
    const next = addBlock(this.bp, {
      x: cell[0], y: cell[1], z: cell[2], part: this.selected,
      dir: p.directional ? this.dirFor(this.selected) : undefined,
      color: p.paintable ? this.paint : undefined,
    });
    const bb = bounds(next);
    if (bb.sx > LIMITS.x || bb.sy > LIMITS.y || bb.sz > LIMITS.z) {
      this.warn(`Frame limit is ${LIMITS.x}x${LIMITS.y}x${LIMITS.z}`);
      return;
    }
    this.pushHistory();
    this.bp = next;
    this.credits -= p.cost;
    audio.play('place');
    this.rebuild();
  }

  private remove(cell: [number, number, number]) {
    const b = blockAt(this.bp, ...cell);
    if (!b) return;
    if (this.bp.blocks.length <= 1) {
      this.warn('Keep at least one block');
      return;
    }
    this.pushHistory();
    this.bp = removeBlock(this.bp, ...cell);
    this.credits += Math.floor(PARTS[b.part].cost * REFUND);
    audio.play('mine');
    this.rebuild();
  }

  private turnHovered() {
    if (!this.hover) return;
    const b = blockAt(this.bp, ...this.hover.block);
    if (!b || !PARTS[b.part].directional) return;
    this.pushHistory();
    this.bp = addBlock(this.bp, { ...b, dir: (blockDir(b) + 1) % 6 });
    audio.play('click');
    this.rebuild();
  }

  private paintHovered() {
    if (!this.hover) return;
    const b = blockAt(this.bp, ...this.hover.block);
    if (!b || !PARTS[b.part].paintable || b.color === this.paint) return;
    this.pushHistory();
    this.bp = addBlock(this.bp, { ...b, color: this.paint });
    audio.play('click');
    this.rebuild();
  }

  private rename() {
    const name = window.prompt('Ship name', this.bp.name)?.trim();
    if (!name) return;
    this.bp = { ...this.bp, name: name.slice(0, 24) };
    this.renderStats();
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

  private rebuild(recenter = false) {
    this.stats = shipStats(this.bp);
    if (this.shipObj) {
      this.scene.remove(this.shipObj);
      disposeShipMesh(this.shipObj);
    }
    this.shipObj = buildShipMesh(this.bp);
    // place so blueprint coords == world coords
    this.shipObj.position.copy(this.shipObj.userData.offset as THREE.Vector3);
    this.scene.add(this.shipObj);
    const bb = bounds(this.bp);
    this.floor.position.y = bb.minY - 2.5;
    (this.floor.userData.pad as THREE.Object3D).position.y = this.floor.position.y;
    if (recenter) {
      this.target.set((bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2, (bb.minZ + bb.maxZ) / 2);
      this.dist = THREE.MathUtils.clamp(Math.hypot(bb.sx, bb.sy, bb.sz) * 1.6 + 4, 8, 60);
    }
    this.renderPalette();
    this.renderStats();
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
      const n: [number, number, number] =
        ax >= ay && ax >= az ? [Math.sign(dx), 0, 0] : ay >= az ? [0, Math.sign(dy), 0] : [0, 0, Math.sign(dz)];
      best = { block: [b.x, b.y, b.z], place: [b.x + n[0], b.y + n[1], b.z + n[2]] };
    }
    return best;
  }

  update(dt: number) {
    const input = this.ctx.input;
    const typing = this.ctx.hud.panelOpen;

    if (!typing) {
      // part selection
      for (let i = 0; i < 10; i++) if (input.pressed(`Digit${(i + 1) % 10}`) && PART_ORDER[i]) this.select(PART_ORDER[i]);
      const idx = PART_ORDER.indexOf(this.selected);
      if (input.pressed('KeyQ')) this.select(PART_ORDER[(idx + PART_ORDER.length - 1) % PART_ORDER.length]);
      if (input.pressed('KeyE')) this.select(PART_ORDER[(idx + 1) % PART_ORDER.length]);
      const shift = input.down('ShiftLeft') || input.down('ShiftRight');
      if (input.pressed('KeyR')) shift ? this.turnHovered() : this.rotate();
      if (input.pressed('KeyC')) this.cyclePaint();
      if (input.pressed('KeyP')) this.paintHovered();
      if (input.pressed('KeyZ')) this.undo();

      // camera keys
      const k = (c: string) => (input.down(c) ? 1 : 0);
      this.yaw += (k('ArrowLeft') + k('KeyA') - k('ArrowRight') - k('KeyD')) * dt * 1.6;
      this.pitch = THREE.MathUtils.clamp(this.pitch + (k('ArrowUp') + k('KeyW') - k('ArrowDown') - k('KeyS')) * dt * 1.2, -0.2, 1.45);
      if (input.wheel) this.dist = THREE.MathUtils.clamp(this.dist * (1 + input.wheel * 0.1), 5, 70);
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

    // hover + ghost
    this.hover = typing ? null : this.pick();
    const p = PARTS[this.selected];
    if (this.hover) {
      const [px, py, pz] = this.hover.place;
      this.ghost.visible = true;
      this.ghost.position.set(px, py, pz);
      const next = bounds(addBlock(this.bp, { x: px, y: py, z: pz, part: this.selected }));
      const ok = p.cost <= this.credits && next.sx <= LIMITS.x && next.sy <= LIMITS.y && next.sz <= LIMITS.z;
      (this.ghostBox.material as THREE.MeshBasicMaterial).color.setHex(ok ? (p.paintable ? PAINTS[this.paint] : p.colors[1]) : 0xff4f4f);
      this.ghostArrow.visible = p.directional;
      if (p.directional) {
        const [dx, dy, dz] = dirVector(this.dirFor(this.selected));
        const v = new THREE.Vector3(dx, dy, dz);
        this.ghostArrow.position.copy(v).multiplyScalar(0.7);
        this.ghostArrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), v);
      }
      this.outline.visible = true;
      this.outline.position.set(...this.hover.block);
    } else {
      this.ghost.visible = false;
      this.outline.visible = false;
    }

    if (!typing && this.hover && !input.down('AltLeft') && !input.down('AltRight')) {
      if (input.clicked(0)) this.place(this.hover.place);
      else if (input.clicked(2)) this.remove(this.hover.block);
    }

    // slowly re-aim at the ship centre as it grows
    const bb = bounds(this.bp);
    const c = new THREE.Vector3((bb.minX + bb.maxX) / 2, (bb.minY + bb.maxY) / 2, (bb.minZ + bb.maxZ) / 2);
    this.target.lerp(c, 1 - Math.exp(-2 * dt));

    // idle flame flicker on the pad
    const exhausts = this.shipObj?.userData.exhausts as THREE.Object3D[] | undefined;
    if (exhausts) for (const ex of exhausts) ex.scale.z = 0.2 + Math.random() * 0.08;
  }
}
