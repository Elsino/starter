# PIXEL QUARRY in three.js: technical plan

The **game design does not change**. Field, materials, gravity digging, ball types, economy, relics, sonar hunt and pacing are all in [`PIXEL_QUARRY_PLAN.md`](./PIXEL_QUARRY_PLAN.md) (sections 1–3, 6–10). This document replaces the **Godot-specific** parts (sections 4, 5, 11, 12, 13) with a browser build using **three.js + TypeScript**.

---

## 1. Why three.js works well for this game

| | Godot (GDScript) | three.js (TypeScript) |
|---|---|---|
| Raw speed for the pixel loop | slow-ish interpreter, ~300 balls | **JIT-compiled JS + typed arrays**: 2,000–5,000 balls is realistic |
| Generating 10M pixels | needs threads or C# | Web Workers, about 1 s total, spread over the background |
| Sharing | download a build | **a link**: play in any browser, free hosting |
| Balancing | headless Godot | the game logic is plain TS, so **Node runs 100 simulated games in minutes** |
| UI | Godot Control nodes | plain **HTML/CSS** over the canvas (fast to build and style) |
| You lose | the editor, scene tree, inspector | you write a bit more setup code |

three.js is a 3D library, but for this game it does only 2D work: an **orthographic camera**, flat textured squares and one shader. That's simple and very fast. It also lets you add 3D touches later (parallax caves, tilted camera, glowing lighting) if you want them.

---

## 2. Stack (all free, all usable commercially)

| Tool | Version (Dec 2026) | License | Use |
|---|---|---|---|
| **three** | 0.187 | MIT | rendering |
| **Vite** | 8.x | MIT | dev server, hot reload, production build |
| **TypeScript** | 5.x | Apache-2.0 | types, safer refactors |
| **simplex-noise** | 4.x | MIT | terrain generation |
| **lil-gui** | – | MIT | live tuning sliders (dev only) |
| **stats.js** | – | MIT | FPS/ms panel (dev only) |
| **Vitest** | – | MIT | tests + headless balance runs |
| Kenney audio/sprites | – | **CC0** | sounds, relic shapes |
| Lilita One | – | SIL OFL | UI font (already in this repo) |

Audio uses the built-in **Web Audio API**, with no library. Saving uses **IndexedDB** plus the built-in **CompressionStream**. No paid tools or assets.

Free hosting: **itch.io** (HTML5 game page), **GitHub Pages**, or **Cloudflare Pages**.

---

## 3. Project layout

```
pixel-quarry-web/
  index.html                 canvas + HTML UI overlay
  vite.config.ts
  package.json
  src/
    main.ts                  boot: renderer, loop, wiring
    config.ts                W=2000, H=5000, CHUNK=256, GRAVITY…
    core/                    ← PURE LOGIC, no three.js, no DOM (runs in Node too)
      materials.ts           tables: HP, VALUE, HARDNESS, COLOR (Uint8/Uint16 arrays)
      field.ts               chunk storage, get/damage/explode, dirty set
      balls.ts               struct-of-arrays sim (Float32Array pos/vel/energy…)
      ballTypes.ts           data for Pebble, Drill, Splitter, Bomb, Heavy, Magnet, Dowser
      economy.ts             coins, shards, upgrades, cost formulas
      relics.ts  heart.ts  sonar.ts
      events.ts              tiny typed event emitter (like EventBus in the Godot project)
      rng.ts                 seeded PRNG (mulberry32), never use Math.random in core
      game.ts                Game class: step(dt), drop(x), buy(id), serialize()
    gen/
      generator.ts           generateChunk(seed, cx, cy) → Uint8Array
      gen.worker.ts          Web Worker wrapper around generator.ts
    render/
      fieldRenderer.ts       160 chunk meshes + DataTextures, dirty upload
      fieldMaterial.ts       ShaderMaterial (palette lookup, grain, sparkle)
      ballRenderer.ts        InstancedMesh for balls
      debris.ts              InstancedMesh / Points particle pool
      background.ts          the hidden "reveal" picture behind the field
      camera.ts              ortho camera, scroll, zoom, shake
      effects.ts             sonar rings, Heart glow
    ui/
      hud.ts  upgrades.ts  minimap.ts  depthMeter.ts  endScreen.ts  format.ts
      style.css
    audio/sfx.ts             Web Audio: load buffers, play with pitch, cap per frame
    save/save.ts             IndexedDB + gzip
  tools/
    balance.ts               bot plays N seeds in Node → CSV
  public/
    sfx/*.ogg  fonts/lilita_one_regular.ttf  relics/*.png  reveal/*.png
```

