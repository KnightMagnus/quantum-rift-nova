import { BLOCKS, ATLAS_COLS, TILE_PX, type BuildCat } from '../core/blocks';
import { RECIPES, craft, craftable } from '../economy/crafting';
import { audio } from '../core/audio';
import type { Hud } from './hud';

// Build catalogue (Tab / C): every placeable block you own, by category; click to put it on the hotbar.
// The CRAFT tab is the suit fabricator: turn mined materials into building blocks.

const CATS: (BuildCat | 'All' | 'Craft')[] = ['All', 'Structure', 'Hull', 'Glass', 'Lights', 'Doors', 'Fixtures', 'Natural', 'Craft'];

const iconCache = new WeakMap<object, Map<number, string>>();
/** Data URL of one block's atlas tile (front face). */
export function blockIcon(atlas: HTMLCanvasElement, id: number): string {
  let m = iconCache.get(atlas);
  if (!m) iconCache.set(atlas, (m = new Map()));
  let url = m.get(id);
  if (!url) {
    const d = BLOCKS[id];
    const t = d.tileSide ?? d.tile;
    const c = document.createElement('canvas');
    c.width = c.height = TILE_PX;
    c.getContext('2d')!.drawImage(atlas, (t % ATLAS_COLS) * TILE_PX, Math.floor(t / ATLAS_COLS) * TILE_PX, TILE_PX, TILE_PX, 0, 0, TILE_PX, TILE_PX);
    url = c.toDataURL();
    m.set(id, url);
  }
  return url;
}

export interface BuildMenuHost {
  hud: Hud;
  atlas: HTMLCanvasElement;
  inventory: Record<number, number>;
  pin(id: number): void;
  selectedId(): number | undefined;
  onClose(): void;
}

export function openBuildMenu(h: BuildMenuHost, start: (typeof CATS)[number] = 'All') {
  let cat = start;
  let msg = '';
  const img = (id: number) => `<img src="${blockIcon(h.atlas, id)}" style="width:28px;height:28px;image-rendering:pixelated;vertical-align:middle">`;
  const render = () => {
    const inv = h.inventory;
    let body = '';
    if (cat === 'Craft') {
      const order = RECIPES.map((r, i) => ({ r, i, n: craftable(inv, r) })).sort((a, b) => (b.n > 0 ? 1 : 0) - (a.n > 0 ? 1 : 0) || a.i - b.i);
      const rows = order.map(({ r, i, n }) => {
        const ins = r.inputs.map(([id, c]) => `<span class="${(inv[id] ?? 0) >= c ? 'good' : 'bad'}">${c} ${BLOCKS[id].name}</span> <span class="muted">(${inv[id] ?? 0})</span>`).join(' + ');
        const dis = n > 0 ? '' : ' disabled';
        return `<tr><td>${img(r.out)}</td><td style="white-space:nowrap">${r.qty}&times; ${BLOCKS[r.out].name}</td><td style="font-size:12px">${ins}</td>
          <td style="white-space:nowrap"><button data-c="${i}" data-n="1"${dis}>x1</button><button data-c="${i}" data-n="10"${dis}>x10</button><button data-c="${i}" data-n="999"${dis}>MAX</button></td></tr>`;
      }).join('');
      body = `<table>${rows}</table>`;
    } else {
      const ids = Object.keys(inv)
        .map(Number)
        .filter((id) => id < 200 && inv[id] > 0 && BLOCKS[id]?.placeable && (cat === 'All' || (BLOCKS[id].cat ?? 'Natural') === cat))
        .sort((a, b) => a - b);
      const sel = h.selectedId();
      body = ids.length
        ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${ids
            .map(
              (id) => `<button data-p="${id}" title="${BLOCKS[id].name}" style="width:96px;height:66px;padding:2px;background:#2a1806;color:var(--amber);border:2px solid ${id === sel ? '#5ae8ff' : '#a8661a'}">
                ${img(id)}<br><span style="font-size:10px">${BLOCKS[id].name}</span><br><b style="font-size:11px">${inv[id]}</b></button>`,
            )
            .join('')}</div>`
        : `<p class="muted">Nothing here yet. Mine materials and craft, or buy building blocks at station trade terminals.</p>`;
    }
    const tabs = CATS.map((c) => `<button data-t="${c}"${c === cat ? ' disabled' : ''}>${c.toUpperCase()}</button>`).join('');
    const scroll = h.hud.panel.scrollTop;
    const panel = h.hud.openPanel(
      'BUILD CATALOGUE',
      `<div style="width:min(820px,86vw)"></div><div style="margin-bottom:8px">${tabs}</div><div style="min-height:1.3em" class="good">${msg}</div>${body}
       <div class="muted" style="font-size:12px;margin-top:8px">Click a block to put it on the hotbar · middle-click a block in the world to pick it · [TAB]/[C] close</div>`,
    );
    panel.scrollTop = scroll;
    panel.onclick = (e) => {
      const el = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!el || el.disabled) return;
      if (el.dataset.t) {
        cat = el.dataset.t as typeof cat;
        msg = '';
        audio.play('tab');
      } else if (el.dataset.p) {
        const id = Number(el.dataset.p);
        h.pin(id);
        msg = `${BLOCKS[id].name} ready on the hotbar.`;
        audio.play('place');
      } else if (el.dataset.c) {
        const r = RECIPES[Number(el.dataset.c)];
        const n = craft(h.inventory, r, Number(el.dataset.n));
        msg = n ? `Fabricated ${n * r.qty} ${BLOCKS[r.out].name}.` : '';
        audio.play(n ? 'buy' : 'error');
      }
      render();
    };
  };
  render();
  h.hud.onPanelClose = () => h.onClose();
}
