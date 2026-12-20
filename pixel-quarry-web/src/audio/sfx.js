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

let ctx = null, bus = null, music = null, meter = null, meterBuf = null;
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

// ── voice control: keeps dense destruction from sounding harsh ──────────
// Short impact and break sounds share a cap of MAX_IMPACTS live voices. Requests of one
// kind that come close together are merged into the voice already playing (it just gets
// a little louder) instead of each starting its own node graph.
const MAX_IMPACTS = 20;
let live = []; // end times of the impact voices still sounding
const groups = {}; // kind -> the voice that later requests of that kind merge into
const grow = (n) => Math.min(2, 1 + Math.log2(n) * 0.35); // many merged hits: louder, but gently
const vary = () => 0.92 + Math.random() * 0.16; // ±8% pitch, so repeats don't sound identical

/** Disconnects a sound's nodes once its source has ended, so nothing piles up. */
function tidy(src, ...nodes) {
  src.onended = () => { src.disconnect(); for (const n of nodes) n.disconnect(); };
}

/**
 * Plays one sound of a kind. Requests within `win` seconds of the last voice of that kind
 * are merged into it. make(out) builds the sound into `out` and returns its source node(s).
 * impact: counts against the shared cap (important sounds pass impact: false).
 * rank: a higher rank (a richer ore) may start its own voice instead of merging.
 */
function grouped(kind, ch, v, make, { win = 0.04, impact = true, ceil = 1.1, rank = 0 } = {}) {
  if (!bus) return;
  const now = ctx.currentTime, g = groups[kind];
  if (g && now - g.at < win && now < g.end && rank <= g.rank) {
    g.n++; g.peak = Math.max(g.peak, v);
    g.mix.gain.setTargetAtTime(Math.max(1, Math.min(ceil, g.peak * grow(g.n)) / g.v), now, 0.008);
    return;
  }
  if (impact) {
    live = live.filter((end) => end > now);
    if (live.length >= MAX_IMPACTS) return; // full: drop the new request, build no nodes
  }
  const mix = ctx.createGain();
  mix.connect(bus[ch]);
  const srcs = [].concat(make(mix)).filter(Boolean);
  if (!srcs.length) { mix.disconnect(); return; }
  let last = srcs[0];
  for (const s of srcs) if (s.endAt > last.endAt) last = s;
  const done = last.onended;
  last.onended = () => { done?.(); mix.disconnect(); };
  groups[kind] = { at: now, end: last.endAt, n: 1, v, peak: v, mix, rank };
  if (impact) live.push(last.endAt);
}

/** A short tone with a pitch slide. Returns its oscillator (with .endAt). */
function blip(ch, freq, dur, type, v, slide = 0.6, out = bus?.[ch], delay = 0) {
  if (!bus) return null;
  const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.endAt = t + dur + 0.02;
  o.connect(g).connect(out); o.start(t); o.stop(o.endAt);
  tidy(o, g);
  return o;
}

/** The coin tick for the best ore found: richer ore rings higher. */
function coinTick(oreKind, out) {
  if (oreKind === 10) return blip('ore', 660 + Math.random() * 40, 0.12, 'sine', 0.25, 0.98, out);
  if (oreKind === 11) return blip('ore', 990 + Math.random() * 40, 0.14, 'sine', 0.25, 0.98, out);
  if (oreKind === 12) return [blip('ore', 1320, 0.18, 'sine', 0.3, 0.98, out), blip('ore', 1760, 0.22, 'sine', 0.2, 0.98, out)];
  return [blip('ore', 2093, 0.25, 'sine', 0.28, 1.02, out), blip('ore', 2637, 0.3, 'sine', 0.2, 1.02, out)];
}

/** Called once per frame: blocks broken, the best ore among them, and ball hits. */
export function frameSounds(broken, oreKind, hits = 0) {
  if (!bus) return;
  // a knock for balls hitting rock, a crunch for blocks breaking
  if (hits > 0) {
    const v = 1.5 * Math.min(0.32, 0.08 + hits * 0.01);
    grouped('hit', 'dig', v, (out) => blip('dig', (200 + Math.random() * 90) * vary(), 0.04, 'triangle', v, 0.6, out));
  }
  if (broken > 0) {
    const v = Math.min(0.9, 0.3 + broken * 0.04);
    grouped('break', 'dig', v, (out) => crunch('dig', v, (700 + Math.random() * 500) * vary(), out));
  }
  // at most one coin tick per 60 ms; a richer ore may still cut in
  if (oreKind >= 10 && oreKind <= 13) grouped('coin', 'ore', 1, (out) => coinTick(oreKind, out), { win: 0.06, impact: false, ceil: 1.4, rank: oreKind });
}

