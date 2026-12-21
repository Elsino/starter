// Strain: rock that hangs over more than it can hold creaks, groans and fails, with a warning of at least 2.75 s.
// A hit while it groans brings it down under control (smaller, loose rubble, a Demolition bonus); left alone it caves
// in wild (wider, packed rubble, no pay). Fins (thin walls between two shafts) shatter at the top.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame } from './helpers.mjs';
import { Game, ROOF_ROWS } from '../src/core/game.js';
import { CEILING, FIN, LOOSE_WILD } from '../src/core/field.js';
import { AIR, BEDROCK, STONE, NODE, WATER, STONE_RUBBLE, SPAN, STRAIN, FLOORS, blockHp } from '../src/core/materials.js';
import { BW, BH, BLOCK, DT } from '../src/config.js';

const X0 = 20, X1 = 100, Y0 = 140, Y1 = 175, TICK = 0.05, ONE = () => 1;

/** A closed box of air walled in bedrock (rows y0..y1, columns X0..X1), with solid stone from row `rock` down. */
function arena(g, rock, y0 = Y0, y1 = Y1) {
  const f = g.field;
  for (let y = y0; y <= y1; y++) for (let x = X0; x <= X1; x++) {
    const wall = y === y0 || y === y1 || x === X0 || x === X1;
    f.setBlock(x, y, wall ? BEDROCK : y >= rock ? STONE : AIR, wall ? 65535 : y >= rock ? 100 : 0);
  }
  f.active.clear(); f.loose.clear(); f.watch.clear(); f.strain.fill(0); f.creakAt.fill(0); f.stamp.fill(0); f.ctl.clear();
  f.drops.length = 0; f.creaks.length = 0;
  return f;
}

/** Digs out rows y0..y1 of columns xs. */
function dig(f, xs, y0, y1 = y0) { for (let y = y0; y <= y1; y++) for (const x of xs) f.breakBlock(x, y, f.block(x, y)); }
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** Runs the 20 Hz cave-in physics for `secs` (or until the first failure with untilDrop). */
function run(f, secs, { mul = ONE, untilDrop = false, each } = {}) {
  const drops = [];
  for (let t = 1; t <= Math.round(secs / TICK); t++) {
    f.strainStep(null, mul); f.settle();
    if (each) each(t * TICK);
    // only what fails inside the arena (the rest of the world strains too, where caves were found near the surface)
    for (const d of f.drops) if (d.x > X0 * BLOCK && d.x < X1 * BLOCK && d.y > Y0 * BLOCK && d.y < Y1 * BLOCK) drops.push({ ...d, t: t * TICK });
    f.drops.length = 0;
    if (untilDrop && drops.length) break;
  }
  return drops;
}

test('the new spans: soil 2, clay 3, stone 4, deep 5, magma 4; supports never fall', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((id) => SPAN[id]), [2, 2, 3, 4, 5, 4]);
  for (const id of [10, 11, 12, 13, 21, 22, 23, 24, 25, 26, 27, 30, 254]) assert.equal(SPAN[id], 0, `${id} is a support`);
  assert.deepEqual([STRAIN.CREAK, STRAIN.GROAN, STRAIN.CRIT, STRAIN.FAIL, STRAIN.CAP_RATE, STRAIN.SHOCK_CAP, STRAIN.TAP, STRAIN.CTL_TICKS], [90, 170, 220, 255, 60, 254, 25, 30]);
});

test('a 12-wide stone gap under 3 rows (over 1.35) creaks in 6.5-8.5 s and fails in 19-24 s', () => {
  const g = newGame(5), R = 160, f = arena(g, R - 3);
  dig(f, range(50, 61), R + 1);
  const s = f.classify(R * BW + 52);
  assert.equal(s.kind, CEILING); assert.equal(s.w, 12); assert.equal(s.cap, 4 * STRAIN.HOLD);
  assert.ok(Math.abs(s.over - 1.35) < 1e-9, `over ${s.over}`);
  let creak = 0, groan = 0;
  const [d] = run(f, 30, { untilDrop: true, each: (t) => { const v = f.strain[R * BW + 52]; if (!creak && v >= STRAIN.CREAK) creak = t; if (!groan && v >= STRAIN.GROAN) groan = t; } });
  assert.ok(creak >= 6.5 && creak <= 8.5, `creaks at ${creak} s`);
  assert.ok(groan > creak, 'groans after it creaks');
  assert.ok(d && d.t >= 19 && d.t <= 24, `fails at ${d && d.t} s`);
  assert.ok(d.wild && !d.fin);
});

