// Headless balance run: a bot plays the game in Node, no browser needed.
// Usage: node tools/balance.mjs [minutes=40] [seed=20261220] [profile=baseline] [--quiet]
// Profiles play differently, so one dominant strategy shows up as one profile finishing far ahead:
//   baseline  buys the cheapest upgrade, uses every weapon on a timer
//   drill     prefers drills and damage
//   bomb      prefers bombs and damage
//   auto      prefers cannons, robots and the auto-dropper, and is idle a lot
//   casual    aims badly, pauses, buys whatever it can afford
// Cave-ins: when rock in the band being dug groans (strain level 2+), a player may answer it by aiming at it
// (a hit while it groans brings it down as a paid demolition). Within 2 s, with chance RESPOND[profile];
// the auto profile never aims, it buys pit props and rock bolts and, while it is not idle, stands its free props
// under groaning ceilings.
// Every input sets game.activeT, as the interface does (tremors only come while the player is active).
// Prints one JSON summary line at the end (see tools/balance-scenarios.mjs to run many at once).
import { Game, ACTIVE_SECS, ROOF_ROWS } from '../src/core/game.js';
import { UPGRADES } from '../src/core/economy.js';
import { DT, W, HOLD_RATE, BLOCK, BW, BH } from '../src/config.js';
import { FLOORS, SOLID, NODE, STRAIN, isRubble } from '../src/core/materials.js';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const quiet = process.argv.includes('--quiet');
const minutes = Number(args[0] || 40);
const seed = Number(args[1] || 20261220);
const profile = args[2] || 'baseline';
const PREFER = {
  baseline: null,
  drill: ['drill', 'ball'],
  bomb: ['bomb', 'ball'],
  auto: ['cannon', 'bots', 'ball'],
  casual: null,
};
// chance that a player aims at a groaning structure in its band (within 2 s of seeing it)
const RESPOND = { baseline: 0.5, drill: 0.5, bomb: 0.5, casual: 0.15, auto: 0 };
// what the auto player buys besides its own groups
const AUTO_EXTRA = ['props', 'bolts'];
const log = (...a) => { if (!quiet) console.log(...a); };

/** The column of the current band with the most rock left; standing stability nodes are aimed at too.
 *  Once the band's seal is armed, the column with the clearest path down to the seal. */
function pickColumn(g) {
  const k = Math.min(g.floor, FLOORS.length);
  if (k < FLOORS.length && g.seals[k] && g.seals[k].hp > 0 && !(profile === 'casual' && g.rand() < 0.4)) {
    const [top, bot] = g.bandRows(k);
    let best = 1e9, bx = 1;
    for (let x = 1; x < BW - 1; x++) {
      let solid = 0;
      for (let y = top; y < bot; y++) if (SOLID[g.field.block(x, y)]) solid++;
      const score = solid + g.rand() * 3;
      if (score < best) { best = score; bx = x; }
    }
    return (bx + 0.5) * BLOCK;
  }
  if (k < FLOORS.length && g.rand() < (profile === 'casual' ? 0.15 : 0.35)) {
    const standing = g.nodes[k].filter((n) => g.field.block(n.bx, n.by) === NODE);
    if (standing.length && g.nodesBroken(k) < 2) return (standing[(g.rand() * standing.length) | 0].bx + 0.5) * BLOCK;
  }
  if (profile === 'casual' && g.rand() < 0.4) return 40 + g.rand() * (W - 80);
  const [top, bot] = g.bandRows(k);
  let best = -1, bx = 1;
  for (let x = 1; x < BW - 1; x++) {
    let solid = 0;
    for (let y = top; y < bot; y++) if (SOLID[g.field.block(x, y)]) solid++;
    const score = solid + g.rand() * 3;
    if (score > best) { best = score; bx = x; }
  }
  return (bx + 0.5) * BLOCK;
}

function buy(g) {
  const can = UPGRADES.filter((u) => g.eco.canBuy(u));
  if (!can.length) return false;
  let pick;
  if (profile === 'casual') pick = can[(g.rand() * can.length) | 0];
  else {
    const pref = PREFER[profile], sorted = can.sort((a, b) => g.eco.cost(a) - g.eco.cost(b));
    const mine = (u) => pref.includes(u.group) || (profile === 'auto' && AUTO_EXTRA.includes(u.id));
    pick = (pref && sorted.find(mine)) || sorted[0];
    // a specialist saves up for its own group instead of spending on anything else
    if (pref && !mine(pick)) {
      const want = UPGRADES.filter((u) => mine(u) && !g.eco.locked(u) && g.eco.level[u.id] < u.max);
      if (want.length && g.rand() < 0.7) return false;
    }
  }
  return g.eco.buy(pick.id);
}

