// HTML interface over the canvas: top bar, upgrade shop, minimap.
import { W, H, CX, DROP_COST, BW, BH, BLOCK } from '../config.js';
import { UPGRADES, GROUPS, WEAPONS } from '../core/economy.js';
import { COLOR, LAYERS, layerAt, AIR, kmAt, EARTH_KM, CENTER_Y, GATES, FLOORS } from '../core/materials.js';
import { fmt, fmtWhole, fmtKm } from './format.js';

const $ = (id) => document.getElementById(id);
// writes text only when it changed (saves the browser re-laying out the page ten times a second)
const put = (el, txt) => { if (el._t !== txt) { el._t = txt; el.textContent = txt; } };
const show = (el, on) => { on = !!on; if (el.hidden === on) el.hidden = !on; };

// small line icons for the shop (24×24, drawn with currentColor)
const ICONS = {
  capacity: '<circle cx="7" cy="15" r="3.5"/><circle cx="17" cy="15" r="3.5"/><circle cx="12" cy="7" r="3.5"/>',
  damage: '<path d="M12 2l2.2 6.3L21 9l-5.2 4.1L17.6 20 12 16.3 6.4 20l1.8-6.9L3 9l6.8-.7z"/>',
  energy: '<path d="M13 2L5 14h6l-1 8 8-12h-6z"/>',
  multi: '<circle cx="7" cy="6" r="3"/><circle cx="17" cy="6" r="3"/><path d="M7 12v8m-3-3l3 3 3-3M17 12v8m-3-3l3 3 3-3"/>',
  size: '<circle cx="9" cy="13" r="7"/><circle cx="19.5" cy="6" r="2.5"/>',
  bounce: '<path d="M2 20h20"/><path d="M3 6c2 0 3 14 5 14s3-9 5-9 3 9 5 9"/><circle cx="20" cy="15" r="2.4"/>',
  auto: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9l2.1 2.1m10 10l2.1 2.1M4.9 19.1L7 17m10-10l2.1-2.1"/>',
  oreluck: '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M9 3l3 18 3-18"/>',
  crit: '<path d="M12 2v6m0 8v6M2 12h6m8 0h6M5 5l4 4m6 6l4 4M19 5l-4 4m-6 6l-4 4"/>',
  bomb: '<circle cx="11" cy="14" r="7"/><path d="M15 8l3-3m0 0l1.5-1.5M18 5l2 2"/>',
  bombRadius: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7" stroke-dasharray="3 2"/><circle cx="12" cy="12" r="10.5" stroke-dasharray="2 3"/>',
  bombPower: '<path d="M12 2l2 5 5-2-2 5 5 2-5 2 2 5-5-2-2 5-2-5-5 2 2-5-5-2 5-2-2-5 5 2z"/>',
  cluster: '<circle cx="12" cy="7" r="4"/><circle cx="5" cy="17" r="3"/><circle cx="12" cy="19" r="2.5"/><circle cx="19" cy="17" r="3"/>',
  drill: '<path d="M8 3h8v5l-4 13-4-13z"/><path d="M8 8l8 3M8.8 12l6 2.4M10 16l3.6 1.4"/>',
  drillPower: '<path d="M8 3h8v5l-4 13-4-13z"/><path d="M18 14l3-3m-3 7l4-1"/>',
  drillLength: '<path d="M6 3h12v3H6zM8 6v15h8V6"/><path d="M10 10h4m-4 4h4m-4 4h4"/>',
  drillSpeed: '<circle cx="12" cy="12" r="8"/><path d="M12 12l4-4M12 4v2m8 6h-2M6 12H4"/>',
  laser: '<path d="M10 2h4v4h-4zM12 6v16M8 22h8"/><path d="M7 10l-3 2m13-2l3 2" opacity=".6"/>',
  laserPower: '<path d="M12 2v20"/><path d="M8 7l4-5 4 5M5 14h14"/>',
  laserTime: '<circle cx="12" cy="13" r="8"/><path d="M12 13V9m-3-7h6"/>',
  laserCharge: '<path d="M7 7h10v14H7zM10 4h4v3"/><path d="M13 10l-3 5h4l-3 4"/>',
  laserWidth: '<path d="M7 2v20M12 2v20M17 2v20"/>',
  prospector: '<path d="M4 20l9-9m-1-6l7 7-3 1-5-5z"/><path d="M14 3l7 7"/>',
  treasure: '<path d="M3 10h18v10H3zM3 10l2-5h14l2 5"/><path d="M10 13h4v3h-4z"/>',
  frenzy: '<path d="M12 2l5 7-5 13-5-13z"/><path d="M7 9h10"/>',
  split: '<circle cx="12" cy="7" r="4"/><circle cx="5" cy="18" r="2.5"/><circle cx="12" cy="19.5" r="2.5"/><circle cx="19" cy="18" r="2.5"/><path d="M10 11l-3 4m5-4v5m2-5 3 4"/>',
  splitCount: '<circle cx="6" cy="16" r="2.5"/><circle cx="12" cy="18" r="2.5"/><circle cx="18" cy="16" r="2.5"/><circle cx="9" cy="10" r="2.5"/><circle cx="15" cy="10" r="2.5"/><path d="M12 2v4"/>',
  magnet: '<path d="M6 3v9a6 6 0 0 0 12 0V3h-4v9a2 2 0 0 1-4 0V3z"/><path d="M6 7h4m4 0h4"/>',
  magnetRange: '<path d="M8 6v6a4 4 0 0 0 8 0V6"/><path d="M3 12a9 9 0 0 0 18 0" stroke-dasharray="2 3"/>',
  magnetPay: '<path d="M6 3v8a6 6 0 0 0 12 0V3"/><path d="M12 9v6m-2-4.5h3a1.5 1.5 0 0 1 0 3h-2"/>',
  quake: '<path d="M2 14h4l2-6 3 12 3-14 2 8h6"/>',
  quakePower: '<path d="M2 14h4l2-6 3 12 3-14 2 8h6"/><path d="M18 3l2 2m0-2-2 2"/>',
  quakeCharge: '<circle cx="12" cy="13" r="8"/><path d="M8 13h2l1-3 2 6 1-3h2"/>',
  miners: '<rect x="5" y="5" width="14" height="10" rx="3"/><circle cx="15" cy="10" r="1.6"/><path d="M9 15l3 6 3-6"/>',
  props: '<path d="M4 4.5h16M6 19.5h12"/><path d="M10 4.5v15h4v-15"/><path d="M10 9h4" opacity=".6"/>',
  bolts: '<path d="M3 3h18v7H3z"/><path d="M12 10v11M9.5 13h5M9.5 16h5M9.5 19h5"/>',
  demolition: '<path d="M3 3h18v5H3z"/><path d="M7 11l-1.5 2.5M12 11v3M17 11l1.5 2.5"/><circle cx="12" cy="19" r="2.6"/>',
  minerPower: '<rect x="5" y="3" width="14" height="9" rx="3"/><path d="M8 12l4 9 4-9M10 16h4"/>',
  minerSpeed: '<rect x="7" y="5" width="12" height="9" rx="3"/><path d="M2 7h3M1 10h4M2 13h3M10 14l3 6 3-6"/>',
  cannon: '<rect x="5" y="4" width="14" height="7" rx="2.5"/><path d="M10 11v6.5h4V11M12 20.5v1"/>',
  cannons: '<rect x="2" y="5" width="9" height="5" rx="2"/><rect x="13" y="5" width="9" height="5" rx="2"/><path d="M5.5 10v5h2v-5M16.5 10v5h2v-5"/>',
  cannonRate: '<rect x="5" y="3" width="14" height="6" rx="2.5"/><path d="M10 9v5h4V9M8 18h8M9 21h6"/>',
  cannonKick: '<rect x="5" y="3" width="14" height="6" rx="2.5"/><path d="M10 9v4h4V9M12 15v7M9 19l3 3 3-3"/>',
  spec: '<path d="M12 21v-7M12 14 6 8m6 6 6-6"/><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/>',
};
// weapon bar icons (also used in help)
export const WEAPON_ICONS = {
  ball: '<circle cx="12" cy="12" r="7"/><path d="M8 9.5a4 4 0 0 1 3-2.5" opacity=".7"/>',
  bomb: ICONS.bomb, drill: ICONS.drill, laser: ICONS.laser, split: ICONS.split, magnet: ICONS.magnet, quake: ICONS.quake,
};
const SHORT = { ball: 'Balls', bomb: 'Bomb', split: 'Split', drill: 'Drill', laser: 'Laser', magnet: 'Magnet', quake: 'Quake' };
const icon = (id, spec) => `<svg class="up-ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${ICONS[spec ? 'spec' : id] || ''}</svg>`;