**The key rule:** `core/` never imports three.js or touches the DOM. Then:
- the whole game can run in **Node** for tests and balancing;
- you can later move the simulation into a **Web Worker** without rewriting it;
- rendering is a "view" that reads state and draws it.

---

## 4. Field data

Same layout as the Godot plan: **160 chunks of 256×256**, 1 byte per pixel.

```ts
// core/field.ts
export const CS = 256, SHIFT = 8, MASK = 255;

export class Field {
  readonly cx = Math.ceil(W / CS);           // 8
  readonly cy = Math.ceil(H / CS);           // 20
  mat: (Uint8Array | null)[] = new Array(this.cx * this.cy).fill(null); // null = not generated yet
  hp:  (Uint8Array | null)[] = new Array(this.cx * this.cy).fill(null);
  dirty = new Set<number>();
  brokenThisTick = new Uint32Array(256);     // count per material → batched coins/sfx

  get(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= W || y >= H) return BEDROCK;
    const c = this.mat[(y >> SHIFT) * this.cx + (x >> SHIFT)];
    return c ? c[((y & MASK) << SHIFT) | (x & MASK)] : BEDROCK; // ungenerated = solid
  }

  /** returns coins earned (0 if the cell survived or is unbreakable) */
  damage(x: number, y: number, dmg: number): number {
    const ci = (y >> SHIFT) * this.cx + (x >> SHIFT);
    const m = this.mat[ci], h = this.hp[ci];
    if (!m || !h) return 0;
    const li = ((y & MASK) << SHIFT) | (x & MASK);
    const id = m[li];
    if (id === AIR || id === BEDROCK) return 0;
    const left = h[li] - dmg;
    if (left > 0) { h[li] = left; return 0; }
    m[li] = AIR;
    this.dirty.add(ci);
    this.brokenThisTick[id]++;
    if (id === HEART) this.onHeart?.();
    if (id === TNT) this.pendingExplosions.push(x, y, 24);
    return VALUE[id];
  }
}
```

Notes:
- **Ungenerated chunks count as solid**, so balls can never fall into missing data.
- `pendingExplosions` is processed after the ball step, so explosions never nest. TNT chains spread over a few ticks, which also looks better.

### Generation in a Web Worker
```ts
// gen/gen.worker.ts
import { generateChunk } from './generator';
self.onmessage = (e: MessageEvent<{ seed: number; cx: number; cy: number }>) => {
  const { seed, cx, cy } = e.data;
  const { mat, hp } = generateChunk(seed, cx, cy);
  (self as any).postMessage({ cx, cy, mat, hp }, [mat.buffer, hp.buffer]); // zero-copy transfer
};
```
- Keep a pool of `navigator.hardwareConcurrency - 1` workers (max 4).
- Ask for chunks in order of distance to the camera and the deepest tunnel. Generate everything within ~2 screens. At boot, generate the top 3 rows of chunks before the first frame (≈ 150 ms).
- `generator.ts` is pure, so the same function runs in Node for tests.
- **Relics and the Heart** are placed from the seed *before* any chunk exists (a small list of rects/points). Each chunk stamps whatever overlaps it.

---

## 5. Rendering

### 5.1 Camera
- `OrthographicCamera` where **1 world unit = 1 field pixel**, y pointing down (set `top=0, bottom=-H…` or flip in the camera setup).
- Zoom changes `camera.zoom` (0.25×–4×). Scrolling moves `camera.position.y`.
- `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))`.
- Turn antialiasing **off** (`antialias: false`) for crisp pixels.

### 5.2 Chunk meshes + DataTextures
```ts
// render/fieldRenderer.ts (sketch)
const geo = new THREE.PlaneGeometry(CS, CS);        // shared by all 160 chunks
for (let ci = 0; ci < field.cx * field.cy; ci++) {
  const tex = new THREE.DataTexture(EMPTY, CS, CS, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  const mesh = new THREE.Mesh(geo, makeFieldMaterial(tex, palette));
  mesh.position.set((ci % cx) * CS + CS / 2, -(Math.floor(ci / cx) * CS + CS / 2), 0);
  scene.add(mesh);
}

// every frame
let uploads = 0;
for (const ci of field.dirty) {
  if (uploads++ >= 16) break;          // spread big explosions over a few frames
  textures[ci].image.data = field.mat[ci]!;
  textures[ci].needsUpdate = true;     // 64 KB upload
  field.dirty.delete(ci);
}
```

