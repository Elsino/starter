// Game settings: kept in this browser (localStorage) and shown in the Settings window.
import { CHANNELS, setVolume, setChannelMuted, preview, clickSound, startAudio } from '../audio/sfx.js';

const KEY = 'pixel-quarry-settings';
export const DEFAULTS = {
  vol: { master: 100, music: 60, sfx: 100, dig: 100, ore: 100, boom: 100, ui: 80 },
  mute: { master: false, music: false, sfx: false, dig: false, ore: false, boom: false, ui: false },
  bgMute: true,          // silence when the game is in a background tab
  quality: 'auto',       // auto | high | medium | low
  artStyle: 'cavern',    // cavern (dark pixel art) | classic
  shake: true,
  particles: 'full',     // off | low | full
  popups: true,
  fps: false,
  holdRate: 5,           // balls per second while holding
  autosave: true,
  haptics: true,         // phone vibration for big moments
  weather: true,         // day, night and rain in the sky
  reduceMotion: typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches, // no shake, hit-stop or flying coins
  reduceFlash: false,    // softer explosion and hit flashes
  uiScale: 100,          // interface size, %: 100 | 115 | 130 | 150
  tapToggle: false,      // a tap starts dropping and the next tap stops (no need to hold)
};

const clone = (o) => JSON.parse(JSON.stringify(o));
function merge(base, extra) {
  for (const k of Object.keys(base)) {
    if (extra?.[k] === undefined) continue;
    if (typeof base[k] === 'object') merge(base[k], extra[k]);
    else if (typeof extra[k] === typeof base[k]) base[k] = extra[k];
  }
  return base;
}

export function loadSettings() {
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* private mode etc. */ }
  return merge(clone(DEFAULTS), stored);
}
export function saveSettings(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* not available */ } }

export function applyAudio(s) {
  for (const ch of CHANNELS) { setVolume(ch, s.vol[ch]); setChannelMuted(ch, s.mute[ch]); }
}

// ── the Settings window ──────────────────────────────────────────────────
const AUDIO_ROWS = [
  { ch: 'master', name: 'Master volume', note: 'Everything you hear', big: true },
  { ch: 'music', name: 'Music', note: 'Calm cave music that gets deeper as you dig' },
  { ch: 'sfx', name: 'Sound effects', note: 'All game sounds below' },
  { ch: 'dig', name: 'Digging and hits', note: 'Balls hitting and breaking rock', sub: true },
  { ch: 'ore', name: 'Ore and coins', note: 'Copper, silver and gold chimes', sub: true },
  { ch: 'boom', name: 'Explosions and weapons', note: 'Bombs, TNT, drills and the laser', sub: true },
  { ch: 'ui', name: 'Interface', note: 'Buttons and upgrades', sub: true },
];
const SPEAKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path class="w1" d="M16 9.5a3.5 3.5 0 0 1 0 5"/><path class="w2" d="M18.5 7a7 7 0 0 1 0 10"/><path class="x" d="M16 9l5 6m0-6l-5 6"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';

