// All the game's sound, synthesized with the Web Audio API (no audio files needed).
//
//   music ─┐
//   dig ───┤
//   ore ───┼─ effects ─┐
//   boom ──┤           ├─ master ─ limiter ─ speakers
//   ui ────┘           │
//   music ─────────────┘
//
// Every channel has its own volume (0–100, heard on a perceptual curve) and mute.
// Browsers only allow audio after a click, so startAudio() is called from a button.

const BASE = 0.35 * 1.5 * 3; // master volume at 100%: three times the earlier level (+200%)
export const CHANNELS = ['master', 'music', 'sfx', 'dig', 'ore', 'boom', 'ui'];

let ctx = null, bus = null, budget = 0, music = null, meter = null, meterBuf = null;
let vol = { master: 100, music: 60, sfx: 100, dig: 100, ore: 100, boom: 100, ui: 80 };
let mutes = { master: false, music: false, sfx: false, dig: false, ore: false, boom: false, ui: false };

const curve = (v) => (Math.max(0, Math.min(100, v)) / 100) ** 2; // sliders feel even: half way sounds about half as loud
const level = (ch) => (mutes[ch] ? 0 : curve(vol[ch])) * (ch === 'master' ? BASE : 1);

export function startAudio() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    if (bus) return;
    // a limiter at the end: loud moments (big chains, many hits) get squeezed instead of crackling
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -4; limit.knee.value = 4; limit.ratio.value = 20;
    limit.attack.value = 0.002; limit.release.value = 0.12;
    limit.connect(ctx.destination);
    meter = ctx.createAnalyser(); meter.fftSize = 512; meterBuf = new Float32Array(meter.fftSize);
    limit.connect(meter);
    bus = {};
    for (const ch of CHANNELS) { bus[ch] = ctx.createGain(); bus[ch].gain.value = level(ch); }
    bus.master.connect(limit);
    bus.music.connect(bus.master);
    bus.sfx.connect(bus.master);
    for (const ch of ['dig', 'ore', 'boom', 'ui']) bus[ch].connect(bus.sfx);
    music = makeMusic(ctx, bus.music);
  } catch { ctx = null; bus = null; }
}

function apply(ch) {
  if (bus) bus[ch].gain.setTargetAtTime(level(ch), ctx.currentTime, 0.03); // smooth, no clicks while dragging
}

export function setVolume(ch, v) { vol[ch] = v; apply(ch); }
export function setChannelMuted(ch, m) { mutes[ch] = m; apply(ch); }
export function getVolume(ch) { return vol[ch]; }
export function isChannelMuted(ch) { return mutes[ch]; }
export function setMuted(m) { setChannelMuted('master', m); }
export function isMuted() { return mutes.master; }
/** Pauses all sound (for example while the tab is hidden) without touching the settings. */
export function suspendAudio(s) { if (ctx) (s ? ctx.suspend() : ctx.resume()).catch(() => {}); }
/** Loudness of what is playing right now, 0..1 (for the level meter in Settings). */
export function outputLevel() {
  if (!meter) return 0;
  meter.getFloatTimeDomainData(meterBuf);
  let peak = 0;
  for (let i = 0; i < meterBuf.length; i++) peak = Math.max(peak, Math.abs(meterBuf[i]));
  return Math.min(1, peak);
}
/** 0 at the surface … 1 at the center: the music gets deeper and darker on the way down. */
export function setMusicDepth(d) { if (music) music.depth = Math.max(0, Math.min(1, d)); }
/** Each real layer of the Earth has its own theme: 0 crust … 4 inner core. */
export function setMusicLayer(i) { if (music) music.layer = i; }

function blip(ch, freq, dur, type, v, slide = 0.6) {
  if (!bus || budget <= 0) return;
  budget--;
  const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(bus[ch]); o.start(t); o.stop(t + dur + 0.02);
}

/** Called once per frame: blocks broken, the best ore among them, and ball hits. */
export function frameSounds(broken, oreKind, hits = 0) {
  budget = 5;
  // a knock for balls hitting rock, a crunch for blocks breaking
  if (hits > 0) blip('dig', 200 + Math.random() * 90, 0.04, 'triangle', 1.5 * Math.min(0.32, 0.08 + hits * 0.01));
  if (broken > 0) crunch('dig', Math.min(0.9, 0.3 + broken * 0.04), 700 + Math.random() * 500);
  if (oreKind === 10) blip('ore', 660 + Math.random() * 40, 0.12, 'sine', 0.25, 0.98);
  if (oreKind === 11) blip('ore', 990 + Math.random() * 40, 0.14, 'sine', 0.25, 0.98);
  if (oreKind === 12) { blip('ore', 1320, 0.18, 'sine', 0.3, 0.98); blip('ore', 1760, 0.22, 'sine', 0.2, 0.98); }
  if (oreKind === 13) { blip('ore', 2093, 0.25, 'sine', 0.28, 1.02); blip('ore', 2637, 0.3, 'sine', 0.2, 1.02); }
}

