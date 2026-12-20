// HTML interface over the canvas: top bar, upgrade shop, minimap.
import { W, H, CX, DROP_COST } from '../config.js';
import { UPGRADES } from '../core/economy.js';
import { COLOR, LAYERS, layerAt, AIR } from '../core/materials.js';
import { fmt, fmtWhole } from './format.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(game, view, onBuy) {
    this.game = game; this.view = view;
    this.el = {
      coins: $('coins'), mined: $('mined'), minedPct: $('minedPct'), minedBar: $('minedBar'),
      depth: $('depth'), layer: $('layer'), balls: $('balls'), hint: $('hint'),
    };
    // shop buttons, rendered once and updated in place
    $('shop').innerHTML = UPGRADES.map((u) => `
      <button class="up" id="up-${u.id}" type="button">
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
    $('mmLayers').innerHTML = LAYERS.map((l) => `<span style="top:${(l.from / H) * 100}%">${l.name}</span>`).join('');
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

  update(dt) {
    this.minimapStep();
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
    this.el.mined.textContent = fmtWhole(f.mined);
    const pct = (f.mined / (W * H)) * 100;
    this.el.minedPct.textContent = pct < 10 ? pct.toFixed(2) + '%' : pct.toFixed(1) + '%';
    this.el.minedBar.style.width = Math.min(100, pct) + '%';
    this.el.depth.textContent = fmtWhole(f.deepest);
    this.el.layer.textContent = layerAt(f.deepest).name;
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