export class SettingsUI {
  /** onChange(settings, what) is called after every change; what names the setting group. */
  constructor(settings, onChange) {
    this.s = settings; this.onChange = onChange;
    this.el = document.getElementById('settings');
    this.build();
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); this.close(); } });
    this.el.addEventListener('click', (e) => { if (e.target === this.el) this.close(); });
  }

  changed(what) { saveSettings(this.s); this.onChange(this.s, what); }

  build() {
    const $ = (sel) => this.el.querySelector(sel);
    // tabs
    const tabs = [...this.el.querySelectorAll('[role=tab]')];
    const show = (tab) => {
      for (const t of tabs) {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
      }
    };
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => { show(t); clickSound(); });
      t.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; show(n); n.focus(); }
      });
    });
    this.showTab = (name) => show(tabs.find((t) => t.dataset.tab === name) || tabs[0]);

    // audio sliders
    const box = $('#audioRows');
    box.innerHTML = '';
    this.rows = {};
    this.painters = [];
    let lastPreview = 0;
    for (const r of AUDIO_ROWS) {
      const row = document.createElement('div');
      row.className = 'vol' + (r.big ? ' big' : '') + (r.sub ? ' sub' : '');
      row.innerHTML = `
        <button type="button" class="vol-mute" aria-pressed="false">${SPEAKER}</button>
        <label class="vol-label" for="vol-${r.ch}"><b>${r.name}</b><small>${r.note}</small></label>
        <div class="vol-ctl">
          <button type="button" class="vol-step" data-d="-5" aria-label="${r.name} down 5">−</button>
          <input type="range" id="vol-${r.ch}" min="0" max="100" step="1">
          <button type="button" class="vol-step" data-d="5" aria-label="${r.name} up 5">+</button>
        </div>
        <output class="vol-val" for="vol-${r.ch}"></output>
        <button type="button" class="vol-test" aria-label="Play a test sound for ${r.name}">${PLAY}</button>`;
      box.append(row);
      const input = row.querySelector('input'), out = row.querySelector('output'), mute = row.querySelector('.vol-mute');
      const paint = () => {
        const v = this.s.vol[r.ch], m = this.s.mute[r.ch];
        input.value = v;
        input.style.setProperty('--fill', v + '%');
        input.setAttribute('aria-valuetext', m ? `${v} percent, muted` : `${v} percent`);
        out.textContent = m ? 'Muted' : v + '%';
        row.classList.toggle('muted', m || v === 0);
        row.classList.toggle('low', !m && v > 0 && v < 50);
        mute.setAttribute('aria-pressed', String(m));
        mute.setAttribute('aria-label', (m ? 'Unmute ' : 'Mute ') + r.name);
      };
      const set = (v, hear) => {
        this.s.vol[r.ch] = Math.max(0, Math.min(100, Math.round(v)));
        if (this.s.vol[r.ch] > 0) this.s.mute[r.ch] = false; // moving a muted slider unmutes it
        paint(); this.changed('audio');
        const now = performance.now();
        if (hear && now - lastPreview > 160) { lastPreview = now; startAudio(); preview(r.ch); }
      };
      input.addEventListener('input', () => set(+input.value, true));
      for (const b of row.querySelectorAll('.vol-step')) b.addEventListener('click', () => set(this.s.vol[r.ch] + +b.dataset.d, true));
      mute.addEventListener('click', () => { this.s.mute[r.ch] = !this.s.mute[r.ch]; paint(); this.changed('audio'); if (!this.s.mute[r.ch]) { startAudio(); preview(r.ch); } });
      row.querySelector('.vol-test').addEventListener('click', () => { startAudio(); preview(r.ch); });
      out.addEventListener('dblclick', () => set(DEFAULTS.vol[r.ch], true)); // double-click the number: back to default
      this.rows[r.ch] = paint;
      paint();
    }
    $('#audioReset').addEventListener('click', () => {
      this.s.vol = clone(DEFAULTS.vol); this.s.mute = clone(DEFAULTS.mute);
      for (const p of Object.values(this.rows)) p();
      this.changed('audio'); startAudio(); preview('master');
    });

    // toggles and choices (data-set="name" on a checkbox or a group of radio-like buttons)
    for (const cb of this.el.querySelectorAll('input[type=checkbox][data-set]')) {
      const k = cb.dataset.set;
      const paint = () => { cb.checked = !!this.s[k]; };
      this.painters.push(paint); paint();
      cb.addEventListener('change', () => { this.s[k] = cb.checked; clickSound(); this.changed(k); });
    }
    for (const group of this.el.querySelectorAll('.seg[data-set]')) {
      const k = group.dataset.set, btns = [...group.querySelectorAll('button')];
      const paint = () => btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(this.s[k]))));
      btns.forEach((b) => b.addEventListener('click', () => { this.s[k] = typeof DEFAULTS[k] === 'number' ? +b.dataset.v : b.dataset.v; paint(); clickSound(); this.changed(k); }));
      this.painters.push(paint); paint();
    }
    const hold = $('#holdRate'), holdOut = $('#holdRateVal');
    const paintHold = () => { hold.value = this.s.holdRate; hold.style.setProperty('--fill', ((this.s.holdRate - 1) / 11) * 100 + '%'); holdOut.textContent = this.s.holdRate + ' / s'; };
    hold.addEventListener('input', () => { this.s.holdRate = +hold.value; paintHold(); this.changed('holdRate'); });
    this.painters.push(paintHold); paintHold();
    $('#allReset').addEventListener('click', () => {
      Object.assign(this.s, clone(DEFAULTS));
      this.refresh(); this.changed('all');
      clickSound();
    });
    $('#settingsDone').addEventListener('click', () => this.close());
    $('#settingsClose').addEventListener('click', () => this.close());
  }

  open(tab = 'audio') {
    startAudio();
    this.returnFocus = document.activeElement;
    this.el.hidden = false;
    this.showTab(tab);
    this.el.querySelector('[role=tab][aria-selected=true]')?.focus();
  }
  close() {
    if (this.el.hidden) return;
    this.el.hidden = true;
    clickSound();
    this.onClose?.();
    this.returnFocus?.focus?.();
  }
  get isOpen() { return !this.el.hidden; }
  /** Called when mute changes elsewhere (M key, Sound button). */
  refresh() { for (const p of [...Object.values(this.rows), ...this.painters]) p(); }
}
