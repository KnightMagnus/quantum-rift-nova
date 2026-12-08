// Cassette-futurist HUD: chunky amber CRT readouts in plain DOM. No images, no fonts to load.

const CSS = `
:root { --amber:#ffb340; --amber-dim:#a8661a; --cyan:#5ae8ff; --red:#ff4f4f; --green:#7dff8a; --bg:rgba(18,10,4,.78); }
#hud { position:fixed; inset:0; pointer-events:none; font-family: "Lucida Console", "Courier New", monospace; color:var(--amber);
  text-shadow: 0 0 6px rgba(255,160,40,.55); font-size:14px; letter-spacing:1px; image-rendering:pixelated; user-select:none; }
#hud .box { background:var(--bg); border:2px solid var(--amber-dim); box-shadow: inset 0 0 0 2px #000, 0 0 12px rgba(255,140,20,.18); padding:6px 10px; }
#hud .tl { position:absolute; left:12px; top:12px; min-width:260px; white-space:pre; line-height:1.35; }
#hud .tr { position:absolute; right:12px; top:12px; text-align:right; white-space:pre; line-height:1.35; }
#hud .bars { position:absolute; left:12px; bottom:12px; width:220px; }
#hud .bar { height:10px; border:2px solid var(--amber-dim); margin:3px 0 7px; background:#120a04; position:relative; }
#hud .bar > i { position:absolute; left:0; top:0; bottom:0; background:repeating-linear-gradient(90deg,var(--amber) 0 6px, transparent 6px 8px); }
#hud .bar.cyan > i { background:repeating-linear-gradient(90deg,var(--cyan) 0 6px, transparent 6px 8px); }
#hud .bar.red > i { background:repeating-linear-gradient(90deg,var(--red) 0 6px, transparent 6px 8px); }
#hud .label { font-size:11px; opacity:.85; }
#hud .cross { position:absolute; left:50%; top:50%; width:18px; height:18px; margin:-9px 0 0 -9px; }
#hud .cross:before, #hud .cross:after { content:''; position:absolute; background:var(--amber); box-shadow:0 0 4px var(--amber); }
#hud .cross:before { left:8px; top:0; width:2px; height:18px; } #hud .cross:after { top:8px; left:0; height:2px; width:18px; }
#hud .hotbar { position:absolute; bottom:12px; left:50%; transform:translateX(-50%); display:flex; gap:4px; }
#hud .slot { width:46px; height:46px; border:2px solid var(--amber-dim); background:var(--bg); position:relative; font-size:10px; text-align:center; }
#hud .slot.sel { border-color:var(--amber); box-shadow:0 0 10px var(--amber); }
#hud .slot canvas { width:28px; height:28px; image-rendering:pixelated; margin-top:4px; }
#hud .slot b { position:absolute; right:3px; bottom:1px; font-weight:normal; }
#hud .prompt { position:absolute; left:50%; top:60%; transform:translateX(-50%); }
#hud .toasts { position:absolute; left:50%; top:max(132px, 25%); transform:translateX(-50%); display:flex; flex-direction:column; align-items:center; gap:6px; }
#hud .toast { animation: tin .25s steps(4); }
#hud .center { position:absolute; left:50%; top:40%; transform:translate(-50%,-50%); font-size:28px; letter-spacing:6px; text-align:center; }
#hud .guide { position:absolute; right:12px; top:140px; max-width:320px; white-space:normal; line-height:1.35; font-size:12px; }
#hud .guide b { color:var(--cyan); font-weight:normal; }
#hud .compass { position:absolute; left:50%; bottom:70px; transform:translateX(-50%); width:440px; height:34px; overflow:hidden; padding:0; }
#hud .compass i { position:absolute; top:4px; font-style:normal; transform:translateX(-50%); font-size:12px; line-height:1; text-align:center; white-space:nowrap; }
#hud .compass i.tick { opacity:.5; } #hud .compass i.card { color:#fff3d0; }
#hud .compass i small { display:block; font-size:9px; opacity:.85; margin-top:3px; }
#hud .compass:after { content:''; position:absolute; left:50%; top:0; bottom:0; width:2px; margin-left:-1px; background:var(--amber-dim); opacity:.6; }
#hud .warn { color:var(--red); text-shadow:0 0 8px var(--red); }
/* narrow screens: toasts would cover the info boxes up top, so they stack above the compass instead */
@media (max-width:1280px) { #hud .toasts { top:auto; bottom:116px; } #hud .toasts > :nth-last-child(n+4) { display:none; } #hud .prompt { top:calc(50% + 22px); } }
@media (max-width:1040px) { #hud .bars { width:180px; } }
@keyframes tin { from { transform:scaleY(0); } to { transform:scaleY(1); } }
#panel { position:fixed; left:50%; top:50%; transform:translate(-50%,-50%); max-width:min(920px,94vw); max-height:88vh; overflow:auto;
  font-family:"Lucida Console","Courier New",monospace; color:var(--amber); background:rgba(14,8,3,.94); border:3px solid var(--amber);
  box-shadow: inset 0 0 0 3px #000, 0 0 30px rgba(255,140,20,.35); padding:14px 18px; display:none; z-index:10; letter-spacing:1px; }
#panel h2 { margin:0 0 10px; font-size:18px; letter-spacing:4px; border-bottom:2px dashed var(--amber-dim); padding-bottom:6px; }
#panel button { font:inherit; color:#140a02; background:var(--amber); border:0; padding:4px 10px; margin:2px; cursor:pointer; box-shadow: 2px 2px 0 #000; }
#panel button:hover { background:#ffd27a; } #panel button:disabled { background:#5a4320; color:#2a1a08; cursor:default; }
#panel table { border-collapse:collapse; width:100%; } #panel td, #panel th { padding:3px 8px; border-bottom:1px solid #3a2410; text-align:left; }
#panel .muted { opacity:.6; } #panel .good { color:var(--green); } #panel .bad { color:var(--red); } #panel .cy { color:var(--cyan); }
#title { position:fixed; inset:0; display:flex; align-items:center; justify-content:center; flex-direction:column; z-index:20;
  font-family:"Lucida Console","Courier New",monospace; color:var(--amber); background:radial-gradient(circle at 50% 40%, rgba(40,10,60,.55), rgba(0,0,0,.92)); }
#title h1 { font-size:min(9vw,12vh,84px); letter-spacing:.12em; margin:0; text-shadow: 4px 4px 0 #6a1fb0, 8px 8px 0 #1c0636, 0 0 30px rgba(255,170,60,.6); }
#title p { opacity:.85; max-width:640px; text-align:center; line-height:1.6; }
#title button { font:inherit; font-size:18px; letter-spacing:3px; padding:10px 22px; margin:8px; background:var(--amber); color:#140a02; border:0; cursor:pointer; box-shadow:4px 4px 0 #6a1fb0; }
`;

