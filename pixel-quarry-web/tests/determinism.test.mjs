import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/core/game.js';
import { DT } from '../src/config.js';

const run = (seed) => {
  const g = new Game(seed);
  g.generateAll();
  g.eco.coins = 5000;
  for (let step = 0; step < 60 * 20; step++) {
    if (step % 10 === 0) g.drop(300 + ((step * 53) % 1400), 'ball');
    g.step(DT);
    g.field.clearEvents(); g.notices.length = 0;
  }
  return { mined: g.field.mined, coins: Math.round(g.eco.coins), deepest: g.field.deepest };
};

test('the same seed makes the same world', () => {
  const a = new Game(42), b = new Game(42), c = new Game(43);
  a.generateAll(); b.generateAll(); c.generateAll();
  let same = true, diff = false;
  for (let ci = 0; ci < a.field.mat.length; ci++) {
    if (Buffer.compare(Buffer.from(a.field.mat[ci]), Buffer.from(b.field.mat[ci])) !== 0) same = false;
    if (Buffer.compare(Buffer.from(a.field.mat[ci]), Buffer.from(c.field.mat[ci])) !== 0) diff = true;
  }
  assert.ok(same, 'seed 42 twice');
  assert.ok(diff, 'another seed differs');
});

test('the same seed and the same commands give the same result', () => {
  assert.deepEqual(run(7), run(7));
});
