// Headless balance run: a simple bot plays the game in Node, no browser needed.
// Usage: node tools/balance.mjs [minutes=20] [seed=20261220]
import { Game } from '../src/core/game.js';
import { UPGRADES } from '../src/core/economy.js';
import { DT, W, HOLD_RATE, BLOCK, BW } from '../src/config.js';
import { FLOORS, SOLID } from '../src/core/materials.js';

/** The bot aims at the column of the current band with the most rock left. */
function pickColumn(g) {
  const [top, bot] = g.bandRows(Math.min(g.floor, FLOORS.length));
  let best = -1, bx = 1;
  for (let x = 1; x < BW - 1; x++) {
    let solid = 0;
    for (let y = top; y < bot; y++) if (SOLID[g.field.block(x, y)]) solid++;
    const score = solid + g.rand() * 3;
    if (score > best) { best = score; bx = x; }
  }
  return (bx + 0.5) * BLOCK;
}

const minutes = Number(process.argv[2] || 40);
const seed = Number(process.argv[3] || 20261220);
const g = new Game(seed);
let t0 = Date.now();
g.generateAll();
console.log(`generated the field in ${Date.now() - t0} ms`);

t0 = Date.now();
let reported = false, dropTimer = 0, column = W / 2, buys = 0, maxBalls = 0;
console.log('gate health', g.gates.map((x) => x.max));
console.log('min  coins      mined   deepest  balls  floor%  gates  upgrades');
for (let step = 0, end = (minutes * 60) / DT; step < end; step++) {
  // Bot: holds the button at one column, moving to a new column every 20 s, buys the cheapest upgrade.
  if (step % (4 / DT) === 0) column = pickColumn(g);
  dropTimer += DT * HOLD_RATE;
  while (dropTimer >= 1) { dropTimer--; g.drop(column + (g.rand() - 0.5) * 30, 'ball'); }
  // weapons: fire the laser when ready, a bomb every second and a drill every 2 s while coins allow
  if (g.laserCharge >= 1) g.drop(column, 'laser');
  if (step % 60 === 0 && g.eco.coins > 150) g.drop(column + (g.rand() - 0.5) * 60, 'bomb');
  if (step % 60 === 0 && g.eco.coins > 100) g.drop(column + (g.rand() - 0.5) * 60, 'drill');
  // cannons: spread over the band, firing drills once those are bought
  if (step % 600 === 0 && g.eco.cannons > g.cannons.length) {
    const c = pickColumn(g);
    g.toggleCannon(c, g.bandRows(g.floor)[0] * BLOCK, g.eco.has('drill') ? 'drill' : 'ball');
  }
  if (step % 45 === 0 && g.eco.coins > 200) g.drop(column + (g.rand() - 0.5) * 60, 'split');
  if (step % 90 === 0 && g.eco.coins > 400) g.drop(column + (g.rand() - 0.5) * 60, 'magnet');
  if (g.quakeCharge >= 1 && g.eco.has('quake')) {
    // the bot looks at the bottom of its shaft
    g.focus = { x0: column - 500, x1: column + 500, y0: g.field.deepest - 500, y1: g.field.deepest + 200 };
    g.drop(column, 'quake');
  }
  if (step % 30 === 0) {
    const options = UPGRADES.filter((u) => g.eco.canBuy(u)).sort((a, b) => g.eco.cost(a) - g.eco.cost(b));
    if (options.length) { g.eco.buy(options[0].id); buys++; }
  }
  g.step(DT);
  for (const n of g.notices) {
    if (n.type === 'gate') console.log(`*** gate ${n.gate} broken at ${(g.time / 60).toFixed(1)} min`);
    if (n.type === 'floor' || n.type === 'gateOpen') console.log(`    floor ${g.floor} (${n.type}) open at ${(g.time / 60).toFixed(1)} min`);
  }
  if (g.wonAt && !reported) { reported = true; console.log(`*** reached the center of the Earth at ${(g.wonAt / 60).toFixed(1)} min`); }
  g.field.clearEvents(); g.balls.hitN = 0; g.balls.critN = 0; g.balls.sparkN = 0; g.notices.length = 0;
  maxBalls = Math.max(maxBalls, g.balls.n);
  if ((step + 1) % (60 / DT) === 0) {
    const L = g.eco.level;
    console.log(`${String((step + 1) * DT / 60).padStart(3)}  ${Math.round(g.eco.coins).toString().padStart(9)}  ${g.field.mined.toString().padStart(9)}  ${String(g.field.deepest).padStart(7)}  ${String(g.balls.n).padStart(5)}  ${g.floor}:${Math.round(g.floorPct * 100)}%  ${g.gates.map((x) => Math.round(100 * x.hp / x.max) + '%').join(' ')}  ${Object.values(L).join(',')}`);
  }
}
const secs = (Date.now() - t0) / 1000;
console.log(`simulated ${minutes} min in ${secs.toFixed(1)} s (${((minutes * 60) / secs).toFixed(0)}× real time), ${buys} purchases, peak balls ${maxBalls}`);
