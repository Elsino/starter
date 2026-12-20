// Boot: wires the game, the three.js view, the HTML interface and input together.
import { DT, W, H } from './config.js';
import { Game, CANNON_WEAPONS, ACTIVE_SECS, PROP_FLOOR } from './core/game.js';
import { View } from './render/view.js';
import { Hud } from './ui/hud.js';
import { startAudio, frameSounds, buySound, boomSound, caveInSound, clickSound, setMuted, isMuted, suspendAudio, setMusicDepth, setMusicLayer, outputLevel,
  critSound, drillSound, bombDropSound, chestSound, crystalSound, comboSound, setLaserHum, laserWobble,
  splitSound, splashSound, slideSound, critterSound, relicSound, goalSound, achievementSound, quakeSound, gateSound, sealSound,
  creakSound, demolishSound, tremorSound, clangSound, chimeSound, timberSound } from './audio/sfx.js';
import { loadSettings, saveSettings, applyAudio, SettingsUI } from './ui/settings.js';
import { saveGame, loadGame, deleteSave, within, exportSave, importSave, claimSaveLock } from './save/save.js';
import { isOre, GOLD, DIAMOND, GATES, LAYERS, WORLD, layerAt, kmAt } from './core/materials.js';
import { UPGRADES, WEAPONS, WEAPON_NAMES } from './core/economy.js';
import { makeMods, dayKey, dailyRule, DAILY_SECONDS, startCoins, shardsFor, ACHIEVEMENTS, LAYER_FACTS, RELICS, PERKS, perkCost, expedition, expeditionChoices } from './core/progress.js';
import { loadMeta, saveMeta, Journal } from './ui/journal.js';
import { fmt, fmtWhole, fmtKm } from './ui/format.js';
import { Popups } from './ui/popups.js';
import { logEvent, flush as flushLog, playLog } from './ui/playlog.js';

const MODE_KEY = 'pq-mode'; // set just before a reload: 'daily' starts the daily challenge
const AWAY_CAP = 8 * 3600;  // offline earnings stop after 8 hours