let noiseBuf = null;
/** A short filtered noise burst: rock cracking apart. */
function crunch(ch, v, freq) {
  if (!bus || budget <= 0) return;
  budget--;
  const t = ctx.currentTime, len = 0.12;
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.3), ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = noiseBuf; f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(freq * 0.3, t + len);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
  src.connect(f).connect(g).connect(bus[ch]); src.start(t, Math.random() * 0.15); src.stop(t + len + 0.02);
}

const later = (ms, fn) => setTimeout(() => { budget = Math.max(budget, 1); fn(); }, ms);
export const critSound = () => { budget = 1; blip('dig', 1500 + Math.random() * 200, 0.07, 'square', 0.1, 1.5); };
export const drillSound = () => { budget = 2; blip('boom', 70 + Math.random() * 20, 0.07, 'sawtooth', 0.12, 0.9); crunch('boom', 0.15, 2500); };
export const bombDropSound = () => { budget = 1; blip('boom', 520, 0.18, 'sine', 0.15, 0.4); };
export function chestSound() {
  [1047, 1319, 1568, 2093].forEach((f, i) => later(i * 70, () => blip('ore', f, 0.22, 'triangle', 0.22, 1)));
}
export function crystalSound() {
  budget = 3;
  for (const f of [880, 1109, 1319]) blip('ore', f, 0.9, 'sine', 0.16, 1.5);
}
export function comboSound(step) {
  const base = 523 * 2 ** (Math.min(step, 7) / 12 * 2);
  [0, 4, 7, 12].forEach((n, i) => later(i * 60, () => blip('ui', base * 2 ** (n / 12), 0.12, 'square', 0.1, 1)));
}

// laser: a buzzing hum that fades in and out while a beam burns
let hum = null;
export function setLaserHum(on) {
  if (!bus) return;
  if (!hum && on) {
    const o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    o1.type = 'sawtooth'; o1.frequency.value = 110; o2.type = 'square'; o2.frequency.value = 220.7;
    f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 1.2;
    g.gain.value = 0;
    o1.connect(f); o2.connect(f); f.connect(g).connect(bus.boom);
    o1.start(); o2.start();
    hum = { g, f, on: false };
  }
  if (!hum || hum.on === on) return;
  hum.on = on;
  hum.g.gain.setTargetAtTime(on ? 0.22 : 0, ctx.currentTime, on ? 0.04 : 0.12);
}
export function laserWobble() { if (hum?.on) hum.f.frequency.setTargetAtTime(700 + Math.random() * 600, ctx.currentTime, 0.05); }

export const buySound = () => { budget = 2; blip('ui', 520, 0.08, 'square', 0.15, 1); blip('ui', 780, 0.12, 'square', 0.12, 1); };
export const clickSound = () => { budget = 1; blip('ui', 700, 0.045, 'triangle', 0.18, 0.8); };
export const dropSound = () => { budget = 1; blip('dig', 300, 0.04, 'sine', 0.12); };
export function boomSound(n = 1) {
  if (!bus) return;
  const t = ctx.currentTime, len = 0.6;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2.5;
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buf; f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(80, t + len);
  g.gain.value = Math.min(1.2, 0.6 + n * 0.1);
  src.connect(f).connect(g).connect(bus.boom); src.start(t);
}

