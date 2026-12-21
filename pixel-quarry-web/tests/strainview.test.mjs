// What the renderer gets from strain: a level code per seen block that changes only with the level (so the wear
// texture is re-uploaded a few times in a structure's life, never every frame), a fin flag, and field.hot, the
// list of seen groaning structures (grit, minimap dots), rebuilt at 4 Hz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame } from './helpers.mjs';
import { AIR, BEDROCK, STONE, STRAIN } from '../src/core/materials.js';
import { BW, CX, BLOCK } from '../src/config.js';

const X0 = 20, X1 = 100, Y0 = 140, Y1 = 175, TICK = 0.05;

/** A closed box of air walled in bedrock, solid stone from row `rock` down (as in strain.test.mjs). */
function arena(g, rock) {
  const f = g.field;
  for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) {
    const wall = y === Y0 || y === Y1 || x === X0 || x === X1;
    f.setBlock(x, y, wall ? BEDROCK : y >= rock ? STONE : AIR, wall ? 65535 : y >= rock ? 100 : 0);
  }
  f.active.clear(); f.loose.clear(); f.watch.clear(); f.strain.fill(0); f.creakAt.fill(0); f.stamp.fill(0); f.ctl.clear();
  f.drops.length = 0; f.creaks.length = 0; f.hotMap.clear(); f.hot = [];
  return f;
}
const dig = (f, xs, y0, y1 = y0) => { for (let y = y0; y <= y1; y++) for (const x of xs) f.breakBlock(x, y, f.block(x, y)); };
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const see = (f, x0, x1, y0, y1) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) f.seen[y * BW + x] = 1; };
const inArena = (e) => e.x0 >= X0 && e.x1 <= X1 && e.y0 >= Y0 && e.y1 <= Y1;

test('the wear texture of a straining ceiling is marked only when its level changes', () => {
  const g = newGame(5), R = 160, f = arena(g, R - 3);
  dig(f, range(50, 61), R + 1);
  see(f, 45, 66, R - 3, R + 2);
  const ci = (R >> 4) * CX + (52 >> 4);
  let marks = 0, changes = 0, last = f.strainLv[R * BW + 52];
  const mark = f.markWear.bind(f);
  f.markWear = (c) => { if (c === ci) marks++; mark(c); };
  let failed = false;
  for (let t = 0; t < 30 / TICK && !failed; t++) {
    f.strainStep(null, () => 1); f.settle();
    failed = f.drops.some((d) => d.y > Y0 * BLOCK && d.y < Y1 * BLOCK);
    f.drops.length = 0;
    const lv = f.strainLv[R * BW + 52];
    if (!failed && lv !== last) { changes++; last = lv; }
    if (!failed) assert.equal(marks, changes * 12, `tick ${t}: one mark per block of the run per level change`);
  }
  assert.ok(failed, 'it fails in the end');
  assert.equal(changes, 3, 'creak, groan, critical: three changes, three uploads, over about 21 s');
});

test('a fin carries the fin bit in its level code', () => {
  const g = newGame(5), f = arena(g, 157);
  dig(f, [46, 47, 48, 50, 51, 52], 157, 165);
  see(f, 44, 54, 155, 167);
  const codes = new Set();
  for (let t = 0; t < 8 / TICK; t++) { f.strainStep(null, () => 1); f.settle(); codes.add(f.strainLv[160 * BW + 49]); }
  assert.ok(codes.has(1 | 16) && codes.has(2 | 16), `codes ${[...codes]}`);
  for (const c of codes) assert.ok(c === 0 || (c & 16), 'every non-zero code of a fin has bit 4');
});

