import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame } from './helpers.mjs';
import { UPGRADES } from '../src/core/economy.js';
import { DT, DROP_COST, FREE_DROP_EVERY } from '../src/config.js';

test('coins never become negative or NaN while playing and buying', () => {
  const g = newGame();
  for (let step = 0; step < 60 * 90; step++) {
    if (step % 6 === 0) g.drop(200 + ((step * 37) % 1600), ['ball', 'drill', 'bomb', 'split'][step % 4]);
    if (step % 30 === 0) { const u = UPGRADES.find((x) => g.eco.canBuy(x)); if (u) g.eco.buy(u.id); }
    g.step(DT);
    g.field.clearEvents(); g.notices.length = 0;
    assert.ok(Number.isFinite(g.eco.coins) && g.eco.coins >= 0, `coins ${g.eco.coins} at step ${step}`);
  }
});

test('every paid shot charges what the weapon costs', () => {
  const g = newGame();
  g.eco.coins = 1e6;
  for (const id of ['drill', 'bomb', 'split', 'magnet']) g.eco.level[id] = 1;
  g.eco.level.capacity = 40; g.eco.recompute();
  for (const w of ['ball', 'drill', 'bomb', 'split', 'magnet']) {
    const before = g.eco.coins, n = g.drop(1000, w);
    assert.ok(n > 0, `${w} dropped`);
    const per = w === 'ball' ? DROP_COST : g.eco.costOf(w);
    assert.equal(before - g.eco.coins, n * per, `${w} cost`);
  }
});

test('a broke player always gets a free ball', () => {
  const g = newGame();
  g.eco.coins = 0;
  g.freeTimer = FREE_DROP_EVERY;
  assert.equal(g.drop(1000, 'ball'), 1);
  assert.equal(g.eco.coins, 0);
  assert.equal(g.drop(1000, 'ball'), 0, 'not two in a row');
  for (let t = 0; t < FREE_DROP_EVERY + 0.1; t += DT) g.step(DT);
  assert.equal(g.drop(1000, 'ball'), 1, 'another one after the wait');
});

test('caps from the review: crits, recharge and cannons', () => {
  const g = newGame();
  for (const u of UPGRADES) g.eco.level[u.id] = u.max;
  g.eco.mods.crit = 0.5; g.eco.mods.recharge = 0.1;
  g.eco.recompute();
  assert.ok(g.eco.crit <= 0.3, 'crit chance capped');
  assert.ok(g.eco.laserRecharge >= 10 - 1e-9, 'laser recharge at most twice as fast');
  assert.ok(g.eco.quakeRecharge >= 30 - 1e-9, 'quake recharge at most twice as fast');
  assert.ok(g.eco.cannons <= 4, 'at most four cannons');
});