let noiseBuf = null;
/** 0.3 s of white noise, made once and shared. */
function noise() {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.3), ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noiseBuf;
}
/** A short filtered noise burst: rock cracking apart. Returns its source (with .endAt). */
function crunch(ch, v, freq, out = bus?.[ch]) {
  if (!bus) return null;
  const t = ctx.currentTime, len = 0.12;
  noise();
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = noiseBuf; src.playbackRate.value = vary();
  f.type = 'lowpass'; f.frequency.setValueAtTime(freq, t); f.frequency.exponentialRampToValueAtTime(freq * 0.3, t + len);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
  src.endAt = t + len + 0.02;
  src.connect(f).connect(g).connect(out); src.start(t, Math.random() * 0.15); src.stop(src.endAt);
  tidy(src, f, g);
  return src;
}

const later = (ms, fn) => setTimeout(fn, ms);
export const critSound = () => grouped('crit', 'dig', 0.1, (out) => blip('dig', 1500 + Math.random() * 200, 0.07, 'square', 0.1, 1.5, out));
export const drillSound = () => grouped('drill', 'boom', 0.15, (out) =>
  [blip('boom', 70 + Math.random() * 20, 0.07, 'sawtooth', 0.12, 0.9, out), crunch('boom', 0.15, 2500 * vary(), out)]);
export const bombDropSound = () => { blip('boom', 520, 0.18, 'sine', 0.15, 0.4); };
export function chestSound() {
  [1047, 1319, 1568, 2093].forEach((f, i) => later(i * 70, () => blip('ore', f, 0.22, 'triangle', 0.22, 1)));
}
export function crystalSound() {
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
    tidy(o1, o2, f, g);
    hum = { g, f, o1, o2, on: false };
  }
  if (!hum || hum.on === on) return;
  hum.on = on;
  hum.g.gain.setTargetAtTime(on ? 0.22 : 0, ctx.currentTime, on ? 0.04 : 0.12);
  // once faded out, stop the oscillators instead of letting them run silent forever
  if (!on) { hum.o1.stop(ctx.currentTime + 0.8); hum.o2.stop(ctx.currentTime + 0.8); hum = null; }
}
export function laserWobble() { if (hum?.on) hum.f.frequency.setTargetAtTime(700 + Math.random() * 600, ctx.currentTime, 0.05); }

export const buySound = () => { blip('ui', 520, 0.08, 'square', 0.15, 1); blip('ui', 780, 0.12, 'square', 0.12, 1); };
export const clickSound = () => { blip('ui', 700, 0.045, 'triangle', 0.18, 0.8); };
export const dropSound = () => grouped('drop', 'dig', 0.12, (out) => blip('dig', 300 * vary(), 0.04, 'sine', 0.12, 0.6, out));

// a few explosion buffers made once and reused, instead of a fresh one per blast
let boomBufs = null;
/** One explosion voice: low filtered noise. Returns its source (with .endAt). */
function boomVoice(n, out) {
  if (!bus) return null;
  const t = ctx.currentTime, len = 0.6;
  if (!boomBufs) {
    boomBufs = [0, 1, 2].map(() => {
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2.5;
      return buf;
    });
  }
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = boomBufs[(Math.random() * boomBufs.length) | 0]; src.playbackRate.value = vary();
  f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(80, t + len);
  g.gain.value = Math.min(1.2, 0.6 + n * 0.1);
  src.endAt = t + len / src.playbackRate.value + 0.02;
  src.connect(f).connect(g).connect(out); src.start(t); src.stop(src.endAt);
  tidy(src, f, g);
  return src;
}
/** Explosions: at most one per 70 ms; more blasts in that time make it louder instead. */
export function boomSound(n = 1) {
  grouped('boom', 'boom', Math.min(1.2, 0.6 + n * 0.1), (out) => boomVoice(n, out), { win: 0.07, impact: false, ceil: 1.6 });
}

