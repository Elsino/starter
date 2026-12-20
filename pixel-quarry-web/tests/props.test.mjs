// Pit props and the shoring upgrades: a prop wedged under a cracking ceiling splits the run, so it holds, and propped
// rock eases off even after it creaked (40/s). Pulling a prop leaves the load on the rock and tags it controlled: if it
// comes down then, it is a demolition. A falling slab that lands on a prop snaps it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame } from './helpers.mjs';
import { Game, PROP_WAIT } from '../src/core/game.js';
import { looseFlags } from '../src/core/field.js';
import { AIR, BEDROCK, STONE, STRAIN } from '../src/core/materials.js';
import { UPGRADES } from '../src/core/economy.js';
import { BW, BLOCK, DT } from '../src/config.js';

const X0 = 20, X1 = 100;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** Band 1 is being played (floor 0 open, so props are unlocked); inside it a box walled in bedrock, solid stone from
 *  row R - 5 down, with an 8-wide gap (columns 50..57) dug out under row R, 3 rows tall. Everything there is seen. */
function setup(seed = 5) {
  const g = newGame(seed);
  g.openFloor(0, true); g.floor = 1; g.eco.floor = 1;
  const [top, bot] = g.bandRows(1), R = top + 8, f = g.field, y0 = top + 1, y1 = bot - 1;
  for (let y = y0; y <= y1; y++) for (let x = X0; x <= X1; x++) {
    const wall = y === y0 || y === y1 || x === X0 || x === X1;
    f.setBlock(x, y, wall ? BEDROCK : y >= R - 5 ? STONE : AIR, wall ? 65535 : y >= R - 5 ? 100 : 0);
  }
  f.active.clear(); f.loose.clear(); f.watch.clear(); f.strain.fill(0); f.creakAt.fill(0); f.stamp.fill(0); f.ctl.clear();
  for (let y = R + 1; y <= R + 3; y++) for (const x of range(50, 57)) f.breakBlock(x, y, f.block(x, y));
  for (let x = 45; x <= 62; x++) for (let y = R - 5; y <= R + 5; y++) f.seen[y * BW + x] = 1;
  g.notices.length = 0; f.clearEvents();
  return { g, f, R };
}

/** Steps the game until `until()` is true or `secs` have gone by; collects the notices. */
function play(g, secs, until = () => false) {
  const notes = [];
  for (let i = 0; i < Math.round(secs / DT) && !until(); i++) { g.step(DT); notes.push(...g.notices); g.notices.length = 0; g.field.clearEvents(); }
  return notes;
}

const at = (bx, by) => [(bx + 0.5) * BLOCK, (by + 0.5) * BLOCK];

test('a propped 8-wide gap never fails, and its strain drains at 40/s', () => {
  const { g, f, R } = setup();
  const k = R * BW + 52;
  play(g, 30, () => f.strain[k] >= STRAIN.GROAN + 20);
  assert.ok(f.strain[k] >= STRAIN.GROAN, `the bare gap groans (${f.strain[k]})`);
  assert.equal(g.toggleProp(...at(54, R + 2)), 'placed');
  assert.deepEqual(g.props, [{ bx: 54, top: R + 1, bot: R + 3 }], 'the prop fills the gap from its roof to its floor');
  for (let y = R + 1; y <= R + 3; y++) assert.equal(f.props[y * BW + 54], 1);
  assert.equal(f.weak(54, R + 1), false, 'rock over a prop is held');
  // the 8-wide run is split in two by the prop: 4 + 3 wide, each within what stone spans
  const left = f.classify(R * BW + 52), right = f.classify(R * BW + 56);
  assert.deepEqual([left.a, left.b, right.a, right.b], [50, 53, 55, 57]);
  assert.ok(left.over <= 1 && right.over <= 1, `held (${left.over}, ${right.over})`);
  play(g, 0.5);
  const v0 = f.strain[k];
  assert.ok(v0 >= STRAIN.CREAK, 'it had creaked: unpropped it would never ease off');
  play(g, 1);
  const rate = v0 - f.strain[k];
  assert.ok(rate > 36 && rate < 44, `drains at about 40/s (${rate.toFixed(1)})`);
  const notes = play(g, 60);
  assert.ok(!notes.some((n) => n.type === 'cavein' && Math.abs(n.x - 54 * BLOCK) < 10 * BLOCK), 'no cave-in');
  for (let x = 50; x <= 57; x++) { assert.equal(f.block(x, R), STONE); assert.equal(f.strain[R * BW + x], 0, `strain at ${x} is gone`); }
  assert.equal(g.props.length, 1, 'the prop still stands');
});

