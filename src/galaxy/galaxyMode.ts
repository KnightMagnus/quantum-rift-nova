import * as THREE from 'three';
import type { GameCtx, Mode, ModeArgs } from '../core/game';
import { audio } from '../core/audio';
import { FACTIONS, galaxy, distanceLy, systemDetail, nebulae, starLabel, type SystemStub } from '../core/universe';
import { Rng, hash32 } from '../core/rng';
import { shipStats } from '../ship/blueprint';
import { glowTexture } from '../space/planetTexture';
import { WarpTunnel } from '../space/fx';
import { plotRoute } from './route';

// Galaxy map: every system as a chunky pixel point. Drag to orbit, wheel to zoom, hover for info,
// click to select, WARP if it is in range and you have a cell. F toggles faction territory colours.

const ANOMALY_LABEL = { none: 'None', blackhole: 'Black hole', ringworld: 'Ringworld fragment', glitch: 'Glitch world' } as const;

const CSS = `
#gmap-card { position:fixed; right:14px; top:50%; transform:translateY(-50%); width:280px; font-family:"Lucida Console","Courier New",monospace;
  color:#ffb340; background:rgba(14,8,3,.92); border:3px solid #ffb340; box-shadow: inset 0 0 0 3px #000, 0 0 20px rgba(255,140,20,.3);
  padding:10px 14px; letter-spacing:1px; font-size:13px; line-height:1.5; z-index:5; text-shadow:0 0 6px rgba(255,160,40,.5); }
#gmap-card h3 { margin:0 0 6px; font-size:16px; letter-spacing:3px; border-bottom:2px dashed #a8661a; padding-bottom:4px; }
#gmap-card button { font:inherit; color:#140a02; background:#ffb340; border:0; padding:6px 14px; margin:8px 4px 0 0; cursor:pointer; box-shadow:3px 3px 0 #6a1fb0; letter-spacing:3px; }
#gmap-card button:disabled { background:#5a4320; color:#2a1a08; cursor:default; box-shadow:none; }
#gmap-card .bad { color:#ff4f4f; } #gmap-card .good { color:#7dff8a; } #gmap-card .muted { opacity:.6; }
#gmap-tip { position:fixed; pointer-events:none; font-family:"Lucida Console","Courier New",monospace; font-size:12px; color:#ffb340;
  background:rgba(14,8,3,.88); border:2px solid #a8661a; padding:3px 7px; white-space:pre; z-index:5; letter-spacing:1px; }
#gmap-legend { position:fixed; left:14px; bottom:14px; font-family:"Lucida Console","Courier New",monospace; font-size:12px; color:#ffb340;
  background:rgba(14,8,3,.85); border:2px solid #a8661a; padding:6px 10px; z-index:5; line-height:1.5; letter-spacing:1px; pointer-events:auto; }
#gmap-legend button { font:inherit; color:#140a02; background:#ffb340; border:0; padding:2px 8px; cursor:pointer; margin-top:4px; }
`;

