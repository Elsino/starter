// Headless balance run: a bot plays the game in Node, no browser needed.
// Usage: node tools/balance.mjs [minutes=40] [seed=20261220] [profile=baseline] [--quiet]
// Profiles play differently, so one dominant strategy shows up as one profile finishing far ahead:
//   baseline  buys the cheapest upgrade, uses every weapon on a timer
//   drill     prefers drills and damage
//   bomb      prefers bombs and damage
//   auto      prefers cannons, robots and the auto-dropper, and is idle a lot
//   casual    aims badly, pauses, buys whatever it can afford
// Prints one JSON summary line at the end (see tools/balance-scenarios.mjs to run many at once).
import { Game } from '../src/core/game.js';
import { UPGRADES } from '../src/core/economy.js';
import { DT, W, HOLD_RATE, BLOCK, BW } from '../src/config.js';
import { FLOORS, SOLID, NODE } from '../src/core/materials.js';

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
    pick = (pref && sorted.find((u) => pref.includes(u.group))) || sorted[0];
    // a specialist saves up for its own group instead of spending on anything else
    if (pref && !pref.includes(pick.group)) {
      const want = UPGRADES.filter((u) => pref.includes(u.group) && !g.eco.locked(u) && g.eco.level[u.id] < u.max);
      if (want.length && g.rand() < 0.7) return false;
    }
  }
  return g.eco.buy(pick.id);
}

const g = new Game(seed);
let t0 = Date.now();
g.generateAll();
log(`generated the field in ${Date.now() - t0} ms; profile ${profile}, seed ${seed}`);

t0 = Date.now();
let dropTimer = 0, column = W / 2, buys = 0, maxBalls = 0, idle = 0;
const floors = [], gates = [], sealArmToBreak = [];
let armedAt = -1;
const weaponUse = {};
log('gate health', g.gates.map((x) => x.max));
log('min  coins      mined   deepest  balls  floor  gates  income/s');
for (let step = 0, end = (minutes * 60) / DT; step < end && !g.wonAt; step++) {
  // casual and auto players are idle part of the time
  if (step % 300 === 0) idle = (profile === 'casual' && g.rand() < 0.3) || (profile === 'auto' && g.rand() < 0.6) ? 300 : 0;
  const active = idle-- <= 0;
  if (step % (4 / DT) === 0) column = pickColumn(g);
  const fire = (w, x) => { if (g.drop(x, w)) weaponUse[w] = (weaponUse[w] || 0) + 1; };
  if (active) {
    dropTimer += DT * HOLD_RATE * (profile === 'drill' || profile === 'bomb' ? 0.5 : 1);
    while (dropTimer >= 1) { dropTimer--; fire('ball', column + (g.rand() - 0.5) * 30); }
    if (g.laserCharge >= 1) fire('laser', column);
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
  for (const n of g.notices) {
    const min = +(g.time / 60).toFixed(1);
    if (n.type === 'gate') { gates.push(min); log(`*** gate ${n.gate} broken at ${min} min`); }
    if (n.type === 'sealArmed') { armedAt = g.time; log(`    seal of floor ${g.floor + 1} armed at ${min} min`); }
    if (n.type === 'floor' && armedAt >= 0) { sealArmToBreak.push(Math.round(g.time - armedAt)); armedAt = -1; }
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
console.log(JSON.stringify({
  profile, seed, won: g.wonAt ? +(g.wonAt / 60).toFixed(1) : null, floors, gates, worstGap: +worst.toFixed(1),
  mined: g.field.mined, upgrades: buys, spent: Math.round(g.eco.spent), uses: weaponUse, caveIns: g.stats.caveIns, demolition: Math.round(g.stats.demolition || 0), sealArmToBreakSec: sealArmToBreak,
}));