export const splitSound = () => { budget = 3; [660, 990, 1320].forEach((f, i) => later(i * 35, () => blip('boom', f, 0.08, 'triangle', 0.12, 1.3))); };
export const splashSound = (lava) => { budget = 2; crunch('dig', lava ? 0.25 : 0.3, lava ? 700 : 2400); blip('dig', lava ? 160 : 420, 0.12, 'sine', 0.1, lava ? 0.5 : 1.8); };
export const slideSound = () => { budget = 1; crunch('dig', 0.12, 500); };
export const critterSound = () => { budget = 3; blip('ore', 1900, 0.06, 'square', 0.08, 1.6); later(50, () => blip('ore', 2600, 0.1, 'sine', 0.12, 0.7)); };
export function relicSound() {
  [523, 659, 784, 1047, 1319].forEach((f, i) => later(i * 110, () => blip('ore', f, 0.6, 'sine', 0.16, 1)));
}
export function goalSound() {
  [784, 1175].forEach((f, i) => later(i * 120, () => blip('ui', f, 0.25, 'triangle', 0.2, 1)));
}
export function achievementSound() {
  [523, 659, 784, 1047].forEach((f, i) => later(i * 90, () => { blip('ui', f, 0.3, 'square', 0.08, 1); blip('ui', f * 1.5, 0.3, 'triangle', 0.08, 1); }));
}
/** A long, deep rumble for the earthquake. */
export function quakeSound(power = 1) {
  if (!bus) return;
  const t = ctx.currentTime, len = 2.6;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate), d = buf.getChannelData(0);
  let lp = 0;
  for (let i = 0; i < d.length; i++) {
    const k = i / d.length, env = Math.min(1, k * 12) * (1 - k) ** 1.5 * (0.7 + 0.3 * Math.sin(k * 60));
    lp += ((Math.random() * 2 - 1) - lp) * 0.08; d[i] = lp * env * 3;
  }
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buf; f.type = 'lowpass'; f.frequency.value = 220;
  g.gain.value = Math.min(1.4, 0.8 * power + 0.3);
  src.connect(f).connect(g).connect(bus.boom); src.start(t);
  blip('boom', 48, 1.6, 'sine', 0.5 * power, 0.6);
}
/** Armour giving way: a deep boom and ringing metal. */
export function gateSound() {
  boomSound(6);
  [180, 233, 311, 415].forEach((f, i) => later(60 + i * 90, () => blip('boom', f, 1.1, 'square', 0.07, 0.97)));
  later(500, () => [1047, 1319, 1568, 2093].forEach((f, i) => later(i * 80, () => blip('ore', f, 0.3, 'triangle', 0.18, 1))));
}

/** A short sample of one channel, so you hear a slider's level while you set it. */
export function preview(ch) {
  if (!bus) return;
  if (ch === 'dig') { budget = 3; blip('dig', 230, 0.05, 'triangle', 0.6); setTimeout(() => { budget = 1; crunch('dig', 0.7, 1000); }, 110); }
  else if (ch === 'ore') { budget = 2; blip('ore', 1320, 0.18, 'sine', 0.3, 0.98); blip('ore', 1760, 0.22, 'sine', 0.2, 0.98); }
  else if (ch === 'boom') { boomSound(1); setTimeout(() => drillSound(), 350); }
  else if (ch === 'ui') buySound();
  else if (ch === 'music') music?.phrase();
  else { budget = 3; blip('dig', 200, 0.05, 'triangle', 0.6); blip('ore', 1320, 0.18, 'sine', 0.3, 0.98); }
}