export const splitSound = () => grouped('split', 'boom', 0.12, (out) => {
  const k = vary();
  return [660, 990, 1320].map((f, i) => blip('boom', f * k, 0.08, 'triangle', 0.12, 1.3, out, i * 0.035));
});
export const splashSound = (lava) => grouped(lava ? 'lava' : 'splash', 'dig', 0.3, (out) =>
  [crunch('dig', lava ? 0.25 : 0.3, (lava ? 700 : 2400) * vary(), out), blip('dig', (lava ? 160 : 420) * vary(), 0.12, 'sine', 0.1, lava ? 0.5 : 1.8, out)]);
export const slideSound = () => grouped('slide', 'dig', 0.12, (out) => crunch('dig', 0.12, 500 * vary(), out));
export const critterSound = () => grouped('critter', 'ore', 1, (out) =>
  [blip('ore', 1900, 0.06, 'square', 0.08, 1.6, out), blip('ore', 2600, 0.1, 'sine', 0.12, 0.7, out, 0.05)], { win: 0.06, impact: false, ceil: 1.4 });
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
  tidy(src, f, g);
  blip('boom', 48, 1.6, 'sine', 0.5 * power, 0.6);
}
/** A cave-in: rock grinding loose, then a low rumble. */
export function caveInSound(size = 1) {
  if (!bus) return;
  const t = ctx.currentTime, len = 0.9;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate), d = buf.getChannelData(0);
  let lp = 0;
  for (let i = 0; i < d.length; i++) {
    const k = i / d.length, env = Math.min(1, k * 20) * (1 - k) ** 2 * (0.6 + 0.4 * Math.sin(k * 90 + Math.sin(k * 13) * 4));
    lp += ((Math.random() * 2 - 1) - lp) * 0.14; d[i] = lp * env * 3;
  }
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buf; f.type = 'lowpass'; f.frequency.value = 420;
  src.playbackRate.value = 0.92 + Math.random() * 0.16;
  g.gain.value = Math.min(1.1, 0.35 + 0.07 * size);
  src.connect(f).connect(g).connect(bus.boom); src.start(t);
  tidy(src, f, g);
  blip('boom', 62, 0.7, 'sine', 0.25 + 0.03 * Math.min(size, 10), 0.35);
}
/** Rock creaking under its load: a scratchy band of noise that slides down, over a low sine that glides lower.
 *  level 1 (creak) is short and dry; level 2 (groan) longer, deeper and louder. pan -1 (left) … 1 (right);
 *  v scales the volume (a creak you cannot see plays at half). */
export function creakSound(pan = 0, level = 1, v = 1) {
  if (!bus) return;
  const t = ctx.currentTime, groan = level >= 2, len = groan ? 1.1 : 0.7;
  const out = ctx.createGain(), p = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
  out.gain.value = v;
  if (p) { p.pan.value = Math.max(-1, Math.min(1, pan)); out.connect(p).connect(bus.boom); } else out.connect(bus.boom);
  // the creak: noise through a narrow band that slides down, stuttering like grinding grains
  const src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = noise(); src.loop = true; src.playbackRate.value = vary();
  bp.type = 'bandpass'; bp.Q.value = groan ? 5 : 7;
  const f0 = (groan ? 520 : 900) * vary();
  bp.frequency.setValueAtTime(f0, t); bp.frequency.exponentialRampToValueAtTime(f0 * 0.45, t + len);
  const a = groan ? 0.5 : 0.38;
  g.gain.setValueAtTime(0.0001, t);
  for (let i = 0, n = groan ? 7 : 5; i < n; i++) {          // a few uneven pulses: rock grinding, not a hiss
    const at = t + (i / n) * len * 0.85 + Math.random() * 0.03;
    g.gain.linearRampToValueAtTime(a * (0.55 + 0.45 * Math.random()), at + 0.02);
    g.gain.linearRampToValueAtTime(a * 0.15, at + len / n * 0.7);
  }
  g.gain.linearRampToValueAtTime(0.0001, t + len);
  src.endAt = t + len + 0.05;
  src.connect(bp).connect(g).connect(out); src.start(t, Math.random() * 0.1); src.stop(src.endAt);
  tidy(src, bp, g);
  // the low groan underneath
  const o = ctx.createOscillator(), og = ctx.createGain(), f1 = groan ? 72 : 110;
  o.type = 'sine'; o.frequency.setValueAtTime(f1, t); o.frequency.exponentialRampToValueAtTime(f1 * 0.7, t + len);
  og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(groan ? 0.32 : 0.18, t + len * 0.3);
  og.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(og).connect(out); o.start(t); o.stop(t + len + 0.05);
  o.onended = () => { o.disconnect(); og.disconnect(); out.disconnect(); p?.disconnect(); };
}