async function start(hotData = {}) {
  const canvas = document.getElementById('game');
  const stage = document.getElementById('stage');
  const meta = loadMeta();
  let mode = '';
  try { mode = sessionStorage.getItem(MODE_KEY) || ''; sessionStorage.removeItem(MODE_KEY); } catch {}
  const daily = mode === 'daily';
  const today = dayKey(), rule = daily ? dailyRule(today) : null;
  // A saved run in this browser wins; otherwise fall back to what the page kept across an update.
  const save = hotData.fresh || daily ? null : await within(2500, loadGame());
  const saved = save ? { zoom: hotData.zoom, camY: hotData.camY } : daily ? {} : hotData;
  // later worlds: tougher rock (and richer, through the mods)
  const ex = !daily && meta.world > 1 ? expedition(meta.expedition) : null; // the world chosen at the last rebirth
  WORLD.hpMul = daily ? (rule.id === 'heavy' ? 1.5 : 1) : (1 + 0.25 * (meta.world - 1)) * (ex?.hp || 1);
  // every new game digs a new world (?seed=123 in the address picks one, for testing or sharing a world)
  const urlSeed = +new URLSearchParams(location.search).get('seed') || 0;
  if (!daily && !save && !saved.seed && !meta.seed) { meta.seed = urlSeed || 1 + Math.floor(Math.random() * 2 ** 30); saveMeta(meta); }
  const seed = daily ? today : (save && save.seed) || saved.seed || urlSeed || meta.seed;
  const game = new Game(seed, {
    mods: makeMods(meta, rule), limit: daily ? DAILY_SECONDS : 0, terrain: ex?.gen,
    startCoins: daily ? (rule.id === 'rich' ? 2000 : 30) : startCoins(meta.perks.rich || 0),
  });
  if (save) game.restore(save); else if (!daily) game.eco.load(saved.eco);
  if (daily && rule.id === 'bombs') { game.eco.level.bomb = 1; game.eco.recompute(); }
  game.hasRelic = (id) => !!meta.relics[id];
  game.generate(120, 0); // the first rows before the first frame

  const settings = loadSettings();
  applyAudio(settings);
  const view = new View(canvas, game);
  window.pq = { game, view, meta }; // handy in the browser console: pq.game.eco.coins = 1e6
  const buzz = (p) => { if (settings.haptics && navigator.vibrate) try { navigator.vibrate(p); } catch {} };
  /** True the first time a tip is asked for (remembered across games and sessions). */
  const tipsShown = new Set();
  const firstTip = (key) => {
    if (tipsShown.has(key)) return false;
    tipsShown.add(key);
    try { if (localStorage.getItem(key) === '1') return false; localStorage.setItem(key, '1'); } catch { /* private mode */ }
    return true;
  };
  const refreshMods = () => { game.eco.mods = makeMods(meta, rule); game.eco.recompute(); };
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
    log(WEAPONS.includes(id) ? 'weapon_unlocked' : 'upgrade_purchased', { upgrade: id, level: game.eco.level[id] });
    // a new weapon is picked right away
    if (WEAPONS.includes(id)) { game.weapon = id; hud.toast(`${WEAPON_NAMES[id]} unlocked`, `Selected. Tap the ground to use it; switch with the weapon bar or keys 1–${WEAPONS.length}`, 4); }
    if (id === 'cannon') setPlacing('cannon');
    if (id === 'miners' && game.eco.level.miners === 1) hud.toast('Your first robot', 'It digs on its own, and keeps digging while you are away', 4);
  }, selectWeapon);
  // placing mode: 'cannon' (taps put down or take away a cannon that fires the selected weapon), 'prop' (taps stand
  // up or pull a pit prop) or null (taps use the weapon)
  let placing = null;
  let shoringTold = false; // the 'shoring unlocked' tip: once, after floor 1 opens (not once the player found the button)
  const cannonBtn = document.getElementById('cannonBtn'), propBtn = document.getElementById('propBtn');
  const setPlacing = (mode) => {
    if (mode === 'cannon' && !(game.eco.cannons > 0)) mode = null;
    if (mode === 'prop' && game.floor < PROP_FLOOR) mode = null;
    placing = mode || null;
    cannonBtn.setAttribute('aria-pressed', String(placing === 'cannon'));
    propBtn.setAttribute('aria-pressed', String(placing === 'prop'));
    document.body.classList.toggle('placing', !!placing);
    if (placing === 'cannon') hud.toast('Place cannons', `Tap where a cannon should go: it fires your selected weapon (${WEAPON_NAMES[CANNON_WEAPONS.includes(game.weapon) ? game.weapon : 'ball'].toLowerCase()}) straight down. Tap a cannon to remove it`, 4);
    else if (placing === 'prop') {
      shoringTold = true; firstTip('pq-tip-shoring'); // found the button: no 'Shoring unlocked' tip later
      const first = firstTip('pq-tip-prop');
      hud.toast('Shoring', first ? 'Tap open space under cracking rock: a pit prop holds it up. Tap a prop to pull it: rock that falls then pays as a demolition'
        : `Tap open space to stand a prop up (${game.props.length}/${game.eco.props}), or tap a prop to pull it`, first ? 7 : 3);
    }
  };
  const togglePlacing = (mode) => {
    if (mode === 'prop' && placing !== 'prop' && game.floor < PROP_FLOOR) { hud.toast('Shoring is locked', `Pit props open with floor ${PROP_FLOOR}`, 2.5); return; }
    setPlacing(placing === mode ? null : mode);
  };
  cannonBtn.addEventListener('click', () => togglePlacing('cannon'));
  propBtn.addEventListener('click', () => togglePlacing('prop'));
  const placeProp = (sx, sy) => {
    const [x, y] = view.toField(sx, sy), eco = game.eco;
    const r = game.toggleProp(x, y);
    if (r === 'placed') { if (game.props.length >= eco.props) setPlacing(null); }
    else if (r === 'pulled') { /* the 'propPull' notice plays it */ }
    else {
      clickSound();
      if (r === 'full') hud.toast('All props placed', 'Tap one to pull it out, or buy more with Pit props in the Shoring upgrades', 3);
      else if (r === 'wait') hud.toast('A prop is being cut', `The mountain broke one: you can stand it up again in ${Math.ceil(Math.min(...game.propWait))} s`, 2.5);
      else if (r === 'tall') hud.toast('Too tall', `A prop reaches at most ${eco.propHeight} blocks, from rock above to rock below`, 2.5);
      else if (r === 'unseen') hud.toast('Too dark there', 'Props go where you can see', 2);
      else if (r === 'locked') hud.toast('Shoring is locked', `Open floor ${PROP_FLOOR} first`, 2.5);
      else hud.toast('No room there', 'A prop stands in open space, under rock', 2);
    }
  };
  const placeCannon = (sx, sy) => {
    const [x, y] = view.toField(sx, sy);
    const r = game.toggleCannon(x, y);
    clickSound();
    if (r === 'full') hud.toast('All cannons placed', 'Tap one to move it, or buy more in the Cannons upgrades', 2.5);
    else if (r === 'blocked') hud.toast('No room there', 'Cannons need an open spot', 2);
    else if (r === 'placed' && game.cannons.length >= game.eco.cannons) setPlacing(null);
  };
  /** Uses the selected weapon at screen x, with its sound. */
  const useWeapon = (sx) => {
    const first = game.eco.balls === 0;
    const n = game.drop(view.toField(sx, 0)[0]);
    if (n && first) log('first_drop');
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
  window.claude?.hot?.snapshot(() => (fresh || daily ? { fresh: true } : { seed: game.seed, eco: game.eco.toJSON(), zoom: view.zoom, camY: view.camY }));

  // ── saving (a daily challenge is never saved) ──────────────────────────
  const ctxLog = () => ({ worldSeed: game.seed, world: meta.world, elapsedSeconds: Math.round(game.time), floor: game.floor, coins: Math.round(game.eco.coins), weapon: game.weapon, mined: game.field.mined });
  const log = (e, extra) => { if (!daily) logEvent(e, { ...ctxLog(), ...extra }); };
  log('session_start', { resumed: !!save, expedition: meta.expedition || null });
  const savedEl = document.getElementById('saved');
  // only one tab saves: a second open tab plays but leaves the save alone
  let mayWrite = true;
  claimSaveLock().then((ok) => { mayWrite = ok; if (!ok) setTimeout(() => hud.toast('Open in another tab', 'This tab will not save, so the two cannot overwrite each other. Close the other tab to save here', 8), 1500); });
  if (save?.fromBackup) setTimeout(() => hud.toast('Save restored from backup', 'The latest save was damaged, so the one before it was loaded', 6), 1500);
  // export and import (Settings, Gameplay)
  document.getElementById('exportSave')?.addEventListener('click', async () => {
    await doSave(false);
    const text = await exportSave().catch(() => null);
    if (!text) { hud.toast('Nothing to export yet', 'Drop a ball first, then try again', 3); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = `pixel-quarry-save-${new Date().toISOString().slice(0, 10)}.json`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  document.getElementById('importSave')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try { await importSave(await file.text()); fresh = true; location.reload(); }
    catch (err) { hud.toast('Could not import', String(err.message || err), 5); }
    e.target.value = '';
  });
  const perf = { ft: new Float32Array(240), n: 0, prev: 0, sim: 0, simMax: 0, capHits: 0, gen: 0, uploads: 0, t: 0, saveMs: 0, saveKb: 0 };
  let saving = false;
  const doSave = async (show) => {
    if (saving || fresh || daily || !mayWrite || game.eco.balls === 0) return;
    saving = true;
    try { const t0 = performance.now(); const snp = await saveGame(game); perf.saveMs = performance.now() - t0; perf.saveKb = (snp?.blocks?.byteLength || 0) / 1024; if (show) { savedEl.textContent = 'Saved'; savedEl.hidden = false; setTimeout(() => { savedEl.hidden = true; }, 1400); } }
    catch { savedEl.textContent = 'Saving is not available in this browser'; savedEl.hidden = false; }
    saving = false;
  };
  setInterval(() => { if (settings.autosave) doSave(false); }, 20000);
  addEventListener('visibilitychange', () => {
    const hidden = document.visibilityState === 'hidden';
    if (hidden && settings.autosave) doSave(false);
    if (hidden) saveMeta(meta);
    suspendAudio(hidden && settings.bgMute);
  });
  addEventListener('pagehide', () => { if (settings.autosave) doSave(false); saveMeta(meta); log('session_end'); flushLog(); });
  document.getElementById('exportLog')?.addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([playLog()], { type: 'application/json' }));
    a.download = `pixel-quarry-playlog-${new Date().toISOString().slice(0, 10)}.json`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  });
  addEventListener('keydown', (e) => { if (e.code === 'F5' && !e.ctrlKey) { e.preventDefault(); doSave(true); } });
  document.getElementById('saveBtn').addEventListener('click', () => doSave(true));
  /** Reloads into normal play or into the daily challenge (the current dig is saved first). */
  const reloadInto = async (m) => {
    if (m) { await doSave(false); try { sessionStorage.setItem(MODE_KEY, m); } catch {} }
    saveMeta(meta);
    fresh = true; // nothing from this page carries over
    location.reload();
  };
  for (const btn of [document.getElementById('newBtn'), document.getElementById('menuNew')]) {
    if (daily) { btn.textContent = 'Back to my dig'; btn.addEventListener('click', () => { clickSound(); reloadInto(''); }); continue; }
    let armed = 0;
    btn.addEventListener('click', async () => {
      clickSound();
      if (Date.now() - armed > 3000) {
        armed = Date.now(); btn.textContent = 'Press again to restart'; btn.classList.add('armed');
        setTimeout(() => { btn.textContent = 'New game'; btn.classList.remove('armed'); }, 3000);
        return;
      }
      fresh = true;
      meta.seed = 0; // the next game digs a new world
      saveMeta(meta);
      await within(2000, deleteSave());
      location.reload();
    });
  }
  // the daily challenge stays out of the way until you know the game: it shows once you reach the mantle
  if (!daily && !meta.ach?.mantle && !meta.ach?.gate1 && (meta.world || 1) < 2) document.getElementById('menuDaily').hidden = true;
  const lead = document.getElementById('lead');
  if (daily) {
    document.getElementById('startBtn').dataset.label = 'Start the challenge';
    document.getElementById('menuNew').hidden = false;
    document.getElementById('menuDaily').hidden = true;
    document.getElementById('saveBtn').hidden = true;
    lead.textContent = `Daily challenge: ${rule.name}. ${rule.desc} You have ten minutes. Same world for everyone today.`;
  } else if (save) {
    document.getElementById('startBtn').dataset.label = 'Continue digging';
    document.getElementById('menuNew').hidden = false;
    lead.textContent = `Welcome back: ${new Intl.NumberFormat('en').format(save.mined)} rocks mined so far${meta.world > 1 ? ` in world ${meta.world}` : ''}.`;
  } else if (meta.world > 1) lead.textContent = `World ${meta.world}${ex ? `: ${ex.name}. ${ex.desc}` : ': a new map, with tougher rock that pays more.'} Your perks come with you.`;

  // ── input ──────────────────────────────────────────────────────────────
  // any input means the player is here: tremors (the band's climax) only come while they are, never while idle
  const markActive = () => { game.activeT = ACTIVE_SECS; };
  for (const ev of ['pointerdown', 'keydown', 'wheel']) addEventListener(ev, markActive, { capture: true, passive: true });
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
    if (placing && pointers.size === 1) { if (running) (placing === 'prop' ? placeProp : placeCannon)(x, y); return; }
    // tap-to-toggle (accessibility): a tap while the stream is running stops it
    if (settings.tapToggle && dropping?.latch && pointers.size === 1) { dropping = null; return; }
    // every press drops a ball right away (a quick tap can end before the next frame),
    // even a second finger: fast taps with two thumbs often overlap
    if (running) useWeapon(x);
    if (pointers.size >= 2) { // two fingers down: stop the hold-to-drop stream; moving them pans and zooms
      dropping = null;
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, camX: view.camX, camY: view.camY };
      return;
    }
    dropping = { x, y, t: performance.now(), latch: settings.tapToggle }; dropAcc = 0;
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
    if (pointers.size === 0) { pan = null; if (!dropping?.latch) dropping = null; }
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
  const anyWindow = () => !overlay.hidden || settingsUI?.isOpen || !help.hidden || journal?.isOpen || !card.hidden;
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea')) return;
    keys.add(e.code);
    if (e.code === 'Space') e.preventDefault();
    if (e.code === 'KeyZ') toggleLens();
    if (e.code === 'KeyC' && started && !anyWindow()) togglePlacing('cannon');
    if (e.code === 'KeyP' && started && !anyWindow()) togglePlacing('prop');
    if (e.code === 'Equal' || e.code === 'NumpadAdd') view.setZoom(view.zoom * 1.25);
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') view.setZoom(view.zoom / 1.25);
    if (e.code === 'KeyF') { view.zoom = view.fitWidth(); view.clampCamera(); }
    if (e.code === 'KeyM') toggleMute();
    if (e.code === 'KeyH' && started && !anyWindow()) setZen(!document.body.classList.contains('zen'));
    if (e.code === 'KeyJ' && started && !anyWindow()) openJournal();
    const wk = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7'].indexOf(e.code);
    if (wk >= 0) selectWeapon(WEAPONS[wk]);
    if (e.code === 'Escape' && started) {
      if (!help.hidden) closeHelp(); else if (!card.hidden) card.querySelector('[data-esc]')?.click();
      else if (overlay.hidden) openMenu(); else resume();
    }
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

  // ── small cards: layer facts, offline earnings, the daily challenge ───
  const card = document.getElementById('card'), cardTitle = document.getElementById('cardTitle');
  const cardBody = document.getElementById('cardBody'), cardFoot = document.getElementById('cardFoot');
  /** Shows a small window; buttons: [{ label, primary, esc, on }]. The game waits while it is open. */
  const showCard = (title, html, buttons) => {
    cardTitle.textContent = title;
    cardBody.innerHTML = html;
    cardFoot.innerHTML = '';
    for (const b of buttons) {
      const el = document.createElement('button');
      el.type = 'button'; el.textContent = b.label; el.className = b.primary ? 'primary' : 'ghost';
      if (b.esc) el.dataset.esc = '1';
      el.addEventListener('click', () => { clickSound(); card.hidden = true; sync(); b.on?.(); });
      cardFoot.append(el);
    }
    card.hidden = false; sync();
    cardFoot.querySelector('.primary')?.focus();
  };
  card.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); card.querySelector('[data-esc]')?.click(); } });
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  hud.onLayer = (layer) => {
    setMusicLayer(LAYERS.indexOf(layer));
    if (!LAYER_FACTS[layer.name] || meta.facts[layer.name] || !running) return false;
    meta.facts[layer.name] = 1; saveMeta(meta);
    // a card that does not stop the dig: you can read it while the balls keep falling
    hud.toast(`Into the ${layer.name.toLowerCase()} · ${fmtWhole(layer.km)} km`, LAYER_FACTS[layer.name], 10);
    return true;
  };

  // offline earnings: half of what you earned per second when you left, for up to 8 hours
  const offerAway = () => {
    if (!save || !save.savedAt || daily) return;
    const away = Math.min(AWAY_CAP, (Date.now() - save.savedAt) / 1000);
    const amount = Math.floor((save.income5 ?? save.income ?? 0) * away * 0.5); // income over the last ~5 minutes, bonuses left out
    if (away > 60 && amount >= 1) {
      const h = Math.floor(away / 3600), m = Math.floor((away % 3600) / 60);
      showCard('While you were away…',
        `<p>Your quarry kept working for ${h ? `${h} h ` : ''}${m} min${game.eco.miners ? `, and your ${game.eco.miners > 1 ? `${game.eco.miners} robots` : 'robot'} kept digging` : ''}.</p><div class="big">+${fmt(amount)}</div><p class="tip">Half of your recent income, for up to 8 hours.</p>`,
        [{ label: 'Collect', primary: true, esc: true, on: () => { game.eco.earn(amount); buySound(); log('offline_claimed', { amount, awaySeconds: Math.round(away) }); } }]);
    }
  };

  const openDaily = () => {
    const r = dailyRule(today), best = meta.daily[today];
    showCard('Daily challenge',
      `<span class="rule">${esc(r.name)}</span><p>${esc(r.desc)}</p><p>Ten minutes to earn as many coins as you can. Everyone gets the same world today, and your perks stay at home.</p>${best ? `<p class="tip">Your best today: <b>${fmt(best)}</b> coins</p>` : ''}<p class="tip">Your own dig is saved and waits for you.</p>`,
      [{ label: 'Not now', esc: true }, { label: 'Start', primary: true, on: () => reloadInto('daily') }]);
  };
  document.getElementById('menuDaily').addEventListener('click', () => { clickSound(); openDaily(); });

  let dailyDone = false;
  const endDaily = () => {
    dailyDone = true;
    const score = Math.floor(game.eco.earned), best = meta.daily[today] || 0, record = score > best;
    if (record) meta.daily[today] = score;
    saveMeta(meta);
    buzz([40, 40, 80]); achievementSound();
    showCard("Time's up!",
      `<span class="rule">${esc(rule.name)}</span><div class="big">${fmt(score)}</div><p>coins earned in ten minutes${record && best ? ', a new best for today!' : record ? '.' : `. Your best today: ${fmt(best)}.`}</p><p class="tip">Dug to ${fmtKm(Math.max(0, kmAt(game.field.deepest)))}, ${fmtWhole(game.field.mined)} rocks mined.</p>`,
      [{ label: 'Try again', on: () => reloadInto('daily') }, { label: 'Back to my dig', primary: true, on: () => reloadInto('') }]);
  };

  // ── the journal: goals, achievements, museum, stats, rebirth ──────────
  /** Rebirth: first choose one of three expeditions for the next world. */
  const rebirth = () => {
    if (!game.wonAt || daily) return;
    const opts = expeditionChoices(game.seed + meta.world);
    winEl.hidden = true;
    journal.close?.();
    showCard(`Choose world ${meta.world + 1}`,
      `<p>Each expedition digs differently. Your perks and core shards come with you.</p>${opts.map((o) => `<p><b>${esc(o.name)}</b>: ${esc(o.desc)}</p>`).join('')}`,
      [...opts.map((o, i) => ({ label: o.name, primary: i === 0, on: () => startWorld(o.id) })), { label: 'Not yet', esc: true }]);
  };
  const startWorld = (exId) => {
    meta.expedition = exId;
    log('rebirth_started', { expedition: exId, coreMinutes: +(game.wonAt / 60).toFixed(1) }); flushLog();
    meta.shards += shardsFor(game.wonAt, meta.world);
    meta.world++;
    meta.seed = 1 + Math.floor(Math.random() * 2 ** 30);
    saveMeta(meta);
    fresh = true;
    within(2000, deleteSave()).then(() => location.reload());
  };
  const journal = new Journal(meta, game, {
    onPerk: (id) => {
      const p = PERKS.find((x) => x.id === id), l = meta.perks[id] || 0, c = perkCost(l);
      if (!p || l >= p.max || meta.shards < c) return;
      meta.shards -= c; meta.perks[id] = l + 1; saveMeta(meta);
      refreshMods(); buySound();
    },
    onRebirth: rebirth,
    onClose: () => { clickSound(); sync(); },
  });
  const openJournal = (tab) => { clickSound(); journal.open(tab); sync(); };
  document.getElementById('journalBtn').addEventListener('click', () => openJournal());
  document.getElementById('panelJournal').addEventListener('click', () => openJournal());
  document.getElementById('menuJournal').addEventListener('click', () => openJournal());

  // ── reaching the center of the Earth ───────────────────────────────────
  let winShown = !!(save && save.wonAt); // already seen in an earlier session
  const winEl = document.getElementById('win');
  const showWin = () => {
    winShown = true;
    const t = game.wonAt, mins = Math.floor(t / 60), hrs = Math.floor(mins / 60);
    meta.life.cores++; meta.bestCore = meta.bestCore ? Math.min(meta.bestCore, t) : t;
    const stats = [
      [hrs ? `${hrs} h ${mins % 60} min` : `${mins} min`, 'Time to the center'],
      [fmt(game.field.mined), 'Rocks mined'],
      [fmt(game.eco.balls), 'Balls dropped'],
      [fmt(game.eco.earned), 'Coins earned'],
    ];
    const box = document.getElementById('winStats');
    box.innerHTML = '';
    for (const [v, l] of stats) { const d = document.createElement('div'), b = document.createElement('b'), sp = document.createElement('span'); b.textContent = v; sp.textContent = l; d.append(b, sp); box.append(d); }
    const rb = document.getElementById('rebirthBtn');
    rb.hidden = daily;
    document.getElementById('winShards').textContent = daily ? '' : `Start world ${meta.world + 1} to collect ${shardsFor(t, meta.world)} core shards for permanent perks.`;
    winEl.hidden = false;
    achievementSound(); buzz([80, 60, 160]);
    doSave(false); saveMeta(meta);
  };
  document.getElementById('keepBtn').addEventListener('click', () => { winEl.hidden = true; });
  document.getElementById('rebirthBtn').addEventListener('click', () => { clickSound(); rebirth(); });

  // ── performance overlay: frame-time percentiles, simulation cost, budgets ──
  const perfFrame = (now) => {
    const d = perf.prev ? now - perf.prev : 16.7; perf.prev = now;
    perf.ft[perf.n++ % perf.ft.length] = d;
    perf.simMax = Math.max(perf.simMax * 0.98, perf.sim);
    if ((perf.t += d) < 500) return;
    perf.t = 0;
    const m = Math.min(perf.n, perf.ft.length), sorted = Array.from(perf.ft.subarray(0, m)).sort((a, b) => a - b);
    const q = (x) => sorted[Math.min(m - 1, Math.floor(m * x))].toFixed(1);
    const avg = sorted.reduce((a, b) => a + b, 0) / m, info = view.renderer.info.render;
    let debris = 0; for (let i = 0; i < view.debrisMax; i += 8) if (view.dLife[i] > 0) debris += 8;
    fpsEl.textContent = [
      `${Math.round(1000 / avg)} FPS · ${view.renderer.getPixelRatio().toFixed(2)}× res`,
      `frame p50 ${q(0.5)} · p95 ${q(0.95)} · p99 ${q(0.99)} ms`,
      `sim ${perf.sim.toFixed(1)} ms (peak ${perf.simMax.toFixed(1)}) · step cap hits ${perf.capHits}`,
      `balls ${game.balls.n} · debris ~${debris} · lights ${view.lightMax}`,
      `draw calls ${info.calls} · chunk uploads ${perf.uploads} /0.5s · gen ${perf.gen.toFixed(1)} ms`,
      perf.saveMs ? `last save ${perf.saveMs.toFixed(0)} ms · ${perf.saveKb.toFixed(1)} KB` : 'not saved yet this session',
    ].join('\n');
    perf.uploads = 0;
  };

  // ── main loop ──────────────────────────────────────────────────────────
  let running = false, acc = 0, last = performance.now();
  const popups = new Popups(document.getElementById('stage'));
  const coinChip = document.getElementById('coinChip'), digHint = document.getElementById('digHint');
  let popWait = 0, drillWait = 0, splitWait = 0, splashWait = 0, slideWait = 0, buzzWait = 0, caveWait = 0, creakWait = 0, clangWait = 0, lastMoved = 0;
  let buriedTold = false; // the 'cannon buried' toast shows once a session
  const groansTip = () => hud.toast('The floor groans', 'Tremors until you break the seal: every so often the whole floor shakes, and rock that glows red gives way', 6);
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
  const sync = () => { running = started && !menuOpen && !settingsUI.isOpen && help.hidden && !journal?.isOpen && card.hidden; if (running) last = performance.now(); };
  const applySettings = (st, what) => {
    if (what === 'audio' || what === 'all') { applyAudio(st); paintMute(); }
    view.shakeOn = st.shake && !st.reduceMotion;
    view.reduceFlash = st.reduceFlash;
    document.documentElement.style.setProperty('--ui-scale', String(st.uiScale / 100));
    document.body.classList.toggle('ui-scaled', st.uiScale !== 100);
    document.body.classList.toggle('calm', st.reduceMotion);
    view.setQuality(st.quality);
    const cavern = st.artStyle !== 'classic';
    view.style.value = cavern ? 1 : 0; view.back.dim.value = cavern ? 1 : 0;
    document.body.classList.toggle('classic-art', !cavern);
    view.particles = ({ off: 0, low: 0.35, full: 1 }[st.particles] ?? 1) * view.fxBudget; // the quality preset caps particles too
    view.back.weather = st.weather;
    fpsEl.hidden = !st.fps;
  };
  const settingsUI = new SettingsUI(settings, applySettings);
  settingsUI.onClose = sync;
  applySettings(settings, 'all');

  const openMenu = () => {
    menuOpen = true; overlay.hidden = false;
    startBtn.textContent = 'Resume';
    document.getElementById('menuNew').hidden = false;
    lead.textContent = daily ? `Paused. Daily challenge: ${rule.name}.` : `Paused. ${new Intl.NumberFormat('en').format(game.field.mined)} rocks mined so far.`;
    sync(); clickSound(); startBtn.focus();
  };
  const resume = () => {
    startAudio(); clickSound();
    overlay.hidden = true; menuOpen = false; started = true;
    setMusicLayer(LAYERS.indexOf(layerAt(view.camY)));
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

  // ── lasting progress: lifetime stats and achievements, once a second ───
  const LIFE = { mined: () => game.field.mined, earned: () => game.eco.earned, balls: () => game.eco.balls, time: () => game.time };
  const lifeLast = Object.fromEntries(Object.entries(LIFE).map(([k, f]) => [k, f()]));
  let metaT = 0;
  setInterval(() => {
    for (const [k, f] of Object.entries(LIFE)) { const v = f(); meta.life[k] += Math.max(0, v - lifeLast[k]); lifeLast[k] = v; }
    const got = ACHIEVEMENTS.filter((a) => !meta.ach[a.id] && a.test(game, meta));
    for (const a of got) meta.ach[a.id] = Date.now();
    if (got.length) {
      refreshMods(); achievementSound(); buzz(40);
      hud.toast(`Achievement: ${got[0].name}`, `${got[0].desc} · +1% coins for good${got.length > 1 ? ` (and ${got.length - 1} more)` : ''}`, 4);
    }
    if (got.length || ++metaT >= 5) { metaT = 0; saveMeta(meta); }
  }, 1000);

  // slow motion as the last block before the center breaks
  let slow = null, hitStop = 0;
  const coreFlash = document.createElement('div'); coreFlash.id = 'coreFlash'; document.body.append(coreFlash);

  let idle = 1;
  view.renderer.setAnimationLoop((now) => {
    let frame = Math.min(0.1, (now - last) / 1000);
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
    const hw = view.w / 2 / view.zoom, hh = view.h / 2 / view.zoom;
    game.focus = { x0: view.camX - hw, x1: view.camX + hw, y0: view.camY - hh, y1: view.camY + hh };

    if (running) {
      if (game.wonAt && !winShown) { // the center: time slows, the camera flies in, then the win screen
        if (!slow) { slow = { t: 0, x: game.field.coreReached?.x ?? W / 2, y: game.field.coreReached?.y ?? H - 8, z: view.zoom }; buzz([30, 30, 30, 30, 200]); }
        slow.t += frame;
        const k = Math.min(1, slow.t / 2.2), e = k * k * (3 - 2 * k);
        view.camX += (slow.x - view.camX) * Math.min(1, frame * 3);
        view.camY += (slow.y - 40 - view.camY) * Math.min(1, frame * 3);
        view.zoom = slow.z + (Math.max(slow.z, 3) - slow.z) * e;
        view.clampCamera();
        coreFlash.style.opacity = String(Math.max(0, (slow.t - 1.6) / 1.0));
        if (view.shakeOn) view.shake = Math.max(view.shake, 0.5);
        frame *= 0.2;
        if (slow.t > 2.6) { showWin(); coreFlash.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, fill: 'forwards' }); }
      }
      if (dropping) {
        if (!dropping.latch) game.activeT = ACTIVE_SECS; // a finger held on the drop button is input too
        if (dropping.latch || performance.now() - (dropping.t || 0) > 220) dropAcc += frame * settings.holdRate;
        while (dropAcc >= 1) { dropAcc--; useWeapon(dropping.x); }
      }
      // hit-stop: a big moment (a gate or seal breaking) freezes the dig for a few hundredths of a second
      if (hitStop > 0) { hitStop -= frame; if (!settings.reduceMotion) frame = 0; }
      acc += frame;
      // at most 4 steps a frame: after a long stall the game slows down a moment instead of freezing to catch up
      const s0 = performance.now();
      let k = 0;
      for (; acc >= DT && k < 4; k++) { game.step(DT); acc -= DT; }
      if (acc > DT) { acc = 0; perf.capHits++; }   // the step cap was hit: the dig ran a little slower than real time
      perf.sim = performance.now() - s0;
      if (game.over && !dailyDone) endDaily();
    }
    const g0 = performance.now();
    game.generate(5, Math.floor(view.camY / 256));
    perf.gen = Math.max(perf.gen * 0.95, performance.now() - g0);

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
      if (f.moved > lastMoved && (slideWait -= frame) <= 0) { slideSound(); slideWait = 0.25; }
      lastMoved = f.moved;
    } else setLaserHum(false);
    splitWait -= frame; splashWait -= frame; buzzWait -= frame; caveWait -= frame; creakWait -= frame; clangWait -= frame;
    if ((ore === GOLD || ore === DIAMOND) && view.shakeOn) view.shake = Math.max(view.shake, 0.4);
    if (running && ore >= GOLD && buzzWait <= 0) { buzz(15); buzzWait = 0.3; }
    // chests, crystals, combos and everything new
    for (const n of game.notices) {
      if (!running) break;
      const p = onScreen(n.x, n.y);
      if (n.type === 'chest') {
        chestSound(); buzz(30);
        if (p && settings.popups) popups.spawn(p[0], p[1], `Treasure! +${fmt(Math.round(n.amount))}`, 'chest');
        if (view.particles) view.burst(n.x, n.y, [1.0, 0.82, 0.3], 26);
        view.pulse(n.x, n.y, 30);
      } else if (n.type === 'crystal') {
        crystalSound(); buzz(30);
        if (p && settings.popups) popups.spawn(p[0], p[1], 'FRENZY ×2!', 'crystal');
        if (view.particles) view.burst(n.x, n.y, [0.8, 0.5, 1.0], 34);
        view.pulse(n.x, n.y, 40);
        if (view.shakeOn) view.shake = Math.max(view.shake, 0.6);
      } else if (n.type === 'combo') {
        comboSound(Math.log2(n.amount / 50) | 0);
        if (p && settings.popups) popups.spawn(p[0], Math.max(120, p[1] - 30), `Combo ${fmt(n.amount)}! +${fmt(Math.round(n.bonus))}`, 'combo');
      } else if (n.type === 'goal') {
        goalSound(); buzz(20);
        hud.toast('Goal done!', `${n.text} · +${fmt(n.amount)} coins`, 3);
      } else if (n.type === 'relic') {
        const r = RELICS.find((x) => x.id === n.relic), first = !meta.relics[n.relic];
        meta.relics[n.relic] = (meta.relics[n.relic] || 0) + 1;
        relicSound(); buzz(30);
        if (p && settings.popups) popups.spawn(p[0], p[1], `Fossil! +${fmt(n.amount)}`, 'relic');
        if (view.particles) view.burst(n.x, n.y, [0.95, 0.88, 0.7], 22);
        view.pulse(n.x, n.y, 30);
        if (first && r) hud.toast(`New relic: ${r.name}`, 'Added to the museum in your journal', 4);
        if (first) saveMeta(meta);
      } else if (n.type === 'critter') {
        critterSound();
        if (p && settings.popups) popups.spawn(p[0], p[1], `+${fmt(n.amount)}`, 'critter');
        if (view.particles) view.burst(n.x, n.y, n.kind ? [1.0, 0.6, 0.2] : [0.5, 0.35, 0.5], 14);
      } else if (n.type === 'gate') {
        hitStop = 0.07; log('gate_destroyed', { gate: n.gate });
        gateSound(); buzz([60, 40, 120]);
        hud.toast(`${GATES[n.gate].name} broken!`, `+${fmt(n.amount)} coins. The way into the ${GATES[n.gate].layer.toLowerCase()} is open`, 5);
        if (view.shakeOn) view.shake = Math.max(view.shake, 1.6);
        for (let k = 0; k < 5; k++) view.pulse(view.camX + (k - 2) * hw * 0.5, n.y, 120);
        if (view.particles) for (let k = 0; k < 6; k++) view.burst(view.camX + (k - 2.5) * hw * 0.35, n.y + 16, [0.75, 0.82, 0.95], 30);
      } else if (n.type === 'floor') {
        hitStop = 0.05; log('floor_completed', { opened: n.floor, clearPercent: Math.round(100 * game.bandOpen(Math.max(0, game.floor - 1))) });
        gateSound(); buzz([40, 30, 80]);
        hud.toast(`Floor ${n.floor} open!`, `The seal shatters · +${fmt(n.amount)} coins. Next: dig out the floor below, break 2 of its 3 glowing nodes, then break its seal`, 4);
        if (view.shakeOn) view.shake = Math.max(view.shake, 1.1);
        for (let k = 0; k < 4; k++) view.pulse(view.camX + (k - 1.5) * hw * 0.6, n.y, 90);
        if (view.particles) for (let k = 0; k < 6; k++) view.burst(view.camX + (k - 2.5) * hw * 0.35, n.y + 8, [0.55, 0.85, 1.0], 24);
      } else if (n.type === 'node') {
        log('node_broken', { nodeFloor: n.floor, broken: n.broken });
        crystalSound(); buzz([30, 20, 50]);
        if (p && settings.popups) popups.spawn(p[0], p[1], `Node ${Math.min(n.broken, n.need)}/${n.need}! +${fmt(n.amount)}`, 'node');
        // the 2nd node starts the band's climax (said here unless the seal arms with it: then at the first tremor)
        if (n.broken === n.need && n.floor === game.floor && !game.floorNeeds().ready && firstTip('pq-tip-groans')) groansTip();
        if (view.particles) view.burst(n.x, n.y, [0.3, 1.0, 0.85], 30);
        view.pulse(n.x, n.y, 60);
        if (view.shakeOn) view.shake = Math.max(view.shake, 0.5);
      } else if (n.type === 'cavein') {
        // how close to the middle of the screen: far-off cave-ins rumble less (frequent ones must not keep the picture buzzing)
        const near = Math.max(0, 1 - Math.hypot((n.x - view.camX) / hw, (n.y - view.camY) / hh) / 1.6);
        if (n.wild === false) {
          // brought down by a hit while it groaned: a demolition, paid
          if (caveWait <= 0) { demolishSound(n.n); caveWait = 0.3; }
          if (p && buzzWait <= 0) { buzz(20); buzzWait = 0.15; }
          if (p && settings.popups) popups.spawn(p[0], p[1], `Demolished! +${fmt(n.amount || 0)}`, 'demolish');
          if (view.shakeOn) view.shake = Math.max(view.shake, 0.2 * near);
        } else {
          // it gave way on its own: a cave-in, no pay (only the big ones say so)
          if (caveWait <= 0) { caveInSound(n.n); caveWait = 0.3; }
          if (p && buzzWait <= 0) { buzz([40, 30, 80]); buzzWait = 0.3; }
          if (p && settings.popups && n.n >= 4) popups.spawn(p[0], p[1], 'Cave-in!', 'cavein');
          if (view.shakeOn) view.shake = Math.max(view.shake, Math.min(1, 0.25 + 0.05 * n.n) * near);
          if (p && hud.toastTimer <= 0 && firstTip('pq-tip-wild')) hud.toast('Cave-in!', 'Rubble refills your tunnels', 4);
        }
        if (view.particles) view.burst(n.x, n.y, [0.55, 0.5, 0.45], Math.min(30, 6 + 3 * n.n));
      } else if (n.type === 'creak') {
        // rock that begins to creak (level 1) or groan (level 2): heard where it is (panned), at half volume when
        // you cannot see it or it is off screen; nothing beyond a screen away. At most one every 0.5 s
        const dx = (n.x - view.camX) / hw, dy = (n.y - view.camY) / hh, inView = Math.abs(dx) <= 1 && Math.abs(dy) <= 1;
        const nearby = Math.abs(dx) <= 3 && Math.abs(dy) <= 3;   // within one screen of the view
        if (nearby && creakWait <= 0) {
          creakSound(dx, n.level, n.seen && inView ? 1 : 0.5); creakWait = 0.5;
          if (n.level >= 2 && n.seen && p && buzzWait <= 0) { buzz(15); buzzWait = 0.3; }
        }
        if (n.level >= 2 && n.seen && p && hud.toastTimer <= 0 && firstTip('pq-tip-groan')) {
          hud.toast(n.fin ? 'Cracking wall!' : 'Cracking ceiling!', 'Hit it while it glows red for a Demolition bonus, or it caves in on its own', 6);
        }
      } else if (n.type === 'steam') {
        if (splashWait <= 0) { splashSound(true); splashWait = 0.12; }
        if (view.particles) for (let k = 0; k < n.pts.length; k += 2) view.burst(n.pts[k], n.pts[k + 1], [0.85, 0.9, 0.95], 6, true);
      } else if (n.type === 'rubble') {
        if (view.particles) for (let k = 0; k < n.pts.length; k += 6) view.burst(n.pts[k], n.pts[k + 1] + 6, [0.5, 0.46, 0.42], 5, true);
      } else if (n.type === 'cleared') {
        goalSound();
        hud.toast(`Floor ${n.floor}: ${n.pct}% cleared`, `Clean-up bonus +${fmt(n.amount)} coins`, 3);
      } else if (n.type === 'sealArmed') {
        log('seal_armed', { floor: n.floor });
        sealSound(); buzz([30, 30, 60]);
        let seen = false;
        try { seen = localStorage.getItem('pq-tip-armed') === '1'; localStorage.setItem('pq-tip-armed', '1'); } catch { /* private mode */ }
        hud.toast('The seal is cracking open!', seen ? `Floor ${n.floor}: break through it`
          : 'Break through it: every hit anywhere on the seal wears it down (the laser twice as hard). The seal bar shows what is left', seen ? 3 : 6);
        if (view.shakeOn) view.shake = Math.max(view.shake, 0.5);
        for (let k = 0; k < 3; k++) view.pulse(view.camX + (k - 1) * hw * 0.7, n.y + 8, 70);
      } else if (n.type === 'tremorWarn') {
        // a tremor is coming: a rumble that swells for the warning (the HUD shows a pulsing TREMOR chip)
        tremorSound('warn', n.secs || 2);
        if (hud.toastTimer <= 0 && firstTip('pq-tip-groans')) groansTip();
        if (buzzWait <= 0) { buzz(20); buzzWait = 0.3; }
      } else if (n.type === 'tremor') {
        log('tremor', { floor: n.floor });
        tremorSound('hit'); buzz([40, 30, 80]); buzzWait = 0.3;
        if (view.shakeOn) view.shake = Math.max(view.shake, 0.5);
        for (let k = 0; k < 4; k++) view.pulse(view.camX + (k - 1.5) * hw * 0.6, view.camY + (k % 2 ? 0.3 : -0.3) * hh, 110);
      } else if (n.type === 'sealHit') {
        // a falling slab slammed into the armed seal (or an open gate): it hits the pool
        if (clangWait <= 0) {
          clangSound(); clangWait = 0.15;
          // one popup for all the slab's blocks that hit this frame
          const sum = game.notices.reduce((a, m) => a + (m.type === 'sealHit' ? m.amount : 0), 0);
          if (p && settings.popups) popups.spawn(p[0], Math.max(110, p[1] - 14), `Impact −${fmt(sum)}`, 'demolish');
        }
        if (view.particles) view.burst(n.x, n.y, [1.0, 0.75, 0.45], 10);
        if (view.shakeOn) view.shake = Math.max(view.shake, 0.3);
      } else if (n.type === 'buried' || n.type === 'unburied') {
        if (p || n.type === 'buried') chimeSound(n.type === 'unburied');
        if (n.type === 'buried' && !buriedTold) { buriedTold = true; hud.toast('Cannon buried: dig it out', 'It holds fire while rock covers it, and starts again by itself once it is clear', 4); }
      } else if (n.type === 'prop' || n.type === 'propPull' || n.type === 'propSnap') {
        // pit props: wedged in with a knock, knocked out, or splintered by the mountain (a slab, or its rock gone)
        timberSound(n.type === 'prop' ? 'place' : n.type === 'propPull' ? 'pull' : 'snap');
        if (view.particles) view.burst(n.x, n.y, [0.62, 0.45, 0.26], n.type === 'propSnap' ? 16 : 6, true);
        if (n.type === 'propSnap') {
          if (p && buzzWait <= 0) { buzz([20, 20, 40]); buzzWait = 0.2; }
          if (p && settings.popups) popups.spawn(p[0], p[1], 'Prop snapped!', 'cavein');
          if (hud.toastTimer <= 0 && firstTip('pq-tip-snap')) hud.toast('Prop snapped', `Falling rock broke it. You can stand it up again in ${n.wait} s`, 4);
        }
      } else if (n.type === 'slabSplash') {
        if (splashWait <= 0) { splashSound(false); splashWait = 0.12; }
        if (view.particles) for (let k = 0; k < n.pts.length; k += 2) view.burst(n.pts[k], n.pts[k + 1] - 8, [0.55, 0.75, 1.0], 12, true);
      } else if (n.type === 'gateOpen') {
        goalSound(); buzz([30, 30, 60]);
        hud.toast(`${GATES[n.gate].name} unlocked`, 'Now break the gate with anything you have. The laser burns armour fastest', 4);
        for (let k = 0; k < 3; k++) view.pulse(view.camX + (k - 1) * hw * 0.7, n.y, 70);
      } else if (n.type === 'quake') {
        quakeSound(n.amount); buzz(n.amount >= 1 ? [40, 30, 90, 30, 160] : [30, 30, 60]);
        if (view.shakeOn) view.shake = Math.max(view.shake, 1.8 * n.amount);
        for (let k = 0; k < 6; k++) view.pulse(view.camX + (Math.random() - 0.5) * hw * 1.6, view.camY + (Math.random() - 0.5) * hh * 1.6, 160);
      } else if (n.type === 'split' && splitWait <= 0) { splitSound(); splitWait = 0.08; }
    }
    game.notices.length = 0;
    // first seconds of a new dig: show where to tap until the first ball falls
    const hint = running && !daily && game.eco.balls === 0 && !placing;
    // shoring opens with floor 1: said once, when nothing else is being said
    if (running && !shoringTold && game.floor >= PROP_FLOOR && hud.toastTimer <= 0) {
      shoringTold = true;
      if (firstTip('pq-tip-shoring')) hud.toast('Shoring unlocked', 'Pit props hold up cracking rock: press the timber button (P), then tap open space under it. More in the Shoring upgrades', 6);
    }
    if (digHint.hidden === hint) digHint.hidden = !hint;
    if (hint) { const sx = view.w / 2, sy = Math.max(140, (150 - view.camY) * view.zoom + view.h / 2 - 70); digHint.style.left = sx + 'px'; digHint.style.top = sy + 'px'; }
    if (running && f.blastLog.length) { boomSound(f.blastLog.length / 3); if (buzzWait <= 0) { buzz(20); buzzWait = 0.15; } }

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
        if (!settings.reduceMotion) popups.coin(p[0], p[1], coinChip);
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
    perf.uploads += f.dirtyList.length;
    view.sync(frame);
    if (running && view.splashCount && splashWait <= 0) { splashSound(false); splashWait = 0.12; }
    hud.update(frame);
    setMusicDepth(view.camY / H);
    if (settings.fps) perfFrame(now);
    if (running && (perf.logT = (perf.logT || 0) + frame) > 60) { perf.logT = 0; log('performance_sample', { fps: Math.round(1 / Math.max(0.001, frame)), balls: game.balls.n, capHits: perf.capHits, res: view.renderer.getPixelRatio() }); }
    f.clearEvents();
  });

  offerAway();

  // drop-line marker that follows the mouse (where balls will fall)
  const marker = document.getElementById('marker');
  setInterval(() => {
    const p = dropping || hover;
    marker.hidden = !p || !running || game.weapon === 'quake';
    if (p) marker.style.transform = `translateX(${p.x}px)`;
  }, 33);
}

// Restore game state after a page update (claude.ai) or start fresh.
const hot = window.claude?.hot;
if (hot?.ready) hot.ready(start); else start(hot?.data ?? {});
