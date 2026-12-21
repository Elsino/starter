# Pixel Quarry (three.js prototype)

An incremental digging game: drop bouncing balls, bombs, drills and laser beams and dig through
a wall of **about 39,000 blocks** (125 × 313 blocks of 16 × 16 pixels) all the way to
**the center of the Earth, 6,371 km below sea level**. Broken blocks earn coins; coins buy weapons
and upgrades. Digging reveals a hidden picture behind the rock.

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

- **Blocks**: the rock is a grid of 16×16-pixel blocks. A hit cracks a block a step further
  (cracks spread from near its middle) until it bursts into chunky pieces
- **Hits by depth**: the top rows break in one hit; health grows with depth and with the material
  (soil, clay, mantle rock, molten iron, core iron, ores), and deeper blocks pay more
- **Floors**: sealed layers of black glass (with a glowing ward line) split the ground into floors, and the
  boss gates count as floors too. A seal can't be damaged at first: each floor holds **3 glowing stability nodes**.
  Break 2 of them **and** dig out 35% of its rock (40% further down, 45% at the bottom; natural caves and
  pockets do not count) and the seal **cracks open**: like a gate it becomes one shared health pool
  (a quarter of the health of all the rock its band began with) that every weapon can drain, the laser twice as fast. Break it and the
  next floor opens. Once a floor's quota is reached it stays reached, even if rubble fills the floor again.
  Clearing 65% and 90% of a floor pays extra bonuses. A gate only starts taking damage once the floor above it
  is open. The floor bar (at the top, at the bottom on phones) shows how much is dug and how many nodes are broken,
  then the seal's health ("Break the seal NN%")
- **Speed counts**: hits do more damage the faster a ball moves (about ×1 at 300 px/s, up to ×2.5 near top
  speed), so a ball that falls a long way hits much harder; bombs blast harder the faster they land, and a
  falling drill slams its first strike in
- **Fog of war**: rock you haven't dug near is dark, and the ore, chests, crystals, fossils, TNT, caves and
  pockets inside it look like plain rock until you dig within two blocks. Breaking into a cave shows all of it.
  Magnets sense hidden finds around them. Every new game is a new random world (`?seed=123` picks one)
- **Cave-ins** are a big part of digging: rock that hangs over more than it can hold fills a strain meter: it
  creaks at 90, groans at 170 and fails at 255, never sooner than 2.75 s after it first creaked. It fills at
  5/s plus 20/s for each 100% of overload (at most 60/s); rock that holds again (you filled the gap, or a prop
  went in) eases off at 25/s and never falls. A ceiling under full rock (5 rows or more above it) held at both
  ends spans soil 4 blocks, clay 6, upper mantle 8, lower mantle 10, iron 8; with one end hanging free, or a
  tongue hanging from the rock above with both ends free, soil and clay 4, upper mantle 6, lower mantle 8, iron 6;
  a bare bridge only 2; 2 less next to water or lava; with less rock on top it reaches a little further. A fin, a
  1-2 wide wall with open shafts on both sides, stands about 0.85x the span of its rock tall per block of width
  (soil and a 1-wide fin: 2 rows; lower mantle: 4), and above that it shatters into rubble that spills into both
  shafts (at the top; a fin that hangs from the rock above it breaks off at the bottom instead). The band you are
  digging strains, and so does the rock in the 6 rows over it (its roof, the seal included, at half speed), a little faster
  deeper down; a cave you break into is measured from then on. Hit a groaning structure, or the rock up to 10 rows
  over it, and it comes down under control: only as wide as it must, one row thick, loose rubble (60% of its
  rubble's health), a Demolition bonus of 30% of the rock's value and the fallen blocks added to your combo. Left
  alone it caves in wild: wider, 2-3 rows thick, packed rubble (twice its rubble's health, never more than the rock
  it came from), no pay; the rock it rested on takes on the load. Rubble keeps the toughness of the rock it came
  from: soil and clay rubble break in a hit, mantle rubble takes 2, lower-mantle rubble 7 and iron slag 15 (before
  packing or loosening; it pays less per hit than the rock did). Ore, chests and other finds never fall (they hold rock up). Rubble heaps slide into
  slopes of about 45 to 60 degrees, steeper than sand.
  You see it coming: rock you have seen that creaks gets a thin amber line along the face that gives (the
  underside of a ceiling, the open sides of a fin) and a faint warm tint; once it groans the line turns red and
  the tint breathes slowly (0.8 Hz, 1.2 Hz when it is about to fall) while grit trickles off it, and the minimap
  marks those about to fall with a steady red dot. Zoomed far out (a block under 8 screen pixels) the line gives
  way to a stronger tint. Creaks and groans are heard from where they are (panned left or right, at half volume
  for rock you cannot see or that is off screen); a demolition cracks, clatters and pays with a gold popup, a
  wild cave-in rumbles with a red one
- **The band's climax**: every band has a stability (shown next to the floor bar once 2 of its nodes are
  broken): 1 while it is solid, lower as it is dug hollow past 30% and for each node broken. The lower it is, the
  faster its rock strains (up to twice as fast). Breaking a node shudders its band (+40 strain to every ceiling and
  fin in it). From the 2nd node until the seal (or the gate) breaks, **tremors** come every 18-48 s (more often
  the less stable the band is), but only while you are playing (never while you are idle or away): a pulsing
  TREMOR chip and a swelling rumble give 2 s of warning, then the band lurches (+35 strain everywhere in it), and
  rock that was already glowing red can give way. Bombs and TNT shake the rock around them (out to 2.5x their
  blast), the earthquake its whole patch (+120, the aftershock +60); these shocks stop just short of failing, so a
  weapon ripens rock but a hit or a tremor has to bring it down. A slab that falls 2 or more rows onto an armed seal
  or an open gate hits its health pool (at most 15% of it per cave-in) with a deep clang, while rubble lying on the
  seal shields it from your balls. A slab that falls into water or lava throws it about. A cannon that rubble
  covers is **buried**: it holds fire (drawn dim with a pick on it) and starts again by itself once it is dug out;
  a buried robot digs itself out
