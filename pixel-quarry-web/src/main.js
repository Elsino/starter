// Boot: wires the game, the three.js view, the HTML interface and input together.
import { DT, W, H } from './config.js';
import { Game } from './core/game.js';
import { View, MAX_ZOOM } from './render/view.js';
import { Hud } from './ui/hud.js';
import { startAudio, frameSounds, buySound, boomSound, clickSound, setMuted, isMuted, suspendAudio, setMusicDepth, outputLevel,
  critSound, drillSound, bombDropSound, chestSound, crystalSound, comboSound, setLaserHum, laserWobble } from './audio/sfx.js';
import { loadSettings, saveSettings, applyAudio, SettingsUI } from './ui/settings.js';
import { saveGame, loadGame, deleteSave, within } from './save/save.js';
import { isOre, GOLD, DIAMOND } from './core/materials.js';
import { UPGRADES } from './core/economy.js';
import { fmt } from './ui/format.js';
import { Popups } from './ui/popups.js';

async function start(hotData = {}) {
  const canvas = document.getElementById('game');
  const stage = document.getElementById('stage');
  // A saved run in this browser wins; otherwise fall back to what the page kept across an update.
  const save = hotData.fresh ? null : await within(2500, loadGame());
  const saved = save ? { zoom: hotData.zoom, camY: hotData.camY } : hotData;
  const game = new Game((save && save.seed) || saved.seed || 20261220);
  if (save) game.restore(save); else game.eco.load(saved.eco);
  game.generate(120, 0); // the first rows before the first frame

  const settings = loadSettings();
  applyAudio(settings);
  const view = new View(canvas, game);
  window.pq = { game, view }; // handy in the browser console: pq.game.eco.coins = 1e6
  const WEAPON_NAMES = { ball: 'Balls', bomb: 'Bombs', drill: 'Drills', laser: 'The laser' };
  const selectWeapon = (w) => {
    if (!game.eco.has(w)) {
      const u = UPGRADES.find((x) => x.id === w);
      hud.toast(`${WEAPON_NAMES[w]}: locked`, `Unlock in the Upgrades panel for ${fmt(game.eco.cost(u))} coins`, 3);
      document.getElementById('panel').classList.add('open');
      return;
    }
    game.weapon = w; clickSound();
  };
  const hud = new Hud(game, view, (id) => {
    if (!game.eco.buy(id)) return;
    buySound();
    // a new weapon is picked right away
    if (['bomb', 'drill', 'laser'].includes(id)) { game.weapon = id; hud.toast(`${WEAPON_NAMES[id]} unlocked`, 'Selected. Tap the ground to use it; switch with the weapon bar or keys 1–4', 4); }
  }, selectWeapon);
  /** Uses the selected weapon at screen x, with its sound. */
  const useWeapon = (sx) => {
    const n = game.drop(view.toField(sx, 0)[0]);
    if (n && game.weapon === 'bomb') bombDropSound();
    return n;
  };

  const fit = () => {
    const r = stage.getBoundingClientRect();
    view.resize(Math.max(1, r.width), Math.max(1, r.height));
  };
  fit();
  new ResizeObserver(fit).observe(stage);
  view.zoom = saved.zoom || view.startZoom();
  // start with sea level just below the top bar, whatever the screen size
  const barBottom0 = document.getElementById('bar').getBoundingClientRect().bottom - canvas.getBoundingClientRect().top;
  view.camY = saved.camY ?? (150 - (barBottom0 + 90 - view.h / 2) / view.zoom);
  view.camX = W / 2;
  view.clampCamera();

  let fresh = false;
  window.claude?.hot?.snapshot(() => (fresh ? { fresh: true } : { seed: game.seed, eco: game.eco.toJSON(), zoom: view.zoom, camY: view.camY }));

  // ── saving ─────────────────────────────────────────────────────────────
  const savedEl = document.getElementById('saved');
  let saving = false;
  const doSave = async (show) => {
    if (saving || fresh || game.eco.balls === 0) return;
    saving = true;
    try { await saveGame(game); if (show) { savedEl.textContent = 'Saved'; savedEl.hidden = false; setTimeout(() => { savedEl.hidden = true; }, 1400); } }
    catch { savedEl.textContent = 'Saving is not available in this browser'; savedEl.hidden = false; }
    saving = false;
  };
  setInterval(() => { if (settings.autosave) doSave(false); }, 20000);
  addEventListener('visibilitychange', () => {
    const hidden = document.visibilityState === 'hidden';
    if (hidden && settings.autosave) doSave(false);
    suspendAudio(hidden && settings.bgMute);
  });
  addEventListener('pagehide', () => { if (settings.autosave) doSave(false); });
  addEventListener('keydown', (e) => { if (e.code === 'F5' && !e.ctrlKey) { e.preventDefault(); doSave(true); } });
  document.getElementById('saveBtn').addEventListener('click', () => doSave(true));
  for (const btn of [document.getElementById('newBtn'), document.getElementById('menuNew')]) {
    let armed = 0;
    btn.addEventListener('click', async () => {
      clickSound();
      if (Date.now() - armed > 3000) {
        armed = Date.now(); btn.textContent = 'Press again to restart'; btn.classList.add('armed');
        setTimeout(() => { btn.textContent = 'New game'; btn.classList.remove('armed'); }, 3000);
        return;
      }
      fresh = true;
      await within(2000, deleteSave());
      location.reload();
    });
  }
  if (save) {
    document.getElementById('startBtn').dataset.label = 'Continue digging';
    document.getElementById('menuNew').hidden = false;
    document.getElementById('lead').textContent = `Welcome back: ${new Intl.NumberFormat('en').format(save.mined)} rocks mined so far.`;
  }

  // ── input ──────────────────────────────────────────────────────────────
  const pointers = new Map();
  let dropping = null; // { x } in screen space while the drop button is held
  let dropAcc = 0, pan = null, pinch = null, hover = null, lensAt = null;
  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = local(e);
    if (e.pointerType === 'mouse') hover = { x, y }; else lensAt = { x, y };
    pointers.set(e.pointerId, { x, y });
    if (e.pointerType === 'mouse' && (e.button !== 0 || keys.has('Space'))) { pan = { x, y, camX: view.camX, camY: view.camY }; return; }
    // every press drops a ball right away (a quick tap can end before the next frame),
    // even a second finger: fast taps with two thumbs often overlap
    if (running) useWeapon(x);
    if (pointers.size >= 2) { // two fingers down: stop the hold-to-drop stream; moving them pans and zooms
      dropping = null;
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, camX: view.camX, camY: view.camY };
      return;
    }
    dropping = { x, y, t: performance.now() }; dropAcc = 0;
  });
  canvas.addEventListener('pointermove', (e) => {
    const [x, y] = local(e);
    if (e.pointerType === 'mouse') hover = { x, y };
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x, y });
    if (pan) { view.camX = pan.camX - (x - pan.x) / view.zoom; view.camY = pan.camY - (y - pan.y) / view.zoom; view.clampCamera(); }
    else if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      view.zoom = pinch.zoom; view.camX = pinch.camX; view.camY = pinch.camY;
      view.setZoom(pinch.zoom * (d / pinch.d), pinch.mx, pinch.my);
      view.camX -= (mx - pinch.mx) / view.zoom; view.camY -= (my - pinch.my) / view.zoom;
      view.clampCamera();
    } else if (dropping) { dropping.x = x; dropping.y = y; if (e.pointerType !== 'mouse') lensAt = { x, y }; }
  });
  const up = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) { if (pinch) dropping = null; pinch = null; }
    if (pointers.size === 0) { pan = null; dropping = null; }
  };
  canvas.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') hover = null; });
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [x, y] = local(e);
    const dy = e.deltaY * (e.deltaMode === 1 ? 30 : 1);
    if (e.shiftKey) { view.camY += dy / view.zoom; view.clampCamera(); return; }      // scroll
    if (Math.abs(e.deltaX) > Math.abs(dy)) { view.camX += e.deltaX / view.zoom; view.clampCamera(); return; } // trackpad sideways
    view.setZoom(view.zoom * Math.exp(-dy * 0.0022), x, y);                            // zoom where you point
  }, { passive: false });

  const keys = new Set();
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea')) return;
    keys.add(e.code);
    if (e.code === 'Space') e.preventDefault();
    if (e.code === 'KeyZ') toggleLens();
    if (e.code === 'Equal' || e.code === 'NumpadAdd') view.setZoom(view.zoom * 1.25);
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') view.setZoom(view.zoom / 1.25);
    if (e.code === 'KeyF') { view.zoom = view.fitWidth(); view.clampCamera(); }
    if (e.code === 'KeyM') toggleMute();
    if (e.code === 'KeyH' && started && overlay.hidden && !settingsUI?.isOpen && help.hidden) setZen(!document.body.classList.contains('zen'));
    const wk = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
    if (wk >= 0) selectWeapon(['ball', 'bomb', 'drill', 'laser'][wk]);
    if (e.code === 'Escape' && started) { if (!help.hidden) closeHelp(); else if (overlay.hidden) openMenu(); else resume(); }
    if (e.code === 'Digit0') { view.camY = 0; view.clampCamera(); }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); dropping = null; pointers.clear(); pan = null; });

  const muteBtn = document.getElementById('mute');
  const paintMute = () => { muteBtn.setAttribute('aria-pressed', String(isMuted())); muteBtn.setAttribute('aria-label', isMuted() ? 'Unmute all sound' : 'Mute all sound'); };
  const toggleMute = () => {
    settings.mute.master = !settings.mute.master;
    setMuted(settings.mute.master); saveSettings(settings); paintMute(); settingsUI?.refresh();
    if (!isMuted()) { startAudio(); clickSound(); }
  };
  paintMute();
  muteBtn.addEventListener('click', toggleMute);
  document.getElementById('fitBtn').addEventListener('click', () => { view.zoom = view.fitWidth(); view.clampCamera(); });
  document.getElementById('zoomIn').addEventListener('click', () => view.setZoom(view.zoom * 1.4));
  document.getElementById('zoomOut').addEventListener('click', () => view.setZoom(view.zoom / 1.4));

  const lensEl = document.getElementById('lens'), lensBtn = document.getElementById('lensBtn'), lensZoomEl = document.getElementById('lensZoom');
  let lensOn = false;
  const toggleLens = () => { lensOn = !lensOn; lensBtn.setAttribute('aria-pressed', String(lensOn)); if (!lensOn) { lensEl.hidden = true; view.lens = null; } };
  lensBtn.addEventListener('click', toggleLens);
  const updateLens = () => {
    const p = dropping || hover || lensAt;
    if (!lensOn || !p) { lensEl.hidden = true; view.lens = null; return; }
    const size = Math.round(Math.min(300, Math.max(160, Math.min(view.w, view.h) * 0.34)));
    const zoom = Math.min(16, Math.max(5, view.zoom * 4));
    const barBottom = document.getElementById('bar').getBoundingClientRect().bottom - canvas.getBoundingClientRect().top + 6;
    const sx = Math.min(view.w - size / 2, Math.max(size / 2 + 8, p.x));
    const sy = Math.min(view.h - size / 2, Math.max(size / 2 + barBottom, p.y));
    view.lens = { sx, sy, size, zoom, px: p.x, py: p.y }; // the frame may move; it always magnifies the pointer
    lensEl.hidden = false;
    lensEl.style.width = lensEl.style.height = size + 'px';
    lensEl.style.transform = `translate(${sx - size / 2}px, ${sy - size / 2}px)`;
    lensZoomEl.textContent = `×${zoom.toFixed(zoom < 10 ? 1 : 0)}`;
  };

  const panel = document.getElementById('panel');
  document.getElementById('shopToggle').addEventListener('click', () => panel.classList.toggle('open'));

  // ── hiding the interface: one small button brings it all back ──────────
  const showUi = document.getElementById('showUi'), hideUi = document.getElementById('hideUi');
  const setZen = (on, focus) => {
    document.body.classList.toggle('zen', on);
    showUi.hidden = !on;
    try { localStorage.setItem('pq-ui-hidden', on ? '1' : ''); } catch {}
    if (on) lensOn && toggleLens();
    if (focus) (on ? showUi : hideUi).focus();
  };
  hideUi.addEventListener('click', () => { setZen(true, true); clickSound(); });
  showUi.addEventListener('click', () => { setZen(false, true); clickSound(); });
  try { if (localStorage.getItem('pq-ui-hidden')) setZen(true); } catch {}

  // ── reaching the center of the Earth ───────────────────────────────────
  let winShown = !!(save && save.wonAt); // already seen in an earlier session
  const winEl = document.getElementById('win');
  const showWin = () => {
    winShown = true;
    const t = game.wonAt, mins = Math.floor(t / 60), hrs = Math.floor(mins / 60);
    const stats = [
      [hrs ? `${hrs} h ${mins % 60} min` : `${mins} min`, 'Time to the center'],
      [fmt(game.field.mined), 'Rocks mined'],
      [fmt(game.eco.balls), 'Balls dropped'],
      [fmt(game.eco.earned), 'Coins earned'],
    ];
    const box = document.getElementById('winStats');
    box.innerHTML = '';
    for (const [v, l] of stats) { const d = document.createElement('div'), b = document.createElement('b'), sp = document.createElement('span'); b.textContent = v; sp.textContent = l; d.append(b, sp); box.append(d); }
    winEl.hidden = false;
    doSave(false);
  };
  document.getElementById('keepBtn').addEventListener('click', () => { winEl.hidden = true; });

  // ── main loop ──────────────────────────────────────────────────────────
  let running = false, acc = 0, last = performance.now();
  const popups = new Popups(document.getElementById('stage'));
  let popWait = 0, drillWait = 0;
  const onScreen = (x, y) => {
    const sx = (x - view.camX) * view.zoom + view.w / 2, sy = (y - view.camY) * view.zoom + view.h / 2;
    return sx > 80 && sx < view.w - 10 && sy > 90 && sy < view.h - 10 ? [sx, sy] : null;
  };
  const overlay = document.getElementById('overlay');
  // Drop all: releases every ball you have room (and coins) for, spread over the visible ground
  document.getElementById('dropAll').addEventListener('click', () => {
    if (!running) return;
    const [x0] = view.toField(90, 0), [x1] = view.toField(view.w - 10, 0);
    const lo = Math.max(10, x0), hi = Math.min(W - 10, x1);
    const room = game.eco.capacity - game.balls.n;
    for (let k = 0; k < room; k++) if (!game.drop(lo + (hi - lo) * ((k + 0.5) / room) + (Math.random() - 0.5) * 6, 'ball')) break;
  });

  // ── main menu, pause, settings, help ───────────────────────────────────
  // The game runs only while no menu or window is open.
  let started = false, menuOpen = true;
  const startBtn = document.getElementById('startBtn');
  const help = document.getElementById('help');
  const fpsEl = document.getElementById('fps');
  const sync = () => { running = started && !menuOpen && !settingsUI.isOpen && help.hidden; if (running) last = performance.now(); };
  const applySettings = (st, what) => {
    if (what === 'audio' || what === 'all') { applyAudio(st); paintMute(); }
    view.setQuality(st.quality);
    view.shakeOn = st.shake;
    view.particles = { off: 0, low: 0.35, full: 1 }[st.particles] ?? 1;
    fpsEl.hidden = !st.fps;
  };
  const settingsUI = new SettingsUI(settings, applySettings);
  settingsUI.onClose = sync;
  applySettings(settings, 'all');

  const openMenu = () => {
    menuOpen = true; overlay.hidden = false;
    startBtn.textContent = 'Resume';
    document.getElementById('menuNew').hidden = false;
    document.getElementById('lead').textContent = `Paused. ${new Intl.NumberFormat('en').format(game.field.mined)} rocks mined so far.`;
    sync(); clickSound(); startBtn.focus();
  };
  const resume = () => {
    startAudio(); clickSound();
    overlay.hidden = true; menuOpen = false; started = true;
    sync();
  };
  const openHelp = () => { clickSound(); help.hidden = false; sync(); document.getElementById('helpDone').focus(); };
  const closeHelp = () => { help.hidden = true; clickSound(); sync(); (overlay.hidden ? canvas : document.getElementById('menuHelp')).focus?.(); };
  startBtn.disabled = false;
  startBtn.textContent = startBtn.dataset.label || 'Start digging';
  startBtn.addEventListener('click', resume);
  document.getElementById('menuSettings').addEventListener('click', () => { clickSound(); settingsUI.open('audio'); sync(); });
  document.getElementById('settingsBtn').addEventListener('click', () => { clickSound(); settingsUI.open('audio'); sync(); });
  document.getElementById('menuBtn').addEventListener('click', openMenu);
  document.getElementById('menuHelp').addEventListener('click', openHelp);
  document.getElementById('helpDone').addEventListener('click', closeHelp);
  document.getElementById('helpClose').addEventListener('click', closeHelp);
  help.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeHelp(); } });
  help.addEventListener('click', (e) => { if (e.target === help) closeHelp(); });
  // the Settings window shows a live output meter
  const vu = document.getElementById('vu');
  setInterval(() => { if (settingsUI.isOpen) vu.style.width = Math.round(outputLevel() * 100) + '%'; }, 60);

  let idle = 1, fpsN = 0, fpsT = 0;
  view.renderer.setAnimationLoop((now) => {
    const frame = Math.min(0.1, (now - last) / 1000);
    last = now;
    // behind the start screen the picture only needs an occasional refresh: keeps the button responsive
    view.adaptive = running;
    if (!running) { idle += frame; if (idle < 0.5) return; idle = 0; }
    // scroll keys
    const sp = 900 / view.zoom * frame;
    if (keys.has('KeyW') || keys.has('ArrowUp')) view.camY -= sp;
    if (keys.has('KeyS') || keys.has('ArrowDown')) view.camY += sp;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) view.camX -= sp;
    if (keys.has('KeyD') || keys.has('ArrowRight')) view.camX += sp;
    view.clampCamera();

    if (running) {
      if (dropping) {
        if (performance.now() - (dropping.t || 0) > 220) dropAcc += frame * settings.holdRate;
        while (dropAcc >= 1) { dropAcc--; useWeapon(dropping.x); }
      }
      acc += frame;
      while (acc >= DT) { game.step(DT); acc -= DT; }
    }
    game.generate(5, Math.floor(view.camY / 256));

    // sounds + a small shake when gold breaks
    const f = game.field;
    let ore = 0;
    for (let e = 0; e < f.eventCount; e++) { const id = f.events[e * 3 + 2]; if (isOre(id) && id > ore) ore = id; }
    const b = game.balls;
    if (running) {
      frameSounds(f.eventCount, ore, b.hitN);
      if (b.critN) critSound();
      if (b.sparkN && (drillWait -= frame) <= 0) { drillSound(); drillWait = 0.09; }
      setLaserHum(game.lasers.length > 0);
      if (game.lasers.length) laserWobble();
    } else setLaserHum(false);
    if ((ore === GOLD || ore === DIAMOND) && view.shakeOn) view.shake = Math.max(view.shake, 0.4);
    // chests, crystals and combos
    for (const n of game.notices) {
      if (!running) break;
      const p = onScreen(n.x, n.y);
      if (n.type === 'chest') {
        chestSound();
        if (p && settings.popups) popups.spawn(p[0], p[1], `Treasure! +${fmt(Math.round(n.amount))}`, 'chest');
        if (view.particles) view.burst(n.x, n.y, [1.0, 0.82, 0.3], 26);
        view.pulse(n.x, n.y, 30);
      } else if (n.type === 'crystal') {
        crystalSound();
        if (p && settings.popups) popups.spawn(p[0], p[1], 'FRENZY ×2!', 'crystal');
        if (view.particles) view.burst(n.x, n.y, [0.8, 0.5, 1.0], 34);
        view.pulse(n.x, n.y, 40);
        if (view.shakeOn) view.shake = Math.max(view.shake, 0.6);
      } else if (n.type === 'combo') {
        comboSound(Math.log2(n.amount / 50) | 0);
        if (p && settings.popups) popups.spawn(p[0], Math.max(120, p[1] - 30), `Combo ${fmt(n.amount)}! +${fmt(Math.round(n.bonus))}`, 'combo');
      }
    }
    game.notices.length = 0;
    if (running && f.blastLog.length) boomSound(f.blastLog.length / 3);

    // floating coin numbers for ore, BOOM for TNT
    popWait -= frame;
    if (running && settings.popups && popWait <= 0) {
      for (let e = 0; e < f.eventCount; e++) {
        const id = f.events[e * 3 + 2];
        if (!isOre(id)) continue;
        const p = onScreen(f.events[e * 3], f.events[e * 3 + 1]);
        if (!p) continue;
        const v = game.eco.blockValue(id, f.events[e * 3 + 1]);
        popups.spawn(p[0], p[1], '+' + (v >= 10 ? fmt(Math.round(v)) : v.toFixed(1)), 'ore' + id);
        popWait = 0.09;
        break;
      }
    }
    for (let i = 0; running && settings.popups && i < f.blastLog.length && i < 9; i += 3) {
      const p = onScreen(f.blastLog[i], f.blastLog[i + 1]);
      if (p) popups.spawn(p[0], p[1], 'BOOM!', 'boom');
    }

    // the cave backdrop reacts: blasts send shockwaves, the pointer carries a lantern
    for (let i = 0; running && i < f.blastLog.length && i < 18; i += 3) view.pulse(f.blastLog[i], f.blastLog[i + 1], f.blastLog[i + 2]);
    const lp = hover || dropping;
    view.pointer = lp && running ? view.toField(lp.x, lp.y) : null;
    updateLens();
    view.sync(frame);
    hud.update(frame);
    setMusicDepth(view.camY / H);
    if (settings.fps) { fpsN++; fpsT += frame; if (fpsT >= 0.5) { fpsEl.textContent = Math.round(fpsN / fpsT) + ' FPS'; fpsN = 0; fpsT = 0; } }
    if (game.wonAt && !winShown) showWin();
    f.clearEvents();
  });

  // drop-line marker that follows the mouse (where balls will fall)
  const marker = document.getElementById('marker');
  setInterval(() => {
    const p = dropping || hover;
    marker.hidden = !p || !running;
    if (p) marker.style.transform = `translateX(${p.x}px)`;
  }, 33);
}

// Restore game state after a page update (claude.ai) or start fresh.
const hot = window.claude?.hot;
if (hot?.ready) hot.ready(start); else start(hot?.data ?? {});
