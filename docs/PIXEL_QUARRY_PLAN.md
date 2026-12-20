# PIXEL QUARRY: design and build plan

*Working title. An incremental digging game inspired by **10 Million Pixels**, with its own mechanics, theme and art.*

> **Update (Dec 2026):** the goal is now **reaching the center of the Earth** instead of hunting a
> hidden Heart Pixel. Depth is shown in real km (6,371 km from sea level to the center), with the
> game's layers mapped onto the real crust, mantle, outer core and inner core. See
> `pixel-quarry-web/README.md`. Sonar, the Heart Pixel and relics below are optional ideas for later.

---

## 0. What the original game does

**10 Million Pixels** (BATTLE LAB, Steam, Dec 2026) works like this:

- You shoot bouncing balls into a field of **10,000,000 pixels**.
- One **Golden Pixel** is hidden somewhere in the field. Finding it is the goal.
- Ordinary mined pixels pay for more launches. Special **upgrade pixels** unlock new balls and improve ball abilities.
- A full run takes about **2–4 hours**. Reviewers call it "Breakout at a much larger scale".

What makes it fun:
1. Destroying a huge number of pixels is satisfying, and the numbers keep growing.
2. The upgrade loop is short, so you are always close to the next purchase.
3. One clear goal (find the pixel) gives the run an ending.

We keep these three things. Everything else is our own design.

---

## 1. The variation: what changes

| | 10 Million Pixels | **Pixel Quarry** (ours) |
|---|---|---|
| Field | Flat block of pixels | **Vertical cut through the ground**, 2000 px wide × 5000 px deep, with layers that get harder as you go down |
| Movement | Shoot and bounce (Breakout style) | **Gravity**: you drop balls from the surface (like Plinko) and they bounce and dig their way down |
| The hunt | Find the Golden Pixel | Find the **Heart Pixel** using **sonar pings** that show how close you are, so the hunt involves skill instead of pure luck |
| Rewards | Upgrade pixels | **Crystals** (upgrade money) and **buried Relics**: multi-pixel objects that give big perks once fully dug out |
| Visual payoff | Pixels disappear | Dug-out areas **reveal a hidden picture** behind the field (a buried city, fossils, caves) |
| Strategy | Aim | **Dig shafts.** Balls fall through tunnels you already dug, so you plan routes. Later, an elevator moves the drop point deeper |
| Special pixels | – | **TNT pockets** and **gas pockets** that set off chain reactions |

Pitch: *"Drop. Bounce. Dig ten million pixels deep and find the Heart of the earth."*

---

## 2. Core loop

```
 ┌───────────► DROP balls (click at the surface / at the elevator)
 │                     │
 │           balls bounce under gravity, break pixels
 │                     │
 │      ┌──────────────┼───────────────┬────────────────┐
 │   coins          crystals         relics         TNT chains
 │  (normal px)    (shards)        (perks)         (bonus loot)
 │      │              │               │
 │  coin upgrades   ball unlocks    big perks
 │  (damage, count, and sonar pings (auto-dropper,
 │   energy, size)                   elevator…)
 └──────┴──────────────┴───────────────┘
                        │
           sonar → narrow the search → break the HEART PIXEL → ending
```

**Session pacing (target: 2–3 h):**

| Phase | Time | Depth | What's new |
|---|---|---|---|
| 1 Topsoil | 0–15 min | 0–600 px | Basic balls, first upgrades, first crystal |
| 2 Clay & Stone | 15–45 min | 600–1800 | Drill and Splitter balls, first relic, auto-dropper |
| 3 Deep Rock | 45–90 min | 1800–3200 | Bombs, TNT chains, elevator, sonar unlocked |
| 4 Magma | 90–140 min | 3200–4600 | Heavy ball, Magnet ball, costs rise steeply |
| 5 The Heart | 140–180 min | 4600–5000 | Final sonar hunt, then the ending screen |

