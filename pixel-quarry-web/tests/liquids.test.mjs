import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../src/core/game.js';
import { AIR, STONE, WATER } from '../src/core/materials.js';
import { BW } from '../src/config.js';

/** A stone basin (width w, inner height h) with liquid filling the left `fw` columns `fh` deep. */
function basin(w, fw, fh, h = 10) {
  const g = new Game(1); g.generateAll(); const f = g.field;
  const X0 = 30, Y0 = 150;
  for (let y = Y0 - 2; y <= Y0 + h; y++) for (let x = X0 - 1; x <= X0 + w; x++) f.setBlock(x, y, STONE);
  for (let y = Y0 - 2; y < Y0 + h; y++) for (let x = X0; x < X0 + w; x++) f.setBlock(x, y, AIR);
  for (let y = Y0 + h - fh; y < Y0 + h; y++) for (let x = X0; x < X0 + fw; x++) f.setBlock(x, y, WATER, 30);
  for (let y = Y0 - 2; y <= Y0 + h; y++) for (let x = X0 - 1; x <= X0 + w; x++) f.active.add(y * BW + x);
  return { f, X0, Y0, h };
}

test('water levels out in a basin and comes to rest without jittering back and forth', () => {
  const { f, X0, Y0, h } = basin(20, 6, 6);
  const snap = () => { const s = []; for (let y = Y0; y < Y0 + h; y++) for (let x = X0; x < X0 + 20; x++) s.push(f.block(x, y)); return s; };
  let prev = null, prev2 = null, back = 0, rest = -1;
  for (let t = 0; t < 400; t++) {
    f.settle();
    const s = snap();
    if (prev) {
      let c = 0;
      for (let i = 0; i < s.length; i++) { if (s[i] !== prev[i]) c++; if (prev2 && s[i] === prev2[i] && s[i] !== prev[i] && s[i] === WATER) back++; }
      if (c === 0 && rest < 0) rest = t; else if (c) rest = -1;
    }
    prev2 = prev; prev = s;
  }
  assert.ok(rest >= 0 && rest < 120, `water at rest within 6 s (rest at tick ${rest})`);
  assert.equal(f.active.size, 0, 'nothing left to settle');
  const hts = [];
  for (let x = X0; x < X0 + 20; x++) { let n = 0; for (let y = Y0 - 2; y < Y0 + h; y++) if (f.block(x, y) === WATER) { n++; assert.notEqual(f.block(x, y + 1), AIR, 'no water hangs over air'); } hts.push(n); }
  assert.equal(hts.reduce((a, b) => a + b, 0), 36, 'no water lost');
  assert.ok(Math.max(...hts) - Math.min(...hts) <= 1, `level surface (heights ${hts.join('')})`);
  assert.ok(back < 120, `few back-and-forth moves (${back})`);
});

test('a pool pours along a long flat tunnel into a pit and ends at the tunnel level', () => {
  const g = new Game(1); g.generateAll(); const f = g.field;
  const X0 = 30, Y0 = 150, W = 44, H = 12;
  for (let y = Y0 - 3; y <= Y0 + H; y++) for (let x = X0 - 1; x <= X0 + W; x++) f.setBlock(x, y, STONE);
  // a pool (10 wide, rows Y0..Y0+6), a 1-high tunnel 24 blocks long at row Y0+6, then a pit 10 wide
  for (let y = Y0 - 2; y < Y0 + 7; y++) for (let x = X0; x < X0 + 10; x++) f.setBlock(x, y, y >= Y0 ? WATER : AIR, 30);
  for (let x = X0 + 10; x < X0 + 34; x++) f.setBlock(x, Y0 + 6, AIR);
  for (let y = Y0 - 2; y < Y0 + H; y++) for (let x = X0 + 34; x < X0 + W; x++) f.setBlock(x, y, AIR);
  for (let y = Y0 - 3; y <= Y0 + H; y++) for (let x = X0 - 1; x <= X0 + W; x++) f.active.add(y * BW + x);
  let t = 0;
  for (; t < 600 && f.active.size; t++) f.settle();
  assert.ok(t < 300, `comes to rest (${t} ticks)`);
  let above = 0, pit = 0;
  for (let y = Y0 - 2; y < Y0 + 6; y++) for (let x = X0; x < X0 + 10; x++) if (f.block(x, y) === WATER) above++;
  for (let y = Y0 + 7; y < Y0 + H; y++) for (let x = X0 + 34; x < X0 + W; x++) if (f.block(x, y) === WATER) pit++;
  assert.equal(above, 0, 'the pool drains down to the tunnel');
  assert.ok(pit >= 30, `the pit fills (${pit})`);
});