> ⚠️ three.js has `texture.addUpdateRange()` for partial updates, but in r187 it only handles **RGBA** textures (its row math assumes 4 bytes per pixel). Our textures are 1-byte `RedFormat`, so **updating whole 256×256 chunks is the right choice.** It's only 64 KB each.

Frustum culling is automatic: only the ~12–30 visible chunk meshes are drawn.

### 5.3 Field shader
```ts
// render/fieldMaterial.ts
export const makeFieldMaterial = (map: THREE.DataTexture, palette: THREE.DataTexture) =>
  new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    uniforms: { map: { value: map }, palette: { value: palette }, time: { value: 0 } },
    vertexShader: /* glsl */`
      out vec2 vUv; out vec2 vWorld;
      void main() {
        vUv = uv;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xy;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      precision highp float;
      uniform sampler2D map; uniform sampler2D palette; uniform float time;
      in vec2 vUv; in vec2 vWorld; out vec4 outColor;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
      void main() {
        float id = texture(map, vec2(vUv.x, 1.0 - vUv.y)).r * 255.0;
        if (id < 0.5) discard;                                  // air → reveal picture
        vec4 c = texture(palette, vec2((id + 0.5) / 256.0, 0.5));
        vec2 cell = floor(vWorld);
        c.rgb *= 0.88 + 0.24 * hash(cell);                      // rock grain
        if (id >= 10.0 && id <= 20.0)                           // ores + crystal sparkle
          c.rgb += 0.35 * step(0.985, hash(cell + floor(time * 3.0)));
        outColor = c;
      }`,
  });
```
- **Palette** = a 256×1 RGBA `DataTexture`. Changing colors only touches this one texture.
- One shared `time` uniform object for all chunk materials (or a single material with `onBeforeRender` swapping `map`).

### 5.4 Balls, debris, effects
- **Balls:** one `InstancedMesh` (a circle geometry with ~12 segments, or a quad with a round shader), `count` = number of live balls. Each frame write `instanceMatrix` from `balls.pos` (and `instanceColor` per type). 5,000 instances = 1 draw call.
- **Debris:** a `THREE.Points` with a fixed `Float32Array` of 8,000 positions plus colors. It's a ring buffer, so it never allocates during play. Gravity is applied in JS, or in the vertex shader using spawn time + velocity (cheapest).
- **Sonar rings:** a `RingGeometry` mesh with a fading shader, scaled over time.
- **Heart glow:** an additive-blended sprite.
- **Reveal picture:** big textured planes at `z = -1` behind the field (split into a few 2000×1024 images, since some phones max out at 4096 px textures).
- Optional bloom with `UnrealBloomPass` only on high settings (glow for ores and the Heart).

---

## 6. Ball simulation in TypeScript

```ts
// core/balls.ts: struct of arrays, no objects per ball
export class Balls {
  n = 0; readonly max = 5000;
  px = new Float32Array(this.max); py = new Float32Array(this.max);
  vx = new Float32Array(this.max); vy = new Float32Array(this.max);
  r  = new Float32Array(this.max); energy = new Float32Array(this.max);
  dmg = new Uint8Array(this.max);  type = new Uint8Array(this.max);
  stuck = new Float32Array(this.max); hits = new Uint8Array(this.max);

  step(f: Field, dt: number, eco: Economy) {
    for (let i = 0; i < this.n; i++) {
      this.vy[i] += GRAVITY * GRAV_MULT[this.type[i]] * dt;
      const speed = Math.hypot(this.vx[i], this.vy[i]);
      const steps = Math.max(1, Math.ceil(speed * dt));          // ≤ 1 px per substep
      const sx = this.vx[i] * dt / steps, sy = this.vy[i] * dt / steps;
      for (let s = 0; s < steps; s++) {
        const nx = this.px[i] + sx, ny = this.py[i] + sy;
        // check the circle footprint; accumulate normal from solid cells
        let ax = 0, ay = 0, solid = 0;
        const R = this.r[i], x0 = (nx - R) | 0, x1 = (nx + R) | 0, y0 = (ny - R) | 0, y1 = (ny + R) | 0;
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - nx, dy = y + 0.5 - ny;
          if (dx * dx + dy * dy > R * R) continue;
          const id = f.get(x, y);
          if (id === AIR) continue;
          solid++; ax -= dx; ay -= dy;
          this.energy[i] -= HARDNESS[id];          // read material BEFORE damaging it
          eco.coins += f.damage(x, y, this.dmg[i]);
        }
        if (solid === 0) { this.px[i] = nx; this.py[i] = ny; continue; }
        // bounce (Drill skips this on soft material: see ballTypes.ts)
        const len = Math.hypot(ax, ay) || 1, nxn = ax / len, nyn = ay / len;
        const dot = this.vx[i] * nxn + this.vy[i] * nyn;
        if (dot < 0) {
          const k = 1 + eco.restitution;
          this.vx[i] -= k * dot * nxn; this.vy[i] -= k * dot * nyn;
        }
        kickToMinSpeed(this, i);
        this.hits[i]++;
        onHitSpecial(this, i, f);          // Splitter, Bomb…
        break;
      }
      // death: out of energy / stuck too long → swap-remove (O(1))
      if (this.energy[i] <= 0 || this.stuck[i] > 1) { this.kill(i); i--; }
    }
  }
}
```

The ball radius is at most 8 px, so the footprint check is ≤ 200 cells per substep. With JIT and typed arrays, **2,000+ balls at 60 FPS** is realistic on a normal laptop. Ball counts are capped per quality setting.

### Fixed timestep (important for fairness and replays)
```ts
// main.ts
const DT = 1 / 120;                         // sim at 120 Hz for smoother collisions
let acc = 0, last = performance.now();
renderer.setAnimationLoop((now) => {
  acc += Math.min((now - last) / 1000, 0.1) * game.speed;  // clamp after tab switch
  last = now;
  while (acc >= DT) { game.step(DT); acc -= DT; }
  view.sync(game);                          // copy state → GPU (chunks, instances, HUD)
  renderer.render(scene, camera);
});
```
- When the tab is hidden, the browser pauses `requestAnimationFrame`. On return, compute the elapsed time and give **offline earnings** (needs the relic perk) instead of simulating hours of play.

---

## 7. UI: HTML over the canvas

- `<canvas>` fills the window; `<div id="ui">` is on top with `pointer-events: none`, and only the panels turn pointer events back on.
- The top bar, upgrade panel, tooltips and ending screen are plain DOM + CSS. Use the Lilita One font through `@font-face`.
- **Update the DOM at most ~10×/s** (numbers) and only when a value changed. Writing to the DOM every frame for thousands of coins is the classic web game slowdown.
- Minimap = a small `<canvas>` with 2D context: draw a downscaled field (1 px = 10×10 field px) and update one dirty row band per frame. Sonar rings are drawn on top.
- Number formatting: `Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 })` → "1.24M".

**Controls** stay the same as in the main plan: click/hold to drop, 1–7 balls, wheel to scroll, Ctrl+wheel to zoom, S to ping, Tab for panel. Add **touch**: one-finger tap = drop, two-finger drag = scroll, pinch = zoom. Then it works on phones and tablets too.

---

## 8. Audio (Web Audio API)

```ts
// audio/sfx.ts
const ctx = new AudioContext();               // resume() on first click (browser rule)
const buffers = new Map<string, AudioBuffer>();
let playedThisFrame = 0;
export function play(name: string, pitch = 1, vol = 0.5) {
  if (playedThisFrame++ > 8) return;           // cap per frame (thousands of hits!)
  const src = ctx.createBufferSource();
  src.buffer = buffers.get(name)!;
  src.playbackRate.value = pitch * (0.9 + Math.random() * 0.2);
  const g = ctx.createGain(); g.gain.value = vol;
  src.connect(g).connect(ctx.destination); src.start();
}
export const endFrame = () => { playedThisFrame = 0; };
```
- Browsers block audio until the first user input. Show a "Click to start" title screen, which you need anyway.
- Sounds: the `.ogg` files from this repo plus Kenney *Impact Sounds* / *Interface Sounds* (CC0). Older Safari/iOS versions can't play Ogg, so ship `.mp3` copies too and pick the format with `audio.canPlayType()`.

---

## 9. Saving (IndexedDB)

```ts
// save/save.ts
async function gzip(data: Uint8Array) {
  const s = new Blob([data]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
// save = { version, seed, economy, stats, chunks: { [ci]: gzip(mat) , ... } }
// only chunks that differ from freshly generated ones (track a "touched" set)
```
- **localStorage is too small** (~5 MB, strings only). Use IndexedDB (a ~1 KB helper, or the `idb-keyval` package, Apache-2.0).
- Autosave every 30 s and on `visibilitychange` → hidden (more reliable than `beforeunload`).
- HP arrays: save them gzipped too (mostly untouched → compress very well), or reset damaged-but-not-broken cells to full HP on load. Nobody will notice.
- Add **Export / Import save** buttons (download/upload a file) so players can move their save between browsers.

---

## 10. Headless balancing in Node

This is where the web version is better than the Godot one:

```ts
// tools/balance.ts   → run: npx tsx tools/balance.ts --seeds 50
import { Game } from '../src/core/game';
for (const seed of seeds) {
  const g = new Game({ seed, syncGen: true });   // generate chunks inline, no workers
  const bot = new GreedyBot(g);                  // drop at best column, buy cheapest useful upgrade
  for (let t = 0; t < 4 * 3600 && !g.won; t += 1) { bot.think(); for (let k = 0; k < 120; k++) g.step(1/120); }
  log(seed, g.stats);                            // time to heart, depth curve, purchases/min
}
```
- Output CSV → open in a spreadsheet. Goals: **median win time 2–3 h**, nobody below 1.5 h or above 4 h, **≥ 1 purchase per minute** in the first 30 min.
- Add a Vitest test that fails if a fixed seed's simulated win time drifts by more than 15%. It catches balance regressions.

---

## 11. Performance checklist

- [ ] **No allocations in the hot loop**: typed arrays only, no `{x, y}` objects per hit, no closures per ball.
- [ ] Access field chunks directly in the ball loop if `f.get()` shows up in the profiler (cache the current chunk array).
- [ ] Limit texture uploads per frame (16 × 64 KB ≈ 1 MB/frame max).
- [ ] DOM updates ≤ 10 Hz.
- [ ] Sounds ≤ 8 per frame; group coin popups (one popup per area per 0.15 s).
- [ ] Quality presets: Low (1,000 balls, no bloom, pixelRatio 1), High (5,000 balls, bloom).
- [ ] Test on a phone early (Chrome DevTools → Performance with 4× CPU throttling).
- [ ] Optional later: run `core/` in a Worker and send ball positions + dirty chunks to the main thread with transferable buffers. The pure `core/` makes this a contained change.

---

## 12. Milestones (three.js version)

| # | Milestone | Days | Done when |
|---|---|---|---|
| **W1** | Vite + TS + three setup, ortho camera, 160 chunk meshes, layered generation **without** workers, palette shader, scroll and zoom | 1–2 | 10M pixels on screen at 60 FPS, smooth zoom |
| **W2** | `balls.ts` + fixed timestep + InstancedMesh, click to drop | 2–3 | 2,000 balls dig tunnels at 60 FPS. **Fun check: tune until it feels good** |
| **W3** | Economy + HTML HUD + upgrade panel + number formatting | 2 | 15 minutes of "one more upgrade" |
| **W4** | Worker generation, caves, ores, crystals, TNT/gas, reveal picture | 2–3 | digging has surprises |
| **W5** | Ball types, relics, perks | 3 | all 7 balls and 8 relics work |
| **W6** | Heart, sonar, minimap, ending screen | 2 | the game can be won |
| **W7** | Debris, audio, shake, title screen, IndexedDB save, export/import, touch input | 3 | feels finished, survives a reload |
| **W8** | `tools/balance.ts`, tuning, quality presets, phone testing | 2–4 | median run 2–3 h in the bot data |
| **W9** | `vite build` → upload to itch.io (HTML5) / GitHub Pages | 1 | playable by link |

**Total: about 3–4 weeks of evenings**, the same as Godot. W2 will probably be faster thanks to JS speed, and W7 a bit slower (audio, save and input have to be built by hand).

---

## 13. Getting started (commands)

```bash
npm create vite@latest pixel-quarry-web -- --template vanilla-ts
cd pixel-quarry-web
npm i three simplex-noise
npm i -D @types/three lil-gui stats.js vitest tsx
npm run dev        # http://localhost:5173
npm run build      # → dist/ (zip it for itch.io)
```

For itch.io: zip the **contents** of `dist/` (with `index.html` at the zip root), upload it as an "HTML" project, and set the viewport size to 1280×720 with fullscreen allowed. In `vite.config.ts`, set `base: './'` so asset paths work from any folder.