The Heart Pixel is placed at random in the **bottom 35%** of the field (seeded), so you always have to reach the deep layers.

---

## 3. The world: field and materials

**Size:** 2000 × 5000 = **10,000,000 pixels**. The screen shows 2000 px of width at about 1:1 zoom on 1080p. You can zoom out to see more, and you scroll vertically.

**Materials** (1 byte per pixel = material id; 0 = air):

| id | Material | HP | Coins | Where |
|---|---|---|---|---|
| 0 | Air | – | – | caves, dug area |
| 1 | Topsoil | 1 | 1 | 0–600 |
| 2 | Clay | 2 | 2 | 500–1800 |
| 3 | Stone | 4 | 5 | 1600–3200 |
| 4 | Deep rock | 8 | 12 | 3000–4600 |
| 5 | Magma rock | 16 | 30 | 4400–5000 |
| 10/11/12 | Copper / Silver / Gold ore | ×2 hp | ×5 / ×15 / ×50 | veins, more frequent deeper |
| 20 | Crystal | 3 | **+1 shard** | rare clusters |
| 21 | TNT pocket | 1 | 0, explodes r=24 | scattered from 1200 down |
| 22 | Gas pocket | 1 | 0, ignites neighbouring gas | in caves |
| 30–37 | Relic pixels | 6 | 0, part of a relic | 8 hand-placed shapes |
| 254 | Bedrock | ∞ | – | walls and floor |
| 255 | **Heart Pixel** | 50 | WIN | bottom 35% |

**Generation** (all from one seed, so a save only stores the seed plus changes):
1. **Layer boundaries:** for each layer, a 1-D noise offset makes the boundaries wavy instead of flat.
2. **Caves:** 2-D `FastNoiseLite` (cellular/simplex); cells above a threshold become air. Caves get bigger deeper down.
3. **Ore veins:** a second noise with a narrow threshold band (`abs(n) < 0.03`) gives thin, snake-like veins.
4. **Crystals:** Poisson-disc points, each becoming a cluster of 20–60 px.
5. **TNT / gas:** a small chance per cell near caves.
6. **Relics:** 8 small 1-bit images (e.g. 40×40 fossil, crown, gear, skull, robot) stamped at fixed depth bands.
7. **Heart Pixel:** one random position in the bottom 35%, surrounded by a 7×7 "shell" of magma rock.

---

## 4. Tech choices

- **Engine:** Godot **4.5**, the same as this repo, using GDScript. It's free (MIT) and you already know the project layout.
- **Where:** a **new, separate Godot project** in `pixel-quarry/` inside this repo. The city builder stays untouched. Reuse from it:
  - `fonts/lilita_one_regular.ttf` (SIL OFL, free for commercial use)
  - the `audio.gd` pooled-player pattern and the `event_bus.gd` signal-hub pattern
  - Kenney sounds and sprites (CC0)
- **No Godot physics.** 10M pixels can't be physics bodies. We write our own **pixel-grid collision** for balls (Section 6). It's simpler and much faster.
- **Performance plan:** GDScript first, with arrays only (no node per ball). If profiling shows ball simulation or generation is over budget, move just `field.gd` and `ball_sim.gd` to **C#** or a **GDExtension**. The rest stays in GDScript.

### Performance budget (60 FPS = 16.6 ms)
| System | Budget | How |
|---|---|---|
| Ball sim | ≤ 6 ms | up to ~300 balls in GDScript, struct-of-arrays, substeps |
| Field changes | ≤ 2 ms | byte writes into chunk arrays |
| Texture upload | ≤ 2 ms | only *dirty* 256×256 chunks, max ~12 uploads per frame |
| FX / UI | ≤ 3 ms | pooled particles, number popups grouped per frame |

---

## 5. Data and rendering