export class GalaxyMode implements Mode {
  readonly name = 'galaxy' as const;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 1, 0.5, 5000);

  private systems: SystemStub[] = [];
  private seed = -1;
  private points: THREE.Points | null = null;
  private visited: THREE.Points | null = null;
  private here = new THREE.Group();
  private rangeRing: THREE.LineLoop | null = null;
  private route: THREE.Line | null = null;
  /** Multi-jump route to the selected system when it is out of single-jump range. */
  private hops: number[] | null = null;
  private selMarker: THREE.Sprite;
  private hereMarker: THREE.Sprite;
  private tunnel = new WarpTunnel(0xd8c0ff);
  private factionTint = false;
  private yaw = 0.6;
  private pitch = 0.9;
  private dist = 220;
  private focus = new THREE.Vector3();
  private focusGoal = new THREE.Vector3();
  private hover = -1;
  private selected = -1;
  private dragging = false;
  private dragMoved = 0;
  private lastX = 0;
  private lastY = 0;
  private mouseX = -1;
  private mouseY = -1;
  private card: HTMLDivElement | null = null;
  private tip: HTMLDivElement | null = null;
  private legend: HTMLDivElement | null = null;
  private style: HTMLStyleElement | null = null;
  private warping = -1; // target system id during the warp sequence
  private warpT = 0;
  private listeners: [EventTarget, string, EventListener, boolean][] = [];

  constructor(private ctx: GameCtx) {
    this.scene.background = new THREE.Color(0x05030c);
    this.selMarker = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('#ffffff', 16, true), color: 0xffb340, depthTest: false }));
    this.selMarker.visible = false;
    this.hereMarker = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('#5ae8ff', 16, true), depthTest: false }));
    this.scene.add(this.selMarker, this.hereMarker, this.here, this.tunnel.lines);
  }

  private build() {
    const st = this.ctx.state;
    if (this.seed === st.galaxySeed && this.points) return;
    this.seed = st.galaxySeed;
    this.systems = galaxy(st.galaxySeed);
    this.points?.removeFromParent();
    const n = this.systems.length;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    this.systems.forEach((s, i) => pos.set(s.pos, i * 3));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({ size: 3, sizeAttenuation: false, vertexColors: true }));
    this.scene.add(this.points);
    this.recolor();
    // dust lanes: faint background points along the arms
    const dust = new Float32Array(3000 * 3);
    for (let i = 0; i < 3000; i++) {
      const s = this.systems[i % n];
      dust.set([s.pos[0] + (Math.random() - 0.5) * 18, s.pos[1] + (Math.random() - 0.5) * 4, s.pos[2] + (Math.random() - 0.5) * 18], i * 3);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dust, 3));
    this.scene.add(new THREE.Points(dg, new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, color: 0x3a2a50 })));
    this.buildCore();
    this.buildNebulae();
    this.buildBinaries();
  }

  /** Warm bulge: a dithered glow disc in the galactic plane plus stepped sprites. */
  private buildCore() {
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(170, 48),
      new THREE.MeshBasicMaterial({ map: discTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    disc.rotation.x = -Math.PI / 2;
    disc.renderOrder = -2;
    this.scene.add(disc);
    const layers: [string, number, boolean, number][] = [
      ['#ffc890', 50, false, 0.45],
      ['#fff2d8', 24, true, 0.9],
    ];
    for (const [c, sz, hard, op] of layers) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(c, 32, hard), depthWrite: false, blending: THREE.AdditiveBlending, opacity: op }));
      sp.scale.set(sz, sz * 0.6, 1);
      this.scene.add(sp);
    }
  }

  /** Each nebula: a cloud of big dithered blobs, tinted. */
  private buildNebulae() {
    const nebs = nebulae(this.seed);
    const pos: number[] = [];
    const col: number[] = [];
    const c1 = new THREE.Color(),
      c2 = new THREE.Color();
    for (const n of nebs) {
      const r = new Rng(hash32('nebula-map', this.seed, n.id));
      c1.set(n.color);
      c2.set(n.color2);
      const count = Math.round(40 + n.radius * 6);
      for (let i = 0; i < count; i++) {
        // gaussian-ish blob, flattened toward the disc
        const g = () => (r.next() + r.next() + r.next() - 1.5) / 1.5;
        const x = g() * n.radius,
          y = g() * n.radius * 0.3,
          z = g() * n.radius;
        pos.push(n.center[0] + x, n.center[1] + y, n.center[2] + z);
        const t = r.next();
        const d = Math.hypot(x, y * 2, z) / n.radius;
        const k = Math.max(0.15, 1 - d) * 0.9;
        col.push((c1.r + (c2.r - c1.r) * t) * k, (c1.g + (c2.g - c1.g) * t) * k, (c1.b + (c2.b - c1.b) * t) * k);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 9, sizeAttenuation: true, map: blobTexture(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 }));
    pts.renderOrder = -1;
    this.scene.add(pts);
  }

  /** Small twin-dot glyph beside binary / trinary systems. */
  private buildBinaries() {
    const ids = this.systems.filter((s) => s.stars > 1);
    const pos = new Float32Array(ids.length * 3);
    ids.forEach((s, i) => pos.set(s.pos, i * 3));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.scene.add(new THREE.Points(geo, new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, map: binaryTexture(), transparent: true, depthWrite: false, color: 0xfff2d0 })));
  }

  private recolor() {
    if (!this.points) return;
    const col = (this.points.geometry.attributes.color as THREE.BufferAttribute).array as Float32Array;
    const c = new THREE.Color();
    this.systems.forEach((s, i) => {
      if (this.factionTint) c.set(FACTIONS[s.faction].color);
      else if (s.star === 'X') c.set(0xc04dff);
      else c.set(s.starColor);
      if (s.anomaly === 'glitch' && !this.factionTint) c.set(0x7dff8a);
      col.set([c.r, c.g, c.b], i * 3);
    });
    this.points.geometry.attributes.color.needsUpdate = true;
  }

  private rebuildVisited() {
    this.visited?.removeFromParent();
    const st = this.ctx.state;
    const ids = st.visitedSystems.filter((id) => this.systems[id]);
    const pos = new Float32Array(ids.length * 3);
    ids.forEach((id, i) => pos.set(this.systems[id].pos, i * 3));
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.visited = new THREE.Points(geo, new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, map: ringTexture(), transparent: true, color: 0x7dff8a, depthWrite: false }));
    this.scene.add(this.visited);
  }

  private rebuildRange() {
    this.rangeRing?.removeFromParent();
    const range = shipStats(this.ctx.state.ship).warpRange;
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * range, 0, Math.sin(a) * range));
    }
    this.rangeRing = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x5ae8ff, transparent: true, opacity: 0.7 }));
    this.rangeRing.position.fromArray(this.systems[this.ctx.state.systemId].pos);
    this.scene.add(this.rangeRing);
  }

  enter(_args: ModeArgs): void {
    const ctx = this.ctx;
    this.build();
    this.rebuildVisited();
    this.rebuildRange();
    const here = this.systems[ctx.state.systemId];
    this.focus.fromArray(here.pos);
    this.focusGoal.copy(this.focus);
    this.hereMarker.position.fromArray(here.pos);
    this.hereMarker.visible = true;
    this.selMarker.visible = false;
    this.route?.removeFromParent();
    this.selected = -1;
    this.hops = null;
    this.warping = -1;
    this.tunnel.stop();
    this.dist = 140;
    ctx.input.unlock();
    ctx.hud.clear();
    ctx.hud.showCross(false);
    ctx.hud.showHotbar(false);
    ctx.fx.glitch = 0;
    ctx.fx.tintAmt = 0;
    audio.play('open');

    this.style = document.createElement('style');
    this.style.textContent = CSS;
    document.head.appendChild(this.style);
    this.card = document.createElement('div');
    this.card.id = 'gmap-card';
    this.card.style.display = 'none';
    document.body.appendChild(this.card);
    this.tip = document.createElement('div');
    this.tip.id = 'gmap-tip';
    this.tip.style.display = 'none';
    document.body.appendChild(this.tip);
    this.legend = document.createElement('div');
    this.legend.id = 'gmap-legend';
    document.body.appendChild(this.legend);
    this.renderLegend();
    // a plotted route carries over between jumps: reselect its end so the next stop is ready
    const goal = ctx.state.routeTo;
    if (goal !== undefined) {
      if (goal === ctx.state.systemId || !this.systems[goal]) ctx.state.routeTo = undefined;
      else this.select(goal);
    }

    const canvas = ctx.renderer.canvas;
    const on = (t: EventTarget, type: string, fn: EventListener, capture = false) => {
      t.addEventListener(type, fn, capture);
      this.listeners.push([t, type, fn, capture]);
    };
    // the map needs a free cursor: swallow the canvas click that would grab pointer lock
    on(window, 'click', (e) => {
      if (e.target === canvas) e.stopPropagation();
    }, true);
    on(canvas, 'pointerdown', (e) => {
      const ev = e as PointerEvent;
      this.dragging = true;
      this.dragMoved = 0;
      this.lastX = ev.clientX;
      this.lastY = ev.clientY;
    });
    on(window, 'pointermove', (e) => {
      const ev = e as PointerEvent;
      this.mouseX = ev.clientX;
      this.mouseY = ev.clientY;
      if (!this.dragging) return;
      const dx = ev.clientX - this.lastX,
        dy = ev.clientY - this.lastY;
      this.dragMoved += Math.abs(dx) + Math.abs(dy);
      this.yaw -= dx * 0.006;
      this.pitch = Math.max(0.08, Math.min(1.5, this.pitch + dy * 0.006));
      this.lastX = ev.clientX;
      this.lastY = ev.clientY;
    });
    on(window, 'pointerup', () => {
      if (this.dragging && this.dragMoved < 5 && this.hover >= 0) this.select(this.hover);
      this.dragging = false;
    });
    this.updateCamera(1);
  }

  exit(): void {
    for (const [t, type, fn, capture] of this.listeners) t.removeEventListener(type, fn, capture);
    this.listeners = [];
    this.card?.remove();
    this.tip?.remove();
    this.legend?.remove();
    this.style?.remove();
    this.card = this.tip = this.legend = null;
    this.style = null;
    this.tunnel.stop();
    this.ctx.hud.showCross(true);
  }

  onEscape(): boolean {
    if (this.warping >= 0) return true;
    this.back();
    return true;
  }

  private back() {
    audio.play('close');
    this.ctx.switchMode({ mode: 'space', from: 'load' });
  }

  private renderLegend() {
    if (!this.legend) return;
    const st = this.ctx.state;
    const range = shipStats(st.ship).warpRange;
    const facs = FACTIONS.map((f) => `<span style="color:${f.color}">&#9632;</span> ${f.name}`).join('<br/>');
    this.legend.innerHTML = `GALAXY MAP<br/><span class="muted">drag orbit · wheel zoom · click select</span><br/>
      WARP RANGE ${range.toFixed(1)} ly · CELLS ${st.warpCells}<br/>
      <span style="color:#7dff8a">&#9675;</span> visited &nbsp; <span style="color:#5ae8ff">&#9679;</span> you are here<br/>
      <span style="color:#fff2d0">&#8226;&#8226;</span> binary star &nbsp; <span style="color:#c03c9c">&#9619;</span> nebula<br/>
      ${this.factionTint ? facs + '<br/>' : ''}<button id="gmap-fac">[F] ${this.factionTint ? 'STAR COLOURS' : 'FACTIONS'}</button> <button id="gmap-back">[G] BACK</button>`;
    this.legend.querySelector('#gmap-fac')!.addEventListener('click', () => this.toggleFaction());
    this.legend.querySelector('#gmap-back')!.addEventListener('click', () => this.back());
  }

  private toggleFaction() {
    this.factionTint = !this.factionTint;
    this.recolor();
    this.renderLegend();
    audio.play('tab');
  }

  private describe(id: number): string {
    const st = this.ctx.state;
    const s = this.systems[id];
    const here = this.systems[st.systemId];
    const d = distanceLy(s, here);
    const det = systemDetail(st.galaxySeed, id);
    const planets = det.bodies.filter((b) => b.kind !== 'moon').length;
    const moons = det.bodies.length - planets;
    const visited = st.visitedSystems.includes(id);
    const danger = '#'.repeat(Math.round(s.danger * 5)).padEnd(5, '.');
    const ringed = det.bodies.filter((b) => b.rings).length;
    const rings = det.asteroidBelts.filter((b) => b.kind === 'ring').length;
    const fields = det.asteroidBelts.length - rings;
    const neb = s.nebula >= 0 ? nebulae(st.galaxySeed)[s.nebula] : null;
    const starTxt = s.star === 'X' ? 'BLACK HOLE' : s.stars === 3 ? `TRINARY ${starLabel(det)}` : s.stars === 2 ? `BINARY ${starLabel(det)}` : 'CLASS ' + s.star;
    const arch = [...new Set(det.stations.map((x) => x.archetype))].join(', ');
    return [
      `STAR     ${s.stars > 1 ? '<span class="good">&#9679;&#9679;</span> ' : ''}${starTxt}`,
      `FACTION  <span style="color:${FACTIONS[s.faction].color}">${FACTIONS[s.faction].name}</span>`,
      `ECONOMY  ${s.economy}`,
      `DANGER   <span class="${s.danger > 0.5 ? 'bad' : ''}">${danger}</span>`,
      `ANOMALY  ${s.anomaly === 'none' ? 'None' : '<span class="good">' + ANOMALY_LABEL[s.anomaly] + '</span>'}`,
      `BODIES   ${planets} planet${planets === 1 ? '' : 's'}, ${moons} moon${moons === 1 ? '' : 's'}`,
      ringed ? `RINGS    <span style="color:#e8d0a0">(o)</span> ${ringed} ringed world${ringed === 1 ? '' : 's'}` : `RINGS    <span class="muted">none</span>`,
      det.asteroidBelts.length
        ? `ROCKS    <span style="color:#c8b89a">.:.</span> ${[rings ? `${rings} belt${rings === 1 ? '' : 's'}` : '', fields ? `${fields} cluster${fields === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ')}`
        : `ROCKS    <span class="muted">none</span>`,
      neb ? `NEBULA   <span style="color:${neb.color2}">${neb.name}</span>` : '',
      `STATIONS ${det.stations.length} <span class="muted">(${arch})</span>`,
      `DISTANCE ${d.toFixed(1)} ly`,
      visited ? '<span class="good">VISITED</span>' : '<span class="muted">UNEXPLORED</span>',
    ]
      .filter(Boolean)
      .join('<br/>');
  }

  private select(id: number) {
    const st = this.ctx.state;
    this.selected = id;
    audio.play('lock');
    const s = this.systems[id];
    this.focusGoal.fromArray(s.pos);
    this.selMarker.visible = true;
    this.selMarker.position.fromArray(s.pos);
    // route line
    this.route?.removeFromParent();
    const here = this.systems[st.systemId];
    const range = shipStats(st.ship).warpRange;
    this.hops = id !== st.systemId && distanceLy(s, here) > range ? plotRoute(this.systems, st.systemId, id, range) : null;
    const pts = [here, ...(this.hops ?? [id]).map((h) => this.systems[h])].map((x) => new THREE.Vector3(...x.pos));
    this.route = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: this.hops ? 0x5ae8ff : 0xffb340, dashSize: 2, gapSize: 2 }));
    this.route.computeLineDistances();
    this.scene.add(this.route);
    this.renderCard();
  }

  private renderCard() {
    if (!this.card || this.selected < 0) return;
    const st = this.ctx.state;
    const id = this.selected;
    const s = this.systems[id];
    const stats = shipStats(st.ship);
    const d = distanceLy(s, this.systems[st.systemId]);
    let reason = '';
    const hops = this.hops;
    if (id === st.systemId) reason = 'You are here.';
    else if (stats.warpRange <= 0) reason = 'No warp coil fitted.';
    else if (d > stats.warpRange && !hops) reason = `Out of range (${stats.warpRange.toFixed(1)} ly), and no chain of jumps reaches it. A longer warp drive would.`;
    else if (st.warpCells < 1) reason = 'No warp cells. Buy them at a station.';
    const first = hops ? hops[0] : id;
    let ok = '<span class="good">In range. Uses 1 warp cell.</span>';
    if (hops) {
      ok = `<span class="good">Route: ${hops.length} jumps, ${hops.length} warp cells${st.warpCells < hops.length ? ` (you have ${st.warpCells})` : ''}.</span><br/><span class="muted">First stop ${this.systems[first].name}. The route stays plotted, so the map picks the next stop for you.</span>`;
    }
    this.card.style.display = '';
    this.card.innerHTML = `<h3>${s.name.toUpperCase()}</h3>${this.describe(id)}<br/>
      ${reason ? `<span class="bad">${reason}</span><br/>` : ok + '<br/>'}
      <button id="gmap-warp"${reason ? ' disabled' : ''}>${hops ? 'WARP TO FIRST STOP' : 'WARP'}</button>`;
    this.card.querySelector('#gmap-warp')!.addEventListener('click', () => this.warp(first));
  }

  private warp(id: number) {
    const st = this.ctx.state;
    if (this.warping >= 0) return;
    st.warpCells -= 1;
    st.stats.jumps++;
    st.routeTo = this.hops && this.selected >= 0 && this.selected !== id ? this.selected : undefined;
    this.warping = id;
    this.warpT = 0;
    this.tunnel.start();
    this.selMarker.visible = false;
    this.hereMarker.visible = false;
    const far = distanceLy(this.systems[id], this.systems[st.systemId]) > 25;
    audio.play(far ? 'jumpfar' : 'jump');
    if (this.card) this.card.style.display = 'none';
    if (this.tip) this.tip.style.display = 'none';
  }

  update(dt: number): void {
    const ctx = this.ctx;
    const input = ctx.input;
    if (this.warping >= 0) {
      this.warpT += dt;
      const k = Math.min(1, this.warpT / 2.4);
      // dive toward the target with streaking stars
      this.focus.lerp(this.focusGoal.fromArray(this.systems[this.warping].pos), 1 - Math.exp(-3 * dt));
      this.dist = Math.max(4, this.dist * Math.exp(-2.2 * dt));
      this.updateCamera(dt);
      this.tunnel.lines.position.copy(this.camera.position);
      this.tunnel.lines.quaternion.copy(this.camera.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
      this.tunnel.update(dt, Math.min(1, k * 1.5));
      ctx.fx.flash = Math.max(0, (k - 0.7) / 0.3);
      ctx.fx.shake = k * 1.5;
      if (k >= 1) {
        const from = ctx.state.systemId;
        const to = this.warping;
        this.warping = -1;
        ctx.setSystem(to);
        ctx.fx.shake = 0;
        ctx.switchMode({ mode: 'space', from: 'warp', fromSystem: from });
      }
      return;
    }
    if (input.locked) input.unlock();
    if (input.pressed('KeyG') && !ctx.hud.panelOpen) {
      this.back();
      return;
    }
    if (input.pressed('KeyF')) this.toggleFaction();
    if (input.wheel) this.dist = Math.max(15, Math.min(700, this.dist * Math.pow(1.15, input.wheel)));
    if (input.down('KeyA')) this.yaw += dt * 1.2;
    if (input.down('KeyD')) this.yaw -= dt * 1.2;
    if (input.down('KeyW')) this.dist = Math.max(15, this.dist * Math.exp(-dt * 1.5));
    if (input.down('KeyS')) this.dist = Math.min(700, this.dist * Math.exp(dt * 1.5));
    if (input.pressed('Enter') && this.selected >= 0) {
      const btn = this.card?.querySelector('#gmap-warp') as HTMLButtonElement | null;
      if (btn && !btn.disabled) this.warp(this.hops ? this.hops[0] : this.selected);
    }
    this.focus.lerp(this.focusGoal, 1 - Math.exp(-4 * dt));
    this.updateCamera(dt);
    this.pickHover();
    const pulse = 3 + Math.sin(performance.now() / 200) * 1.2;
    this.hereMarker.scale.setScalar((pulse * this.dist) / 300);
    this.selMarker.scale.setScalar((5 * this.dist) / 300);
    ctx.hud.setLeft('');
  }

  private updateCamera(_dt: number) {
    const c = this.camera;
    c.aspect = innerWidth / innerHeight;
    c.updateProjectionMatrix();
    c.position.set(Math.cos(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.sin(this.yaw) * Math.cos(this.pitch)).multiplyScalar(this.dist).add(this.focus);
    c.up.set(0, 1, 0);
    c.lookAt(this.focus);
  }

  private pickHover() {
    if (!this.tip || this.mouseX < 0 || this.dragging) return;
    const v = new THREE.Vector3();
    let best = -1,
      bd = 12 * 12;
    for (let i = 0; i < this.systems.length; i++) {
      v.fromArray(this.systems[i].pos).project(this.camera);
      if (v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * innerWidth,
        sy = (-v.y * 0.5 + 0.5) * innerHeight;
      const d = (sx - this.mouseX) ** 2 + (sy - this.mouseY) ** 2;
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    if (best !== this.hover) {
      this.hover = best;
      if (best >= 0) audio.play('hover', 0.5);
    }
    if (best < 0) {
      this.tip.style.display = 'none';
      return;
    }
    const s = this.systems[best];
    const st = this.ctx.state;
    const d = distanceLy(s, this.systems[st.systemId]);
    const range = shipStats(st.ship).warpRange;
    this.tip.style.display = '';
    this.tip.textContent = `${s.name}  ${s.star === 'X' ? 'BH' : s.star}${s.stars > 1 ? (s.stars === 3 ? ' TRINARY' : ' BINARY') : ''}  ${d.toFixed(1)} ly${d <= range && best !== st.systemId ? '  IN RANGE' : ''}\n${FACTIONS[s.faction].name} · ${s.economy}${s.anomaly !== 'none' ? ' · ' + ANOMALY_LABEL[s.anomaly] : ''}${s.nebula >= 0 ? ' · nebula' : ''}${st.visitedSystems.includes(best) ? ' · visited' : ''}`;
    this.tip.style.left = this.mouseX + 14 + 'px';
    this.tip.style.top = this.mouseY + 10 + 'px';
  }
}

let ringTex: THREE.CanvasTexture | null = null;
function ringTexture(): THREE.CanvasTexture {
  if (ringTex) return ringTex;
  const c = document.createElement('canvas');
  c.width = c.height = 9;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  for (let y = 0; y < 9; y++)
    for (let x = 0; x < 9; x++) {
      const d = Math.max(Math.abs(x - 4), Math.abs(y - 4));
      if (d === 4 && !(Math.abs(x - 4) === 4 && Math.abs(y - 4) === 4)) g.fillRect(x, y, 1, 1);
    }
  ringTex = new THREE.CanvasTexture(c);
  ringTex.magFilter = ringTex.minFilter = THREE.NearestFilter;
  ringTex.generateMipmaps = false;
  return ringTex;
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const pixTex = (c: HTMLCanvasElement) => {
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false;
  return t;
};

let blobTex: THREE.CanvasTexture | null = null;
/** Dithered round blob: alpha falls off in Bayer-dithered steps (pixel-art volume puff). */
function blobTexture(): THREE.CanvasTexture {
  if (blobTex) return blobTex;
  const S = 16;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const d = Math.hypot(x + 0.5 - S / 2, y + 0.5 - S / 2) / (S / 2);
      const a = Math.max(0, 1 - d);
      const on = a * a * 1.4 > (BAYER[(y & 3) * 4 + (x & 3)] + 0.5) / 16;
      const o = (y * S + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = on ? 255 : 0;
    }
  g.putImageData(img, 0, 0);
  return (blobTex = pixTex(c));
}

let discTex: THREE.CanvasTexture | null = null;
/** Galactic disc glow: warm centre fading out in dithered rings. */
function discTexture(): THREE.CanvasTexture {
  if (discTex) return discTex;
  // fine enough that texels stay below the pixel grid: the renderer's own dither does the stepping
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const d = Math.hypot(x + 0.5 - S / 2, y + 0.5 - S / 2) / (S / 2);
      // smooth falloff: the post pass gamma-lifts and dithers it, so keep the tail tiny and let it fade to dots
      const lv = Math.exp(-d * 8) * 0.9 * Math.max(0, 1 - d);
      const o = (y * S + x) * 4;
      img.data[o] = 255;
      img.data[o + 1] = 150 + 90 * Math.max(0, 1 - d * 2);
      img.data[o + 2] = 90 + 120 * Math.max(0, 1 - d * 3);
      img.data[o + 3] = Math.min(255, Math.round(lv * 200));
    }
  g.putImageData(img, 0, 0);
  return (discTex = pixTex(c));
}

let binTex: THREE.CanvasTexture | null = null;
/** Two small dots offset from the system point (drawn over it). */
function binaryTexture(): THREE.CanvasTexture {
  if (binTex) return binTex;
  const c = document.createElement('canvas');
  c.width = c.height = 9;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(6, 1, 2, 2);
  g.fillRect(7, 4, 1, 1);
  return (binTex = pixTex(c));
}
