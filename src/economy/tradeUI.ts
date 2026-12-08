import type { GameCtx } from '../core/game';
import { audio } from '../core/audio';
import { FACTIONS } from '../core/universe';
import { shipStats } from '../integration';
import { cargoCapacity, cargoUsed, type GoodKind } from './goods';
import type { MarketSite } from './market';
import { buy, haveCount, jobCargo, marketGoods, marketSite, quote, refuel, refuelQuote, repOf, repair, repairQuote, sell, tradeRefusal } from './market';

// Station trade terminal: one table, buy/sell in 1/10/all, refuel and repair. Re-renders after every action.

const TABS: { id: GoodKind | 'all'; label: string }[] = [
  { id: 'all', label: 'ALL' },
  { id: 'trade', label: 'CARGO' },
  { id: 'ore', label: 'RAW' },
  { id: 'organic', label: 'ORGANIC' },
  { id: 'build', label: 'BUILD' },
  { id: 'item', label: 'SUPPLIES' },
];

function repLabel(rep: number): string {
  if (rep < -50) return '<span class="bad">HOSTILE</span>';
  if (rep < -10) return '<span class="bad">WARY</span>';
  if (rep < 25) return 'NEUTRAL';
  if (rep < 60) return '<span class="good">FRIENDLY</span>';
  return '<span class="good">ALLIED</span>';
}

export function openTradePanel(ctx: GameCtx, station: number | MarketSite) {
  const sys = ctx.system();
  if (typeof station === 'number' && !sys.stations[station]) return;
  const site = typeof station === 'number' ? marketSite(sys, station) : station;
  const faction = FACTIONS[site.faction];
  let tab: GoodKind | 'all' = 'all';
  let msg = '';
  audio.play('open');

  const render = () => {
    const st = ctx.state;
    const stats = shipStats(st.ship);
    const cap = cargoCapacity(stats.cargo);
    const used = cargoUsed(st.inventory);
    const rep = repOf(st, site.faction);
    const refusal = tradeRefusal(st, site);
    const fq = refuelQuote(st, site, stats.fuelCap);
    const rq = repairQuote(st, site);
    const rows = marketGoods(site)
      .filter((g) => tab === 'all' || g.kind === tab)
      .map((g) => ({ g, q: quote(st, site, g.id), have: haveCount(st, g.id), job: jobCargo(st, g.id) }))
      .filter(({ g, q, have }) => have > 0 || q.stock > 0 || g.kind === 'trade')
      .map(({ g, q, have, job }) => {
        const dis = (b: boolean) => (b ? '' : ' disabled');
        const stock = q.stock >= 999 ? '&infin;' : String(q.stock);
        return `<tr title="${g.desc ?? ''}">
          <td>${g.name}${g.cargo ? ' <span class="muted">[c]</span>' : ''}</td>
          <td class="cy">${q.buy}</td><td class="good">${q.sell}</td><td>${stock}</td><td>${have || '<span class="muted">0</span>'}${job ? ` <span class="muted">(${Math.min(job, have)} job)</span>` : ''}</td>
          <td style="white-space:nowrap"><button data-a="b" data-id="${g.id}" data-n="1"${dis(q.canBuy)}>B1</button><button data-a="b" data-id="${g.id}" data-n="10"${dis(q.canBuy)}>B10</button><button data-a="b" data-id="${g.id}" data-n="max"${dis(q.canBuy)}>MAX</button></td>
          <td style="white-space:nowrap"><button data-a="s" data-id="${g.id}" data-n="1"${dis(q.canSell && have > job)}>S1</button><button data-a="s" data-id="${g.id}" data-n="10"${dis(q.canSell && have > job)}>S10</button><button data-a="s" data-id="${g.id}" data-n="all"${dis(q.canSell && have > job)}>ALL</button></td>
        </tr>`;
      })
      .join('');
    const html = `
      <div style="display:flex;gap:24px;flex-wrap:wrap;margin-bottom:8px">
        <div>${site.economy.toUpperCase()} &middot; <span style="color:${faction.color}">${faction.name}</span> &middot; REP ${Math.round(rep)} ${repLabel(rep)}</div>
        <div>CREDITS <b class="good">${Math.floor(st.credits)}</b></div>
        <div>CARGO ${used}/${cap}</div>
        <div>WARP CELLS ${st.warpCells}</div>
      </div>
      <div style="margin-bottom:8px">
        FUEL ${Math.floor(st.shipFuel)}/${stats.fuelCap} <button data-a="fuel"${fq.units > 0 && !refusal ? '' : ' disabled'}>REFUEL (${fq.cost} cr)</button>
        HULL ${Math.round(st.shipHull * 100)}% <button data-a="repair"${rq > 0 && !refusal ? '' : ' disabled'}>REPAIR (${rq} cr)</button>
      </div>
      <div style="min-height:1.4em;margin-bottom:4px" class="${msg.startsWith('!') ? 'bad' : 'good'}">${msg.replace(/^!/, '')}</div>
      ${refusal ? `<p class="bad">${refusal}</p>` : ''}
      <div style="margin-bottom:6px">${TABS.map((t) => `<button data-a="tab" data-tab="${t.id}"${t.id === tab ? ' disabled' : ''}>${t.label}</button>`).join('')}</div>
      <style>#panel .trade td button { padding:2px 6px; margin:1px; }</style>
      <table class="trade"><tr><th>COMMODITY</th><th>BUY</th><th>SELL</th><th>STOCK</th><th>HAVE</th><th></th><th></th></tr>${rows}</table>
      <div class="muted" style="font-size:12px">[c] takes ship cargo space. Selling floods the market; prices recover over time. Better reputation, better prices.</div>`;
    const scroll = ctx.hud.panel.scrollTop;
    const panel = ctx.hud.openPanel(`TRADE // ${site.name.toUpperCase()}`, html);
    panel.scrollTop = scroll;
    panel.onclick = (e) => {
      const el = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!el || el.disabled) return;
      const a = el.dataset.a;
      const s = ctx.state;
      if (a === 'tab') {
        tab = el.dataset.tab as GoodKind | 'all';
        audio.play('tab');
        msg = '';
      } else if (a === 'fuel') {
        const r = refuel(s, site, shipStats(s.ship).fuelCap);
        msg = r.ok ? `Refuelled ${r.qty} units for ${r.total} cr.` : '!' + r.reason;
        audio.play(r.ok ? 'buy' : 'error');
      } else if (a === 'repair') {
        const r = repair(s, site);
        msg = r.ok ? `Hull repaired for ${r.total} cr.` : '!' + r.reason;
        audio.play(r.ok ? 'buy' : 'error');
      } else if (a === 'b' || a === 's') {
        const id = Number(el.dataset.id);
        const n = el.dataset.n === 'max' || el.dataset.n === 'all' ? 1e6 : Number(el.dataset.n);
        if (a === 'b') {
          const r = buy(s, site, id, n, cargoCapacity(shipStats(s.ship).cargo));
          msg = r.ok ? `Bought ${r.qty} for ${r.total} cr.${r.reason && r.qty < n && n < 1e6 ? ' (' + r.reason + ')' : ''}` : '!' + (r.reason ?? 'No deal.');
          audio.play(r.ok ? 'buy' : 'error');
        } else {
          const r = sell(s, site, id, n);
          msg = r.ok ? `Sold ${r.qty} for ${r.total} cr.` : '!' + (r.reason ?? 'No deal.');
          audio.play(r.ok ? 'sell' : 'error');
        }
      }
      render();
    };
  };
  render();
  ctx.hud.onPanelClose = () => {
    audio.play('close');
    ctx.save();
  };
}