test('every block of a run shares the run\'s strain, and the renderer code changes only with the level', () => {
  const g = newGame(5), R = 160, f = arena(g, R - 3);
  dig(f, range(50, 61), R + 1);
  for (let x = 45; x <= 66; x++) for (let y = R - 3; y <= R + 2; y++) f.seen[y * BW + x] = 1;
  const codes = new Set();
  run(f, 16, { each: () => { const v = f.strain[R * BW + 50]; for (let x = 50; x <= 61; x++) assert.equal(f.strain[R * BW + x], v); codes.add(f.strainLv[R * BW + 52]); } });
  assert.deepEqual([...codes].sort(), [0, 1, 2], 'levels 0, 1, 2 so far (it is not critical yet)');
  assert.equal(f.strainLv[R * BW + 49], 0, 'the anchor is not part of the run');
  // an unseen run strains just the same but shows nothing
  const h = newGame(5), fh = arena(h, R - 3);
  dig(fh, range(50, 61), R + 1);
  for (let x = 50; x <= 61; x++) h.field.seen[R * BW + x] = 0;
  run(fh, 16);
  assert.ok(fh.strain[R * BW + 52] >= STRAIN.GROAN);
  assert.equal(fh.strainLv[R * BW + 52], 0);
});

test('a 2-wide gap never fails', () => {
  const g = newGame(5), R = 150, f = arena(g, R - 8);
  dig(f, [50, 51], R + 1, R + 3);
  assert.equal(run(f, 60).length, 0);
  assert.equal(f.strain[R * BW + 50], 0);
  assert.equal(f.block(50, R), STONE);
});

test('a 9-wide overhang with one free end fails; an 8-wide one holds', () => {
  for (const [w, fails] of [[9, true], [8, false]]) {
    const g = newGame(5), R = 160, f = arena(g, R);
    // a shelf of row R reaching over a pit: the pit is open from above at x 30..39, and the shelf hangs w blocks out over it
    dig(f, range(30, 39), R, R + 4);
    dig(f, range(40, 40 + w - 1), R + 1, R + 4);
    const s = f.classify(R * BW + 40);
    assert.equal(s.kind, CEILING); assert.equal(s.w, w); assert.equal(s.cap, 3 * STRAIN.HOLD, 'one free end: stone holds (4 - 1) x HOLD');
    const drops = run(f, 45);
    assert.equal(drops.length > 0, fails, `${w}-wide overhang ${fails ? 'fails' : 'holds'}`);
    if (fails) assert.ok(drops[0].t >= 30 && drops[0].t <= 38, `the overhang fails at ${drops[0].t} s (over 1.125: about 34 s)`);
  }
});

test('wet rock spans one block less', () => {
  const g = newGame(5), R = 150, f = arena(g, R - 8);
  dig(f, range(50, 53), R + 1);
  const dry = f.classify(R * BW + 51);
  f.setBlock(51, R + 1, WATER, 8);
  const wet = f.classify(R * BW + 51);
  assert.equal(dry.cap, 4 * STRAIN.HOLD); assert.equal(wet.cap, 3 * STRAIN.HOLD);
});

test('a 1-wide 9-tall stone fin shatters at the top and its rubble reaches both shafts', () => {
  for (const seed of [5, 6, 7]) {
    const g = newGame(seed), f = arena(g, 157);
    dig(f, [46, 47, 48, 50, 51, 52], 157, 165);
    const s = f.classify(160 * BW + 49);
    assert.equal(s.kind, FIN); assert.equal(s.h, 9); assert.equal(s.cap, Math.round(STRAIN.FIN * 4));
    const drops = run(f, 30);
    assert.equal(drops.length, 1, 'one failure');
    assert.ok(drops[0].fin && drops[0].wild && drops[0].n === 6, 'the top 6 rows shatter');
    assert.ok(drops[0].t >= 5 && drops[0].t <= 7, `fails at ${drops[0].t} s (over 3: about 5.7 s)`);
    let L = 0, R = 0;
    for (let y = 150; y < Y1; y++) { for (const x of [46, 47, 48]) L += f.block(x, y) === STONE_RUBBLE; for (const x of [50, 51, 52]) R += f.block(x, y) === STONE_RUBBLE; }
    assert.ok(L > 0 && R > 0, `rubble in both shafts (${L} left, ${R} right)`);
    for (let y = 163; y <= 165; y++) assert.equal(f.block(49, y), STONE, 'the base (3 rows) stands');
    for (let y = 157; y < 163; y++) assert.notEqual(f.block(49, y), STONE);
  }
});