- **Shoring** (from floor 1): **pit props** are timber posts you stand up in open space (the timber button or P,
  then tap): a prop wedges in from the rock above down to the rock below (at most 6 blocks tall) and holds up the
  rock over it, so it splits a ceiling in two, and propped rock eases off (40/s) even after it creaked. Tap a prop
  to **pull** it: the rock it held takes the load at once (+60 strain) and is tagged controlled, so if it comes down
  then it pays as a demolition. A slab that lands on a prop snaps it, and a prop whose rock above or below is dug
  away falls; either way its slot comes back after 10 s. You start with one prop. Upgrades (the Shoring group):
  **Pit props** (+1 prop and +0.5 blocks of height a level, up to 6), **Rock bolts** (rock strains 6% slower a
  level, up to 8) and **Demolition** (+10% demolition pay a level, up to 80%)
- **Liquids**: water and lava fall, slide and flow sideways; water with more water on top is pushed out, so
  pools level out and pour into any tunnel you open. Water on the surface only runs toward the nearest drop it
  can reach (up to 16 blocks along its row), or away from a taller column that pushes it along a flat tunnel,
  and otherwise lies still, so it never jitters back and forth. Balls and every other shot lose most of their speed when
  they hit a liquid and drift slowly through it (lava also melts them). Lava touching water sets into rock with
  a burst of steam; blasts shove liquid outward and boil the water close to them; falling slabs and sand push
  water out of their way
- **Art style** (Settings, Graphics): Cavern (default) is dark pixel art: chunky art pixels, marbled rock in three
  tones per layer, no tile seams inside rock, a bright ragged rim where rock meets open space, a deep fog of war,
  a dark cave backdrop and light that comes from your balls and blasts. Classic is the earlier bright look
- Wavy layers, harder pockets, caves, copper/silver/gold/diamond ore, TNT blocks
- **Treasure chests** (coins) and **power crystals** (a frenzy of double damage); **combos** for
  breaking many blocks quickly, with a bonus at each milestone