test('pulling a prop tags a controlled demolition', () => {
  const { g, f, R } = setup();
  const k = R * BW + 52;
  play(g, 30, () => f.strain[k] >= STRAIN.CRIT);
  assert.equal(g.toggleProp(...at(54, R + 3)), 'placed');
  play(g, 0.5);
  assert.ok(f.strain[k] >= STRAIN.GROAN, 'still glowing');
  const b0 = g.bonus;
  // a tap on the post pulls it (a little to the side still counts, for fingers)
  assert.equal(g.toggleProp((54 + 0.5) * BLOCK + 7, (R + 1.2) * BLOCK), 'pulled');
  assert.equal(g.props.length, 0);
  for (let y = R + 1; y <= R + 3; y++) assert.equal(f.props[y * BW + 54], 0);
  assert.ok(f.ctl.has(k) && f.strain[k] >= STRAIN.GROAN + 50, `loaded and tagged (${f.strain[k]})`);
  assert.ok(f.strain[k] <= STRAIN.SHOCK_CAP, 'a pull alone never finishes it');
  const notes = play(g, 1.5, () => false);
  const ci = notes.find((n) => n.type === 'cavein');
  assert.ok(notes.some((n) => n.type === 'propPull'), 'a propPull notice');
  assert.ok(ci, 'it came down within the 1.5 s tag');
  assert.equal(ci.wild, false, 'controlled');
  assert.ok(ci.amount > 0 && g.bonus - b0 >= ci.amount, 'a Demolition bonus');
  assert.equal(g.propWait.length, 0, 'a pulled prop is free to place again at once');
});

test('pulling a prop under rock at rest only loads it (+60): no tag left by the time it fails', () => {
  const { g, f, R } = setup();
  assert.equal(g.toggleProp(...at(54, R + 2)), 'placed');
  play(g, 10);
  assert.equal(f.strain[R * BW + 52], 0, 'propped before it strained: it never did');
  assert.equal(g.toggleProp(...at(54, R + 2)), 'pulled');
  assert.equal(f.strain[R * BW + 52], 60);
  const notes = play(g, 30, () => false);
  const ci = notes.find((n) => n.type === 'cavein');
  assert.ok(ci && ci.wild, 'left alone, it caves in wild later');
});

test('a falling slab that lands on a prop snaps it; its slot frees up after 10 s', () => {
  const { g, f, R } = setup();
  assert.equal(g.toggleProp(...at(54, R + 2)), 'placed');
  // the block over the prop breaks loose (as part of a slab from higher up)
  const k = R * BW + 54;
  f.loose.set(k, looseFlags(7, true, false, 3)); f.active.add(k);
  const notes = play(g, 0.2);
  assert.ok(notes.some((n) => n.type === 'propSnap'), 'propSnap');
  assert.equal(g.props.length, 0);
  assert.equal(f.props[(R + 1) * BW + 54], 0);
  assert.equal(g.propWait.length, 1);
  // a small pocket off to the side, which holds by itself
  f.breakBlock(70, R + 1, STONE); f.breakBlock(70, R + 2, STONE);
  assert.equal(g.toggleProp(...at(70, R + 2)), 'wait', 'no prop while its slot waits');
  play(g, PROP_WAIT);
  assert.equal(g.propWait.length, 0);
  assert.equal(g.toggleProp(...at(70, R + 2)), 'placed', 'then it can be placed again');
});

test('a prop whose floor is dug away falls', () => {
  const { g, f, R } = setup();
  assert.equal(g.toggleProp(...at(55, R + 2)), 'placed');
  f.breakBlock(55, R + 4, STONE);
  const notes = play(g, 0.6);
  assert.ok(notes.some((n) => n.type === 'propSnap'));
  assert.equal(g.props.length, 0);
});

test('placing: floor 1 first, seen open space only, height and count limits from the Pit props upgrade', () => {
  const { g, f, R } = setup();
  g.floor = 0;
  assert.equal(g.toggleProp(...at(54, R + 2)), 'locked');
  g.floor = 1;
  assert.equal(g.toggleProp(...at(54, R - 1)), 'blocked', 'not in rock');
  f.seen[(R + 2) * BW + 51] = 0;
  assert.equal(g.toggleProp(...at(51, R + 2)), 'unseen');
  f.seen[(R + 2) * BW + 51] = 1;
  // a shaft 8 tall: too tall for a prop until the upgrade
  for (let y = R - 4; y <= R; y++) f.breakBlock(60, y, STONE);
  for (let y = R + 1; y <= R + 3; y++) f.breakBlock(60, y, STONE);
  assert.equal(g.toggleProp(...at(60, R + 1)), 'tall');
  assert.equal(g.eco.propHeight, 6);
  assert.equal(g.toggleProp(...at(52, R + 2)), 'placed');
  assert.equal(g.toggleProp(...at(56, R + 2)), 'full', 'one prop at level 0');
  g.eco.level.props = 4; g.eco.recompute();
  assert.equal(g.eco.props, 5); assert.equal(g.eco.propHeight, 8);
  assert.equal(g.toggleProp(...at(60, R + 1)), 'placed', 'an 8-tall prop at level 4');
  assert.equal(g.props.at(-1).bot - g.props.at(-1).top + 1, 8);
  assert.equal(g.toggleProp(...at(56, R + 2)), 'placed');
});