test('a hanging fin keeps its top rows and shatters below them: nothing is left floating', () => {
  const g = newGame(5), f = arena(g, 150);
  dig(f, [46, 47, 48, 50, 51, 52], 155, 170);
  dig(f, [49], 164, 170);
  const s = f.classify(158 * BW + 49);
  assert.equal(s.kind, FIN); assert.equal(s.top, 155); assert.equal(s.bot, 163); assert.equal(s.cap, 3);
  const drops = run(f, 30).filter((d) => d.fin);
  assert.equal(drops.length, 1, 'one fin failure');
  assert.equal(drops[0].n, 6, 'the bottom 6 rows shatter');
  for (let y = 155; y <= 157; y++) assert.equal(f.block(49, y), STONE, 'the top 3 rows hold on');
  for (let y = 158; y <= 163; y++) assert.notEqual(f.block(49, y), STONE, 'no rock is left hanging below them');
});

test('a pillar with a node beside it is not a fin', () => {
  const g = newGame(5), f = arena(g, 157);
  dig(f, [46, 47, 48, 50, 51, 52], 157, 165);
  for (let y = 157; y <= 165; y++) f.setBlock(48, y, NODE, 10);
  assert.equal(f.classify(160 * BW + 49), null, 'a node beside it holds it');
  assert.equal(run(f, 20).length, 0);
});

test('hitting a groaning run brings it down under control: one row, loose rubble, a Demolition bonus', () => {
  const g = newGame(5);
  // band 1 (between floors 0 and 1), with floor 0 open so it is the band being played
  g.openFloor(0, true); g.floor = 1;
  const [top, bot] = g.bandRows(1), R = top + 8, f = arena(g, R - 5, top + 1, bot - 1);
  dig(f, range(50, 65), R + 1);
  for (let x = 45; x <= 70; x++) for (let y = R - 5; y <= R + 2; y++) f.seen[y * BW + x] = 1;
  const k = R * BW + 53, b0 = g.bonus, combo0 = g.combo;
  let notice = null, creaks = 0, hits = 0;
  for (let i = 0; i < 60 * 30 && !notice; i++) {
    if (f.strain[k] >= STRAIN.GROAN && i % 6 === 0) { f.hitBlock(53, R, 1); hits++; }
    g.step(DT);
    for (const n of g.notices) { if (n.type === 'cavein') notice = n; if (n.type === 'creak') creaks++; }
    g.notices.length = 0;
  }
  assert.ok(notice, 'it came down');
  assert.ok(hits > 0 && hits <= 6, `a few hits (${hits})`);
  assert.equal(notice.wild, false, 'controlled');
  assert.ok(notice.amount > 0 && g.bonus - b0 >= notice.amount, `paid a bonus (${notice.amount})`);
  assert.ok(g.stats.caveIns.controlled === 1 && g.stats.caveIns.wild === 0 && g.stats.caveIns.ceiling === 1);
  assert.ok(g.combo >= combo0 + notice.n, 'the fallen blocks count toward the combo');
  assert.ok(creaks >= 2, 'it creaked and groaned first');
  // over 16 x 1.0 / 8 = 2: the whole run falls, one row thick
  assert.equal(notice.n, 16);
  const loose = [...f.loose.values()];
  assert.ok(loose.length === 16 && loose.every((v) => !(v & LOOSE_WILD)), 'controlled slab blocks');
  for (let i = 0; i < 200 && f.loose.size; i++) g.step(DT);
  const c = f.chunkOf(53, R + 1);
  assert.equal(f.block(53, R + 1), STONE_RUBBLE);
  assert.equal(f.hp[c.ci][c.bi], Math.round(blockHp(STONE_RUBBLE, (R + 1) * BLOCK + 8) * STRAIN.LOOSE), 'loose rubble (60% health)');
  assert.equal(f.block(53, R - 1), STONE, 'only one row fell');
});

