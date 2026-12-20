// HTML interface over the canvas: top bar, upgrade shop, minimap.
import { W, H, CX, DROP_COST } from '../config.js';
import { UPGRADES } from '../core/economy.js';
import { COLOR, LAYERS, layerAt, AIR, kmAt, EARTH_KM, CENTER_Y } from '../core/materials.js';
import { fmt, fmtWhole, fmtKm } from './format.js';

const $ = (id) => document.getElementById(id);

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
};
const icon = (id) => `<svg class="up-ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">${ICONS[id] || ''}</svg>`;

export class Hud {
  constructor(game, view, onBuy) {
    this.game = game; this.view = view;
    this.el = {
      coins: $('coins'), mined: $('mined'), minedPct: $('minedPct'), depthBar: $('depthBar'), toCenter: $('toCenter'),
      depth: $('depth'), layer: $('layer'), balls: $('balls'), hint: $('hint'), toast: $('toast'),
    };
    // shop buttons, rendered once and updated in place
    $('shop').innerHTML = UPGRADES.map((u) => `
      <button class="up" id="up-${u.id}" type="button">
        ${icon(u.id)}
        <span class="up-name">${u.name}<em id="lv-${u.id}"></em></span>
        <span class="up-desc" id="ds-${u.id}"></span>
        <span class="up-cost" id="co-${u.id}"></span>
      </button>`).join('');
    for (const u of UPGRADES) $('up-' + u.id).addEventListener('click', () => onBuy(u.id));

    // minimap: 1 minimap pixel = 20×20 field pixels
    this.mm = $('minimap');
    this.mm.width = W / 20; this.mm.height = H / 20;
    this.mmCtx = this.mm.getContext('2d');
    this.mmImg = this.mmCtx.createImageData(this.mm.width, this.mm.height);
    this.mmRow = 0;
    this.mmView = $('mmView');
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
        const id = f.get(x, y);
        if (id === AIR) {
          if (y < 300 && my < 12) { img[o] = 124; img[o + 1] = 196; img[o + 2] = 240; }
          else { img[o] = 12; img[o + 1] = 8; img[o + 2] = 6; }
        } else { const c = COLOR[id]; img[o] = c >> 16; img[o + 1] = (c >> 8) & 255; img[o + 2] = c & 255; }
        img[o + 3] = 255;
      }
    }
    this.mmCtx.putImageData(this.mmImg, 0, 0);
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
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(18,12,9,0.72)'; ctx.fillRect(0, 0, w, h);
    const top = v.camY - h / 2 / v.zoom, bottom = v.camY + h / 2 / v.zoom;
    const sy = (y) => (y - v.camY) * v.zoom + h / 2;
    let step = 5;
    for (const s of [5, 10, 20, 50, 100, 200, 500, 1000]) { step = s; if (s * v.zoom >= 56) break; }
    ctx.font = '700 11px Nunito, system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    const marks = [...LAYERS.slice(1).map((l) => l.from), CENTER_Y, 150].map(sy);
    for (let y = Math.ceil(top / step) * step; y <= bottom; y += step) {
      if (y < 0 || y > H) continue;
      const py = sy(y);
      if (marks.some((m) => Math.abs(m - py) < 26)) continue; // keep clear of layer labels
      ctx.fillStyle = 'rgba(247,234,214,0.55)'; ctx.fillRect(w - 10, py, 10, 1);
      ctx.fillStyle = '#c4ab8d';
      ctx.fillText(fmtKm(kmAt(y)), 4, py);
    }
    // real layer boundaries
    for (const l of [...LAYERS.slice(1), { name: 'Center', from: CENTER_Y, km: EARTH_KM }]) {
      const py = sy(l.from);
      if (py < -20 || py > h + 20) continue;
      ctx.fillStyle = '#f5b93a'; ctx.fillRect(0, py - 1, w, 2);
      ctx.font = '12px "Lilita One", sans-serif'; ctx.fillText(l.name, 3, py - 9, w - 6);
      ctx.font = '700 11px Nunito, system-ui, sans-serif'; ctx.fillText(fmtKm(l.km), 3, py + 10, w - 6);
    }
    // sea level and the deepest point so far
    const sea = sy(150);
    if (sea > 0 && sea < h) { ctx.fillStyle = '#7cc4f0'; ctx.fillRect(0, sea, w, 2); ctx.fillText('Sea level', 3, sea - 8, w - 6); }
    const d = sy(this.game.field.deepest);
    if (d > 0 && d < h) {
      ctx.fillStyle = '#ffe3a3';
      ctx.beginPath(); ctx.moveTo(w, d); ctx.lineTo(w - 9, d - 6); ctx.lineTo(w - 9, d + 6); ctx.fill();
    }
  }

  update(dt) {
    this.minimapStep();
    this.drawRuler();
    if (this.toastTimer > 0) { this.toastTimer -= dt; if (this.toastTimer <= 0) this.el.toast.hidden = true; }
    const v = this.view;
    const hw = v.w / 2 / v.zoom, hh = v.h / 2 / v.zoom;
    const s = this.mmView.style;
    s.top = `${((v.camY - hh) / H) * 100}%`; s.height = `${((hh * 2) / H) * 100}%`;
    s.left = `${Math.max(0, (v.camX - hw) / W) * 100}%`; s.width = `${Math.min(1, (hw * 2) / W) * 100}%`;

    this.slow -= dt;
    if (this.slow > 0) return;
    this.slow = 0.1; // text updates at 10 Hz
    const g = this.game, eco = g.eco, f = g.field;
    this.el.coins.textContent = fmt(eco.coins);
    this.el.mined.textContent = fmt(f.mined);
    const pct = (f.mined / (W * H)) * 100;
    this.el.minedPct.textContent = pct < 10 ? pct.toFixed(2) + '%' : pct.toFixed(1) + '%';
    const km = g.wonAt ? EARTH_KM : Math.max(0, kmAt(f.deepest));
    this.el.depth.textContent = fmtKm(km);
    this.el.depthBar.style.width = (100 * km / EARTH_KM).toFixed(2) + '%';
    this.el.toCenter.textContent = g.wonAt ? 'You reached the center of the Earth' : `${fmtWhole(EARTH_KM - km)} km to the center of the Earth`;
    const layer = layerAt(f.deepest);
    this.el.layer.textContent = layer.name;
    if (layer.name !== this.layerSeen) { // milestone: broke into a new real layer
      this.layerSeen = layer.name;
      this.toast(`Into the ${layer.name.toLowerCase()}`, `${fmtWhole(layer.km)} km below sea level`);
    }
    this.el.balls.textContent = `${g.balls.n} / ${eco.capacity}`;
    let hint = '';
    if (eco.coins < DROP_COST) hint = g.freeIn > 0 ? `Out of coins: free ball in ${g.freeIn.toFixed(1)} s` : 'Out of coins: one free ball ready';
    else if (g.balls.n >= eco.capacity) hint = 'All balls in flight. Upgrade capacity to drop more';
    this.el.hint.textContent = hint;
    this.el.hint.hidden = !hint;
    for (const u of UPGRADES) {
      const lv = eco.level[u.id], maxed = lv >= u.max;
      $('lv-' + u.id).textContent = ` ${lv}`;
      $('ds-' + u.id).textContent = u.desc(lv);
      $('co-' + u.id).textContent = maxed ? 'MAX' : fmt(eco.cost(u));
      $('up-' + u.id).disabled = maxed || !eco.canBuy(u);
    }
  }
}
