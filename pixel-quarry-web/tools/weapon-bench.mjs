// Weapon benchmark: the same seeded terrain, one weapon at a time, mid-game upgrades.
// Measures blocks broken and coins earned per coin spent, and how wide versus deep the hole gets.
// Usage: node tools/weapon-bench.mjs [upgradeLevel=5] [depthRow=140]
import { Game } from '../src/core/game.js';
import { DT, W, BLOCK, BW } from '../src/config.js';
import { FLOORS, AIR, isFluid } from '../src/core/materials.js';

const lvl = Number(process.argv[2] || 5);
const row = Number(process.argv[3] || 140);
const GROUPS = {
  ball: ['capacity', 'energy', 'multi', 'size'],
  drill: ['drill', 'drillPower', 'drillLength', 'drillSpeed'],
  split: ['split', 'splitCount'],
  bomb: ['bomb', 'bombRadius', 'bombPower'],
  magnet: ['magnet', 'magnetRange', 'magnetPay'],
};

function setup() {
  const g = new Game(20261220);
  g.generateAll();
  // open every floor above the test row and dig a clean shaft-free start: clear everything above `row`
  for (let k = 0; k < FLOORS.length && FLOORS[k].row < row; k++) { g.openFloor(k, true); g.floor = k + 1; }
  for (let by = 0; by < row; by++) for (let bx = 1; bx < BW - 1; bx++) {
    const id = g.field.block(bx, by);
    if (id !== AIR && !isFluid(id)) g.field.breakBlock(bx, by, id);
  }
  g.field.mined = 0; g.field.clearEvents();
  return g;
}

console.log(`upgrade level ${lvl}, rock from row ${row}`);
console.log('weapon   spent   blocks  blocks/100c  coins/coin  width  depth(rows)');
for (const w of Object.keys(GROUPS)) {
  const g = setup(), eco = g.eco;
  eco.level.damage = 3 * lvl;
  for (const id of GROUPS[w]) eco.level[id] = id === w ? 1 : Math.min(lvl, 99);
  eco.level.capacity = Math.max(eco.level.capacity, 20);
  eco.recompute();
  eco.coins = 1e9; const c0 = eco.coins, e0 = eco.earned;
  let t = 0, x0 = BW, x1 = 0, deepest = row;
  // one use every 0.5 s (balls: one drop of the multi-drop), across the middle of the field
  for (let step = 0; step < 60 / DT; step++) {
    if (step % 30 === 0) { t++; g.drop(W * 0.3 + ((t * 137) % 800), w); }
    g.step(DT);
    for (let e = 0; e < g.field.eventCount; e++) {
      const bx = Math.floor(g.field.events[e * 3] / BLOCK), by = Math.floor(g.field.events[e * 3 + 1] / BLOCK);
      x0 = Math.min(x0, bx); x1 = Math.max(x1, bx); deepest = Math.max(deepest, by);
    }
    g.field.clearEvents(); g.notices.length = 0;
  }
  const spent = c0 - eco.coins + (eco.earned - e0), earned = eco.earned - e0 - g.bonus;
  console.log(`${w.padEnd(7)} ${String(Math.round(spent)).padStart(6)}  ${String(g.field.mined).padStart(6)}  ${(100 * g.field.mined / spent).toFixed(1).padStart(10)}  ${(earned / spent).toFixed(2).padStart(10)}  ${String(x1 - x0 + 1).padStart(5)}  ${String(deepest - row).padStart(5)}`);
}