export class Hud {
  constructor(game, view, onBuy, onWeapon) {
    this.game = game; this.view = view;
    this.el = {
      coins: $('coins'), mined: $('mined'), minedPct: $('minedPct'), depthBar: $('depthBar'), toCenter: $('toCenter'),
      depth: $('depth'), layer: $('layer'), balls: $('balls'), toast: $('toast'),
      coinWait: $('coinWait'), freeIn: $('freeIn'), ballChip: $('ballChip'), ballsFull: $('ballsFull'), cannonBtn: $('cannonBtn'), cannonN: $('cannonN'), propBtn: $('propBtn'), propN: $('propN'),
      frenzyChip: $('frenzyChip'), frenzy: $('frenzy'), frenzyFx: $('frenzyFx'), comboChip: $('comboChip'), combo: $('combo'),
    };
    // shop: one section per weapon, buttons rendered once and updated in place
    $('shop').innerHTML = GROUPS.map((gr) => `
      <section class="grp" id="grp-${gr.id}">
        <h3>${gr.name}</h3><p>${gr.desc}</p>
        ${UPGRADES.filter((u) => u.group === gr.id).map((u, i, all) => `${u.spec && !all[i - 1].spec ? '<h4 class="paths">Choose one path</h4>' : ''}
        <button class="up${u.max === 1 && !u.spec ? ' unlock' : ''}${u.spec ? ' spec' : ''}" id="up-${u.id}" type="button">
          ${icon(u.id, u.spec)}
          <span class="up-name">${u.name}<em id="lv-${u.id}"></em></span>
          <span class="up-desc" id="ds-${u.id}"></span>
          <span class="up-cost" id="co-${u.id}"></span>
        </button>`).join('')}
      </section>`).join('');
    for (const u of UPGRADES) $('up-' + u.id).addEventListener('click', () => onBuy(u.id));

    // weapon bar
    $('weapons').innerHTML = WEAPONS.map((w, i) => `
      <button class="wpn" id="wp-${w}" type="button" role="radio" aria-checked="false" title="${SHORT[w]} (${i + 1})">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${WEAPON_ICONS[w]}</svg>
        <span class="wn">${SHORT[w]}</span><span class="wc" id="wc-${w}"></span><kbd>${i + 1}</kbd>
      </button>`).join('');
    for (const w of WEAPONS) $('wp-' + w).addEventListener('click', () => onWeapon(w));

    // minimap: 1 minimap pixel = 20×20 field pixels
    this.mm = $('minimap');
    this.mm.width = W / 20; this.mm.height = H / 20;
    this.mmCtx = this.mm.getContext('2d');
    this.mmImg = this.mmCtx.createImageData(this.mm.width, this.mm.height);
    this.mmRow = 0;
    this.mmView = $('mmView');
    // groaning rock about to give way (level 3): steady red dots on a layer of their own, redrawn at 4 Hz
    this.mmHot = $('mmHot');
    this.mmHot.width = this.mm.width; this.mmHot.height = this.mm.height;
    this.mmHotCtx = this.mmHot.getContext('2d');
    this.mmHotT = 0; this.mmHotKey = '';
    // layer labels beside the minimap, pushed apart where the real layers sit close together
    const labels = [...LAYERS, { name: 'Center', from: CENTER_Y, km: EARTH_KM }];
    const tops = labels.map((l) => (l.from / H) * 250 - 6);
    tops[tops.length - 1] = 250 - 26;
    for (let i = tops.length - 2; i >= 0; i--) tops[i] = Math.min(tops[i], tops[i + 1] - 30);
    $('mmLayers').innerHTML = labels
      .map((l, i) => `<span style="top:${tops[i]}px">${l.name}<i>${fmtKm(l.km)}</i></span>`).join('');
    // depth ruler on the left edge of the play field
    this.ruler = $('ruler');
    this.rulerCtx = this.ruler.getContext('2d');
    this.zenCoins = $('zenCoins');
    this.shopBtn = $('shopToggle');
    this.layerSeen = layerAt(game.field.deepest).name;
    this.toastTimer = 0;
    const jump = (e) => {
      const r = this.mm.getBoundingClientRect();
      view.camY = ((e.clientY - r.top) / r.height) * H;
      view.camX = ((e.clientX - r.left) / r.width) * W;
      view.clampCamera();
    };
    let dragging = false;
    this.mm.addEventListener('pointerdown', (e) => { dragging = true; this.mm.setPointerCapture(e.pointerId); jump(e); });
    this.mm.addEventListener('pointermove', (e) => dragging && jump(e));
    this.mm.addEventListener('pointerup', () => { dragging = false; });
    this.slow = 0;
    this.onLayer = null; // called with the layer when you first break into a new real layer
    this.gateEl = $('gateBar'); this.gateName = $('gateName'); this.gateHp = $('gateHp'); this.gateTxt = $('gateTxt');
    this.chipsEl = $('gateChips'); this.stabChip = $('stabChip'); this.tremChip = $('tremChip'); this.chipsKey = '';
    this.goalsEl = $('goals'); this.goalsKey = '';
    this.dailyChip = $('dailyChip'); this.dailyLeft = $('dailyLeft');
  }