test('the shoring upgrades: buyable once floor 1 is open; bolts slow strain by 6% a level', () => {
  const g = newGame(5);
  g.eco.coins = 1e7;
  for (const id of ['props', 'bolts', 'demolition']) {
    const u = UPGRADES.find((x) => x.id === id);
    assert.equal(u.group, 'shoring');
    assert.equal(g.eco.canBuy(u), false, `${id} waits for floor 1`);
    assert.match(g.eco.lockReason(u), /floor 1/);
  }
  g.openFloor(0, true); g.floor = 1; g.checkFloor();
  assert.equal(g.eco.floor, g.floor);
  assert.ok(g.eco.buy('bolts') && g.eco.buy('bolts') && g.eco.buy('props') && g.eco.buy('demolition'));
  const [top] = g.bandRows(g.floor), base = new Game(5);
  base.openFloor(0, true); base.floor = g.floor;
  base.stab = g.stab;
  assert.ok(Math.abs(g.strainMul(50, top + 3) / base.strainMul(50, top + 3) - 0.88) < 1e-9, 'two levels of bolts: 12% slower');
});

test('props survive a save; an old save has none; junk is ignored', () => {
  const { g, f, R } = setup();
  g.eco.level.props = 2; g.eco.recompute();
  assert.equal(g.toggleProp(...at(52, R + 2)), 'placed');
  assert.equal(g.toggleProp(...at(56, R + 2)), 'placed');
  const snap = JSON.parse(JSON.stringify(g.snapshot(), (k, x) => (ArrayBuffer.isView(x) ? Array.from(x) : x)));
  assert.deepEqual(snap.props, [[52, R + 1, R + 3], [56, R + 1, R + 3]]);
  for (const c of snap.chunks) { c.mat = Uint8Array.from(c.mat); c.hp = Uint16Array.from(c.hp); c.wear = Uint8Array.from(c.wear); }
  const h = new Game(5);
  h.restore(snap); h.generateAll();
  assert.deepEqual(h.props, g.props);
  assert.deepEqual(Array.from(h.field.props), Array.from(f.props));
  assert.equal(h.field.weak(52, R + 1), false);
  const old = { ...snap }; delete old.props;
  const o = new Game(5);
  assert.doesNotThrow(() => o.restore(old));
  assert.equal(o.props.length, 0);
  assert.equal(o.field.props.reduce((a, b) => a + b, 0), 0);
  const j = new Game(5);
  j.restore({ ...snap, props: [null, 3, [1.5, 2, 3], [0, 5, 6], [50, 9, 8], [52, R + 1, R + 30], [52, R + 1, R + 3], [52, R + 2, R + 3]] });
  assert.deepEqual(j.props, [{ bx: 52, top: R + 1, bot: R + 3 }], 'only the sound one, once');
});

test('after loading, a prop whose rock is in a chunk not built yet stands; a waiting slot comes back with its wait', () => {
  const { g, f, R } = setup();
  g.eco.level.props = 2; g.eco.recompute();
  assert.equal(g.toggleProp(...at(54, R + 2)), 'placed');
  f.loose.set(R * BW + 52, looseFlags(7, true, false, 3)); f.active.add(R * BW + 52);
  g.props.push({ bx: 52, top: R + 1, bot: R + 3 }); g.markProp(g.props[1], true);
  play(g, 0.2);
  assert.equal(g.props.length, 1, 'one snapped');
  assert.equal(g.propWait.length, 1);
  const snap = g.snapshot();
  assert.ok(snap.propWait.length === 1 && snap.propWait[0] > 9 && snap.propWait[0] <= PROP_WAIT, 'the wait is saved');
  // the chunk of the prop's head is left out of the save, so it is only built later
  const ci = ((R >> 4) * 8) + (54 >> 4);
  const h = new Game(5);
  h.restore({ ...snap, chunks: snap.chunks.filter((c) => c.ci !== ci) });
  assert.equal(h.field.ready[ci], 0);
  for (let i = 0; i < 60; i++) h.step(DT);
  assert.deepEqual(h.props, [{ bx: 54, top: R + 1, bot: R + 3 }], 'not snapped while its rock is not there yet');
  assert.ok(h.propWait.length === 1 && h.propWait[0] > 8 && h.propWait[0] < 9.5, `the slot still waits (${h.propWait})`);
});