const g = new Game(seed);
let t0 = Date.now();
g.generateAll();
log(`generated the field in ${Date.now() - t0} ms; profile ${profile}, seed ${seed}`);

// ── cave-in bookkeeping (instance wrappers: the game itself is untouched) ──
const f = g.field;
let strainMs = 0, strainCalls = 0;
const strainStep = f.strainStep.bind(f);
f.strainStep = (...a) => { const t = performance.now(); strainStep(...a); strainMs += performance.now() - t; strainCalls++; };
// blocks that reveal() put on the watch list: the roofs and walls of caves you broke into ("you woke the cavern")
const woke = new Uint8Array(BW * BH);
let revealing = 0;
const reveal = f.reveal.bind(f), watchAdd = f.watchAdd.bind(f);
f.reveal = (...a) => { revealing++; try { return reveal(...a); } finally { revealing--; } };
f.watchAdd = (k) => { if (revealing) woke[k] = 1; return watchAdd(k); };
// every failure: was its structure a woken cave roof, how long did it show CREAK or worse, could you see it
const warn = { n: 0, ok: 0, unseen: 0, min: 1e9, ctlN: 0, ctlMin: 1e9, tremorN: 0 };
let wokeDrops = 0;
const fail = f.fail.bind(f);
f.fail = (s0, wild, w = 0) => {
  let isWoke = false, seen = false;
  for (const c of s0.cells) { if (woke[c]) isWoke = true; if (f.seen[c]) seen = true; }
  fail(s0, wild, w);
  const d = f.drops[f.drops.length - 1];
  if (isWoke) wokeDrops++;
  if (d.tremor) warn.tremorN++;
  else if (wild) {
    // a primary failure: it came down on its own, so it must have glowed for STRAIN.WARN seconds first
    warn.n++; if (d.warn >= STRAIN.WARN - 1e-6) warn.ok++; else if (warn.n - warn.ok <= 5) log(`!!! warned only ${d.warn.toFixed(2)} s`, d.x, d.y);
    warn.min = Math.min(warn.min, d.warn);
    if (!seen) warn.unseen++;
  } else { warn.ctlN++; warn.ctlMin = Math.min(warn.ctlMin, d.warn); }
};

/** Groaning structures (field.hot) in the band being dug, or in the roof over it (the rows of the band above
 *  that still strain), keyed by where they are. */
function hotInBand() {
  const k = Math.min(g.floor, FLOORS.length), [top0, bot] = g.bandRows(k), top = k ? top0 - ROOF_ROWS : top0;
  return f.hot.filter((e) => e.y1 >= top && e.y0 < bot);
}
const decided = new Map(); // structure key -> game time it was looked at (answered or not)
const answers = [];        // { t (game time to act), x, y } aims the player will make
let aimUntil = -1, aimX = 0, aimK = 0, responses = 0, propsPlaced = 0, propTries = 0;
function respond(active) {
  const p = RESPOND[profile] ?? 0.5;
  for (const [key, t] of decided) if (g.time - t > 20) decided.delete(key);
  for (const e of hotInBand()) {
    const key = `${e.x0},${e.y0},${e.fin ? 1 : 0}`;
    if (decided.has(key)) continue;
    if (profile === 'auto' && !active) continue; // nobody is watching: it is looked at once the player is back
    decided.set(key, g.time);
    if (profile === 'auto') { if (!e.fin) shore(e); continue; }
    if (g.rand() < p) answers.push({ t: g.time + g.rand() * 2, x: (e.x0 + e.x1 + 1) / 2 * BLOCK, y0: e.y0, x0: e.x0 });
  }
}
/** The auto player stands a pit prop under the middle of a groaning ceiling, while it has a free one. */
function shore(e) {
  if (g.floor < 1) return;
  const bx = (e.x0 + e.x1) >> 1, x = (bx + 0.5) * BLOCK, y = (e.y0 + 1.5) * BLOCK;
  propTries++;
  if (g.toggleProp(x, y) === 'placed') propsPlaced++;
}