  /** Once a second: lift the weapon bar above the toolbar when they would overlap, and note where it sits. */
  layout() {
    this.layoutT = 1;
    const wp = $('weapons'), tl = $('tools'), st = this.ruler.parentElement;
    if (!wp.offsetParent || !tl.offsetParent) return;
    const phone = getComputedStyle(wp).flexDirection === 'column';
    const was = document.body.classList.contains('stack-weapons');
    document.body.classList.remove('stack-weapons');
    const a = wp.getBoundingClientRect(), b = tl.getBoundingClientRect();
    const stack = !phone && a.right > b.left - 8;
    document.body.classList.toggle('stack-weapons', stack);
    if (stack !== was) this.rulerKey = '';
    const top = st.getBoundingClientRect().top, w2 = wp.getBoundingClientRect();
    this.dockTop = !phone && w2.left < 160 ? w2.top - top : Infinity; // the depth tag keeps clear of it
  }

  /** The three goals in the side panel, with progress bars. */
  drawGoals() {
    const g = this.game, key = g.goals.map((x) => x.text).join('|');
    if (key !== this.goalsKey) {
      this.goalsKey = key;
      this.goalsEl.innerHTML = g.goals.map((x, i) => `<div class="goal"><span></span><b id="gp-${i}"></b><div class="meter"><i id="gm-${i}"></i></div></div>`).join('')
        + (g.goals.length > 1 ? `<button type="button" class="goal-more">${this.goalsEl.classList.contains('all') ? 'Show one goal' : `+${g.goals.length - 1} more goals`}</button>` : '');
      this.goalsEl.querySelector('.goal-more')?.addEventListener('click', () => { this.goalsEl.classList.toggle('all'); this.goalsKey = ''; });
      g.goals.forEach((x, i) => { this.goalsEl.children[i].firstChild.textContent = x.text; });
    }
    g.goals.forEach((x, i) => {
      const p = g.goalProgress(x);
      $('gp-' + i).textContent = `${fmtWhole(p)} / ${fmtWhole(x.target)}`;
      $('gm-' + i).style.width = (100 * p / x.target).toFixed(1) + '%';
    });
  }

