// What lasts beyond one dig (kept in this browser), and the Journal window that shows it:
// goals and achievements, the relic museum, stats, and rebirth with core shards.
import { RELICS, PERKS, ACHIEVEMENTS, perkCost, shardsFor } from '../core/progress.js';
import { GATES, kmAt, EARTH_KM } from '../core/materials.js';
import { fmt, fmtWhole, fmtKm } from './format.js';

const KEY = 'pq-meta';
const LIFE = ['mined', 'earned', 'balls', 'time'];

export function loadMeta() {
  let m = null;
  try { m = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* storage blocked */ }
  m = m && typeof m === 'object' ? m : {};
  return {
    world: m.world || 1, seed: m.seed || 0, shards: m.shards || 0, perks: m.perks || {}, relics: m.relics || {}, ach: m.ach || {},
    life: { mined: 0, earned: 0, balls: 0, time: 0, cores: 0, ...(m.life || {}) },
    daily: m.daily || {}, facts: m.facts || {}, bestCore: m.bestCore || 0, expedition: typeof m.expedition === 'string' ? m.expedition : null,
  };
}
export function saveMeta(m) { try { localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* not available */ } }

// relic pictures: small line drawings, 24×24
const RELIC_ICONS = {
  trilobite: '<ellipse cx="12" cy="12" rx="6" ry="8.5"/><path d="M12 4v16M6.5 8h11M6 11.5h12M6.3 15h11.4M8 18.5h8"/>',
  spiral: '<path d="M12 12a1.5 1.5 0 0 1 3 0 3 3 0 0 1-6 0 4.5 4.5 0 0 1 9 0 6 6 0 0 1-12 0 7.5 7.5 0 0 1 15 0"/>',
  tooth: '<path d="M5 6h14l-3 5-4 9-4-9z"/><path d="M8 6l1 3m6-3-1 3"/>',
  coin: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="5"/><path d="M12 9v6"/>',
  arrow: '<path d="M12 2l5 9-5 11-5-11z"/><path d="M12 8v14"/>',
  claw: '<path d="M6 20c8-2 12-8 12-16-3 6-8 9-12 10z"/>',
  meteor: '<circle cx="9" cy="15" r="5.5"/><path d="M13 11l7-7m-4 9 5-3m-10-2 3-5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2m10-10 2-2"/><circle cx="12" cy="12" r="6.5"/>',
  geode: '<path d="M4 9l5-5h6l5 5-2 9-6 3-6-3z"/><path d="M9 10l3-2 3 2-1 4h-4z"/>',
  bit: '<path d="M8 3h8v5l-4 13-4-13z"/><path d="M8 8l8 3M8.8 12l6 2.4"/>',
  star: '<path d="M12 2l2.4 6.6L21 9l-5 4.5L17.5 21 12 17l-5.5 4L8 13.5 3 9l6.6-.4z"/>',
  moon: '<path d="M16 3a9 9 0 1 0 5 13A7 7 0 0 1 16 3z"/><circle cx="10" cy="12" r="1.5"/><circle cx="13" cy="17" r="1"/>',
  idol: '<circle cx="12" cy="6" r="3"/><path d="M8 21l1-8-3-3h12l-3 3 1 8z"/>',
  heart: '<path d="M12 20s-8-5-8-11a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11z"/><path d="M8 11h2l1-2 2 4 1-2h2"/>',
  crown: '<path d="M3 18h18l-2-10-4 4-3-6-3 6-4-4z"/><path d="M3 21h18"/>',
  pearl: '<circle cx="12" cy="12" r="7"/><path d="M9 9a3.5 3.5 0 0 1 3-1.5"/>',
};
const LAYER_NAMES = ['Crust', 'Upper mantle', 'Lower mantle', 'Outer core', 'Inner core'];
const svg = (inner, cls = '') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const time = (s) => { const m = Math.floor(s / 60), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : `${m} min`; };