const TAU = Math.PI * 2;
export const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!);

export class Hud {
  readonly root: HTMLDivElement;
  private tl: HTMLDivElement;
  private tr: HTMLDivElement;
  private bars: HTMLDivElement;
  private promptEl: HTMLDivElement;
  private toastsEl: HTMLDivElement;
  private centerEl: HTMLDivElement;
  private guideEl: HTMLDivElement;
  private compassEl: HTMLDivElement;
  readonly hotbarEl: HTMLDivElement;
  readonly cross: HTMLDivElement;
  readonly panel: HTMLDivElement;
  panelOpen = false;
  onPanelClose?: () => void;

  constructor() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root = document.createElement('div');
    this.root.id = 'hud';
    this.root.innerHTML = `<div class="tl box"></div><div class="tr box"></div><div class="bars box"></div><div class="cross"></div>
      <div class="hotbar"></div><div class="prompt box" style="display:none"></div><div class="toasts"></div><div class="center"></div><div class="guide box" style="display:none"></div><div class="compass box" style="display:none"></div>`;
    document.body.appendChild(this.root);
    const q = (s: string) => this.root.querySelector(s) as HTMLDivElement;
    this.tl = q('.tl');
    this.tr = q('.tr');
    this.bars = q('.bars');
    this.cross = q('.cross');
    this.hotbarEl = q('.hotbar');
    this.promptEl = q('.prompt');
    this.toastsEl = q('.toasts');
    this.centerEl = q('.center');
    this.guideEl = q('.guide');
    this.compassEl = q('.compass');
    this.panel = document.createElement('div');
    this.panel.id = 'panel';
    document.body.appendChild(this.panel);
  }

  setLeft(text: string) {
    if (this.tl.textContent !== text) this.tl.textContent = text;
    this.tl.style.display = text ? '' : 'none';
  }
  setRight(text: string) {
    if (this.tr.textContent !== text) this.tr.textContent = text;
    this.tr.style.display = text ? '' : 'none';
  }
  /** bars: [label, 0..1, color?] */
  setBars(bars: [string, number, ('amber' | 'cyan' | 'red')?][]) {
    const html = bars
      .map(([l, v, c]) => `<div class="label">${l}</div><div class="bar ${c ?? ''}"><i style="width:${Math.round(Math.max(0, Math.min(1, v)) * 100)}%"></i></div>`)
      .join('');
    if (this.bars.innerHTML !== html) this.bars.innerHTML = html;
    this.bars.style.display = bars.length ? '' : 'none';
  }
  prompt(text: string | null) {
    if (!text) {
      this.promptEl.style.display = 'none';
      return;
    }
    this.promptEl.style.display = '';
    if (this.promptEl.textContent !== text) this.promptEl.textContent = text;
  }
  toast(text: string, kind: 'info' | 'warn' | 'good' = 'info', ms = 2600) {
    const t = document.createElement('div');
    t.className = 'toast box' + (kind === 'warn' ? ' warn' : '');
    if (kind === 'good') t.style.color = 'var(--green)';
    t.textContent = text;
    this.toastsEl.appendChild(t);
    while (this.toastsEl.children.length > 5) this.toastsEl.firstChild!.remove();
    setTimeout(() => t.remove(), ms);
  }
  /** Bottom-right goal card (first-steps guide). Plain text title + hint; null hides it. */
  setGuide(title: string | null, hint = '') {
    const html = title ? `<b>NEXT</b> ${esc(title)}<br><span style="opacity:.7">${esc(hint)}</span>` : '';
    if (this.guideEl.innerHTML !== html) this.guideEl.innerHTML = html;
    this.guideEl.style.display = title ? '' : 'none';
  }
  /**
   * Compass strip. heading and bearings are radians clockwise from north (-z). Shows ±100° around the view.
   * markers: glyph, CSS colour, bearing, distance in metres (shown under the glyph when given).
   */
  setCompass(heading: number | null, markers: { glyph: string; color: string; bearing: number; dist?: number }[] = []) {
    if (heading === null) {
      this.compassEl.style.display = 'none';
      return;
    }
    const W = 440,
      SPAN = (100 * Math.PI) / 180;
    const rel = (b: number) => ((((b - heading) % TAU) + TAU * 1.5) % TAU) - Math.PI;
    const x = (b: number) => Math.round(W / 2 + (rel(b) / SPAN) * (W / 2));
    let html = '';
    const cards = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    for (let i = 0; i < 24; i++) {
      const b = (i / 24) * TAU;
      if (Math.abs(rel(b)) > SPAN) continue;
      html += i % 3 === 0 ? `<i class="card" style="left:${x(b)}px">${cards[i / 3]}</i>` : `<i class="tick" style="left:${x(b)}px">·</i>`;
    }
    for (const m of markers) {
      const r = rel(m.bearing);
      const edge = Math.abs(r) > SPAN;
      const px = edge ? (r < 0 ? 8 : W - 8) : x(m.bearing);
      const d = m.dist === undefined ? '' : `<small>${m.dist >= 1000 ? (m.dist / 1000).toFixed(1) + 'k' : Math.round(m.dist)}</small>`;
      html += `<i style="left:${px}px;color:${m.color};top:3px;font-size:14px;${edge ? 'opacity:.55' : ''}">${m.glyph}${edge ? '' : d}</i>`;
    }
    if (this.compassHtml !== html) {
      this.compassEl.innerHTML = html;
      this.compassHtml = html;
    }
    this.compassEl.style.display = '';
  }
  private compassHtml = '';

  center(text: string, warn = false) {
    this.centerEl.textContent = text;
    this.centerEl.className = 'center' + (warn ? ' warn' : '');
  }
  showCross(v: boolean) {
    this.cross.style.display = v ? '' : 'none';
  }
  showHotbar(v: boolean) {
    this.hotbarEl.style.display = v ? '' : 'none';
  }

  /** Open a modal panel. Return value lets callers fill it. ESC closes (handled by main). */
  openPanel(title: string, html: string): HTMLDivElement {
    // a click handler left by the previous panel (trade, build) would re-render that panel over this one
    this.panel.onclick = null;
    this.panel.innerHTML = `<h2>${title}</h2>${html}<div style="margin-top:10px" class="muted">[ESC] close</div>`;
    this.panel.style.display = 'block';
    this.panelOpen = true;
    return this.panel;
  }
  closePanel() {
    if (!this.panelOpen) return;
    this.panel.style.display = 'none';
    this.panelOpen = false;
    const cb = this.onPanelClose;
    this.onPanelClose = undefined;
    cb?.();
  }
  clear() {
    this.setLeft('');
    this.setRight('');
    this.setBars([]);
    this.setGuide(null);
    this.setCompass(null);
    this.prompt(null);
    this.center('');
  }
}