  /** A health bar for an open boss gate on screen, or the progress of the sealed floor being dug. */
  drawGate() {
    const v = this.view, g = this.game, hh = v.h / 2 / v.zoom, f = g.field;
    const bumps = f.sealBumps; f.sealBumps = 0;   // always consumed, so old hits never bump the bar later
    let gi = -1;
    GATES.forEach((x, i) => { const y = x.row * 16; if (f.gateOpen[i] && g.gates[i].hp > 0 && y > v.camY - hh - 40 && y < v.camY + hh + 40) gi = i; });
    let key, name, width, txt, cls = '';
    if (gi >= 0) {
      const gt = g.gates[gi], k = gt.hp / gt.max;
      key = 'g' + gi + ':' + Math.round(k * 400);
      name = GATES[gi].name; width = 100 * k; txt = `${fmt(gt.hp)} / ${fmt(gt.max)} · hit it with anything`;
    } else if (g.floor < FLOORS.length) {
      const [top, bot] = g.bandRows(g.floor), y0 = top * 16, y1 = (bot + 2) * 16;
      if (y1 < v.camY - hh - 40 || y0 > v.camY + hh + 40) { show(this.gateEl, false); return; }
      const fl = FLOORS[g.floor], nd = g.floorNeeds();
      if (nd.armed) { // the seal is cracking open: now its health bar, like a gate's
        const s = g.seals[g.floor], pc = Math.max(1, Math.ceil(nd.sealPct * 100));
        key = 's' + g.floor + ':' + Math.round(nd.sealPct * 400);
        name = `Break the seal  ${pc}%`; width = 100 * nd.sealPct; cls = 'seal';
        txt = `Floor ${g.floor + 1} seal · ${fmt(s.hp)} / ${fmt(s.max)} · hit it with anything (laser ×2)`;
      } else {
        // the bar fills 70% from digging and 30% from the stability nodes
        const k = 0.7 * (nd.quotaMet ? 1 : Math.min(1, nd.pct / nd.quota)) + 0.3 * (nd.nodes / nd.need);
        key = 'f' + g.floor + ':' + Math.round(k * 400) + ':' + nd.nodes;
        name = fl.gate >= 0 ? `${GATES[fl.gate].name} · locked` : `Floor ${g.floor + 1} · sealed`;
        width = 100 * k; cls = 'floor';
        const dug = nd.quotaMet ? `${Math.round(nd.quota * 100)}% dug out ✓` : `${Math.round(nd.pct * 100)}% of ${Math.round(nd.quota * 100)}% dug out`;
        const nodes = nd.nodes >= nd.need ? `nodes ${nd.need}/${nd.need} ✓` : `break glowing nodes ${nd.nodes}/${nd.need}`;
        txt = `${dug} · ${nodes} to ${fl.gate >= 0 ? 'unlock the gate' : 'crack the seal'}`;
      }
    } else { show(this.gateEl, false); return; }
    show(this.gateEl, true);
    // the band's climax (2 nodes broken, until its seal or gate breaks): stability and the tremor clock
    const tb = g.tremorBand(), band = gi >= 0 ? FLOORS.findIndex((x) => x.gate === gi) : g.floor;
    this.drawChips(tb >= 0 && tb === band ? tb : -1);
    if (bumps && !this.sealTip) { // the first time a seal is hit, say what it needs
      this.sealTip = true;
      let seen = false;
      try { seen = localStorage.getItem('pq-tip-seal') === '1'; localStorage.setItem('pq-tip-seal', '1'); } catch { /* private mode */ }
      if (!seen) this.toast('A sealed floor', 'It cannot be damaged yet. Dig out part of the floor above and smash 2 of its 3 glowing stability nodes: then it cracks and you can break through it', 7);
    }
    // a ball rattling on the seal rings the bar at most every 0.6 s (restarting it every frame made it stutter)
    const now = performance.now();
    if (bumps && now - (this.bumpT || 0) > 600) {
      this.bumpT = now; this.bumpOn = true;
      this.gateEl.classList.remove('bump'); void this.gateEl.offsetWidth; this.gateEl.classList.add('bump');
    } else if (this.bumpOn && now - this.bumpT > 400) { this.bumpOn = false; this.gateEl.classList.remove('bump'); }
    if (key === this.gateKey) return;
    this.gateKey = key;
    this.gateEl.classList.toggle('floor', cls === 'floor');
    this.gateEl.classList.toggle('seal', cls === 'seal');
    this.gateName.textContent = name;
    this.gateHp.style.width = width.toFixed(2) + '%';
    this.gateTxt.textContent = txt;
  }