### 5.1 Chunked storage
```
CHUNK = 256
chunks_x = ceil(2000/256) = 8,  chunks_y = ceil(5000/256) = 20  → 160 chunks
each chunk: PackedByteArray(65536) for material, PackedByteArray(65536) for HP
total ≈ 21 MB in RAM
```

```gdscript
# field.gd (core API, sketch)
const CS := 256
var mat: Array[PackedByteArray] = []   # per chunk
var hp:  Array[PackedByteArray] = []
var dirty: PackedByteArray              # 1 per chunk

func get_m(x: int, y: int) -> int:
    if x < 0 or y < 0 or x >= W or y >= H: return BEDROCK
    var ci := (y >> 8) * CX + (x >> 8)
    return mat[ci][((y & 255) << 8) | (x & 255)]

## Returns coin value if the cell broke, -1 if it survived, -2 if solid/unbreakable.
func damage(x: int, y: int, dmg: int) -> int:
    var ci := (y >> 8) * CX + (x >> 8)
    var li := ((y & 255) << 8) | (x & 255)
    var m := mat[ci][li]
    if m == AIR or m == BEDROCK: return -2
    var h := hp[ci][li] - dmg
    if h > 0:
        hp[ci][li] = h
        return -1
    mat[ci][li] = AIR
    dirty[ci] = 1
    EventBus.cell_broken.emit(m, x, y)   # batched later: see §8
    return Materials.VALUE[m]
```

**Lazy generation:** only chunks near the camera or the digging frontier are generated, on `WorkerThreadPool`. Nobody waits 10 seconds at startup.

### 5.2 Rendering with one shader
- One `Sprite2D` per chunk with an `ImageTexture` in **`FORMAT_R8`**. Each texel stores a material id.
- The **shader** turns id → color using a 256×1 palette texture. It adds per-pixel brightness noise (a hash of world coords) so stone looks like stone. Ores get a sparkle that changes over time.
- **Air is transparent**, so the **hidden picture** behind the field shows through as you dig. That's a big visual reward for a few lines of shader code.
- Each frame: for every dirty chunk → `img.set_data(256,256,false,Image.FORMAT_R8, mat[ci])` → `tex.update(img)`.

```glsl
// field.gdshader (sketch)
shader_type canvas_item;
uniform sampler2D palette : filter_nearest;
uniform float time_s;
void fragment() {
    float id = texture(TEXTURE, UV).r * 255.0;
    if (id < 0.5) discard;                          // air → show the picture behind
    vec4 c = texture(palette, vec2((id + 0.5) / 256.0, 0.5));
    float n = fract(sin(dot(floor(FRAGCOORD.xy), vec2(12.9898,78.233))) * 43758.5453);
    c.rgb *= 0.9 + 0.2 * n;                         // grain
    COLOR = c;
}
```

### 5.3 Background "reveal" layer
A tall image (2000×5000, or tiled) placed behind the field: sky and a buried city near the top, fossils and old ruins in the middle, glowing crystal caverns and magma at the bottom. You can make it from Kenney CC0 pixel packs plus procedural gradients, or draw it yourself.

---

## 6. Ball simulation (the heart of the game)

All balls live in a **struct-of-arrays** (`PackedVector2Array pos, vel; PackedFloat32Array energy, radius; PackedByteArray type…`). They're drawn with **one `MultiMeshInstance2D`**, not one node per ball.

**Per frame, per ball:**
```
v.y += GRAVITY * dt                       # 900 px/s² (Heavy ball: ×2.5)
steps = ceil(|v|*dt / 1.0)                # move at most 1 px per substep
for each substep:
    p_new = p + v*dt/steps
    solid = cells overlapping circle(p_new, r)   # check ~2πr perimeter cells only
    if solid is empty: p = p_new; continue
    # 1) dig
    for c in solid: coins += field.damage(c, ball.damage); ball.energy -= hardness(c)
    # 2) bounce: normal = sum of (p - cell_center) for every solid cell, normalized
    n = normalize(Σ (p - c))
    v = v - (1 + restitution) * dot(v, n) * n
    if |v| < MIN_KICK: v = v.normalized() * MIN_KICK   # "kicker": balls never just rest
    break
if energy <= 0 or age > MAX_AGE or stuck_for > 1.0s: kill ball (small puff of dust)
```

