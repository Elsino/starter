// World size and tuning constants shared by every module.
export const W = 2000;            // field width in pixels
export const H = 5000;            // field depth in pixels  → 10,000,000 pixels
export const CS = 256;            // chunk size (pixels per side)
export const SHIFT = 8;           // log2(CS)
export const MASK = CS - 1;
export const CX = Math.ceil(W / CS); // 8 chunk columns
export const CY = Math.ceil(H / CS); // 20 chunk rows

// The rock is made of square blocks. A ball cracks a block bit by bit and it breaks out whole.
export const BLOCK = 16;          // block size in pixels (16×16, like a classic block texture)
export const BSHIFT = 4;          // log2(BLOCK)
export const BPC = CS / BLOCK;    // blocks per chunk side (16)
export const BW = Math.ceil(W / BLOCK); // 125 block columns
export const BH = Math.ceil(H / BLOCK); // 313 block rows

export const DT = 1 / 60;         // fixed simulation step (seconds)
export const GRAVITY = 900;       // px/s²
export const MAX_SPEED = 1400;    // px/s terminal speed
export const MIN_KICK = 150;     // after a bounce, a ball is never slower than this
export const PLOW_DRAG = 0.93;   // speed kept per sub-step while plowing through blocks that break
export const MAX_BALLS = 3000;
export const MAX_AGE = 40;        // seconds before a ball crumbles anyway
export const SPAWN_Y = 14;        // balls appear just below the top of the sky
export const DROP_COST = 2;       // coins per ball
export const FREE_DROP_EVERY = 2.5; // seconds: a broke player can always drop one ball
export const HOLD_RATE = 5;       // drops per second while the button is held
