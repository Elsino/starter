// Shared helpers for the Node tests: a fresh game with the whole field generated.
import { Game } from '../src/core/game.js';
export function newGame(seed = 20261220, opts) {
  const g = new Game(seed, opts);
  g.generateAll();
  return g;
}
/** Breaks every breakable block of rows [top, bot) in columns [x0, x1). */
export function clear(g, top, bot, x0 = 1, x1 = 124) {
  const f = g.field;
  for (let by = top; by < bot; by++) for (let bx = x0; bx < x1; bx++) {
    const id = f.block(bx, by);
    if (id && id !== 254 && id !== 15 && id !== 16 && id !== 26 && id !== 25 && id !== 27) f.breakBlock(bx, by, id);
  }
}