  /** The stability chip (green, amber, red) and the tremor chip (a pip filling up to the next tremor, its seconds;
   *  a pulsing TREMOR! during the warning) of band k, or none (k < 0). Written only when what they say changes. */
  drawChips(k) {
    const g = this.game, tr = g.tremor;
    let key = 'off', stab = 1, warn = false, secs = -1;
    if (k >= 0) {
      stab = g.stab[k] ?? 1; warn = tr.warn > 0; secs = tr.t >= 0 ? Math.ceil(tr.t) : -1;
      // the interval being counted down (starts over after each tremor)
      if (warn || secs < 0) this.tremSpan = 0; else if (secs > (this.tremSpan || 0)) this.tremSpan = secs;
      key = `${Math.round(stab * 100)}:${warn}:${secs}`;
    }
    if (key === this.chipsKey) return;
    this.chipsKey = key;
    show(this.chipsEl, k >= 0);
    this.gateEl.classList.toggle('chips', k >= 0);
    if (k < 0) return;
    const pc = Math.round(stab * 100);
    this.stabChip.textContent = `Stability ${pc}%`;
    this.stabChip.className = 'chip stab ' + (stab >= 0.6 ? 'good' : stab >= 0.3 ? 'mid' : 'bad');
    this.stabChip.title = 'How steady this floor is: digging it hollow and breaking its nodes shakes it loose. Lower = rock strains faster and tremors come more often';
    this.tremChip.className = 'chip trem' + (warn ? ' warn' : '');
    this.tremChip.textContent = warn ? 'TREMOR!' : secs >= 0 ? `Tremor ${secs}s` : 'Tremors';
    this.tremChip.style.setProperty('--k', secs >= 0 && this.tremSpan ? `${Math.round(100 * (1 - secs / this.tremSpan))}%` : '0%');
  }

  /** Redraws a band of minimap rows each frame (the whole map every ~0.4 s). */
  minimapStep() {
    const f = this.game.field, img = this.mmImg.data, w = this.mm.width, h = this.mm.height;
    for (let n = 0; n < 10; n++) {
      const my = this.mmRow;
      this.mmRow = (this.mmRow + 1) % h;
      const y = my * 20 + 10;
      for (let mx = 0; mx < w; mx++) {
        const x = mx * 20 + 10;
        const ci = (y >> 8) * CX + (x >> 8);
        const o = (my * w + mx) * 4;
        if (!f.ready[ci]) { img[o] = 30; img[o + 1] = 24; img[o + 2] = 20; img[o + 3] = 255; continue; }
        let id = f.get(x, y);
        if (!f.seen[((y / BLOCK) | 0) * BW + ((x / BLOCK) | 0)]) { // fog of war: a dim, plain rock colour
          const hc = COLOR[this.game.gen.hostAt(x, y)] || 0x303030;
          img[o] = (hc >> 16) * 0.3; img[o + 1] = ((hc >> 8) & 255) * 0.3; img[o + 2] = (hc & 255) * 0.36; img[o + 3] = 255;
          continue;
        }
        if (id === AIR) {
          if (y < 300 && my < 12) { img[o] = 124; img[o + 1] = 196; img[o + 2] = 240; }
          else { img[o] = 12; img[o + 1] = 8; img[o + 2] = 6; }
        } else { const c = COLOR[id]; img[o] = c >> 16; img[o + 1] = (c >> 8) & 255; img[o + 2] = c & 255; }
        img[o + 3] = 255;
      }
    }
    this.mmCtx.putImageData(this.mmImg, 0, 0);
  }

  /** The minimap's red dots for critical (level 3) structures in field.hot. Steady: drawn only when the set changes. */
  minimapHot(dt) {
    if ((this.mmHotT += dt) < 0.25) return;
    this.mmHotT = 0;
    const pts = [];
    for (const e of this.game.field.hot) if (e.lv >= 3) pts.push(Math.floor(((e.x0 + e.x1 + 1) * BLOCK / 2) / 20), Math.floor(((e.y0 + e.y1 + 1) * BLOCK / 2) / 20));
    const key = pts.join(',');
    if (key === this.mmHotKey) return;
    this.mmHotKey = key;
    const c = this.mmHotCtx;
    c.clearRect(0, 0, this.mmHot.width, this.mmHot.height);
    for (let i = 0; i < pts.length; i += 2) {
      c.fillStyle = '#3a0804'; c.fillRect(pts[i] - 2, pts[i + 1] - 2, 5, 5);
      c.fillStyle = '#ff4a2e'; c.fillRect(pts[i] - 1, pts[i + 1] - 1, 3, 3);
    }
  }