- **Weapons** (pick with the weapon bar or keys 1–7; the bar shows what you own plus the next one), each with
  its own upgrades and a **choice of two paths** (buying one closes the other):
  - Balls: capacity, damage, energy, multi-drop, size, bounce, critical hits, auto-dropper; heavy or super bouncy
  - Drills (2nd, 400 coins): fall straight down and grind, keep falling after they break through, and slam in
    after a fall; bit power, fuel, motor speed; twin drills or deep-core bit
  - Splitters: burst into a fan of balls on rock they can't break; burst size; shrapnel or chain split
  - Bombs (4th, 4,000 coins, 25 coins each): explode on contact; blast radius, blast power, cluster bomblets;
    big bang or carpet bombing
  - **Cannons**: launchers you place anywhere (the cannon button or C, then tap; tap one again to remove it).
    Each fires the weapon that was selected when you placed it straight down, by itself, and pays for its
    shots; a faint line shows where it aims. Upgrades: more cannons (up to 8), reload, muzzle speed
  - Laser: a beam from the sky that burns down one column and recharges; power, beam time, recharge, width; overcharge or long burn
  - Magnets: steer toward the nearest ore, and ore they break pays extra; range, ore bonus; strong field or golden touch
  - Earthquake: charges up, then cracks every block on screen; power, recharge; aftershock or seismic charge
  - Auto-miners: little robots that fall into the shaft and drill on their own; count, drill power, motor speed
  - Extras: ore luck, prospector, treasure hunter, crystal frenzy
- **Things to find**: sand and gravel that slide when you dig under them; flooded caves that pour out and
  lava pockets that glow (balls swim slowly through water and burn out in lava); bats and ember wisps that flee
  from balls and pay a bonus when hit; pale **fossil blocks** with relics for the museum
- **Boss gates**: an armoured slab with glowing runes right across the field at each deeper layer (Mantle Gate,
  Deep Gate, Core Gate). Every hit wears down one shared health bar; at zero the whole gate shatters
- **Goals**: three small targets at a time (break blocks, find ore, reach a combo or a depth, pop critters…), each
  paying a bonus; **27 achievements**, each adding 1% to all coins for good
- **Journal** (J): goals and achievements, the **relic museum** (16 relics across the 5 layers), stats for this dig
  and all time, and **rebirth**: reach the center to earn core shards, start a new, tougher world with a new map,
  and buy permanent perks (damage, start coins, crits, coins, recharge)
- **Daily challenge**: the same world for everyone on the same day, one twist (glass balls, bomb day, gold rush,
  heavy rock, head start) and ten minutes; your best score per day is kept
- **While you were away**: coming back pays half of your recent income for up to 8 hours
- **Layer cards** with a real fact the first time you break into each layer of the Earth
- **Sky**: an 8-minute day with sunset, night stars and a moon, and rain now and then (can be turned off)
- **Music** with its own theme for each layer (calm crust, dark lower mantle, pulsing outer core, shimmering inner core)
- **Slow motion** and a flash as the last block before the center breaks; **phone vibration** for blasts,
  treasure, gates, quakes and achievements (Settings → Gameplay)
- The field is still stored as 10M bytes in 160 chunks (256×256), generated from a seed on demand
- **Realistic blocks**: every material has a baked photo-like texture (grass blades, pebbly soil, layered
  clay with drying cracks, granite with hairline fractures, dark mantle rock with green crystals, ore nuggets,
  wooden chests, molten iron that flows across blocks). Each block shows its own patch, lit with bump
  mapping, chamfered edges, seams and shiny ore highlights; the fine detail fades out smoothly when zoomed out
- **Fractures**: hits flash the block, grow glowing fresh cracks with lit edges, chip off grit, and badly
  cracked blocks keep crumbling until they break
- **Fake-3D look**: bevelled edges lit from the upper left, a visible side wall under every ledge and a soft cast shadow
- Balls are shaded spheres with a shadow, a glow that grows with depth and a little motion stretch
- Sky with sun, drifting clouds, hills, a far-off town and trees; dark rock frames the field edges
- Digging opens onto a glowing cavern that is different in every real layer: a flooded cave with
  light shafts, a cavern of glowing vines, a green cave with agate and diamond sparkles, a
  violet cave with agate, a sea of liquid iron and the blazing inner core, with shimmering water light
  and drifting glowing motes
- **Deep, living caves**: behind every hole, misty rock ledges with stalactites, stalagmites and pillars sit at
  different depths and slide past at their own speed as you scroll (parallax), with slow light rays drifting through
- **The caves react to you**: every ball carries a light that lights up the cave and catches the rock edges as it
  passes, glowing motes scatter out of its way, balls ripple the flooded cave, explosions, chests and crystals send a
  shockwave and flash through the backdrop, and the mouse carries a soft lantern
- Fast on phones: rock detail is baked once into a texture, the resolution adapts to the frame rate,
  and the scene barely redraws behind the start screen