export class Journal {
  /** handlers: onPerk(id), onRebirth(), onClose() */
  constructor(meta, game, handlers) {
    this.meta = meta; this.game = game; this.h = handlers;
    this.el = document.getElementById('journal');
    this.body = document.getElementById('journalBody');
    this.tab = 'goals';
    for (const t of this.el.querySelectorAll('[role=tab]')) t.addEventListener('click', () => this.show(t.dataset.tab));
    this.el.querySelector('.tabs').addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const tabs = [...this.el.querySelectorAll('[role=tab]')], i = tabs.findIndex((t) => t.dataset.tab === this.tab);
      const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      this.show(n.dataset.tab); n.focus();
    });
    document.getElementById('journalClose').addEventListener('click', () => this.close());
    document.getElementById('journalDone').addEventListener('click', () => this.close());
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); this.close(); } });
    this.el.addEventListener('click', (e) => {
      if (e.target === this.el) return this.close();
      const b = e.target.closest('[data-perk]');
      if (b) { this.h.onPerk?.(b.dataset.perk); this.render(); }
      if (e.target.closest('#rebirthNow')) this.h.onRebirth?.();
    });
  }

  get isOpen() { return !this.el.hidden; }
  open(tab = this.tab) { this.el.hidden = false; this.show(tab); this.el.querySelector(`[data-tab="${this.tab}"]`).focus(); }
  close() { if (this.el.hidden) return; this.el.hidden = true; this.h.onClose?.(); }

  show(tab) {
    this.tab = tab;
    for (const t of this.el.querySelectorAll('[role=tab]')) {
      const on = t.dataset.tab === tab;
      t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1;
    }
    this.render();
  }

  render() {
    const g = this.game, m = this.meta;
    let html = '';
    if (this.tab === 'goals') {
      html += '<h3 class="j-h">Goals in this dig</h3><div class="goal-list">';
      for (const goal of g.goals) {
        const p = g.goalProgress(goal);
        html += `<div class="goal"><span>${esc(goal.text)}</span><b>${fmtWhole(p)} / ${fmtWhole(goal.target)}</b><div class="meter"><i style="width:${(100 * p / goal.target).toFixed(1)}%"></i></div></div>`;
      }
      html += `</div><p class="tip">Every goal pays a bonus, and a new one takes its place. ${g.stats.goals} done so far.</p>`;
      const n = Object.keys(m.ach).length;
      html += `<h3 class="j-h">Achievements <small>${n} of ${ACHIEVEMENTS.length} · +${n}% coins for good</small></h3><div class="ach-grid">`;
      for (const a of ACHIEVEMENTS) {
        const got = !!m.ach[a.id];
        html += `<div class="ach${got ? ' got' : ''}">${svg(got ? '<path d="M12 2l2.4 6.6L21 9l-5 4.5L17.5 21 12 17l-5.5 4L8 13.5 3 9l6.6-.4z"/>' : '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>')}<span><b>${esc(a.name)}</b><small>${esc(a.desc)}</small></span></div>`;
      }
      html += '</div>';
    } else if (this.tab === 'museum') {
      const found = RELICS.filter((r) => m.relics[r.id]).length;
      html += `<p class="tip" style="margin-top:0">Fossil blocks (pale stone with a shell or a bone in it) hold relics. Each layer of the Earth has its own. <b>${found} of ${RELICS.length}</b> found.</p>`;
      for (let L = 0; L < LAYER_NAMES.length; L++) {
        html += `<h3 class="j-h">${LAYER_NAMES[L]}</h3><div class="museum">`;
        for (const r of RELICS.filter((x) => x.layer === L)) {
          const n = m.relics[r.id] || 0;
          html += n
            ? `<div class="relic got">${svg(RELIC_ICONS[r.icon], 'rel-ico')}<b>${esc(r.name)}</b><small>${esc(r.desc)}</small>${n > 1 ? `<em>×${n}</em>` : ''}</div>`
            : `<div class="relic">${svg('<path d="M9 9a3 3 0 1 1 4 2.8c-.7.3-1 .8-1 1.5V14M12 17.5v.5"/>', 'rel-ico')}<b>Not found yet</b><small>Somewhere in the ${LAYER_NAMES[L].toLowerCase()}</small></div>`;
        }
        html += '</div>';
      }
    } else if (this.tab === 'stats') {
      const s = g.stats, eco = g.eco, f = g.field;
      const row = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
      html += `<h3 class="j-h">This dig${g.limit ? ' (daily challenge)' : ` · world ${m.world}`}</h3><div class="stat-grid">`;
      html += row('Time digging', time(g.time)) + row('Deepest', fmtKm(g.wonAt ? EARTH_KM : Math.max(0, kmAt(f.deepest))));
      html += row('Rocks mined', fmt(f.mined)) + row('Coins earned', fmt(eco.earned));
      html += row('Balls and weapons used', fmt(eco.balls)) + row('Ore blocks', fmt(s.ore));
      html += row('Treasure chests', fmtWhole(s.chests)) + row('Power crystals', fmtWhole(s.crystals));
      html += row('Fossils', fmtWhole(s.relics)) + row('Critters popped', fmtWhole(s.critters));
      html += row('Gates broken', `${s.gates} / ${GATES.length}`) + row('Best combo', fmtWhole(s.bestCombo));
      html += row('Earthquakes', fmtWhole(s.quakes)) + row('Goals done', fmtWhole(s.goals));
      html += row('Coins a minute now', fmt(g.income * 60)) + row('Sand and water moved', fmt(s.flowed));
      const ci = s.caveIns || {};
      html += row('Cave-ins', fmtWhole((ci.wild || 0) + (ci.controlled || 0))) + row('Brought down under control', fmtWhole(ci.controlled || 0));
      html += row('Demolition pay', fmt(s.demolition || 0)) + row('Tremors', fmtWhole(s.tremors || 0));
      html += '</div><h3 class="j-h">Layers reached</h3><div class="stat-grid">';
      for (const name of LAYER_NAMES) html += row(name, name in s.layers ? time(s.layers[name]) : '—');
      html += '</div><h3 class="j-h">All time, every world</h3><div class="stat-grid">';
      html += row('Rocks mined', fmt(m.life.mined)) + row('Coins earned', fmt(m.life.earned));
      html += row('Balls and weapons used', fmt(m.life.balls)) + row('Time digging', time(m.life.time));
      html += row('Trips to the center', fmtWhole(m.life.cores)) + row('Fastest trip', m.bestCore ? time(m.bestCore) : '—');
      html += '</div>';
    } else if (this.tab === 'rebirth') {
      const won = !!g.wonAt, gain = won ? shardsFor(g.wonAt, m.world) : 0;
      html += `<div class="rebirth-top"><div><small>World</small><b>${m.world}</b></div><div><small>Core shards</small><b class="shard">${fmtWhole(m.shards)}</b></div></div>`;
      html += `<p class="tip" style="margin-top:6px">Reach the center of the Earth to earn <b>core shards</b>, then start a new world. Each new world has a new map, rock that is 25% tougher and pays 25% more. Shards buy perks that last through every world.</p>`;
      if (g.limit) html += '<p class="tip">Perks do not count in a daily challenge, so every player starts the same.</p>';
      else if (won) html += `<button id="rebirthNow" class="primary wide-btn" type="button">Start world ${m.world + 1} · +${gain} shards</button>`;
      else html += `<p class="locked-note">${svg('<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>')} Reach the center to start a new world.</p>`;
      html += '<h3 class="j-h">Perks</h3><div class="perks">';
      for (const p of PERKS) {
        const l = m.perks[p.id] || 0, max = l >= p.max, c = perkCost(l);
        html += `<button class="up" type="button" data-perk="${p.id}" ${max || m.shards < c ? 'disabled' : ''}>${svg('<path d="M12 2l3 6 6 1-4.5 4.5 1 6.5L12 17l-5.5 3 1-6.5L3 9l6-1z"/>', 'up-ico')}<span class="up-name">${esc(p.name)}<em> ${l}</em></span><span class="up-desc">${esc(p.desc(l))}${max ? '' : ` → ${esc(p.desc(l + 1))}`}</span><span class="up-cost">${max ? 'MAX' : `${c} ◆`}</span></button>`;
      }
      html += '</div>';
    }
    this.body.innerHTML = html;
  }
}
