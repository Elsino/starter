import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/core/game.js';
import { DT } from '../src/config.js';

test('snapshot and restore keep the run', () => {
  const g = new Game(99);
  g.generateAll();
  g.eco.coins = 20000; g.eco.buy('drill'); g.eco.buy('capacity');
  for (let step = 0; step < 60 * 15; step++) {
    if (step % 8 === 0) g.drop(400 + ((step * 71) % 1200), step % 16 ? 'ball' : 'drill');
    g.step(DT); g.field.clearEvents(); g.notices.length = 0;
  }
  const snap = JSON.parse(JSON.stringify(g.snapshot(), (k, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)));
  for (const c of snap.chunks) { c.mat = Uint8Array.from(c.mat); c.hp = Uint16Array.from(c.hp); c.wear = Uint8Array.from(c.wear); }
  const h = new Game(99);
  h.restore(snap);
  h.generateAll();
  assert.equal(h.eco.coins, g.eco.coins);
  assert.equal(h.eco.level.drill, 1);
  assert.equal(h.field.mined, g.field.mined);
  assert.equal(h.floor, g.floor);
  assert.equal(h.income5, g.income5);
  let same = true;
  for (let by = 0; by < 120 && same; by++) for (let bx = 0; bx < 125; bx++) if (h.field.block(bx, by) !== g.field.block(bx, by)) { same = false; break; }
  assert.ok(same, 'dug blocks come back');
});