test('field.hot lists seen groaning structures (worst first) and forgets them when they fall', () => {
  const g = newGame(5), R = 160, f = arena(g, R - 3);
  dig(f, range(40, 51), R + 1);       // a 12-wide gap: groans at about 14 s, fails at about 21 s
  dig(f, range(62, 77), R + 1);       // a 16-wide one: further over its span, it gets there sooner
  see(f, 35, 82, R - 3, R + 2);
  const seenLv = {};
  let fellAt = 0, goneAt = 0, groanAt = 0;
  for (let t = 1; t <= 30 / TICK; t++) {
    f.strainStep(null, () => 1); f.settle();
    if (!fellAt && f.drops.some((d) => d.x > 40 * BLOCK && d.x < 52 * BLOCK && d.y < Y1 * BLOCK)) fellAt = t;
    f.drops.length = 0;
    const hot = f.hot.filter(inArena);
    for (let i = 1; i < hot.length; i++) assert.ok(hot[i - 1].lv >= hot[i].lv, 'the worst first');
    const e = hot.find((h) => h.x0 === 40 && h.y0 === R);
    if (e) {
      assert.deepEqual([e.x0, e.x1, e.y0, e.y1, e.fin], [40, 51, R, R, false]);
      if (!fellAt) assert.ok(f.strain[R * BW + 45] >= STRAIN.GROAN); // (rebuilt at 4 Hz: it may outlive a fall by < 0.25 s)
      seenLv[e.lv] = seenLv[e.lv] || t * TICK;
    }
    if (fellAt && !e && !goneAt) goneAt = t;
    if (!groanAt && f.strain[R * BW + 45] >= STRAIN.GROAN) groanAt = t;
    // (rebuilt at 4 Hz: listed within 5 ticks of groaning)
    if (!fellAt && groanAt && t - groanAt > 5 && t % 5 === 1) assert.ok(e, `listed while it groans (${t * TICK} s)`);
  }
  assert.ok(seenLv[2] && seenLv[3] && seenLv[3] > seenLv[2], `level 2 at ${seenLv[2]} s, then 3 at ${seenLv[3]} s`);
  assert.ok(fellAt && goneAt && goneAt - fellAt <= 5, 'gone from the list within a quarter second of falling');
  assert.ok(f.hot.length <= 32);
});

test('an unseen groaning structure is not in field.hot (and shows no level)', () => {
  const g = newGame(5), R = 160, f = arena(g, R - 3);
  dig(f, range(50, 61), R + 1);
  for (let y = R - 3; y <= R + 2; y++) for (let x = 45; x <= 66; x++) f.seen[y * BW + x] = 0;
  for (let t = 0; t < 16 / TICK; t++) { f.strainStep(null, () => 1); f.settle(); }
  assert.ok(f.strain[R * BW + 52] >= STRAIN.GROAN);
  assert.equal(f.hot.filter(inArena).length, 0);
  assert.equal(f.strainLv[R * BW + 52], 0);
});

test('field.hot does not change the simulation: the same run with and without it reads the same rock', () => {
  const play = (keepHot) => {
    const g = newGame(11);
    if (!keepHot) g.field.rebuildHot = () => {};
    const xs = [300, 700, 1100, 1500];
    for (let i = 0; i < 60 * 40; i++) { if (i % 20 === 0) g.drop(xs[(i / 20) % 4], 'ball'); g.step(1 / 60); g.notices.length = 0; g.field.clearEvents(); }
    return [g.field.mined, g.eco.coins, [...g.field.strain].reduce((a, v) => a + v, 0)];
  };
  assert.deepEqual(play(true), play(false));
});

test('strained rock that comes into view later shows its level, even when it no longer strains', () => {
  const g = newGame(5), R = 160, f = arena(g, R - 3);
  dig(f, range(50, 61), R + 1);
  f.seen.fill(0); f.strainLv.fill(0);
  const k = R * BW + 55;
  for (let t = 0; t < 600 && f.strain[k] < STRAIN.CRIT + 5; t++) { f.strainStep(null, () => 1); f.settle(); }
  assert.ok(f.strain[k] >= STRAIN.CRIT && f.strainLv[k] === 0, 'strains unseen, shows nothing');
  // its ends filled in: an 8-wide run within its span holds, and it eases off (still watched until it is at 0)
  for (const x of [50, 51, 60, 61]) f.setBlock(x, R + 1, STONE, 100);
  f.watchAdd(k);
  for (let t = 0; t < 4; t++) { f.strainStep(null, () => 1); f.settle(); }
  const v = f.strain[k];
  assert.ok(v >= STRAIN.GROAN && v < STRAIN.CRIT + 5, `held, easing off (${v})`);
  assert.ok([...f.watch].some((j) => ((j / BW) | 0) === R), 'still watched');
  f.reveal(55, R - 2, 2);              // seen through the rock above (no open block of the cave is uncovered)
  assert.ok(f.seen[k]);
  for (let t = 0; t < 3; t++) { f.strainStep(null, () => 1); f.settle(); }
  assert.equal(f.strainLv[k] & 3, 2, 'shows as groaning once seen');
  for (let t = 0; t < 400 && f.strain[k] > 0; t++) { f.strainStep(null, () => 1); f.settle(); }
  assert.equal(f.strain[k], 0, 'it eased off all the way');
  assert.equal(f.strainLv[k], 0, 'and shows nothing any more');
  assert.equal(f.block(55, R), STONE, 'it never came down');
});
