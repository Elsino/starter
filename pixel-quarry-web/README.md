# Pixel Quarry (three.js prototype)

An incremental digging game: drop bouncing balls from the surface and let gravity carry them
down through **10,000,000 pixels** (2000 × 5000) of soil, clay, stone, deep rock and magma.
Broken pixels earn coins; coins buy upgrades. Digging reveals a hidden picture behind the rock.

Design and full plan: [`../docs/PIXEL_QUARRY_PLAN.md`](../docs/PIXEL_QUARRY_PLAN.md) and
[`../docs/PIXEL_QUARRY_THREEJS_PLAN.md`](../docs/PIXEL_QUARRY_THREEJS_PLAN.md).

## What's in this version
Milestones **W1–W3** of the plan:
- 10M-pixel field in 160 chunks (256×256, 1 byte per pixel), generated from a seed on demand
- Wavy layers, harder pockets, caves, copper/silver/gold veins
- One shader draws every chunk: palette colors, rock grain, lit/shadowed dug edges, ore sparkle
- Hidden background picture: sky, buried town, fossils, crystal caves, lava glow
- Ball physics written by hand: gravity, sub-steps (never skips a pixel), bounce off the surface normal
- Coins, 8 upgrades, ball capacity, free ball when broke, auto-dropper
- HUD, minimap (click to jump), synthesized sounds, debris particles, mouse + touch controls

Next: ball types and relics (W5), Heart Pixel + sonar (W6), save/load (W7), balancing (W8).

## Play it on your PC

**Easiest: one file, no install.** Build it once (needs [Node.js](https://nodejs.org), free):
```bash
npm install
npm run build:single      # → dist/pixel-quarry.html
```
Then double-click `dist/pixel-quarry.html`. Works offline (fonts fall back if offline).

**For development (edit code, refresh browser):** the source uses plain ES modules and loads three.js
from a CDN, so it needs a local web server (browsers block modules from `file://`):
```bash
python -m http.server 8000      # or: npx serve .
```
Open http://localhost:8000. Edit any file in `src/` and refresh.

## Controls
| Input | Action |
|---|---|
| Click / hold | Drop balls at the cursor |
| Wheel, W/S, arrows | Scroll |
| Ctrl + wheel, + / − | Zoom |
| Right-drag | Pan |
| F | Fit width |
| M | Mute |
| Touch | Tap to drop, two fingers to pan and pinch-zoom |

## Code layout
```
src/
  config.js            sizes and tuning constants
  core/                game rules, no three.js or DOM, so it runs in Node too
    field.js           chunk storage, get / damage
    generator.js       seeded terrain
    balls.js           ball physics (typed arrays)
    economy.js         coins and the UPGRADES table (tune costs here)
    game.js            ties it together: drop(), step(), generate()
    materials.js noise.js rng.js
  render/view.js       three.js: chunk textures + shader, balls, debris, camera
  render/background.js the hidden picture
  ui/hud.js            top bar, shop, minimap
  audio/sfx.js         Web Audio blips
  main.js              boot, input, main loop
tools/
  balance.mjs          a bot plays N minutes headless and prints the progress curve
  build-single.mjs     bundles everything into dist/pixel-quarry.html
```

## Balancing
```bash
node tools/balance.mjs 30     # 30 simulated minutes in ~20 s
```
Prints coins, pixels mined, deepest point and upgrade levels each minute. Change numbers in
`src/core/economy.js` (`UPGRADES`) and `src/config.js`, then run it again.

## Licenses
Code: MIT (same as this repo). three.js: MIT. Fonts: Lilita One and Nunito (SIL OFL, Google Fonts).
All art is drawn by code; sounds are synthesized. Nothing paid.