- **Drop all** button releases every ball you have room for; every tap drops a ball, even overlapping taps
- Floating coin numbers for ore, "BOOM!" for TNT, icons in the shop, an Earth cross-section on the start card
- Ball physics written by hand: gravity, sub-steps (never skips a pixel), bounce off the surface normal
- Balls **plow** through blocks they break and bounce off ones they don't, so Damage upgrades turn bouncing into drilling
- Effects: crack stages, block bursts, impact flashes and dust, critical-hit stars, drill sparks,
  glowing laser beams, chest and crystal bursts, a violet frenzy glow
- **TNT blocks** (red, striped) blow round craters and can chain
- 54 upgrades, free ball when broke; the balance bot (with weapons, clearing floor by floor) reaches the core
  in 43-55 minutes, about 13% later than before cave-ins mattered
- Midnight-glass HUD: just two pills at the top (a coin and your coins, a ball and balls in play; an
  hourglass shows when every ball is out, a small timer when you are out of coins), an icon toolbar and a
  weapon dock; a **slim see-through depth ruler** with layer labels and a gold tag for your deepest point;
  depth, rocks mined and the way to the center sit in a card in the side panel; minimap, win screen
- Rendering: blocks are bevelled tiles (a wide rounded lip facing open space, a chamfer against other rock)
  with a coloured rim light on edges that face a cave (cool blue up high, green in the mantle, ember red deep
  down); the 8 balls nearest the middle of the screen light up the rock around them (bombs orange, drills
  cyan); a depth pre-pass marks solid rock so the animated cave backdrop is only shaded where it can be seen,
  and the night and rain layers switch off in plain daylight
- **Zoomed far out**: balls are never drawn smaller than 9 screen pixels across, every other kind gets its
  own coloured ring and halo (bombs blink red, drills cyan, splitters green, magnets pink), ore and finds glow,
  and colours get a little richer so the layers still read
- Smooth frames: the material textures hold one texel per block (256 bytes a chunk instead of 64 KB, so every
  changed chunk is uploaded at once), saves are 64× smaller, the game runs at most 4 steps a frame after a
  stall instead of freezing to catch up, and the auto resolution only steps down after two slow readings
  and waits 30 s before trying a level that was too slow
- **Hide the interface** with the eye button or H: only a small eye (with your coins) stays; tap it to bring
  everything back. The choice is remembered
- **Zoom** with the wheel where you point (up to ×10) and a **magnifier** lens (Z) that follows the cursor
- **Saving** in the browser (IndexedDB, compressed, 1 KB per changed chunk; autosave every 20 s; older saves
  still load), New game button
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
| Click / hold | Use the selected weapon at the cursor |
| 1–7 | Balls, drill, splitter, bomb, laser, magnet, earthquake |
| C | Place cannons (then tap; tap a cannon to remove it) |
| P | Shoring, from floor 1: tap open space under rock to stand a pit prop up; tap a prop to pull it |
| J | Journal (goals, museum, stats, rebirth) |
| H | Hide or show the interface |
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

### Changes from the outside review (December 2026)
An outside review of the game led to this round. The game before it is kept at git commit `2d7e67b`
and as the separate "Pixel Quarry (Classic)" artifact, so you can compare or go back.
- Floors: stability nodes and lower quotas (above); a run to the core now takes about 40 to 60 minutes
- Weapon roles: the laser is the hard-rock and gate breaker, the bomb blasts about 2 blocks with falloff,
  splitter children share one energy budget, the quake hits a fixed area, crit is capped at 30%,
  cooldown cuts at 50%, cannons at 3
- Onboarding: "tap anywhere to dig", the shop grows as you earn (only nearby upgrades show), a "Best next"
  badge, one goal at a time, layer facts as small toasts, the daily challenge appears once you reach the mantle
- Looks: continuous rock strata across blocks, quieter common rock, glowing nodes, flying coins, hit-stop on gates
- Settings: quality presets (Low/Medium/High), a performance overlay (FPS p50/p95/p99, sim time, step-cap hits,
  draw calls, uploads, save time), reduce motion, reduce flashing, interface size 100 to 150%, tap to keep dropping
- Saves: a backup copy (the game falls back to it if the main save is damaged), export/import, one tab writes at a time
- Rebirth: choose one of 3 expeditions (Fractured Earth, Iron Planet, Crystal Depths, Volcanic World, Ancient Earth)
- Offline earnings use a smoothed 5-minute income; sound voices are capped and grouped
- A local play log (Settings, Gameplay, Export) for playtests; nothing is sent anywhere