/** A controlled demolition: a sharp crack, rubble clattering down, and a coin. */
export function demolishSound(size = 1) {
  if (!bus) return;
  crunch('boom', 0.8, 3200 * vary());
  blip('boom', 95, 0.35, 'sine', 0.3, 0.5);
  const n = Math.min(6, 3 + (size >> 2));
  for (let i = 0; i < n; i++) later(70 + i * (55 + Math.random() * 40), () => crunch('dig', 0.35 * (1 - i / (n + 1)), (900 + Math.random() * 900) * vary()));
  later(160, () => { blip('ore', 1319, 0.18, 'triangle', 0.18, 1); later(70, () => blip('ore', 1760, 0.24, 'triangle', 0.16, 1)); });
}

/** A tremor. 'warn': a low rumble that swells for `secs` (the warning before it hits); 'hit': the band lurches, a
 *  heavy thud under a short grinding roar. */
export function tremorSound(stage = 'hit', secs = 2) {
  if (!bus) return;
  const t = ctx.currentTime, warn = stage === 'warn', len = warn ? secs + 0.15 : 1.4;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate), d = buf.getChannelData(0);
  let lp = 0;
  for (let i = 0; i < d.length; i++) {
    const k = i / d.length;
    // the warning swells smoothly; the hit starts at once and dies away
    const env = warn ? k ** 1.6 * (1 - Math.max(0, (k - 0.93) / 0.07)) : Math.min(1, k * 30) * (1 - k) ** 1.8;
    lp += ((Math.random() * 2 - 1) - lp) * (warn ? 0.05 : 0.1); d[i] = lp * env * 3.2;
  }
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buf; f.type = 'lowpass';
  if (warn) { f.frequency.setValueAtTime(90, t); f.frequency.exponentialRampToValueAtTime(320, t + len); }
  else f.frequency.value = 380;
  g.gain.value = warn ? 0.9 : 1.1;
  src.connect(f).connect(g).connect(bus.boom); src.start(t);
  tidy(src, f, g);
  if (warn) { // a low tone rising under it
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(34, t); o.frequency.exponentialRampToValueAtTime(58, t + secs);
    og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.3, t + secs); og.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(og).connect(bus.boom); o.start(t); o.stop(t + len + 0.05);
    o.onended = () => { o.disconnect(); og.disconnect(); };
  } else {
    boomVoice(4, bus.boom);
    blip('boom', 44, 1.1, 'sine', 0.45, 0.55);
    for (let i = 0; i < 4; i++) later(120 + i * (90 + Math.random() * 60), () => crunch('dig', 0.3 * (1 - i / 5), (700 + Math.random() * 600) * vary()));
  }
}

/** A falling slab slamming into an armed seal or an open gate: a deep clang. */
export const clangSound = () => grouped('clang', 'boom', 1, (out) => {
  const k = vary();
  return [blip('boom', 98 * k, 0.7, 'square', 0.07, 0.9, out), blip('boom', 147 * k, 0.6, 'triangle', 0.12, 0.92, out), crunch('boom', 0.5, 1400 * k, out)];
}, { win: 0.12, impact: false, ceil: 1.3 });

/** A buried cannon dug out: a short bright chime (buried: a dull knock). */
export function chimeSound(up = true) {
  if (!bus) return;
  if (!up) { crunch('ui', 0.3, 700); blip('ui', 180, 0.18, 'triangle', 0.12, 0.7); return; }
  [784, 1175].forEach((f, i) => later(i * 80, () => blip('ui', f, 0.22, 'triangle', 0.12, 1)));
}

/** Pit props. 'place': a hollow wooden knock as the post is wedged in (two taps of a mallet); 'pull': the post
 *  knocked out (one dull knock and a creak of the rock it held); 'snap': the timber splinters under a falling slab. */