t0 = Date.now();
let dropTimer = 0, column = W / 2, buys = 0, maxBalls = 0, idle = 0;
const floors = [], gates = [], sealArmToBreak = [];
let armedAt = -1, armedMax = 0, sealPoolSum = 0, sealImpact = 0, rubbleMined = 0, cannonSec = 0, buriedSec = 0;
const weaponUse = {};
log('gate health', g.gates.map((x) => x.max));
log('min  coins      mined   deepest  balls  floor  gates  income/s');
for (let step = 0, end = (minutes * 60) / DT; step < end && !g.wonAt; step++) {
  // casual and auto players are idle part of the time
  if (step % 300 === 0) idle = (profile === 'casual' && g.rand() < 0.3) || (profile === 'auto' && g.rand() < 0.6) ? 300 : 0;
  const active = idle-- <= 0;
  if (active) g.activeT = ACTIVE_SECS; // the player touched the screen
  if (step % (4 / DT) === 0) column = pickColumn(g);
  if (step % 6 === 0) respond(active);
  // an answer to groaning rock comes due: aim there (for up to 3 s, while it still groans)
  while (answers.length && answers[0].t <= g.time) {
    const a = answers.shift();
    if (f.strain[a.y0 * BW + a.x0] < STRAIN.GROAN || !active) continue;
    aimUntil = g.time + 3; aimX = a.x; aimK = a.y0 * BW + a.x0; responses++;
    // rock buried deeper than balls can jar (STRAIN.REACH rows under the first solid block): send a drill down
    const bx = Math.floor(a.x / BLOCK);
    let top = 0;
    while (top < BH && !SOLID[f.block(bx, top)]) top++;
    if (a.y0 - top > STRAIN.REACH && g.eco.has('drill')) g.drop(a.x, 'drill');
  }
  if (aimUntil > g.time && f.strain[aimK] < STRAIN.GROAN) aimUntil = -1; // it came down (or eased off)
  const aiming = aimUntil > g.time, col = aiming ? aimX : column;
  const fire = (w, x) => { if (g.drop(x, w)) weaponUse[w] = (weaponUse[w] || 0) + 1; };
  if (active) {
    dropTimer += DT * HOLD_RATE * (profile === 'drill' || profile === 'bomb' ? 0.5 : 1);
    while (dropTimer >= 1) { dropTimer--; fire('ball', col + (g.rand() - 0.5) * (aiming ? 10 : 30)); }
    if (g.laserCharge >= 1) fire('laser', col);
    const bombEvery = profile === 'bomb' ? 30 : profile === 'drill' ? 180 : 60;
    const drillEvery = profile === 'drill' ? 30 : profile === 'bomb' ? 180 : 60;
    if (step % bombEvery === 0 && g.eco.coins > 150) fire('bomb', column + (g.rand() - 0.5) * 60);
    if (step % drillEvery === 0 && g.eco.coins > 100) fire('drill', column + (g.rand() - 0.5) * 60);
    if (step % 45 === 0 && g.eco.coins > 200) fire('split', column + (g.rand() - 0.5) * 60);
    if (step % 90 === 0 && g.eco.coins > 400) fire('magnet', column + (g.rand() - 0.5) * 60);
    if (g.quakeCharge >= 1 && g.eco.has('quake')) {
      g.focus = { x0: column - 500, x1: column + 500, y0: g.field.deepest - 400, y1: g.field.deepest + 200 };
      fire('quake', column);
    }
  }
  // cannons: spread over the band, firing the profile's weapon
  if (step % 600 === 0 && g.eco.cannons > g.cannons.length) {
    const c = pickColumn(g), w = profile === 'bomb' && g.eco.has('bomb') ? 'bomb' : g.eco.has('drill') ? 'drill' : 'ball';
    g.toggleCannon(c, g.bandRows(g.floor)[0] * BLOCK, w);
  }
  if (step % 30 === 0 && (active || profile === 'auto') && buy(g)) buys++;
  g.step(DT);
  for (let e = 0; e < f.eventCount; e++) if (isRubble(f.events[e * 3 + 2])) rubbleMined++;
  cannonSec += DT * g.cannons.length;
  for (const c of g.cannons) if (c.buried) buriedSec += DT;
  for (const n of g.notices) {
    const min = +(g.time / 60).toFixed(1);
    if (n.type === 'gate') { gates.push(min); log(`*** gate ${n.gate} broken at ${min} min`); }
    if (n.type === 'sealArmed') { armedAt = g.time; armedMax = g.seals[g.floor].max; log(`    seal of floor ${g.floor + 1} armed at ${min} min`); }
    if (n.type === 'sealHit' && n.kind === 'seal') sealImpact += n.amount;
    if (n.type === 'floor' && armedAt >= 0) { sealArmToBreak.push(Math.round(g.time - armedAt)); sealPoolSum += armedMax; armedAt = -1; }
    if (n.type === 'floor' || n.type === 'gateOpen') { floors.push(min); log(`    floor ${g.floor} (${n.type}) open at ${min} min`); }
  }
  g.field.clearEvents(); g.balls.hitN = 0; g.balls.critN = 0; g.balls.sparkN = 0; g.notices.length = 0;
  maxBalls = Math.max(maxBalls, g.balls.n);
  if ((step + 1) % (60 / DT) === 0) {
    const nd = g.floorNeeds();
    log(`${String((step + 1) * DT / 60).padStart(3)}  ${Math.round(g.eco.coins).toString().padStart(9)}  ${g.field.mined.toString().padStart(9)}  ${String(g.field.deepest).padStart(7)}  ${String(g.balls.n).padStart(5)}  ${g.floor}:${Math.round(nd.pct * 100)}%/${Math.round(nd.quota * 100)}% n${nd.nodes}${nd.armed ? ` seal ${Math.round(nd.sealPct * 100)}%` : ''}  ${g.gates.map((x) => Math.round(100 * x.hp / x.max) + '%').join(' ')}  ${Math.round(g.income)}`);
  }
}
const secs = (Date.now() - t0) / 1000;
log(g.wonAt ? `*** reached the center of the Earth at ${(g.wonAt / 60).toFixed(1)} min` : `did not reach the center in ${minutes} min`);
log(`simulated ${(g.time / 60).toFixed(1)} min in ${secs.toFixed(1)} s, ${buys} purchases, peak balls ${maxBalls}`);
// the longest gap between two barriers opening: where a run stalls
const times = [0, ...floors, ...(g.wonAt ? [g.wonAt / 60] : [])];
let worst = 0;
for (let i = 1; i < times.length; i++) worst = Math.max(worst, times[i] - times[i - 1]);
const ci = g.stats.caveIns, total = ci.wild + ci.controlled;
log(`cave-ins ${total} (wild ${ci.wild}, controlled ${ci.controlled}, fins ${ci.fin}, woken ${wokeDrops}, tremor ${ci.tremor || 0}), tremors ${g.stats.tremors || 0}, answers ${responses}, props ${propsPlaced}/${propTries}`);
log(`warned: ${warn.ok}/${warn.n} wild primary failures glowed ${STRAIN.WARN} s or more (shortest ${warn.n ? warn.min.toFixed(2) : '-'} s, ${warn.unseen} in the fog)`);
const r3 = (v) => Math.round(v * 1000) / 1000;
console.log(JSON.stringify({
  profile, seed, won: g.wonAt ? +(g.wonAt / 60).toFixed(1) : null, minutes: +(g.time / 60).toFixed(1), floors, gates, worstGap: +worst.toFixed(1),
  mined: g.field.mined, upgrades: buys, spent: Math.round(g.eco.spent), uses: weaponUse,
  caveIns: { wild: ci.wild, controlled: ci.controlled, fin: ci.fin, ceiling: ci.ceiling, tremor: ci.tremor || 0, woke: wokeDrops },
  tremors: g.stats.tremors || 0, responses, props: propsPlaced,
  rubbleMined, rubbleShare: r3(rubbleMined / Math.max(1, g.field.mined)),
  demolition: Math.round(g.stats.demolition || 0), demolitionShare: r3((g.stats.demolition || 0) / Math.max(1, g.eco.earned)),
  cannonBuriedSec: Math.round(buriedSec), cannonSec: Math.round(cannonSec),
  sealArmToBreakSec: sealArmToBreak, sealImpactShare: r3(sealImpact / Math.max(1, sealPoolSum)),
  warned: { wild: warn.n, ok: warn.ok, minSec: warn.n ? r3(warn.min) : null, unseen: warn.unseen, controlled: warn.ctlN, ctlMinSec: warn.ctlN ? r3(warn.ctlMin) : null },
  strainMsAvg: r3(strainMs / Math.max(1, strainCalls)), wallSec: +secs.toFixed(1),
}));
