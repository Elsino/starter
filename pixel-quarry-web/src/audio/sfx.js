// Tiny synthesized sounds with the Web Audio API (no audio files needed).
// Browsers only allow audio after a click, so start() is called from the start button.
let ctx = null, master = null, muted = false, budget = 0;

export function startAudio() {
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    if (!master) {
      // overall volume (raised 50%), with a limiter so big chains of hits never clip
      master = ctx.createGain(); master.gain.value = 0.35 * 1.5;
      const limit = ctx.createDynamicsCompressor();
      limit.threshold.value = -6; limit.knee.value = 6; limit.ratio.value = 12;
      limit.attack.value = 0.003; limit.release.value = 0.15;
      master.connect(limit).connect(ctx.destination);
    }
  } catch { ctx = null; }
}
export function setMuted(m) { muted = m; }
export function isMuted() { return muted; }

function blip(freq, dur, type, vol) {
  if (!ctx || muted || budget <= 0) return;
  budget--;
  const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 0.6, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.02);
}

/** Called once per frame with how many pixels broke and whether ore was among them. */
export function frameSounds(broken, oreKind) {
  budget = 4;
  // ball impact / digging thud (50% louder than before)
  if (broken > 0) blip(140 + Math.random() * 60 + Math.min(broken, 200), 0.05, 'triangle', 1.5 * Math.min(0.5, 0.08 + broken * 0.004));
  if (oreKind === 10) blip(660 + Math.random() * 40, 0.12, 'sine', 0.25);
  if (oreKind === 11) blip(990 + Math.random() * 40, 0.14, 'sine', 0.25);
  if (oreKind === 12) { blip(1320, 0.18, 'sine', 0.3); blip(1760, 0.22, 'sine', 0.2); }
}
export const buySound = () => { budget = 2; blip(520, 0.08, 'square', 0.15); blip(780, 0.12, 'square', 0.12); };
export const dropSound = () => { budget = 1; blip(300, 0.04, 'sine', 0.12); };
export function boomSound(n = 1) {
  if (!ctx || muted) return;
  const t = ctx.currentTime, len = 0.6;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * len), ctx.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 2.5;
  const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  src.buffer = buf; f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(80, t + len);
  g.gain.value = Math.min(1.2, 0.6 + n * 0.1);
  src.connect(f).connect(g).connect(master); src.start(t);
}