  toast(title, sub, secs = 4) {
    const t = this.el.toast;
    t.innerHTML = '';
    const b = document.createElement('b'); b.textContent = title;
    const sp = document.createElement('span'); sp.textContent = sub;
    t.append(b, sp); t.hidden = false;
    this.toastTimer = secs;
  }

  /** Ticks in real km for the rows on screen, plus the real layer boundaries. */
  drawRuler() {
    const v = this.view, c = this.ruler, ctx = this.rulerCtx;
    if (!c.offsetParent) return; // hidden with the rest of the interface
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth, h = c.clientHeight;
    const key = `${v.camY.toFixed(1)}|${v.zoom.toFixed(4)}|${w}|${h}|${this.game.field.deepest}|${dpr}`;
    if (key === this.rulerKey) return; // nothing moved: keep last frame's drawing
    this.rulerKey = key;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const strip = w > 130 ? 36 : 28; // a thin see-through strip; labels float over the map
    const g = ctx.createLinearGradient(0, 0, strip, 0);
    g.addColorStop(0, 'rgba(8,10,18,0.55)'); g.addColorStop(1, 'rgba(8,10,18,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, strip, h);
    const top = v.camY - h / 2 / v.zoom, bottom = v.camY + h / 2 / v.zoom;
    const sy = (y) => (y - v.camY) * v.zoom + h / 2;
    let step = 5;
    for (const s of [5, 10, 20, 50, 100, 200, 500, 1000]) { step = s; if (s * v.zoom >= 64) break; }
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const label = (txt, x, y, color, font) => {
      ctx.font = font; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(8,5,3,0.75)';
      ctx.strokeText(txt, x, y); ctx.fillStyle = color; ctx.fillText(txt, x, y);
    };
    const pill = (txt, sub, y, color) => {
      ctx.font = '12px "Lilita One", sans-serif';
      const tw = ctx.measureText(txt).width;
      ctx.font = '700 10px Nunito, system-ui, sans-serif';
      const sw = sub ? ctx.measureText(sub).width + 6 : 0;
      const pw = Math.min(w - 8, tw + sw + 14), ph = 18, x = 4, py = y - ph - 3;
      ctx.fillStyle = 'rgba(14,17,28,0.82)';
      ctx.beginPath(); ctx.roundRect(x, py, pw, ph, 9); ctx.fill();
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
      ctx.font = '12px "Lilita One", sans-serif'; ctx.fillStyle = color; ctx.fillText(txt, x + 7, py + ph / 2 + 0.5, pw - 14);
      if (sub && tw + sw + 14 <= w - 8) { ctx.font = '700 10px Nunito, system-ui, sans-serif'; ctx.fillStyle = '#a9b3cc'; ctx.fillText(sub, x + 7 + tw + 6, py + ph / 2 + 0.5); }
    };
    const line = (y, color, len) => {
      const lg = ctx.createLinearGradient(0, 0, len, 0);
      lg.addColorStop(0, color); lg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = lg; ctx.fillRect(0, Math.round(y) - 1, len, 2);
    };
    const marks = [...LAYERS.slice(1).map((l) => l.from), CENTER_Y, 150].map(sy);
    let prev = '';
    for (let y = Math.ceil(top / step) * step; y <= bottom; y += step) {
      if (y < 0 || y > H) continue;
      const py = sy(y);
      if (py < 60) continue;                     // keep clear of the coin and ball pills
      ctx.fillStyle = 'rgba(247,234,214,0.6)'; ctx.fillRect(0, Math.round(py), 6, 1);
      const txt = fmtKm(kmAt(y));
      if (txt === prev || marks.some((m) => py > m - 30 && py < m + 10)) continue; // no repeats; keep clear of layer labels
      prev = txt;
      label(txt, 9, py, 'rgba(247,234,214,0.82)', '700 10px Nunito, system-ui, sans-serif');
    }
    // real layer boundaries
    for (const l of [...LAYERS.slice(1), { name: 'Center', from: CENTER_Y, km: EARTH_KM }]) {
      const py = sy(l.from);
      if (py < -30 || py > h + 30) continue;
      line(py, 'rgba(245,185,58,0.9)', w);
      pill(l.name, fmtKm(l.km), py, '#f5b93a');
    }
    // sea level and the deepest point so far
    const sea = sy(150);
    if (sea > -30 && sea < h + 30) { line(sea, 'rgba(124,196,240,0.9)', w); pill('Sea level', '', sea, '#7cc4f0'); }
    // the deepest point so far: a gold tag, pinned to the top or bottom edge when it is off screen
    const deep = this.game.field.deepest, d = sy(deep);
    const txt = fmtKm(this.game.wonAt ? EARTH_KM : Math.max(0, kmAt(deep)));
    const lo = Math.min(h - 96, (this.dockTop ?? Infinity) - 22), off = d < 70 ? -1 : d > lo ? 1 : 0, ty = Math.max(70, Math.min(lo, d));
    ctx.font = '15px "Lilita One", sans-serif';
    const tw = ctx.measureText(txt).width, pw = tw + 30, ph = 24, px0 = 3, py0 = ty - ph / 2;
    ctx.fillStyle = 'rgba(14,17,28,0.88)'; ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(px0, py0, pw, ph, 12); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffd34d'; ctx.beginPath();   // arrow: down at the deepest point, up or down to it when off screen
    const ax = px0 + 12, ay = ty;
    if (off < 0) { ctx.moveTo(ax - 5, ay + 3); ctx.lineTo(ax + 5, ay + 3); ctx.lineTo(ax, ay - 4); }
    else { ctx.moveTo(ax - 5, ay - 3); ctx.lineTo(ax + 5, ay - 3); ctx.lineTo(ax, ay + 4); }
    ctx.fill();
    ctx.fillStyle = '#ffe3a3'; ctx.fillText(txt, px0 + 21, ty + 1);
    if (!off) { ctx.fillStyle = 'rgba(255,211,77,0.85)'; ctx.fillRect(px0 + pw, Math.round(d) - 1, Math.min(26, w - pw - 3), 2); }
  }

  update(dt) {
    this.minimapStep();
    this.minimapHot(dt);
    this.drawRuler();
    if (this.toastTimer > 0) { this.toastTimer -= dt; if (this.toastTimer <= 0) this.el.toast.hidden = true; }
    const v = this.view;
    const hw = v.w / 2 / v.zoom, hh = v.h / 2 / v.zoom;
    const s = this.mmView.style;
    s.top = `${((v.camY - hh) / H) * 100}%`; s.height = `${((hh * 2) / H) * 100}%`;
    s.left = `${Math.max(0, (v.camX - hw) / W) * 100}%`; s.width = `${Math.min(1, (hw * 2) / W) * 100}%`;

    this.layoutT = (this.layoutT || 0) - dt;
    if (this.layoutT <= 0) this.layout();
    this.slow -= dt;
    if (this.slow > 0) return;
    this.slow = 0.1; // text updates at 10 Hz
    const g = this.game, eco = g.eco, f = g.field;
    put(this.el.coins, fmt(eco.coins));
    put(this.zenCoins, fmt(eco.coins));
    put(this.el.mined, fmtWhole(f.mined));
    const pct = (f.mined / (BW * BH)) * 100;
    put(this.el.minedPct, (pct < 10 ? pct.toFixed(2) : pct.toFixed(1)) + '% of the slice');
    const km = g.wonAt ? EARTH_KM : Math.max(0, kmAt(f.deepest));
    put(this.el.depth, fmtKm(km));
    const k = Math.max(0.002, km / EARTH_KM), bw = (100 * k).toFixed(2) + '%';
    if (this.el.depthBar._w !== bw) { this.el.depthBar._w = bw; this.el.depthBar.style.width = bw; this.el.depthBar.style.backgroundSize = `${(100 / k).toFixed(1)}% 100%`; }
    put(this.el.toCenter, g.wonAt ? 'You reached the center of the Earth' : `${fmtWhole(EARTH_KM - km)} km to the center of the Earth`);
    const layer = layerAt(f.deepest);
    put(this.el.layer, layer.name);
    if (layer.name !== this.layerSeen) { // milestone: broke into a new real layer
      this.layerSeen = layer.name;
      if (!this.onLayer?.(layer)) this.toast(`Into the ${layer.name.toLowerCase()}`, `${fmtWhole(layer.km)} km below sea level`);
    }
    this.drawGoals();
    this.drawGate();
    if (g.limit) {
      this.dailyChip.hidden = false;
      const left = Math.max(0, g.limit - g.time);
      put(this.dailyLeft, `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`);
      this.dailyChip.classList.toggle('low', left < 60);
    }
    put(this.el.balls, `${g.balls.n}/${eco.capacity}`);
    const full = g.balls.n >= eco.capacity;   // every ball is in play: an hourglass instead of a message
    show(this.el.ballsFull, full);
    this.el.ballChip.classList.toggle('maxed', full);
    const broke = eco.coins < DROP_COST;      // out of coins: a small timer to the next free ball
    show(this.el.coinWait, broke);
    if (broke) put(this.el.freeIn, g.freeIn > 0 ? g.freeIn.toFixed(1) + ' s' : 'free');
    // cannons: the place button and how many are out
    show(this.el.cannonBtn, eco.cannons > 0);
    if (eco.cannons > 0) put(this.el.cannonN, `${g.cannons.length}/${eco.cannons}`);
    // pit props (once floor 1 is open): the Shoring button, how many stand, and the wait for one the mountain broke
    const shoring = g.floor >= 1;
    show(this.el.propBtn, shoring);
    if (shoring) {
      const free = g.props.length + g.propWait.length < eco.props;
      put(this.el.propN, `${g.props.length}/${eco.props}${!free && g.propWait.length ? ` · ${Math.ceil(Math.min(...g.propWait))}s` : ''}`);
    }
    // weapons: the ones you own, plus the next one to unlock
    let teaser = false;
    for (const w of WEAPONS) {
      const b = $('wp-' + w), has = eco.has(w), sel = g.weapon === w;
      b.classList.toggle('sel', sel); b.setAttribute('aria-checked', sel);
      b.classList.toggle('locked', !has);
      b.hidden = !has && teaser;
      if (!has) teaser = true;
      let txt, ready = true;
      if (!has) txt = 'Locked';
      else if (w === 'laser') { ready = g.laserCharge >= 1; txt = g.lasers.length ? 'Firing' : ready ? 'Ready' : Math.round(g.laserCharge * 100) + '%'; }
      else if (w === 'quake') { ready = g.quakeCharge >= 1; txt = ready ? 'Ready' : Math.round(g.quakeCharge * 100) + '%'; }
      else { const c = eco.costOf(w); ready = eco.coins >= c; txt = `${c} coins`; }
      b.classList.toggle('wait', has && !ready);
      const chg = (has ? (w === 'laser' ? g.laserCharge : w === 'quake' ? g.quakeCharge : 1) : 1).toFixed(2);
      if (b._c !== chg) { b._c = chg; b.style.setProperty('--charge', chg); }
      put($('wc-' + w), txt);
    }
    // frenzy and combo
    const fr = g.frenzy > 0;
    show(this.el.frenzyChip, fr); show(this.el.frenzyFx, fr);
    if (fr) put(this.el.frenzy, `×2 · ${Math.ceil(g.frenzy)}s`);
    show(this.el.comboChip, g.combo >= 10);
    if (g.combo >= 10) put(this.el.combo, '×' + fmtWhole(g.combo));
    let any = false;
    // the shop grows with you: a weapon's group shows once you own it or it is one of the next two to unlock,
    // and an upgrade shows once it costs no more than a little over what you have earned so far
    if ((this.shopT = (this.shopT || 0) - 0.1) <= 0) { // this part runs at 10 Hz
      this.shopT = 0.5;
      const next = GROUPS.filter((gr) => gr.id !== 'ball' && gr.id !== 'extra' && gr.id !== 'bots' && !eco.level[gr.id])
        .map((gr) => UPGRADES.find((u) => u.id === gr.id)).filter(Boolean).sort((x, y) => eco.cost(x) - eco.cost(y)).slice(0, 2).map((u) => u.group);
      const lvls = Object.values(eco.level).reduce((x, y) => x + y, 0), reach = Math.max(150, eco.earned * 0.6);
      for (const gr of GROUPS) {
        const vis = gr.id === 'ball' || (gr.id === 'extra' ? lvls >= 3 : gr.id === 'bots' ? eco.has('drill') : gr.id === 'shoring' ? g.floor >= 1
          : eco.level[gr.id] > 0 || next.includes(gr.id));
        show($('grp-' + gr.id), vis);
      }
      let best = null;
      for (const u of UPGRADES) {
        const lv = eco.level[u.id], close = u.req ? eco.level[u.req[0]] >= u.req[1] - 1 : true;
        const vis = lv > 0 || (close && !eco.locked(u) && eco.cost(u) <= reach) || (u.max === 1 && !u.spec && !u.needs);
        show($('up-' + u.id), vis || !!(u.spec && close));
        // best next buy: the cheapest affordable upgrade for something you own, favouring the weapon in your hand
        if (vis && eco.canBuy(u) && !u.spec && !$('grp-' + u.group).hidden) {
          const score = eco.cost(u) * (u.group === g.weapon ? 0.6 : 1) * (u.max === 1 ? 0.8 : 1);
          if (!best || score < best.score) best = { u, score };
        }
      }
      for (const h of document.querySelectorAll('#shop .paths')) {
        let el = h.nextElementSibling, any = false;
        for (; el; el = el.nextElementSibling) if (!el.hidden) any = true;
        show(h, any);
      }
      if (this.rec !== best?.u.id) {
        if (this.rec) $('up-' + this.rec)?.classList.remove('rec');
        this.rec = best?.u.id;
        if (this.rec) $('up-' + this.rec).classList.add('rec');
        if (best && !this.firstBuyTip && eco.balls > 0 && lvls === 0) { // the very first upgrade you can afford
          this.firstBuyTip = true;
          this.toast('You can buy an upgrade', `${best.u.name}: ${best.u.desc(1)}. It glows in the upgrade list`, 5);
        }
      }
    }
    for (const u of UPGRADES) {
      const lv = eco.level[u.id], maxed = lv >= u.max, why = eco.lockReason(u), locked = !!why;
      if (!maxed && eco.canBuy(u)) any = true;
      put($('lv-' + u.id), u.max === 1 ? '' : ` ${lv}`);
      put($('ds-' + u.id), maxed ? u.desc(lv) : why || u.desc(lv));
      put($('co-' + u.id), maxed ? (u.max === 1 ? (u.spec ? 'Chosen' : 'Owned') : 'MAX') : locked && u.excl && eco.level[u.excl] ? '—' : fmt(eco.cost(u)));
      const b = $('up-' + u.id), dis = maxed || !eco.canBuy(u);
      if (b.disabled !== dis) b.disabled = dis;
      b.classList.toggle('locked', locked);
      b.classList.toggle('owned', u.max === 1 && maxed);
    }
    this.shopBtn.classList.toggle('can-buy', any); // a dot on the phone's Upgrades button
  }
}