Why this works:
- Substeps of at most 1 px mean balls never pass through thin walls.
- The "sum of offsets" normal is the classic falling-sand trick: cheap and stable, and it bounces nicely off rough pixel surfaces.
- **Energy** is the main balance knob: how many pixels one ball can break.

### Ball types (unlocked with crystal shards)
| Ball | Behaviour | Role |
|---|---|---|
| **Pebble** | basic | start |
| **Drill** | doesn't bounce off materials with HP ≤ its damage; keeps going through them | digging shafts |
| **Splitter** | splits into 3 smaller balls on first hit (children can't split) | wide areas |
| **Bomb** | explodes after 3 contacts, radius 12→40 with upgrades | hard rock, TNT combos |
| **Heavy** | ×2.5 gravity, low bounce, high damage | depth |
| **Magnet** | small pull toward the nearest ore (samples 16 points every 0.2 s) | coins |
| **Dowser** | very weak pull toward the Heart Pixel, max 3 at a time | endgame hunt |

---

## 7. Economy and upgrades

**Currencies:** **Coins** (from all pixels), **Shards** (from crystals), **Relics** (8, each a one-time perk).

**Cost formula:** `cost(level) = base × growth^level`. Keep every number in `UpgradeData` `.tres` resources so you can tune them in the Inspector.

| Upgrade (coins) | Effect per level | base | growth |
|---|---|---|---|
| Ball Damage | +1 damage | 25 | 1.55 |
| Ball Energy | +25% pixels per ball | 15 | 1.45 |
| Multi-Drop | +1 ball per click | 50 | 1.8 |
| Ball Size | +0.5 px radius (max 8) | 100 | 2.0 |
| Bounce | +5% restitution | 40 | 1.6 |
| Auto-Dropper | +0.5 drops/s | 500 | 1.7 |
| Ore Luck | +10% ore value | 200 | 1.6 |

| Upgrade (shards) | Effect |
|---|---|
| Unlock ball type | 5 / 10 / 20 / 35 / 50 / 80 shards |
| Ball type level | +stats for that type |
| **Sonar Ping** | 1 shard per ping (cost rises 10% per ping) |

**Relic perks** (one per relic you fully uncover):
Elevator (drop point follows your deepest tunnel) · Offline digging (up to 2 h at 25% rate) · Chain TNT (TNT always sets off neighbouring TNT) · Double crystals · Golden Pebble (1% of balls are worth ×10) · Auto-sonar every 60 s · Bedrock Sense (shows the outline of the Heart's shell when within 300 px) · Overdrive (hold Space: ×2 game speed).

**Launch cost:** at the start, a drop costs 1 coin. A ball should *earn about 3–6× its cost*, so the player never gets stuck. As an extra safety net, there's always one free drop every 3 s.

---

## 8. The Heart Pixel hunt (sonar)

- Press **S** (costs shards) → a ring pulse spreads out from the cursor. Its **color and pitch** show distance to the Heart: *ice blue (> 1500 px) → green → yellow → orange → red (< 150 px)*.
- The ring stays on the minimap as a faded **annulus**. Several pings form overlapping rings, so the player can **triangulate**. That's real skill, and something the original doesn't have.
- When the Heart is uncovered (a neighbour pixel becomes air), it **pulses gold**. The camera does a small zoom, the music swells, and a glow shows from 200 px away.
- Breaking it (HP 50) → slow-motion, shockwave, the whole field "breathes" → **ending screen** with stats: time, pixels mined, % of field cleared, balls dropped, pings used, relics found. Buttons: **New Seed** / **Continue clearing the field** (completionists can go for 100%).

---

## 9. Game feel

- **Debris particles:** each broken pixel has a 1-in-4 chance to spawn a 1-px particle with the material color (pooled `MultiMesh`, max 4000).
- **Number popups:** group coins per 0.15 s per area into one "+1,240" popup instead of thousands.
- **Sound:** pitch-varied "tick" sounds, **max 8 per frame**. Pitch rises with combo. Deep boom for TNT. Bright chime for crystals. Use the repo's Kenney sounds plus free CC0 packs ("Kenney Impact Sounds", "Kenney Interface Sounds").
- **Screen shake** only for explosions and the Heart.
- **Depth meter** on the left edge with layer names and your record depth.
- **Big-number formatting:** 1.2K, 3.4M, 5.6B.

---

## 10. UI and controls

```
┌───────────────────────────────────────────────────────────────┐
│ 💰 1.24M   💎 37   ⛏ 2,341,778 / 10,000,000 (23.4%)   ⏱ 01:12 │  top bar
├────┬───────────────────────────────────────────────┬──────────┤
│ D  │                                               │ UPGRADES │
│ E  │            the field (scrolls)                │  tabs:   │
│ P  │                                               │ Balls    │
│ T  │                                               │ Upgrades │
│ H  │                                               │ Relics   │
│    │                                               │ ──────── │
│ ▼  │                                  [minimap]    │ [buy]    │
└────┴───────────────────────────────────────────────┴──────────┘
```
| Input | Action |
|---|---|
| Left click / hold | Drop the selected ball at cursor X (at the surface, or at the elevator once unlocked) |
| 1–7 | Choose ball type |
| Mouse wheel / W S | Scroll up and down |
| Ctrl + wheel | Zoom (0.25× – 4×) |
| S | Sonar ping at cursor |
| Tab | Show or hide the upgrade panel |
| Space (relic) | Overdrive |
| F5 / auto every 30 s | Save |

---

## 11. Saving

- Save **seed + changed chunks only**. Each chunk's material array is compressed with `PackedByteArray.compress(FileAccess.COMPRESSION_ZSTD)`; typical full save < 1 MB.
- Economy, upgrades, relics and stats go into a `Dictionary` → `var_to_bytes`.
- Write to `user://quarry_save.tmp`, then rename to `quarry_save.dat`, so a crash mid-write can't corrupt the save.
- Store `version` in the save so you can migrate it later.

---

## 12. Project structure

```
pixel-quarry/
  project.godot                 (Godot 4.5, 1920×1080, canvas_items stretch)
  autoload/
    event_bus.gd                signals: cell_broken_batch, coins_changed, ball_unlocked, relic_found, heart_found…
    economy.gd                  coins, shards, upgrade levels, cost formulas
    audio.gd                    (copied from city builder, + per-frame sound limit)
    save_system.gd
  data/
    materials.gd                const tables: HP, VALUE, COLOR, HARDNESS
    ball_types/*.tres           BallType resource (gravity, damage, energy, radius, special)
    upgrades/*.tres             UpgradeData resource (name, base, growth, max, stat)
    relics/*.png                1-bit relic shapes
  field/
    field.gd                    chunk storage, get/set/damage, explode(x,y,r)
    field_generator.gd          seeded noise, threaded lazy chunks
    field_renderer.gd           160 chunk sprites, dirty upload
    field.gdshader
  balls/
    ball_sim.gd                 SoA simulation + MultiMesh drawing
    launcher.gd                 input → spawn balls, auto-dropper, elevator
  hunt/
    heart.gd                    placement, reveal, win
    sonar.gd                    pings, rings, minimap annuli
  ui/
    hud.tscn/.gd  upgrade_panel.tscn/.gd  minimap.gd  depth_meter.gd  end_screen.tscn
  fx/
    debris.gd  popups.gd  shake.gd
  main.tscn
  tools/
    balance_sim.gd              headless bot that plays the game (see §13)
```

---

## 13. Build milestones (step by step)

Each milestone ends with something **playable**. Times assume one person working evenings.

**M1: Pixels on screen (1–2 days)**
- New project, `field.gd` with chunks, simple layered generation (no caves yet), renderer + shader, camera scroll and zoom.
- ✅ Done when: 10M pixels render at 60 FPS and you can scroll top to bottom.

**M2: One ball that digs (2–3 days)**
- `ball_sim.gd` with gravity, substeps, collision normal, damage, energy, death. Click to drop. MultiMesh drawing.
- ✅ Done when: 200 balls run at 60 FPS and dig nice tunnels. **This is the "is it fun?" test. Tune it until it feels good before going on.**

**M3: The economy loop (2 days)**
- Coins, launch cost, free drop, 7 coin upgrades in an upgrade panel, number formatting, top bar.
- ✅ Done when: you can play for 15 minutes and want to keep going.

**M4: A real underground (2–3 days)**
- Caves, ores, crystals, TNT/gas, layer noise, lazy threaded generation, the background reveal picture.
- ✅ Done when: digging has surprises.

**M5: Ball types + relics (3 days)**
- 7 ball types as resources, shard shop, 8 relics with "fully uncovered" detection (count remaining relic pixels per relic id), relic perks.

**M6: The hunt (2 days)**
- Heart placement, sonar, minimap with rings, Dowser ball, reveal glow, win sequence, ending screen.

**M7: Feel and save (2–3 days)**
- Debris, popups, sound throttle, shake, depth meter, save/load, offline earnings.

**M8: Balancing (2–4 days)**
- `tools/balance_sim.gd`: run `godot --headless` with `Engine.time_scale = 20` and a bot that drops at the best column and buys the cheapest useful upgrade. It logs a CSV: *time, depth, coins, % cleared*.
- Tune `base`/`growth` until a typical run reaches the Heart in **2–3 h**, with a purchase at least every **~30–60 s** early and every **~2–3 min** late.

**M9: Polish and release (open-ended)**
- Settings (volume, fullscreen), main menu, seed entry, screenshots, export (Windows/Linux/Web). Web export is a good way to share it for free on itch.io.

**Total: about 3–4 weeks of evenings for a complete small game.**

---

## 14. Risks and how to handle them

| Risk | Plan |
|---|---|
| GDScript too slow for many balls | Cap balls at 300; make Splitter children cheap; move `ball_sim.gd` to C# if needed (same API) |
| Texture uploads spike during big explosions | Limit uploads to 12 chunks per frame; the rest wait for the next frame (players won't notice) |
| Balls get stuck in pits | Minimum kick speed + kill after 1 s stuck + refund 50% of the ball's cost |
| Mid-game feels slow | Relic perks are timed to arrive just as it starts to slow down; use the headless balance sim |
| Hunt too luck-based | Sonar triangulation + Dowser ball + Bedrock Sense relic |
| Copying too closely | Our own name, theme, art, gravity/digging mechanic, sonar, relics, reveal layer. Don't use the original's name, UI, art or sounds |

---

## 15. Assets and licensing (no purchases)

All free and OK for commercial use:
- **Godot Engine**: MIT
- **Kenney assets** (kenney.nl): **CC0**. The repo already has sounds and sprites. Good extra packs: *Impact Sounds*, *Interface Sounds*, *Pixel Shmup / 1-Bit Pack* (for relic shapes)
- **Lilita One** font: SIL OFL 1.1 (already in the repo)
- Material colors, relic shapes and the reveal picture can be **made procedurally or drawn yourself**, so you don't need any paid art.
- Keep a `CREDITS.md` with every asset and its license.

---

## 16. Next step

Start with **M1 + M2** (pixels on screen + one digging ball). Once a ball falling through 10 million pixels feels good, the rest of the game is upgrades and content on top of that core.