// ── music: a slow generative ambient piece ──────────────────────────────
// Soft pad chords that change every few seconds, a few plucked notes with an
// echo like a cave, and a low drone that grows as you near the core.
function makeMusic(ac, out) {
  const echo = ac.createDelay(1.5), fb = ac.createGain(), wet = ac.createGain(), tone = ac.createBiquadFilter();
  echo.delayTime.value = 0.42; fb.gain.value = 0.38; wet.gain.value = 0.5;
  tone.type = 'lowpass'; tone.frequency.value = 2600;
  echo.connect(fb).connect(echo); echo.connect(wet).connect(tone);
  tone.connect(out);
  const dry = ac.createGain(); dry.gain.value = 0.9; dry.connect(tone);
  const send = ac.createGain(); send.gain.value = 0.55; send.connect(echo);
  const into = (node) => { node.connect(dry); node.connect(send); };

  // one theme per real layer: chords as scale steps over a root that sinks with depth
  const THEMES = [
    { chords: [[0, 3, 7, 10], [-4, 0, 3, 7], [-2, 2, 5, 9], [-5, -1, 2, 7]], scale: [0, 3, 5, 7, 10, 12, 15, 17],          // crust: calm and warm
      len: 7.5, gaps: [0.6, 0.9, 1.2, 1.8], pluck: 'sine', pad: ['triangle', 'sine'] },
    { chords: [[0, 3, 7, 9], [-2, 2, 5, 9], [-5, -2, 2, 5], [-3, 0, 4, 7]], scale: [0, 2, 3, 5, 7, 9, 10, 12, 14],         // upper mantle: dorian, wider
      len: 9, gaps: [0.8, 1.2, 1.6, 2.4], pluck: 'triangle', pad: ['sine', 'sine'] },
    { chords: [[0, 3, 7, 12], [-4, -1, 3, 8], [-7, -4, 0, 5], [-5, -2, 2, 7]], scale: [0, 3, 7, 8, 12, 15],                 // lower mantle: dark and sparse
      len: 10, gaps: [1.2, 1.8, 2.6], pluck: 'bell', pad: ['sine', 'triangle'] },
    { chords: [[0, 1, 5, 8], [-2, 1, 5, 10], [-4, 0, 3, 8], [-1, 2, 5, 8]], scale: [0, 1, 3, 5, 7, 8, 12],                  // outer core: tense, with a pulsing bass
      len: 6, gaps: [0.45, 0.9, 1.35], pluck: 'triangle', pad: ['sawtooth', 'triangle'], bass: true },
    { chords: [[0, 4, 7, 11], [2, 6, 9, 14], [-1, 4, 7, 11], [0, 4, 6, 11]], scale: [0, 4, 6, 7, 11, 12, 16, 18, 19],       // inner core: bright and shimmering
      len: 8, gaps: [0.25, 0.25, 0.5, 0.75], pluck: 'bell', pad: ['sine', 'sine'], high: true },
  ];
  const hz = (semi) => 220 * 2 ** (semi / 12);
  const m = { depth: 0, layer: 0, next: 0, chord: 0, pluckAt: 0, bassAt: 0, drone: null };
  const theme = () => THEMES[Math.max(0, Math.min(THEMES.length - 1, m.layer | 0))];

  function pad(semis, t, len) {
    const g = ac.createGain(), f = ac.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 1400 - m.depth * 900;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.05, t + 2.2);
    g.gain.setValueAtTime(0.05, t + len - 2.5);
    g.gain.linearRampToValueAtTime(0.0001, t + len + 0.5);
    f.connect(g); into(g);
    const th = theme();
    if (th.pad[0] === 'sawtooth') f.frequency.value = 600;
    for (const s of semis) for (const [type, det] of [[th.pad[0], -6], [th.pad[1], 7]]) {
      const o = ac.createOscillator();
      o.type = type; o.frequency.value = hz(s - 12); o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + len + 0.6);
    }
  }
  function pluck(semi, t, v = 0.09) {
    const th = theme(), bell = th.pluck === 'bell', o = ac.createOscillator(), g = ac.createGain();
    const f0 = hz(semi + (th.high ? 24 : 12)), len = bell ? 2.4 : 1.4;
    o.type = bell ? 'sine' : th.pluck; o.frequency.value = f0;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(th.high ? v * 0.6 : v, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); into(g); o.start(t); o.stop(t + len + 0.1);
    if (bell) { // an inharmonic partial makes it ring like a bell
      const o2 = ac.createOscillator(), g2 = ac.createGain();
      o2.type = 'sine'; o2.frequency.value = f0 * 2.76;
      g2.gain.setValueAtTime(0.0001, t); g2.gain.exponentialRampToValueAtTime(v * 0.35, t + 0.005); g2.gain.exponentialRampToValueAtTime(0.0001, t + len * 0.5);
      o2.connect(g2); into(g2); o2.start(t); o2.stop(t + len);
    }
  }
  function bass(semi, t) {
    const o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.value = hz(semi - 24);
    f.type = 'lowpass'; f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(120, t + 0.25);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + 0.35);
  }
  function setDrone() {
    if (!m.drone) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = 'sawtooth'; o.frequency.value = 55;
      const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 160;
      g.gain.value = 0; o.connect(f).connect(g).connect(out); o.start();
      m.drone = g;
    }
    m.drone.gain.setTargetAtTime(Math.max(0, m.depth - 0.55) * 0.12, ac.currentTime, 1.5);
  }

  // schedule a little ahead of time, so timing stays steady even if a frame is slow
  setInterval(() => {
    if (ac.state !== 'running' || out.gain.value < 0.0005) return;
    const now = ac.currentTime, root = -Math.round(m.depth * 7), th = theme(); // down a fifth by the core
    if (m.next < now + 0.3) {
      const len = th.len, t = Math.max(now + 0.05, m.next);
      m.chord %= th.chords.length;
      pad(th.chords[m.chord].map((s) => s + root), t, len);
      m.cur = th.chords[m.chord][0] + root;
      m.chord = (m.chord + 1) % th.chords.length;
      m.next = t + len - 1.2;
      setDrone();
    }
    if (m.pluckAt < now + 0.3) {
      const t = Math.max(now + 0.05, m.pluckAt);
      if (Math.random() < 0.75) pluck(th.scale[(Math.random() * th.scale.length) | 0] + root, t);
      m.pluckAt = t + th.gaps[(Math.random() * th.gaps.length) | 0];
    }
    if (th.bass && m.bassAt < now + 0.3) {
      const t = Math.max(now + 0.05, m.bassAt);
      bass((m.cur ?? root) + (Math.random() < 0.2 ? 7 : 0), t);
      m.bassAt = t + 0.45;
    }
  }, 150);

  m.phrase = () => { // a short motif, for the music slider's test button
    const t = ac.currentTime + 0.02, root = -Math.round(m.depth * 7);
    [0, 3, 7, 10, 12].forEach((s, i) => pluck(s + root, t + i * 0.16, 0.12));
  };
  return m;
}
