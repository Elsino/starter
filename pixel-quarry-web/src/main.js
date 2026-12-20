// Boot: wires the game, the three.js view, the HTML interface and input together.
import { DT, W, HOLD_RATE } from './config.js';
import { Game } from './core/game.js';
import { View } from './render/view.js';
import { Hud } from './ui/hud.js';
import { startAudio, frameSounds, buySound, setMuted, isMuted } from './audio/sfx.js';
import { isOre, GOLD } from './core/materials.js';

function start(saved = {}) {
  const canvas = document.getElementById('game');
  const stage = document.getElementById('stage');
  const game = new Game(saved.seed || 20261220);
  game.eco.load(saved.eco);
  game.generate(120, 0); // the first rows before the first frame

  const view = new View(canvas, game);
  const hud = new Hud(game, view, (id) => { if (game.eco.buy(id)) buySound(); });

  const fit = () => {
    const r = stage.getBoundingClientRect();
    view.resize(Math.max(1, r.width), Math.max(1, r.height));
  };
  fit();
  new ResizeObserver(fit).observe(stage);
  view.zoom = saved.zoom || view.startZoom();
  view.camY = saved.camY ?? (170 + (view.h * 0.12) / view.zoom); // surface a bit above the middle, clear of the top bar
  view.camX = W / 2;
  view.clampCamera();

  window.claude?.hot?.snapshot(() => ({ seed: game.seed, eco: game.eco.toJSON(), zoom: view.zoom, camY: view.camY }));

  // ── input ──────────────────────────────────────────────────────────────
  const pointers = new Map();
  let dropping = null; // { x } in screen space while the drop button is held
  let dropAcc = 0, pan = null, pinch = null, hover = null;
  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = local(e);
    pointers.set(e.pointerId, { x, y });
    if (e.pointerType === 'mouse' && e.button !== 0) { pan = { x, y, camX: view.camX, camY: view.camY }; return; }
    if (pointers.size === 2) { // second finger: switch from dropping to pan + pinch
      dropping = null;
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.zoom, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, camX: view.camX, camY: view.camY };
      return;
    }
    dropping = { x, y }; dropAcc = 1; // first ball drops immediately
  });
  canvas.addEventListener('pointermove', (e) => {
    const [x, y] = local(e);
    if (!pointers.has(e.pointerId)) { if (!dropping && e.pointerType === 'mouse') hover = { x, y }; return; }
    pointers.set(e.pointerId, { x, y });
    if (pan) { view.camX = pan.camX - (x - pan.x) / view.zoom; view.camY = pan.camY - (y - pan.y) / view.zoom; view.clampCamera(); }
    else if (pinch && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      view.zoom = pinch.zoom; view.camX = pinch.camX; view.camY = pinch.camY;
      view.setZoom(pinch.zoom * (d / pinch.d), pinch.mx, pinch.my);
      view.camX -= (mx - pinch.mx) / view.zoom; view.camY -= (my - pinch.my) / view.zoom;
      view.clampCamera();
    } else if (dropping) { dropping.x = x; dropping.y = y; }
  });
  const up = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) { pan = null; dropping = null; }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [x, y] = local(e);
    if (e.ctrlKey || e.metaKey) view.setZoom(view.zoom * Math.exp(-e.deltaY * 0.0025), x, y);
    else { view.camY += (e.deltaY * (e.deltaMode === 1 ? 30 : 1)) / view.zoom; view.camX += e.deltaX / view.zoom; view.clampCamera(); }
  }, { passive: false });

  const keys = new Set();
  addEventListener('keydown', (e) => {
    if (e.target.closest?.('input, textarea')) return;
    keys.add(e.code);
    if (e.code === 'Equal' || e.code === 'NumpadAdd') view.setZoom(view.zoom * 1.25);
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') view.setZoom(view.zoom / 1.25);
    if (e.code === 'KeyF') { view.zoom = view.fitWidth(); view.clampCamera(); }
    if (e.code === 'KeyM') toggleMute();
    if (e.code === 'Digit0') { view.camY = 0; view.clampCamera(); }
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => { keys.clear(); dropping = null; pointers.clear(); pan = null; });

  const muteBtn = document.getElementById('mute');
  const toggleMute = () => { setMuted(!isMuted()); muteBtn.textContent = isMuted() ? 'Sound off' : 'Sound on'; muteBtn.setAttribute('aria-pressed', String(isMuted())); };
  muteBtn.addEventListener('click', toggleMute);
  document.getElementById('fitBtn').addEventListener('click', () => { view.zoom = view.fitWidth(); view.clampCamera(); });
  document.getElementById('zoomIn').addEventListener('click', () => view.setZoom(view.zoom * 1.4));
  document.getElementById('zoomOut').addEventListener('click', () => view.setZoom(view.zoom / 1.4));

  const panel = document.getElementById('panel');
  document.getElementById('shopToggle').addEventListener('click', () => panel.classList.toggle('open'));

  // ── main loop ──────────────────────────────────────────────────────────
  let running = false, acc = 0, last = performance.now();
  const overlay = document.getElementById('overlay');
  document.getElementById('startBtn').addEventListener('click', () => {
    startAudio();
    overlay.hidden = true;
    running = true;
    last = performance.now();
  });

  view.renderer.setAnimationLoop((now) => {
    const frame = Math.min(0.1, (now - last) / 1000);
    last = now;
    // scroll keys
    const sp = 900 / view.zoom * frame;
    if (keys.has('KeyW') || keys.has('ArrowUp')) view.camY -= sp;
    if (keys.has('KeyS') || keys.has('ArrowDown')) view.camY += sp;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) view.camX -= sp;
    if (keys.has('KeyD') || keys.has('ArrowRight')) view.camX += sp;
    view.clampCamera();

    if (running) {
      if (dropping) {
        dropAcc += frame * HOLD_RATE;
        while (dropAcc >= 1) { dropAcc--; game.drop(view.toField(dropping.x, dropping.y)[0]); }
      }
      acc += frame;
      while (acc >= DT) { game.step(DT); acc -= DT; }
    }
    game.generate(5, Math.floor(view.camY / 256));

    // sounds + a small shake when gold breaks
    const f = game.field;
    let ore = 0;
    for (let e = 0; e < f.eventCount; e++) { const id = f.events[e * 3 + 2]; if (isOre(id) && id > ore) ore = id; }
    if (running) frameSounds(f.eventCount, ore);
    if (ore === GOLD) view.shake = Math.max(view.shake, 0.4);

    view.sync(frame);
    hud.update(frame);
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