test('an untapped run caves in wild: wider, thicker, packed rubble, no pay', () => {
  const g = newGame(5);
  g.openFloor(0, true); g.floor = 1;
  const [top, bot] = g.bandRows(1), R = top + 8, f = arena(g, R - 5, top + 1, bot - 1);
  dig(f, range(50, 65), R + 1);
  const b0 = g.bonus;
  let notice = null;
  for (let i = 0; i < 60 * 30 && !notice; i++) { g.step(DT); notice = g.notices.find((n) => n.type === 'cavein') || null; g.notices.length = 0; }
  assert.ok(notice && notice.wild, 'wild');
  assert.equal(notice.amount, 0); assert.equal(g.bonus, b0, 'no pay');
  assert.equal(notice.n, 48, 'over 2: the whole 16-wide run, 3 rows thick');
  for (let i = 0; i < 300 && f.loose.size; i++) g.step(DT);
  const c = f.chunkOf(53, R + 1), y = (R + 1) * BLOCK + 8;
  assert.equal(f.block(53, R + 1), STONE_RUBBLE);
  assert.equal(f.hp[c.ci][c.bi], Math.round(Math.min(blockHp(STONE, y), blockHp(STONE_RUBBLE, y) * STRAIN.PACKED)), 'packed rubble (PACKED x health, at most the rock it came from)');
  assert.ok(f.hp[c.ci][c.bi] > blockHp(STONE_RUBBLE, y), 'harder than loose rubble');
  assert.equal(g.stats.caveIns.wild, 1);
});

test('rock outside the band being played (and the one above it) is not measured', () => {
  const g = newGame(5);  // floor 0: only band 0 is played; the arena is far below
  const R = 160, f = arena(g, R - 3);
  dig(f, range(50, 55), R + 1);
  for (let i = 0; i < 60 * 20; i++) g.step(DT);
  assert.equal(f.strain[R * BW + 52], 0);
  assert.equal(f.watch.size, 0, 'dropped from the watch list');
  assert.equal(f.block(52, R), STONE);
});

test('only the roof of the band being dug (the ROOF_ROWS rows over it) strains, at half speed', () => {
  const g = newGame(5);
  g.floor = 2;
  const [top1, bot1] = g.bandRows(1), [top2] = g.bandRows(2), x = 60;
  const at = (by) => (1 + 0.5 * by / BH) * (2 - (g.stab[g.rowBand[by]] ?? 1));
  assert.ok(Math.abs(g.strainMul(x, top2 + 2) - at(top2 + 2)) < 1e-9, 'the band being dug: full speed');
  assert.ok(Math.abs(g.strainMul(x, top2 - 2) - 0.5 * at(top2 - 2)) < 1e-9, 'its roof: half speed');
  assert.ok(Math.abs(g.strainMul(x, top2 - ROOF_ROWS) - 0.5 * at(top2 - ROOF_ROWS)) < 1e-9);
  assert.equal(g.rowBand[top2 - 1], 2, 'the seal row strains with the band under it');
  assert.equal(g.strainMul(x, top2 - ROOF_ROWS - 1), 0, 'higher up in the band above: not measured');
  assert.equal(g.strainMul(x, top1 + 1), 0);
  assert.ok(bot1 < top2);
  g.floor = 3; // the roof moves down with the floor
  assert.equal(g.strainMul(x, top2 - 2), 0);
});

test('rock that holds again eases off and never falls', () => {
  const g = newGame(5), R = 150, f = arena(g, R - 8);
  dig(f, range(50, 61), R + 1, R + 3);
  run(f, 9);
  const k = R * BW + 55;
  assert.ok(f.strain[k] >= STRAIN.CREAK, `creaked: ${f.strain[k]}`);
  // fill the middle of the gap back in: two 5-wide spans that hold
  f.setBlock(55, R + 1, STONE, 100); f.setBlock(56, R + 1, STONE, 100);
  f.watchAdd(k);
  const drops = run(f, 20);
  assert.equal(drops.length, 0);
  assert.equal(f.strain[R * BW + 52], 0, 'eased off');
  assert.equal(f.block(52, R), STONE);
});

test('bandOpen is unchanged by a pure slab move', () => {
  const g = newGame(5);
  g.openFloor(0, true); g.floor = 1;
  const [top, bot] = g.bandRows(1), mask = g.bandMask(1), R = top + 8;
  // pick 10 columns where the world began as solid rock over rows R-3..R+1 (bandMask counts only that rock)
  const solid = (x) => { for (let y = R - 3; y <= R + 1; y++) if (!mask[(x - 1) * (bot - top) + (y - top)]) return false; return true; };
  let x0 = 25;
  while (x0 < 88 && !range(x0, x0 + 9).every(solid)) x0++;
  assert.ok(x0 < 88, 'found solid rock');
  const f = arena(g, R - 5, top + 1, bot - 1);
  dig(f, range(x0, x0 + 9), R + 1);
  const before = g.bandOpen(1);
  let fell = false;
  for (let i = 0; i < 60 * 60 && !(fell && !f.loose.size); i++) { g.step(DT); if (f.loose.size) fell = true; }
  assert.ok(fell, 'it caved in');
  assert.equal(g.bandOpen(1), before);
});

