# Pixel Quarry (three.js prototype)

An incremental digging game: drop bouncing balls from the surface and dig through
**10,000,000 pixels** (2000 × 5000) all the way to **the center of the Earth, 6,371 km below sea level**.
Broken pixels earn coins; coins buy upgrades. Digging reveals a hidden picture behind the rock.

### Real depths
The field is a slice from sea level to the Earth's center. Each game layer is mapped onto its real
layer, so the km readout speeds up the deeper you go (real layers get much thicker):

| Layer | Real depth below sea level | Field rows |
|---|---|---|
| Crust (soil, clay) | 0 – 35 km (continental average) | 150 – 1800 |
| Upper mantle | 35 – 660 km | 1800 – 3200 |
| Lower mantle | 660 – 2,890 km | 3200 – 4600 |
| Outer core (liquid iron) | 2,890 – 5,150 km | 4600 – 4880 |
| Inner core (solid iron) | 5,150 – 6,371 km (center) | 4880 – 5000 |

Sources: mean Earth radius 6,371 km; boundary depths from USGS and standard Earth-structure references.
The mapping lives in `kmAt()` in `src/core/materials.js`.

Design and full plan: [`../docs/PIXEL_QUARRY_PLAN.md`](../docs/PIXEL_QUARRY_PLAN.md) and
[`../docs/PIXEL_QUARRY_THREEJS_PLAN.md`](../docs/PIXEL_QUARRY_THREEJS_PLAN.md).

## What's in this version
**Goal:** break through to the center of the Earth (the bottom row of the inner core).

- 10M-pixel field in 160 chunks (256×256, 1 byte per pixel), generated from a seed on demand
- Wavy layers, harder pockets, caves, copper/silver/gold veins
- **Fake-3D look**: one shader per chunk lights the rock like a raised slab: bevelled edges lit from the upper left,
  per-material bumps (pebbly soil, layered clay, cobbled mantle rock, veined deep rock, faceted shiny ore,
  flowing molten iron, a white-hot core), a visible side wall under every ledge and a soft cast shadow
- Balls are shaded spheres with a shadow, a glow that grows with depth and a little motion stretch
- Sky with sun, drifting clouds, hills, a far-off town and trees; dark rock frames the field edges
- Digging opens onto a glowing cavern that is different in every real layer: a flooded cave with a
  sunken village and light shafts, a glow-mushroom cavern, an emerald geode with diamonds, a sapphire
  and amethyst geode, a sea of liquid iron and the blazing inner core, with shimmering water light
  and drifting glowing motes
- Fast on phones: rock detail is baked once into a texture, the resolution adapts to the frame rate,
  and the scene barely redraws behind the start screen
- **Drop all** button releases every ball you have room for; every tap drops a ball, even overlapping taps
- Floating coin numbers for ore, "BOOM!" for TNT, icons in the shop, an Earth cross-section on the start card
- Ball physics written by hand: gravity, sub-steps (never skips a pixel), bounce off the surface normal
- Balls **plow** through pixels they can break and bounce off ones they can't, so Damage upgrades turn bouncing into drilling
- Visible damage: hit rock **cracks**, crater rims get **bruised** darker, plus impact flashes, dust puffs and chunky debris
- **TNT pockets** (red, striped) blow round craters and can chain
- Coins, 8 upgrades, ball capacity, free ball when broke, auto-dropper
- HUD with real depth in km, a **depth ruler**, milestone messages for each real layer, minimap, win screen
- **Zoom** with the wheel where you point (up to ×10) and a **magnifier** lens (Z) that follows the cursor
- **Saving** in the browser (IndexedDB, compressed; autosave every 20 s), New game button
- **Main menu** (Start / Resume, New game, Settings, How to play); Esc pauses the game and opens it
- **Settings** window (gear button) with four tabs:
  - **Audio**: master, music and sound-effects sliders, plus separate sliders for digging, ore,
    explosions and interface. Each has mute, −5/+5 steps, a ▶ test sound, live preview while
    dragging and a live output meter. Double-click a number to reset it. Option to mute in the background.
  - **Graphics**: quality (auto/high/medium/low), particles, screen shake, coin numbers, FPS counter
  - **Gameplay**: hold-to-drop rate, autosave; **Controls**: the key list
  - Settings are kept in the browser
- Synthesized sounds (3× louder than before, with a limiter so they never clip) and calm generative
  cave music that gets deeper as you dig; mouse + touch controls

Next: ball types and relics (W5), balancing (W8), polish.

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
| Wheel | Zoom in/out where you point (up to ×10) |
| Z or Magnifier button | Magnifier lens that follows the cursor |
| Shift + wheel, W/S, arrows | Scroll |
| Right-drag, Space + drag | Pan |
| + / − | Zoom |
| F | Fit width |
| M | Mute |
| Esc | Pause / main menu |
| F5 | Save now (also autosaves) |
| Touch | Tap to drop, two fingers to pan and pinch-zoom |

In the browser console, `pq.game` and `pq.view` give you the live game (e.g. `pq.game.eco.coins = 1e6`).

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
  render/view.js       three.js: chunk textures + fake-3D shader, balls, debris, camera
  render/background.js sky, clouds and the glowing caverns behind the rock
  ui/popups.js         floating coin numbers
  ui/hud.js            top bar, shop, minimap
  ui/settings.js       settings window and stored settings
  audio/sfx.js         Web Audio mixer (channels, limiter, meter), sounds and music
  save/save.js         IndexedDB save/load with gzip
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