export function timberSound(kind = 'place') {
  if (!bus) return;
  const knock = (f, v, delay = 0) => later(delay, () => { blip('ui', f * vary(), 0.09, 'triangle', v, 0.55); crunch('dig', v * 0.9, 1100 * vary()); });
  if (kind === 'place') { knock(240, 0.22); knock(300, 0.2, 110); }
  else if (kind === 'pull') { knock(190, 0.24); later(90, () => blip('boom', 82, 0.4, 'sine', 0.18, 0.7)); }
  else {
    crunch('boom', 0.7, 2600 * vary());
    for (let i = 0; i < 4; i++) later(30 + i * (35 + Math.random() * 30), () => crunch('dig', 0.4 * (1 - i / 5), (1500 + Math.random() * 1200) * vary()));
    blip('boom', 150, 0.25, 'triangle', 0.16, 0.5);
  }
}

/** Armour giving way: a deep boom and ringing metal. Always plays, outside every limit. */
export function gateSound() {
  if (!bus) return;
  boomVoice(6, bus.boom);
  [180, 233, 311, 415].forEach((f, i) => later(60 + i * 90, () => blip('boom', f, 1.1, 'square', 0.07, 0.97)));
  later(500, () => [1047, 1319, 1568, 2093].forEach((f, i) => later(i * 80, () => blip('ore', f, 0.3, 'triangle', 0.18, 1))));
}

/** A seal cracking open (it can be broken now): a deep clang and a falling metallic ring. Always plays. */
export function sealSound() {
  if (!bus) return;
  boomVoice(3, bus.boom);
  [146, 196, 293].forEach((f, i) => later(i * 70, () => blip('boom', f, 0.9, 'square', 0.06, 0.94)));
  later(180, () => [880, 659, 523].forEach((f, i) => later(i * 90, () => blip('ore', f, 0.35, 'triangle', 0.14, 0.97))));
}

/** A short sample of one channel, so you hear a slider's level while you set it. */
export function preview(ch) {
  if (!bus) return;
  if (ch === 'dig') { blip('dig', 230, 0.05, 'triangle', 0.6); setTimeout(() => crunch('dig', 0.7, 1000), 110); }
  else if (ch === 'ore') { blip('ore', 1320, 0.18, 'sine', 0.3, 0.98); blip('ore', 1760, 0.22, 'sine', 0.2, 0.98); }
  else if (ch === 'boom') { boomSound(1); setTimeout(() => drillSound(), 350); }
  else if (ch === 'ui') buySound();
  else if (ch === 'music') music?.phrase();
  else { blip('dig', 200, 0.05, 'triangle', 0.6); blip('ore', 1320, 0.18, 'sine', 0.3, 0.98); }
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
    let o = null;
    for (const s of semis) for (const [type, det] of [[th.pad[0], -6], [th.pad[1], 7]]) {
      o = ac.createOscillator();
      o.type = type; o.frequency.value = hz(s - 12); o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + len + 0.6);
      tidy(o);
    }
    if (o) { const done = o.onended; o.onended = () => { done(); f.disconnect(); g.disconnect(); }; } // the chord's filter and gain go with its last note
  }
  function pluck(semi, t, v = 0.09) {
    const th = theme(), bell = th.pluck === 'bell', o = ac.createOscillator(), g = ac.createGain();
    const f0 = hz(semi + (th.high ? 24 : 12)), len = bell ? 2.4 : 1.4;
    o.type = bell ? 'sine' : th.pluck; o.frequency.value = f0;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(th.high ? v * 0.6 : v, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); into(g); o.start(t); o.stop(t + len + 0.1); tidy(o, g);
    if (bell) { // an inharmonic partial makes it ring like a bell
      const o2 = ac.createOscillator(), g2 = ac.createGain();
      o2.type = 'sine'; o2.frequency.value = f0 * 2.76;
      g2.gain.setValueAtTime(0.0001, t); g2.gain.exponentialRampToValueAtTime(v * 0.35, t + 0.005); g2.gain.exponentialRampToValueAtTime(0.0001, t + len * 0.5);
      o2.connect(g2); into(g2); o2.start(t); o2.stop(t + len); tidy(o2, g2);
    }
  }
  function bass(semi, t) {
    const o = ac.createOscillator(), g = ac.createGain(), f = ac.createBiquadFilter();
    o.type = 'sawtooth'; o.frequency.value = hz(semi - 24);
    f.type = 'lowpass'; f.frequency.setValueAtTime(500, t); f.frequency.exponentialRampToValueAtTime(120, t + 0.25);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + 0.35); tidy(o, f, g);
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