### Cave-ins and the breakable seal (December 2026)
- Flicker: flying coins no longer resize the page (which blanked the canvas for a frame), resting water and lava
  no longer jitter back and forth, seal and gate rows no longer strobe under rattling balls, camera shake is
  smoother, lights fade instead of popping, and cave-in puffs are softer
- Seals: after the quota and 2 nodes a seal no longer opens by itself; it cracks open and has to be broken like
  a boss gate (one shared health bar, "Break the seal NN%")
- Cave-ins are now a strain countdown you can see and hear (amber, then red), with fins, woken cave roofs,
  controlled demolitions that pay, wild cave-ins that refill tunnels with tiered rubble, tremors from the 2nd node
  until the seal breaks, slabs that hit the seal, buried cannons, and shoring (pit props, rock bolts, demolition
  upgrades). The game before this round is at git commit `960f2b2`

## Code layout
```
src/
  config.js            sizes and tuning constants
  core/                game rules, no three.js or DOM, so it runs in Node too
    field.js           chunk storage, get / damage
    generator.js       seeded terrain
    balls.js           ball physics (typed arrays)
    economy.js         coins and the UPGRADES table (tune costs here)
    progress.js        relics, perks, achievements, daily rules, layer facts
    game.js            ties it together: drop(), step(), generate(), gates, critters, robots, goals
    materials.js noise.js rng.js
  render/view.js       three.js: chunk textures + fake-3D shader, balls, debris, camera
  render/background.js sky, clouds and the glowing caverns behind the rock
  ui/popups.js         floating coin numbers and flying coins
  ui/playlog.js        local play log (localStorage) for playtests
  ui/hud.js            top bar, shop, minimap
  ui/settings.js       settings window and stored settings
  ui/journal.js        lasting progress (localStorage) and the Journal window
  audio/sfx.js         Web Audio mixer (channels, limiter, meter), sounds and music
  save/save.js         IndexedDB save/load with gzip, backup slot, export/import, tab lock
  main.js              boot, input, main loop
tools/
  balance.mjs          a bot plays N minutes headless and prints the progress curve (--profile, --seed)
  balance-scenarios.mjs  every bot profile on several seeds, as a table
  weapon-bench.mjs     coins and blocks per weapon at the same level and depth
  build-single.mjs     bundles everything into dist/pixel-quarry.html
tests/                 node:test tests (economy, progression, breakable seals, liquids, rubble, strain, strain visuals,
                       tremors and impacts, pit props, determinism, save snapshot)
```

## Balancing
```bash
node tools/balance.mjs 70     # 70 simulated minutes; the bot aims at the least-dug column of the current floor,
                              # uses every weapon and cannons, and reports each floor and gate
```
```bash
npm test                              # unit tests
node tools/balance-scenarios.mjs 90 7,99,1234 # 5 bot profiles x 3 seeds, checked against the cave-in targets
node tools/balance-scenarios.mjs --dir <folder>  # the same checks on saved balance.mjs JSON lines
node tools/weapon-bench.mjs           # weapon efficiency
```
Last scenario run, seeds 7, 99 and 1234 (median minutes to the core): baseline 50, drill-heavy 32, bomb-heavy 47,
auto 54, casual 59; every bot won and opened floor 1 within 2 minutes. Per 40 minutes the baseline bot sees 80-110
cave-ins (about 40-50% of them brought down under control, 40-50% fins) and 16-25 tremors; every wild cave-in
that was not a tremor's final straw glowed for at least 2.75 s first. The worst gap between floors is 7-10 minutes
(casual and bomb runs up to 19 on seed 1234, where balls pile up in a flooded cave).
The balance bot answers groaning rock in the band it digs: it aims there within 2 s half of the time (casual 15%,
the auto player never; it stands its free pit props under groaning ceilings instead) and reports cave-ins (wild,
controlled, fins, ceilings, woken by reveal), tremors, rubble mined, demolition share, buried cannon time, seal
arm-to-break times, warning times and strain cost per tick in its JSON line.

`balance.mjs` prints coins, blocks mined, deepest point and upgrade levels each minute. Change numbers in
`src/core/economy.js` (`UPGRADES`, `recompute()`), block health and value in `src/core/materials.js` (`blockHp`, `depthValue`), then run it again.

## Licenses
Code: MIT (same as this repo). three.js: MIT. Fonts: Lilita One and Nunito (SIL OFL, Google Fonts).
All art is drawn by code; sounds are synthesized. Nothing paid.