test('nothing caves in on its own sooner than 2.75 s after it first creaked, however overloaded or shocked', () => {
  const warns = [];
  // a range of loads: 14, 20 and 30 wide gaps, with 1-5 rows over them, and shocked ones
  for (const [w, rows, shock] of [[14, 1, false], [20, 3, false], [30, 5, false], [24, 5, true], [12, 4, true]]) {
    const g = newGame(5), R = 160, f = arena(g, R - rows);
    dig(f, range(50, 50 + w - 1), R + 1, R + 2);
    if (shock) { f.strainStep(null, ONE); for (let x = 50; x < 50 + w; x++) f.strain[R * BW + x] = STRAIN.SHOCK_CAP; }
    const drops = run(f, 60, { mul: () => 3 });
    assert.ok(drops.length > 0, `${w} wide under ${rows} fails`);
    for (const d of drops) { assert.ok(d.wild); warns.push(d.warn); }
  }
  // the cascades (the rock above a fall, the ends of a run) included
  assert.ok(warns.length > 5, `${warns.length} failures`);
  for (const w of warns) assert.ok(w >= STRAIN.WARN - 1e-9, `warned ${w} s`);
});

test('strain and the watch list survive a save; an old save starts at 0', () => {
  const g = newGame(5), R = 160, f = arena(g, R - 3);
  dig(f, range(50, 61), R + 1);
  run(f, 9);
  const v = f.strain[R * BW + 52];
  assert.ok(v > STRAIN.CREAK);
  const snap = JSON.parse(JSON.stringify(g.snapshot(), (k, x) => (ArrayBuffer.isView(x) ? Array.from(x) : x)));
  for (const c of snap.chunks) { c.mat = Uint8Array.from(c.mat); c.hp = Uint16Array.from(c.hp); c.wear = Uint8Array.from(c.wear); }
  const h = new Game(5);
  h.restore(snap); h.generateAll();
  assert.ok(Math.abs(h.field.strain[R * BW + 52] - v) < 0.1);
  assert.ok(h.field.watch.has(R * BW + 52) || [...h.field.watch].some((k) => ((k / BW) | 0) === R));
  const old = { ...snap }; delete old.strain; delete old.watch; old.stats = { ...old.stats, caveIns: 7 };
  const o = new Game(5);
  assert.doesNotThrow(() => o.restore(old));
  assert.equal(o.field.strain[R * BW + 52], 0);
  assert.deepEqual(o.stats.caveIns, { wild: 7, controlled: 0, fin: 0, ceiling: 7 });
  assert.doesNotThrow(() => new Game(5).restore({ ...snap, strain: [null, [1.5, 2], [-1, 3], [5, 'x'], 3], watch: ['a', -2, 1e9] }));
});

test('cave-ins replay exactly: the same seed and commands give the same drops and the same rock', () => {
  const play = () => {
    const g = newGame(9), f = arena(g, 150);
    for (const [x, y0, y1] of [[30, 151, 151], [31, 151, 151], [32, 151, 151], [33, 151, 151], [34, 151, 151], [35, 151, 151], [60, 152, 160], [62, 152, 160], [63, 152, 160], [61, 156, 160]]) for (let y = y0; y <= y1; y++) f.breakBlock(x, y, f.block(x, y));
    const out = [];
    for (let t = 0; t < 1200; t++) {
      if (t % 37 === 0) f.hitBlock(32, 150, 1);
      f.strainStep(null, ONE); f.settle();
      for (const d of f.drops) out.push([t, d.x, d.y, d.n, d.wild, d.fin]);
      f.drops.length = 0;
    }
    let hash = 0;
    for (let y = Y0; y <= Y1; y++) for (let x = X0; x <= X1; x++) hash = (Math.imul(hash, 31) + f.block(x, y)) | 0;
    return { out, hash };
  };
  const a = play();
  assert.ok(a.out.length > 0, 'something caved in');
  assert.deepEqual(play(), a);
});
