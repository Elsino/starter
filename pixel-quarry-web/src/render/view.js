// Draws the game state with three.js in a fake-3D style: every chunk of rock is
// lit like a raised slab (bevelled edges, per-material bumps, a visible side wall
// and a soft cast shadow), balls are shaded spheres, and the sky and the hidden
// picture sit behind.
import * as THREE from 'three';
import { W, H, CS, CX, CY, BPC, BW, BH, BLOCK } from '../config.js';
import { COLOR, SOLID, HIDDEN, BEDROCK } from '../core/materials.js';
import { CANNON_WEAPONS } from '../core/game.js';
import { makeBackground, NL, NP } from './background.js';

export const MAX_ZOOM = 10;
const SKY_ABOVE = 400; // how far the camera may look above the top of the field

// draw order (everything is transparent, no depth test): back to front
const ORDER = { back: 0, terrain: 1, debris: 2, dust: 3, balls: 4, flash: 5 };

const VERT = /* glsl */`
  out vec2 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xy;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

// One shader per chunk. Solid cells get the lit front face; air cells show the
// side wall of the rock up-left of them, then its shadow, or nothing.
const FRAG = /* glsl */`
  precision highp float; precision highp int; precision highp usampler2D;
  uniform sampler2D map, mapL, mapR, mapU, mapD, mapUL, wearMap, palette, surf, detailMap;
  uniform vec2 origin; uniform float time, detail, style; uniform vec2 night;   // night: darkness 0..1, rain 0..1; style 1 = cavern pixel art
  uniform vec4 lights[8]; uniform vec3 lightCol[8];                      // flying balls light the rock: x, y, radius, strength
  in vec2 vWorld; out vec4 outColor;

  const float FW = ${W}.0, FH = ${H}.0;
  const int SIDE = 5, SHADOW = 9;
  const vec2 DIR = vec2(0.55, 1.0);              // side walls and shadows fall down and a bit right
  const vec3 LIGHT = vec3(-0.5, -0.7, 0.6);      // from the upper left (field y points down)

  uvec2 pcg(uvec2 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * 1664525u; v.y += v.x * 1664525u;
    v ^= v >> 16u;
    v.x += v.y * 1664525u; v.y += v.x * 1664525u;
    v ^= v >> 16u;
    return v;
  }
  float hash(vec2 p) { return float(pcg(uvec2(ivec2(floor(p)) + 65536)).x) * (1.0 / 4294967295.0); }
  // raw id (0..1) of the block holding a pixel given in this chunk's local coordinates, reaching into neighbors.
  // The material textures hold one texel per 16×16 block (every pixel of a block is the same rock).
  float rawTex(ivec2 c) {
    ivec2 b = c >> 4;
    if (b.y < 0) {
      if (b.x < 0) return texelFetch(mapUL, b + 16, 0).r;
      return texelFetch(mapU, ivec2(min(b.x, 15), b.y + 16), 0).r;
    }
    if (b.y > 15) return texelFetch(mapD, ivec2(clamp(b.x, 0, 15), b.y - 16), 0).r;
    if (b.x < 0) return texelFetch(mapL, ivec2(b.x + 16, b.y), 0).r;
    if (b.x > 15) return texelFetch(mapR, ivec2(b.x - 16, b.y), 0).r;
    return texelFetch(map, b, 0).r;
  }
  // fog of war: blocks you haven't seen are stored 128 higher
  float rawId(ivec2 c) { float v = rawTex(c); return v > 0.5 && v < 0.99 ? v - 128.0 / 255.0 : v; }
  float fogAt(ivec2 c) { float v = rawTex(c); return v > 0.5 && v < 0.99 ? 1.0 : 0.0; }
  // the fog, blended smoothly between block centres so its edge is soft
  float fogLevel(vec2 p) {
    vec2 q = p - 8.0, b = floor(q / 16.0), t = smoothstep(0.0, 1.0, (q - b * 16.0) / 16.0);
    ivec2 c0 = ivec2(b * 16.0 + 8.0 - origin);
    float f00 = fogAt(c0), f10 = fogAt(c0 + ivec2(16, 0)), f01 = fogAt(c0 + ivec2(0, 16)), f11 = fogAt(c0 + ivec2(16, 16));
    return mix(mix(f00, f10, t.x), mix(f01, f11, t.x), t.y);
  }
  // light from the flying balls near this point (n: surface normal, field y down)
  vec3 ballLight(vec2 p, vec3 n) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      vec4 l = lights[i];
      if (l.w <= 0.0) break;
      vec2 d = l.xy - p; float dist = length(d);
      if (dist > l.z) continue;
      float k = 1.0 - dist / l.z;
      sum += lightCol[i] * l.w * k * k * max(dot(n, normalize(vec3(d, 22.0))), 0.0);
    }
    return sum;
  }
  bool liquid(float id) { return id > 14.5 && id < 16.5; }   // water and lava: no slab, no side wall
  float solid(ivec2 c) { float r = rawId(c); return r > 0.002 && !liquid(floor(r * 255.0 + 0.5)) ? 1.0 : 0.0; }
  vec3 pal(float id) { return texelFetch(palette, ivec2(int(id), 0), 0).rgb; }
  bool emissive(float id) { return (id > 5.5 && id < 6.5) || (id > 29.5 && id < 30.5) || (id > 22.5 && id < 23.5) || (id > 26.5 && id < 27.5); }

  // per-material surface detail, baked once into a 4×3 atlas of 512×512 tiles (see BAKE), 4 texels per field pixel:
  // r = height (bumps), g = flow (molten iron, core), b = colour mix 1, a = colour mix 2 (grains, pebbles, nuggets)
  const float TS = 512.0, TEX = 4.0;
  const vec2 ATLAS = vec2(2048.0, 1536.0);
  int tileOf(float id) {
    if (id < 6.5) return int(id) - 1;              // grass, soil, clay, upper mantle, lower mantle, molten iron
    if (id < 7.5) return 10;                       // sand
    if (id < 8.5) return 11;                       // gravel
    if (id < 9.5) return 11;                       // rubble from a cave-in (gravel grains, darker)
    if (id < 13.5) return 6;                       // ore and diamond
    if (id > 16.5 && id < 20.5) return 11;         // rubble of clay, mantle rock and molten iron (tinted by its colour)
    if (id < 22.5) return 7;                       // TNT and treasure chests (wood)
    if (id < 23.5) return 6;                       // power crystal (facets)
    if (id < 24.5) return 3;                       // fossil in rock
    if (id < 26.5) return 9;                       // gate armour (scratched metal), sealed floors
    if (id < 27.5) return 9;                       // stability node (metal socket)
    if (id < 30.5) return 8;                       // inner core
    return 9;                                      // bedrock
  }
  // mip-mapped lookup in one tile; q in texels, gx/gy = texel footprint of this screen pixel
  vec4 tex(int t, vec2 q, vec2 gx, vec2 gy) {
    vec2 w = clamp(mod(q, TS), 0.5, TS - 0.5);
    vec2 base = vec2(float(t % 4), float(t / 4)) * TS;
    return textureGrad(detailMap, (base + w) / ATLAS, gx / ATLAS, gy / ATLAS);
  }
  // three natural colours per material, mixed by the baked b and a channels
  vec3 albedo(int t, float id, vec4 d) {
    vec3 a, b, k;
    if (t == 0)      { a = vec3(0.12, 0.23, 0.05); b = vec3(0.30, 0.50, 0.13); k = vec3(0.66, 0.76, 0.33); }
    else if (t == 1) { a = vec3(0.24, 0.13, 0.07); b = vec3(0.52, 0.31, 0.17); k = vec3(0.72, 0.55, 0.38); }   // warm chestnut soil
    else if (t == 2) { a = vec3(0.42, 0.19, 0.11); b = vec3(0.70, 0.39, 0.23); k = vec3(0.86, 0.66, 0.50); }   // terracotta clay
    else if (t == 3) { a = vec3(0.15, 0.21, 0.29); b = vec3(0.40, 0.49, 0.58); k = vec3(0.50, 0.68, 0.70); }   // cool slate, teal crystal veins
    else if (t == 4) { a = vec3(0.07, 0.20, 0.18); b = vec3(0.21, 0.39, 0.32); k = vec3(0.55, 0.70, 0.44); }   // dense olivine green, pale mineral flecks
    else if (t == 6) { a = vec3(0.19, 0.18, 0.19); b = vec3(0.43, 0.42, 0.43); k = min(vec3(1.0), pal(id) * 1.2); }
    else if (t == 9) { a = vec3(0.035, 0.03, 0.045); b = vec3(0.16, 0.15, 0.18); k = vec3(0.36, 0.34, 0.42); }
    else if (t == 10) { a = vec3(0.60, 0.47, 0.29); b = vec3(0.84, 0.71, 0.47); k = vec3(0.96, 0.88, 0.68); }
    else if (t == 11 && id > 16.5) { vec3 c = pal(id); a = c * 0.27; b = c * 0.81; k = c * 1.24; }                          // tiered rubble
    else if (t == 11 && id > 8.5) { a = vec3(0.10, 0.09, 0.085); b = vec3(0.30, 0.27, 0.24); k = vec3(0.46, 0.41, 0.36); } // rubble
    else if (t == 11) { a = vec3(0.22, 0.20, 0.19); b = vec3(0.48, 0.45, 0.41); k = vec3(0.68, 0.62, 0.54); }
    else             { a = pal(id) * 0.6; b = pal(id); k = pal(id) * 1.2; }
    return mix(mix(a, b, 0.18 + 0.82 * d.b), k, d.a);
  }

  // ---------- cavern style: chunky pixel art, marbled rock in three tones, dithered ----------
  const float APX = 2.0;                          // one art pixel = 2×2 field pixels (8×8 per block)
  float vnoise(vec2 x) {
    vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float marble(vec2 p) {
    vec2 w = vec2(vnoise(p * 0.011), vnoise(p * 0.011 + 17.3));
    return vnoise(p * 0.03 + w * 3.2) * 0.62 + vnoise(p * 0.085 + w * 1.7 + 40.0) * 0.38;
  }
  float bayer4(vec2 a) {
    ivec2 i = ivec2(mod(a, 4.0));
    int b[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
    return float(b[i.y * 4 + i.x]) / 16.0;
  }
  // dark, base and light tone of each plain rock
  void cavernTones(int t, float id, out vec3 d, out vec3 m, out vec3 l) {
    float k = 1.0;
    if (id > 16.5 && id < 19.5) { t = int(id + 0.5) - 15; k = 0.65; }   // clay and mantle rubble: its host rock's tones, 35% darker
    if (t == 1)       { d = vec3(0.13, 0.08, 0.06); m = vec3(0.30, 0.19, 0.12); l = vec3(0.50, 0.36, 0.23); }   // soil
    else if (t == 2)  { d = vec3(0.24, 0.10, 0.08); m = vec3(0.48, 0.23, 0.15); l = vec3(0.74, 0.47, 0.33); }   // clay
    else if (t == 3)  { d = vec3(0.08, 0.11, 0.17); m = vec3(0.22, 0.30, 0.40); l = vec3(0.58, 0.70, 0.80); }   // slate, icy veins
    else if (t == 4)  { d = vec3(0.04, 0.10, 0.10); m = vec3(0.12, 0.25, 0.24); l = vec3(0.40, 0.58, 0.50); }   // deep green rock
    else if (t == 10) { d = vec3(0.40, 0.31, 0.19); m = vec3(0.62, 0.50, 0.32); l = vec3(0.84, 0.74, 0.53); }   // sand
    else if (id > 16.5) { vec3 c = pal(id); d = c * 0.26; m = c * 0.78; l = c * 1.3; }                      // iron slag, tinted by its colour
    else if (id > 8.5){ d = vec3(0.07, 0.06, 0.06); m = vec3(0.20, 0.18, 0.16); l = vec3(0.36, 0.32, 0.28); }   // rubble
    else              { d = vec3(0.14, 0.13, 0.13); m = vec3(0.32, 0.30, 0.28); l = vec3(0.52, 0.49, 0.45); }   // gravel
    d *= k; m *= k; l *= k;
  }

  vec3 depthGrade(vec3 c, float y) {
    c *= mix(1.0, 0.84, smoothstep(400.0, 4600.0, y));
    c *= mix(vec3(1.0), vec3(0.9, 0.97, 1.1), smoothstep(1700.0, 2600.0, y) * (1.0 - smoothstep(4200.0, 4700.0, y)));
    c += vec3(0.2, 0.06, 0.0) * smoothstep(4250.0, 4950.0, y);  // heat from the core below
    return c;
  }

  void main() {
    vec2 p = vec2(vWorld.x, -vWorld.y);
    vec2 cell = floor(p);
    if (cell.x < 0.0 || cell.x >= FW || cell.y >= FH) discard;
    ivec2 lc = ivec2(cell - origin);
    float r = rawId(lc);

    if (r > 0.002) {
      // ---------- front face: a cut block of real-looking rock ----------
      float id = floor(r * 255.0 + 0.5);
      vec2 pr = p;                                     // the real position (screen derivatives come from it)
      bool pix = style > 0.5;
      if (pix) { p = (floor(p / APX) + 0.5) * APX; lc = ivec2(floor(p) - origin); }  // cavern style: everything snaps to chunky art pixels
      if (liquid(id)) {
        // ---------- water and lava: a flat, moving surface you can see into ----------
        vec2 bl = mod(p, 16.0);
        ivec2 top = ivec2(lc.x, lc.y - int(bl.y) - 1);                  // the pixel just above this block
        float above = floor(rawId(top) * 255.0 + 0.5), above2 = floor(rawId(top - ivec2(0, 16)) * 255.0 + 0.5);
        bool surface = above != id;
        float s = surface ? bl.y : above2 != id ? 16.0 + bl.y : 32.0 + bl.y;   // depth below the surface
        vec2 dgx = dFdx(pr) * TEX, dgy = dFdy(pr) * TEX;
        bool lava = id > 15.5;
        if (surface && above < 0.5) {                                    // open surface: waves, and air above them
          float wave = 1.6 + 0.9 * sin(p.x * 0.21 + time * (lava ? 1.2 : 2.6)) + 0.5 * sin(p.x * 0.63 - time * (lava ? 0.9 : 1.9));
          if (bl.y < wave) discard;
          s = bl.y - wave;
        }
        float m = 0.6 * tex(5, p * TEX * 0.7 + vec2(time * 9.0, time * 3.0), dgx * 0.7, dgy * 0.7).g
                + 0.4 * tex(5, p * TEX * 1.3 + vec2(-time * 7.0, time * 5.0) + 200.0, dgx * 1.3, dgy * 1.3).g;
        vec3 c; float a;
        if (lava) {
          c = mix(vec3(0.55, 0.07, 0.01), vec3(1.0, 0.45, 0.06), smoothstep(0.3, 0.7, m));
          c = mix(c, vec3(1.0, 0.88, 0.5), smoothstep(0.72, 0.88, m));
          c = mix(c, c * 0.3, smoothstep(0.62, 0.42, m) * smoothstep(6.0, 0.0, s) * 0.8);   // crust skins near the top
          if (s < 1.2 && above < 0.5) c = vec3(1.0, 0.8, 0.4);
          a = 1.0;
        } else {
          c = mix(vec3(0.18, 0.62, 0.72), vec3(0.04, 0.2, 0.34), smoothstep(0.0, 44.0, s));   // clear teal, darker deeper down
          float cau = smoothstep(0.5, 0.85, m);                                               // caustic light
          c += vec3(0.4, 0.75, 0.7) * cau * (0.55 - 0.35 * smoothstep(0.0, 40.0, s));
          c += vec3(0.5, 0.8, 0.85) * 0.25 * smoothstep(0.95, 1.0, sin(p.y * 0.9 + m * 9.0 - time * 3.0)) * (1.0 - smoothstep(0.0, 30.0, s)); // light ripples
          c = depthGrade(c, p.y);
          a = mix(0.78, 0.92, smoothstep(0.0, 40.0, s));
          if (s < 1.4 && above < 0.5) { c = vec3(0.85, 0.97, 1.0); a = 0.95; }               // foam line
          c += 0.5 * step(0.997, hash(floor(p * 1.5) + floor(time * 3.0))) * (1.0 - smoothstep(0.0, 12.0, s));
        }
        outColor = vec4(c, a);
        return;
      }
      vec2 bIdx = floor(p / 16.0), bl = p - bIdx * 16.0;          // block, and position inside it (continuous)
      float bh = hash(bIdx * 3.1 + 7.0), bh2 = hash(bIdx * 1.7 + 31.0);
      // the four neighbouring blocks (every pixel of a block holds the same material, so one fetch each):
      // 0 = air or liquid, 1 = other rock, 2 = the same rock
      ivec2 b0 = lc - ivec2(bl);
      float nL = rawId(b0 + ivec2(-1, 0)), nR = rawId(b0 + ivec2(16, 0)), nU = rawId(b0 + ivec2(0, -1)), nD = rawId(b0 + ivec2(0, 16));
      vec4 kind = vec4(nL, nR, nU, nD);
      vec4 open = vec4(lessThan(kind, vec4(0.002)));
      vec4 fl4 = floor(kind * 255.0 + 0.5);
      open = max(open, vec4(greaterThan(fl4, vec4(14.5))) * vec4(lessThan(fl4, vec4(16.5))));
      vec4 same = vec4(equal(fl4, vec4(id))) * (1.0 - open);
      int t = tileOf(id);
      bool grassTop = false;
      if (id < 1.5) {                                                // grass on top of a soil block
        float edge = 3.0 + 2.5 * hash(vec2(floor(p.x * 1.5), 3.0));
        if (bl.y < edge) grassTop = true; else t = 1;
        if (!grassTop) id = 2.0;
      }
      // common rock is one continuous stone in world space (no pattern restarting at every block);
      // finds and special blocks keep their own patch so each reads as one object
      bool plain = (t >= 1 && t <= 4) || t == 10 || t == 11;
      vec2 q = plain ? p * TEX : bl * TEX + floor(vec2(bh, bh2) * 8.0) * 64.0;
      vec2 dgx = dFdx(pr) * TEX, dgy = dFdy(pr) * TEX;
      float fp = max(1.0, max(length(dgx), length(dgy)));
      float px = fwidth(pr.x), far = smoothstep(0.7, 3.0, px);   // world pixels per screen pixel: fade fine detail when zoomed out
      vec4 d0 = tex(t, q, dgx, dgy);
      // bumps from the height map (sampled one footprint apart, so they fade out smoothly when zoomed out)
      float hx = tex(t, q + vec2(fp, 0.0), dgx, dgy).r, hy = tex(t, q + vec2(0.0, fp), dgx, dgy).r;
      vec2 bump = vec2(hx - d0.r, hy - d0.r) / fp * TEX * 1.1 * (1.0 - 0.6 * far);   // fine grain fades when zoomed out
      // block edges: a wide rounded lip where the block faces open space, a chamfer against other rock,
      // a fine one inside a vein of the same rock; plus a gentle dome so every block reads as its own tile
      vec2 e1 = 16.0 - bl;
      vec4 wid = mix(mix(vec4(2.0), vec4(1.2), same), vec4(4.5), open);
      vec4 amp = mix(mix(vec4(0.45), vec4(0.18), same), vec4(1.9), open);    // intact neighbours: a faint joint, not a tile edge
      vec4 sl = amp * (1.0 - smoothstep(vec4(0.0), wid, vec4(bl.x, e1.x, bl.y, e1.y))) * mix(vec4(1.0 - far), vec4(1.0), open);
      vec2 ch = vec2(sl.x - sl.y, sl.z - sl.w);
      vec2 dome = (bl - 8.0) * ((plain ? 0.004 : 0.014) * (1.0 - far));
      float seam = mix(smoothstep(0.0, max(0.7, px), min(min(bl.x, e1.x), min(bl.y, e1.y))), 1.0, 0.75 * far);
      float openNear = max(max(open.x, open.y), max(open.z, open.w));
      if (plain) seam = mix(seam, 1.0, 0.65 * (1.0 - openNear));               // joints inside solid rock stay quiet
      if (pix && plain) { bump = vec2(0.0); ch = vec2(0.0); dome = vec2(0.0); seam = 1.0; }   // no tiles: one mass of rock
      vec3 n = normalize(vec3(dome.x - ch.x - bump.x, dome.y - ch.y - bump.y, 1.0));
      vec3 L = normalize(LIGHT), Hv = normalize(L + vec3(0.0, 0.0, 1.0));
      float diff = max(dot(n, L), 0.0);
      float ao = mix(0.6, 1.05, d0.r) * (0.5 + 0.5 * seam);

      vec4 dd = d0; if (plain) dd.b = mix(d0.b, 0.5, 0.5 * far);              // less speckle far away
      vec3 c = albedo(t, id, dd);
      if (plain) {
        // geological strata: wavy bands a few blocks tall that run across many blocks, fading in and out
        float warp = 22.0 * sin(p.x * 0.0031 + 1.3) + 9.0 * sin(p.x * 0.011 + p.y * 0.002) + 4.0 * sin(p.x * 0.037);
        float yy = p.y + warp;
        float band = sin(yy * 0.093) * 0.6 + sin(yy * 0.041 + 2.0) * 0.4;      // two band widths, about 4 and 9 blocks
        float reach = 0.55 + 0.45 * sin(p.x * 0.0047 + yy * 0.006 + 0.8);       // bands come and go across the field
        float st = band * reach;
        vec3 warm = t == 3 ? vec3(0.46, 0.64, 0.66) : t == 4 ? vec3(0.6, 0.72, 0.45) : vec3(0.95, 0.75, 0.5);
        c *= 1.0 + 0.11 * st;
        c = mix(c, c * warm * 1.6, 0.12 * smoothstep(0.55, 0.95, st));       // the light bands carry a mineral tint
        c *= 0.97 + 0.06 * bh;                                                // only a whisper of per-block difference
      } else c *= (0.92 + 0.16 * bh) * mix(vec3(1.05, 0.99, 0.93), vec3(0.95, 1.0, 1.06), bh2);
      float pixRim = 0.0;
      if (pix && plain) {
        vec2 ap = floor(p / APX);
        vec3 tD, tM, tL; cavernTones(t, id, tD, tM, tL);
        float v = marble(p) + (bayer4(ap) - 0.5) * 0.05 * (1.0 - far);
        c = v < 0.40 ? tD : v < 0.6 ? tM : tL;
        if (v > 0.6 && v < 0.64) c = mix(tM, tL, 0.5);                                       // a soft step into the light veins
        c *= 0.96 + 0.08 * hash(ap * 1.3);                                                      // grain, one art pixel at a time
        // the edge that faces open space: a bright frosty rim of 1 to 2 art pixels, ragged, with a dark line behind it
        vec4 dOpen = mix(vec4(99.0), vec4(bl.x, e1.x, bl.y, e1.y), open);
        float eo = min(min(dOpen.x, dOpen.y), min(dOpen.z, dOpen.w));
        float jit = APX * step(0.62, vnoise(p * 0.07 + 3.7));                                 // now and then a second pixel: ragged in long runs
        if (eo < APX + jit) { pixRim = 1.0; c = mix(tL, vec3(0.9, 0.95, 1.0), t == 3 ? 0.45 : 0.18); }
        else if (eo < APX * 2.0 + jit) c = mix(c, tD, 0.4);
      }
      float specK = t == 6 ? 0.25 + 0.9 * d0.a : t == 4 ? 0.05 + 0.4 * d0.a : t == 2 ? 0.1 : t == 3 ? 0.08 + 0.12 * d0.a : 0.05;
      float shin = t == 6 ? 46.0 : 20.0;
      bool glow = emissive(id);
      if (id > 5.5 && id < 6.5) {                                                             // flowing molten iron
        // one slow flow across blocks, two layers drifting apart so it churns
        float m = 0.6 * tex(5, p * TEX + vec2(time * 6.0, time * 14.0), dgx, dgy).g
                + 0.4 * tex(5, p * TEX * 1.7 + vec2(-time * 9.0, time * 5.0) + 300.0, dgx * 1.7, dgy * 1.7).g;
        c = mix(vec3(0.22, 0.03, 0.01), vec3(1.0, 0.5, 0.1), smoothstep(0.3, 0.72, m));
        c = mix(c, vec3(1.0, 0.86, 0.45), smoothstep(0.74, 0.9, m));                          // white-hot seams
        c = mix(c * 0.35, c, smoothstep(0.3, 0.62, d0.r));                                    // dark cooled crust plates
      } else if (id > 29.5 && id < 30.5) {                                                    // white-hot core
        float m = tex(8, q + vec2(time * 20.0), dgx, dgy).g;
        c = mix(vec3(1.0, 0.62, 0.16), vec3(1.0, 0.97, 0.84), smoothstep(0.3, 0.8, m));
      } else if (id > 22.5 && id < 23.5) {                                                    // power crystal: pulsing violet gem
        c = mix(vec3(0.38, 0.12, 0.75), vec3(0.96, 0.78, 1.0), smoothstep(0.3, 0.95, d0.r + 0.15 * sin(time * 4.0 + bh * 6.0)));
        c *= 0.85 + 0.3 * (0.5 + 0.5 * sin(time * 3.0 + bIdx.x));
        specK = 0.9; shin = 60.0;
      } else if (id > 21.5 && id < 22.5) {                                                    // treasure chest: planks and gold
        c = mix(vec3(0.26, 0.14, 0.06), vec3(0.56, 0.34, 0.16), d0.b);
        if (mod(bl.y, 5.0) < 0.6) c *= 0.45;
        bool band = bl.x < 2.0 || bl.x > 14.0 || bl.y < 2.0 || bl.y > 14.0 || (bl.y > 6.5 && bl.y < 9.0);
        if (band) { c = vec3(0.95, 0.74, 0.25) * (0.75 + 0.35 * d0.b); specK = 1.0; shin = 50.0; }
        if (bl.x > 6.5 && bl.x < 9.5 && bl.y > 5.5 && bl.y < 10.5) c = vec3(0.22, 0.15, 0.06);  // lock
      } else if (id > 20.5 && id < 21.5) {                                                    // TNT: red painted crate, stripes
        c = mix(vec3(0.5, 0.07, 0.04), vec3(0.86, 0.18, 0.1), d0.b);
        c *= mod(bl.x + bl.y, 6.0) < 3.0 ? 1.0 : 0.6;
        if (mod(bl.y, 5.0) < 0.5) c *= 0.6;
        c += 0.1 * sin(time * 6.0 + bIdx.x + bIdx.y);
        specK = 0.15;
      }
      float rune = 0.0; vec3 runeCol = vec3(0.0);
      if (id > 23.5 && id < 24.5) {                                                           // fossil: an ammonite or a bone in pale rock
        c = mix(c, vec3(0.62, 0.56, 0.46), 0.45);
        vec2 dq = bl - (vec2(8.0) + (vec2(bh, bh2) - 0.5) * 2.0);
        float rad = length(dq), ang = atan(dq.y, dq.x);
        vec3 bone = vec3(0.93, 0.87, 0.72);
        if (bh < 0.55) {
          float sp = fract(rad * 0.36 - ang / 6.2832 + bh2), rib = fract(ang * 3.0 + rad * 0.2);
          float shell = 1.0 - smoothstep(5.8, 6.6, rad);
          vec3 sh = bone * (0.62 + 0.38 * smoothstep(0.0, 0.35, sp) * smoothstep(1.0, 0.6, sp)) * (0.85 + 0.15 * smoothstep(0.1, 0.0, abs(rib - 0.5) - 0.35));
          c = mix(c, sh, shell);
          c *= 1.0 - 0.45 * smoothstep(0.7, 0.0, abs(rad - 6.2)) * (1.0 - shell * 0.6);
        } else {
          vec2 a0 = vec2(3.5, 5.0 + 6.0 * bh2), a1 = vec2(12.5, 11.0 - 6.0 * bh2), ab = a1 - a0;
          float h = clamp(dot(bl - a0, ab) / dot(ab, ab), 0.0, 1.0);
          vec2 nrm = normalize(vec2(-ab.y, ab.x)) * 1.5;
          float dSeg = length(bl - a0 - ab * h) - 1.2;
          float dEnd = min(min(length(bl - a0 - nrm), length(bl - a0 + nrm)), min(length(bl - a1 - nrm), length(bl - a1 + nrm))) - 1.6;
          float dB = min(dSeg, dEnd);
          c = mix(c, bone * (0.8 + 0.2 * d0.b), 1.0 - smoothstep(-0.2, 0.4, dB));
          c *= 1.0 - 0.4 * smoothstep(0.9, 0.2, abs(dB - 0.5));
        }
        specK = 0.12;
      } else if (id > 24.5 && id < 25.5) {                                                    // gate armour: riveted plates with a glowing rune
        c = mix(vec3(0.13, 0.15, 0.19), vec3(0.32, 0.36, 0.44), d0.b) * (0.9 + 0.2 * d0.r);
        if (mod(bl.x - bl.y + 64.0, 8.0) < 1.0) c *= 0.7;                                    // hatching
        vec2 ro = bl - 8.0 - sign(bl - 8.0) * 5.6;                                             // offset from the nearest corner rivet
        float riv = 1.0 - smoothstep(1.0, 1.5, length(ro));
        c = mix(c, vec3(0.62, 0.64, 0.68), riv);
        n = normalize(n + vec3(ro * 0.55 * riv, 0.0)); diff = max(dot(n, L), 0.0);
        runeCol = p.y < 2500.0 ? vec3(0.3, 0.85, 1.0) : p.y < 4000.0 ? vec3(0.5, 1.0, 0.35) : vec3(1.0, 0.45, 0.12);
        rune = (1.0 - smoothstep(0.35, 0.9, abs(bl.y - 8.0))) * step(3.5, bl.x) * step(bl.x, 12.5) * (0.55 + 0.45 * sin(time * 2.4 + p.x * 0.03));
        c = mix(c, c * 0.3, 1.0 - smoothstep(0.9, 1.5, abs(bl.y - 8.0)));
        specK = 0.7; shin = 40.0;
      } else if (id > 26.5 && id < 27.5) {                                                    // stability node: a glowing core in a metal socket
        c = mix(vec3(0.08, 0.1, 0.12), vec3(0.24, 0.28, 0.32), d0.b) * (0.85 + 0.3 * d0.r);
        vec2 dq = bl - 8.0;
        float dia = abs(dq.x) + abs(dq.y);                                                     // a diamond-shaped core
        float beat = 0.5 + 0.5 * sin(time * 3.2 + bIdx.x * 0.7);
        float core = 1.0 - smoothstep(4.6, 5.4, dia);
        c = mix(c, mix(vec3(0.1, 0.75, 0.65), vec3(0.75, 1.0, 0.95), smoothstep(4.5, 0.5, dia)), core);
        runeCol = vec3(0.3, 1.0, 0.85);
        rune = core * (0.35 + 0.65 * beat) + (1.0 - smoothstep(0.3, 0.9, abs(dia - 6.6))) * 0.6 * beat;
        vec2 ro = dq - sign(dq) * 5.8;                                                         // corner bolts
        c = mix(c, vec3(0.55, 0.6, 0.62), 1.0 - smoothstep(0.8, 1.3, length(ro)));
        specK = 0.8; shin = 50.0;
      } else if (id > 25.5 && id < 26.5) {                                                    // sealed floor: black glass with a glowing ward
        c = mix(vec3(0.04, 0.035, 0.07), vec3(0.17, 0.14, 0.27), d0.b) * (0.8 + 0.4 * d0.r);
        vec2 fq = abs(fract(bl / 8.0) - 0.5);                                                  // cut facets, four per block
        float facet = max(fq.x, fq.y);
        n = normalize(n + vec3((fract(bl / 8.0) - 0.5) * 0.5, 0.0)); diff = max(dot(n, L), 0.0);
        c *= 0.8 + 0.35 * smoothstep(0.5, 0.38, facet);
        float wv = bl.y - 8.0 - 3.0 * sin(p.x * 0.196 + 1.3);                                // one wavy line right across the floor
        float pulse = 0.5 + 0.5 * sin(time * 1.7 - p.x * 0.012);
        runeCol = mix(vec3(0.25, 0.55, 1.0), vec3(0.55, 1.0, 0.95), pulse);
        rune = (1.0 - smoothstep(0.25, 0.9, abs(wv))) * (0.45 + 0.75 * pulse);
        rune += 0.35 * (1.0 - smoothstep(0.0, 0.5, abs(facet - 0.5))) * pulse * step(0.5, hash(bIdx + floor(bl / 8.0) * 7.0));
        specK = 1.2; shin = 80.0;
      }
      if (grassTop) c *= 0.9 + 0.25 * d0.r;

      // damage: the block cracks in steps; a fresh hit makes the cracks glow and grow
      vec4 wt4 = texelFetch(wearMap, lc >> 4, 0);
      vec2 wf = wt4.rg;
      int sCode = int(wt4.b * 255.0 + 0.5);                                                   // strain: level in bits 0-1, bit 4 = fin
      float w = wf.r, fl = wf.g;
      if (w > 0.0) {
        float stage = ceil(w * 7.0) / 7.0, grow = 1.0 - (pix ? 0.15 : 0.5) * fl;   // pixel art: cracks barely shrink on a hit
        c *= 1.0 - 0.25 * stage;
        vec2 cq = bl - (vec2(5.0) + 6.0 * vec2(bh2, bh));
        float aa = pix ? 0.02 : max(fwidth(pr.x), 0.03), crackA = 0.0, rimA = 0.0;
        int rays = 3 + int(stage * 4.0);
        for (int i = 0; i < 7; i++) {
          if (i >= rays) break;
          float fi = float(i);
          float a = 6.2832 * (fi / float(rays) + 0.25 * hash(bIdx + fi * 11.0));
          vec2 d = vec2(cos(a), sin(a));
          float along = dot(cq, d), across = cq.x * d.y - cq.y * d.x;
          float u = along * 0.45, uf = fract(u);
          vec2 sd = bIdx * 2.3 + vec2(0.0, fi * 7.0);
          float jag = (mix(hash(sd + vec2(floor(u), 0.0)), hash(sd + vec2(floor(u) + 1.0, 0.0)), uf * uf * (3.0 - 2.0 * uf)) - 0.5)
                      * 3.0 * min(1.0, along * 0.3);
          float len = stage * (8.0 + 8.0 * hash(bIdx + fi * 5.3)) * grow;
          float tip = smoothstep(len, len - 1.5, along) * step(-0.5, along);
          float dist = abs(across - jag), th = 0.25 + 0.4 * stage * (1.0 - clamp(along / len, 0.0, 1.0));
          if (pix) th = max(th, APX * 0.55);                                                  // pixel art: cracks one art pixel wide, never dashes
          crackA = max(crackA, tip * (1.0 - smoothstep(th - aa, th + aa, dist)));
          rimA = max(rimA, tip * (1.0 - smoothstep(th + 0.5 - aa, th + 1.1 + aa, dist)));
        }
        diff *= 1.0 - 0.6 * crackA;
        c = mix(c, c * 0.1, crackA);
        c *= 1.0 + 0.18 * (rimA - crackA);                                                    // lit lips of the fracture
        c += crackA * fl * vec3(1.0, 0.5, 0.15) * (pix ? 0.6 : 1.4);                          // a fresh fracture glows hot
      }

      vec3 col;
      if (glow) col = c * (0.78 + 0.3 * diff) + pow(max(dot(n, Hv), 0.0), 30.0) * 0.25;
      else if (pix) {
        // cavern light: dim and cool everywhere, bright where a ball or a blast lights it
        float amb = mix(0.95, 0.62, smoothstep(250.0, 2600.0, p.y));
        col = c * amb * (0.55 + 0.55 * diff) * mix(1.0, 0.75 + 0.5 * ao, plain ? 0.0 : 1.0);
        col += pow(max(dot(n, Hv), 0.0), shin) * specK * 0.6 * (plain ? 0.0 : 1.0);
        col = depthGrade(col, p.y);
        col += c * ballLight(p, vec3(0.0, 0.0, 1.0)) * 1.6 * (1.0 + pixRim);
        col += pixRim * c * 0.12;
      } else {
        col = c * (0.34 * ao + 0.9 * diff);
        col += pow(max(dot(n, Hv), 0.0), shin) * specK * (t == 6 ? mix(vec3(1.0), c * 1.6, 0.5) : vec3(1.0));
        col = depthGrade(col, p.y);
        // rim light on edges that face a cave or the shaft: cool blue up high, green in the mantle, ember red near the core
        vec4 lip = open * (1.0 - smoothstep(vec4(0.0), vec4(3.5), vec4(bl.x, e1.x, bl.y, e1.y)));
        float rim = max(max(lip.x, lip.y), max(lip.z, lip.w)) * (0.35 + 0.65 * max(lip.z, lip.x));
        vec3 rimCol = p.y < 1800.0 ? vec3(0.55, 0.75, 1.0) : p.y < 3600.0 ? vec3(0.45, 1.0, 0.75) : vec3(1.0, 0.45, 0.2);
        col += rimCol * rim * 0.16 * (0.4 + 0.6 * smoothstep(300.0, 1200.0, p.y));
        col += c * ballLight(p, n);
      }
      bool special = (id > 9.5 && id < 13.5) || (id > 20.5 && id < 24.5) || (id > 26.5 && id < 27.5);
      if ((id > 9.5 && id < 13.5) || (id > 22.5 && id < 23.5))
        col += 0.6 * step(0.995, hash(floor(p * 2.0) + floor(time * 4.0))) * d0.a;            // ore glints
      // zoomed far out: richer colours, and ore and finds light up so they still stand out
      vec3 lum = vec3(dot(col, vec3(0.3, 0.59, 0.11)));
      col = mix(col, mix(lum, col, 1.25), far * 0.6);
      if (special) col = mix(col, pal(id) * (1.05 + 0.25 * sin(time * 3.0 + bh * 6.0)), far * 0.6);
      // strain: rock that creaks (amber) or groans (red) under its load. A steady hairline along the face that gives
      // (the underside of a ceiling, the open sides of a fin) and a warm tint that, once it groans, breathes slowly
      // (0.8 Hz, 1.2 Hz when critical). Only a quantized level from the texture and the time uniform: no blink, no jitter
      int sLv = sCode & 3;
      if (sLv > 0) {
        vec3 sCol = sLv == 1 ? vec3(1.0, 0.70, 0.25) : vec3(1.0, 0.25, 0.15);
        float small = smoothstep(1.8, 2.2, px);                       // a block under about 8 screen pixels: no hairline, more tint
        float tint = mix(sLv == 1 ? 0.10 : sLv == 2 ? 0.22 : 0.30, sLv == 1 ? 0.18 : sLv == 2 ? 0.30 : 0.38, small);
        if (sLv == 2) tint *= 1.0 + 0.27 * sin(time * 5.03);
        else if (sLv == 3) tint *= 1.0 + 0.267 * sin(time * 7.54);
        col = mix(col, sCol * (0.45 + 0.8 * dot(col, vec3(0.3, 0.59, 0.11))), tint);   // keeps the grain of the rock
        float sd = (sCode & 16) != 0 ? min(mix(99.0, bl.x, step(0.5, open.x)), mix(99.0, e1.x, step(0.5, open.y))) : e1.y;
        float th = max(2.0 * APX, 1.5 * px), saa = pix ? 0.01 : 0.5 * px;
        col = mix(col, sCol, 0.9 * (1.0 - small) * (1.0 - smoothstep(th - saa, th + saa, sd)));
      }
      // fog of war: rock you haven't dug near sinks into the dark
      float fogK = fogLevel(p);
      if (fogK > 0.0) {
        float lumF = dot(col, vec3(0.3, 0.55, 0.15));
        col = mix(col, mix(vec3(lumF), col, 0.45) * (pix ? vec3(0.22, 0.24, 0.32) : vec3(0.26, 0.29, 0.36)), fogK * (pix ? 0.9 : 0.93));
      }
      // night and rain near the surface: darker, bluer, wet
      float sk = smoothstep(430.0, 170.0, p.y);
      col = mix(col, col * vec3(0.32, 0.38, 0.6), night.x * sk * (glow ? 0.3 : 1.0));
      col *= 1.0 - 0.18 * night.y * sk;
      col += rune * runeCol * 1.2;
      // the whole block flashes when hit (gates and seals only softly: balls rattle on them for a long time);
      // in pixel art a gentle brightening rather than a white wash, so a block under a stream of hits does not strobe
      float flK = (id > 24.5 && id < 26.5) ? 0.4 : 1.0;
      if (pix) col *= 1.0 + 0.25 * fl * flK;
      else col += fl * 0.2 * flK * vec3(1.0, 0.9, 0.75);
      outColor = vec4(col, 1.0);
      return;
    }

    // ---------- air: side wall, then shadow ----------
    bool sky = cell.y < texelFetch(surf, ivec2(int(cell.x), 0), 0).r * 255.0;
    if (style > 0.5) {                                              // cavern style: no side wall, a stepped pixel shadow
      if (sky) discard;
      vec2 cq = (floor(cell / APX) + 0.5) * APX;
      for (int k = 1; k <= 6; k++) {
        float hr = rawId(ivec2(floor(cq - DIR * float(k) * APX) - origin));
        if (hr <= 0.002 || liquid(floor(hr * 255.0 + 0.5))) continue;
        outColor = vec4(0.0, 0.0, 0.0, 0.66 * (1.0 - float(k - 1) / 6.0));
        return;
      }
      discard;
    }
    int last = sky ? SIDE : SIDE + SHADOW;
    for (int k = 1; k <= SIDE + SHADOW; k += k <= SIDE ? 1 : 2) {     // the shadow is soft: every other step is enough
      if (k > last) break;
      vec2 q = cell + 0.5 - DIR * float(k);
      ivec2 qi = ivec2(floor(q) - origin);
      float hr = rawId(qi);
      if (hr <= 0.002 || liquid(floor(hr * 255.0 + 0.5))) continue;
      if (k <= SIDE) {
        float hid = floor(hr * 255.0 + 0.5);
        vec3 c = pal(hid);
        // which face? if the cell above the previous sample is rock we are under a ceiling
        ivec2 prev = ivec2(floor(cell + 0.5 - DIR * float(k - 1)) - origin);
        float face = solid(prev - ivec2(0, 1)) > 0.5 ? 0.42 : 0.6;
        c *= face * (1.06 - 0.06 * float(k)) * (0.88 + 0.24 * hash(floor(q)));
        if (emissive(hid)) c = pal(hid) * (0.75 + 0.1 * face) + vec3(0.15, 0.05, 0.0);
        else c = depthGrade(c, cell.y) + c * ballLight(cell + 0.5, vec3(0.0, 0.0, 1.0)) * 0.8;
        // a thin dark line where the wall meets the back
        if (k == SIDE) c *= 0.75;
        outColor = vec4(c, 1.0);
        return;
      }
      float t = float(k - SIDE - 1) / float(SHADOW);
      outColor = vec4(0.0, 0.0, 0.0, 0.52 * (1.0 - t) * (1.0 - t * 0.3));
      return;
    }
    discard;
  }`;

// Depth pre-pass: marks solid rock in the depth buffer (no colour), drawn before everything else,
// so the costly cave backdrop is never shaded behind rock.
const PRE_FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D map; uniform vec2 origin;
  in vec2 vWorld; out vec4 outColor;
  void main() {
    vec2 p = vec2(vWorld.x, -vWorld.y);
    ivec2 lc = ivec2(floor(p) - origin);
    float id = floor(texelFetch(map, clamp(lc >> 4, ivec2(0), ivec2(15)), 0).r * 255.0 + 0.5);
    if (id < 0.5 || (id > 14.5 && id < 16.5) || p.x >= ${W}.0 || p.y >= ${H}.0) discard;
    outColor = vec4(0.0);
  }`;

// Bakes the per-material surface detail once (tileable 256×256 noise, so the terrain
// shader only has to look it up instead of computing noise for every pixel, every frame).
const BAKE_VERT = /* glsl */`void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const BAKE_FRAG = /* glsl */`
  precision highp float; precision highp int;
  out vec4 outColor;
  const float TS = 512.0;
  float hashI(vec2 i) {
    uvec2 v = uvec2(ivec2(i) + 65536) * 1664525u + 1013904223u;
    v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u;
    v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u;
    return float(v.x) * (1.0 / 4294967295.0);
  }
  // value noise that repeats every P lattice cells (so every tile when sampled at c / TS * P)
  float vn(vec2 p, vec2 P) {
    vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hashI(mod(i, P)), hashI(mod(i + vec2(1, 0), P)), u.x),
               mix(hashI(mod(i + vec2(0, 1), P)), hashI(mod(i + vec2(1, 1), P)), u.x), u.y);
  }
  float fbm(vec2 c, float P) {
    vec2 q = c / TS;
    return vn(q * P, vec2(P)) * 0.5 + vn(q * P * 2.0 + 17.0, vec2(P * 2.0)) * 0.25
         + vn(q * P * 4.0 + 41.0, vec2(P * 4.0)) * 0.15 + vn(q * P * 8.0 + 73.0, vec2(P * 8.0)) * 0.1;
  }
  vec3 voro(vec2 c, float P) {             // nearest, second nearest, and a random value of the nearest cell
    vec2 p = c / TS * P, i = floor(p), f = fract(p);
    float d1 = 8.0, d2 = 8.0, id = 0.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(x, y), k = mod(i + g, vec2(P));
      vec2 o = vec2(hashI(k), hashI(k + vec2(0.0, 977.0)));
      float d = length(g + o - f);
      if (d < d1) { d2 = d1; d1 = d; id = hashI(k + vec2(313.0, 0.0)); } else if (d < d2) d2 = d;
    }
    return vec3(d1, d2, id);
  }
  float fracture(vec2 c, float P, float w) { vec3 v = voro(c, P); return 1.0 - smoothstep(0.0, w, v.y - v.x); }
  void main() {
    ivec2 fc = ivec2(gl_FragCoord.xy);
    int t = fc.x / 512 + 4 * (fc.y / 512);
    vec2 c = vec2(fc % 512);
    float h = 0.5, g = 0.0, m1 = 0.5, m2 = 0.0, grain = hashI(c + vec2(500.0, 0.0));
    if (t == 0) {                                                   // grass: dense blades with light tips
      float b = vn(c / TS * vec2(300.0, 36.0), vec2(300.0, 36.0)), b2 = vn(c / TS * vec2(170.0, 22.0) + 5.0, vec2(170.0, 22.0));
      h = 0.3 + 0.7 * max(b, b2); m1 = h; m2 = smoothstep(0.78, 0.97, max(b, b2)) * 0.6;
    } else if (t == 1) {                                            // soil: crumbly dirt, grit and rounded pebbles
      float n = fbm(c, 16.0);
      vec3 clod = voro(c + 11.0, 20.0);                              // soft clumps of earth with dark gaps between
      float gap = 1.0 - smoothstep(0.0, 0.14, clod.y - clod.x);
      vec3 v = voro(c, 56.0);
      float peb = step(0.88, v.z) * (1.0 - smoothstep(0.2, 0.42, v.x)), dome = sqrt(max(0.0, 1.0 - v.x / 0.42));
      h = 0.15 + n * 0.45 + (clod.z - 0.5) * 0.14 + grain * 0.07 - gap * 0.3 + peb * (0.22 + 0.3 * dome);
      m1 = clamp(n * 1.15 - 0.05 + (clod.z - 0.5) * 0.45 + (grain - 0.5) * 0.2 - gap * 0.35, 0.0, 1.0); m2 = peb * (0.55 + 0.45 * v.z);
    } else if (t == 2) {                                            // clay: strata, fine grain, drying cracks
      float band = sin(c.y * (6.2831853 * 10.0 / TS) + fbm(c, 6.0) * 5.0);
      float crack = fracture(c, 14.0, 0.035), fine = vn(c / TS * 160.0, vec2(160.0));
      h = 0.55 + band * 0.15 + fine * 0.2 - crack * 0.5 + grain * 0.05;
      m1 = clamp(0.5 + 0.35 * band + (fine - 0.5) * 0.35 - crack * 0.4, 0.0, 1.0); m2 = smoothstep(0.75, 1.0, band) * 0.6;
    } else if (t == 3) {                                            // granite-like rock: mineral grains, hairline fractures
      vec3 v = voro(c, 110.0);
      float frac = fracture(c + 31.0, 9.0, 0.022), n = fbm(c, 20.0);
      h = 0.45 + n * 0.35 + (v.z - 0.5) * 0.15 - smoothstep(0.08, 0.0, v.y - v.x) * 0.12 - frac * 0.5;
      m1 = clamp(v.z * 0.8 + n * 0.4 - 0.1 - frac * 0.6, 0.0, 1.0); m2 = step(0.82, v.z) * 0.85 * (1.0 - frac);
    } else if (t == 4) {                                            // dark mantle rock with green crystals
      vec3 v = voro(c, 64.0);
      float frac = fracture(c + 77.0, 7.0, 0.028), n = fbm(c, 24.0);
      float xtal = step(0.74, v.z) * (1.0 - smoothstep(0.25, 0.45, v.x));
      h = 0.4 + n * 0.4 + xtal * 0.3 - frac * 0.45 + grain * 0.06;
      m1 = clamp(n - frac * 0.5, 0.0, 1.0); m2 = xtal;
    } else if (t == 5) { h = fbm(c, 13.0) * 0.6 + 0.2; g = fbm(c, 10.0); m1 = g; }   // molten iron
    else if (t == 6) {                                              // ore: stone matrix with metal nuggets
      vec3 v = voro(c, 40.0);
      float nug = step(0.45, v.z) * (1.0 - smoothstep(0.3, 0.5, v.x)), n = fbm(c, 30.0);
      h = 0.35 + n * 0.3 + nug * (0.35 + 0.35 * sqrt(max(0.0, 1.0 - v.x / 0.5))) - fracture(c, 8.0, 0.02) * 0.3;
      m1 = clamp(n + (grain - 0.5) * 0.3, 0.0, 1.0); m2 = nug;
    } else if (t == 7) {                                            // wood grain (crates, chests)
      float fib = vn(c / TS * vec2(4.0, 120.0), vec2(4.0, 120.0)) * 0.6 + vn(c / TS * vec2(10.0, 260.0), vec2(10.0, 260.0)) * 0.4;
      h = 0.4 + fib * 0.4; m1 = fib;
    } else if (t == 8) { h = fbm(c, 15.0) * 0.5 + 0.25; g = fbm(c, 13.0); m1 = g; }  // inner core
    else if (t == 9) {                                              // bedrock: rough, dark, fractured
      float frac = fracture(c, 10.0, 0.04), n = fbm(c, 40.0);
      h = n * 0.8 - frac * 0.4 + 0.1; m1 = n; m2 = step(0.9, grain) * 0.6;
    } else if (t == 10) {                                           // sand: fine grains and soft wind ripples
      float rip = sin(c.y * (6.2831853 * 24.0 / TS) + fbm(c, 8.0) * 4.0 + sin(c.x * (6.2831853 * 3.0 / TS)) * 2.0);
      float fine = vn(c / TS * 220.0, vec2(220.0));
      h = 0.5 + rip * 0.12 + fine * 0.18 + grain * 0.12;
      m1 = clamp(0.45 + rip * 0.2 + (fine - 0.5) * 0.4 + (grain - 0.5) * 0.3, 0.0, 1.0); m2 = step(0.93, grain) * 0.7;
    } else if (t == 11) {                                           // gravel: packed, rounded stones of mixed colour
      vec3 v = voro(c, 46.0);
      float dome = sqrt(max(0.0, 1.0 - v.x / max(0.05, v.y * 0.9)));
      float gap = smoothstep(0.02, 0.09, v.y - v.x);
      h = 0.15 + 0.75 * dome * gap + grain * 0.05;
      m1 = clamp(v.z + (grain - 0.5) * 0.2, 0.0, 1.0) * gap; m2 = step(0.8, v.z) * 0.7 * gap;
    }
    outColor = vec4(clamp(h, 0.0, 1.0), g, clamp(m1, 0.0, 1.0), clamp(m2, 0.0, 1.0));
  }`;

// Balls: one quad per ball, drawn as a lit sphere with a soft shadow and a warm
// glow that grows with depth; stretched a little along its velocity.
const BALL_VERT = /* glsl */`
  in vec4 aBall; in vec2 aVel;   // x, -y, radius, depth 0..1 / velocity (field units)
  uniform float minR;
  out vec2 vQ; out float vDepth; out float vFar; out float vFlash; out float vAux; flat out int vKind;
  void main() {
    if (int(aBall.w) == 10) {   // a pit prop: a block-wide quad as tall as the post (aBall.z = half its height, field px)
      float sx = max(1.0, minR * 0.9 / 8.0);              // zoomed far out it is drawn wider, so it never vanishes
      vQ = position.xy * vec2(8.0 * sx, aBall.z); vKind = 10; vDepth = fract(aBall.w); vFar = sx; vFlash = aVel.x; vAux = aBall.z;
      gl_Position = projectionMatrix * viewMatrix * vec4(aBall.x + vQ.x, aBall.y + vQ.y, 0.0, 1.0);
      return;
    }
    float r = max(aBall.z, minR);
    vFar = clamp(minR / max(aBall.z, 0.01) - 1.0, 0.0, 1.0);   // 1 when drawn at least twice its real size (zoomed far out)
    vFlash = aVel.x; vAux = aVel.y;   // cannons: flash, buried (1)
    vec2 q = position.xy * 3.2;
    vQ = q; vKind = int(aBall.w); vDepth = fract(aBall.w);
    vec2 v = vec2(aVel.x, -aVel.y); float sp = length(v);
    vec2 d = sp > 1.0 ? v / sp : vec2(1.0, 0.0), nrm = vec2(-d.y, d.x);
    float st = 1.0 + min(sp / 1400.0, 1.0) * 0.45;
    vec2 off = (d * dot(q, d) * st + nrm * dot(q, nrm) / sqrt(st)) * r;
    gl_Position = projectionMatrix * viewMatrix * vec4(aBall.x + off.x, aBall.y + off.y, 0.0, 1.0);
  }`;
const BALL_FRAG = /* glsl */`
  precision highp float;
  in vec2 vQ; in float vDepth; in float vFar; in float vFlash; in float vAux; flat in int vKind; uniform float time, style; out vec4 outColor;
  // colour that tells a kind apart at a glance: ball, bomb, drill, bomblet, magnet, splitter
  vec3 kindCol(int k) {
    return k == 1 || k == 3 ? vec3(1.0, 0.3, 0.18) : k == 2 ? vec3(0.35, 0.85, 1.0) : k == 4 ? vec3(1.0, 0.35, 0.55)
         : k == 5 ? vec3(0.45, 1.0, 0.4) : vec3(1.0, 0.9, 0.7);
  }
  vec4 over(vec4 top, vec4 bot) {
    float a = top.a + bot.a * (1.0 - top.a);
    return a > 0.0 ? vec4((top.rgb * top.a + bot.rgb * bot.a * (1.0 - top.a)) / a, a) : vec4(0.0);
  }
  void main() {
    float d = length(vQ);
    float aa = max(fwidth(d), 0.04);
    // glow
    float g = exp(-max(d - 1.0, 0.0) * 1.7) * (0.08 + 0.32 * vDepth) * (1.0 - smoothstep(2.4, 3.2, d));
    vec3 gc = vKind == 1 || vKind == 3 ? vec3(1.0, 0.35, 0.15) : vKind == 2 ? vec3(0.55, 0.85, 1.0)
            : vKind == 4 ? vec3(0.95, 0.35, 0.45) : vKind == 5 ? vec3(0.5, 1.0, 0.45) : vKind == 6 ? vec3(0.4, 0.9, 1.0)
            : vKind == 8 ? vec3(1.0, 0.55, 0.15) : mix(vec3(1.0, 0.85, 0.55), vec3(1.0, 0.55, 0.2), vDepth);
    if (vKind != 0) g = max(g, exp(-max(d - 1.0, 0.0) * 1.7) * 0.35 * (1.0 - smoothstep(2.4, 3.2, d)));
    if (vKind == 7) g = 0.0;
    if (vKind == 8) g = exp(-d * 1.4) * (0.75 + 0.25 * sin(time * 13.0 + vDepth * 40.0)) * (1.0 - smoothstep(2.4, 3.2, d));
    vec4 col = vec4(gc, g);
    if (vKind == 6) {                                     // auto-miner robot: a yellow body, a cyan eye and a drill below
      vec2 bq = abs(vQ - vec2(0.0, 0.15)) - vec2(0.75, 0.55);
      float box = length(max(bq, 0.0)) + min(max(bq.x, bq.y), 0.0) - 0.18;
      float a = 1.0 - smoothstep(-aa, aa, box);
      vec3 body = mix(vec3(0.95, 0.72, 0.12), vec3(0.55, 0.35, 0.05), smoothstep(0.2, -0.45, vQ.y));
      body = mix(body, vec3(0.18, 0.12, 0.05), smoothstep(-0.12, 0.0, box));
      float eye = 1.0 - smoothstep(0.16, 0.24, length(vQ - vec2(0.28, 0.32)));
      body = mix(body, vec3(0.6, 1.0, 1.0), eye);
      if (abs(vQ.y - 0.05) < 0.05 && abs(vQ.x) < 0.6) body *= 0.6;
      float drillA = 1.0 - smoothstep(-0.04, 0.04, max(abs(vQ.x) * 1.5 - (vQ.y + 1.15) * 0.75, vQ.y + 0.3));
      drillA *= step(-1.15, vQ.y);
      vec3 drillC = vec3(0.7, 0.75, 0.8) * (0.7 + 0.4 * step(0.5, fract(vQ.y * 4.0 + vQ.x * 2.0 - time * 8.0)));
      col = over(vec4(drillC, drillA), col);
      col = over(vec4(body, a), col);
      if (col.a < 0.003) discard;
      outColor = col; return;
    }
    if (vKind == 7) {                                     // a bat: flapping wings and two red eyes
      float flap = sin(time * 22.0 + vDepth * 60.0);
      float ax = abs(vQ.x);
      float wingY = 0.15 + flap * 0.45 * (ax - 0.25);
      float wing = step(0.25, ax) * step(ax, 1.45) * (1.0 - smoothstep(0.0, 0.08, abs(vQ.y - wingY) - (0.32 - 0.2 * ax) - 0.06 * sin(ax * 14.0)));
      float bodyA = 1.0 - smoothstep(0.34 - aa, 0.34 + aa, length(vQ * vec2(1.0, 0.8)));
      float ear = step(abs(ax - 0.17), 0.08) * step(0.2, vQ.y) * step(vQ.y, 0.48 - abs(ax - 0.17) * 2.0);
      float a = max(max(wing, bodyA), ear);
      vec3 c = vec3(0.13, 0.08, 0.12) * (0.8 + 0.4 * smoothstep(-0.3, 0.3, vQ.y));
      float eyes = 1.0 - smoothstep(0.05, 0.09, length(vec2(ax - 0.12, vQ.y - 0.08)));
      c = mix(c, vec3(1.0, 0.25, 0.2), eyes);
      col = vec4(c, a);
      if (col.a < 0.003) discard;
      outColor = col; return;
    }
    if (vKind == 10) {                                    // a pit prop: a timber post with a cap board under the rock and a sill
      // field pixels from the middle of the post (x squeezed back when zoomed far out); cavern style snaps to 2 px art pixels
      vec2 h = vec2(8.0, vAux), q = vec2(vQ.x / vFar, vQ.y);
      if (style > 0.5) q = (floor((q + h) / 2.0) + 0.5) * 2.0 - h;
      float ax = abs(q.x), top = h.y - q.y, bot = q.y + h.y;   // px from the middle, from the top, from the bottom
      bool cap = top <= 4.0 && ax <= 7.5, sill = bot <= 2.0 && ax <= 6.0, post = ax <= 3.5;
      if (!(cap || sill || post)) discard;
      vec3 c;
      if (cap || sill) {                                  // the boards: darker, lit on top, an outline round them
        c = vec3(0.5, 0.33, 0.16) * (cap && top <= 2.0 ? 1.15 : 1.0);
        if (cap ? (ax > 6.0 || top > 3.0) : (ax > 4.5)) c = vec3(0.17, 0.1, 0.05);
      } else {                                            // the post: lit from the left, a grain line, now and then a knot
        c = q.x < 0.0 ? vec3(0.66, 0.45, 0.24) : vec3(0.53, 0.35, 0.18);
        float y = q.y + vDepth * 37.0;
        if (q.x > 0.0 && q.x < 2.0 && fract(y / 10.0) < 0.25) c = vec3(0.42, 0.27, 0.13);
        if (q.x < 0.0 && q.x > -2.0 && abs(mod(y, 26.0) - 13.0) < 1.0) c = vec3(0.3, 0.19, 0.1);
        if (ax > 2.0) c = vec3(0.17, 0.1, 0.05);
      }
      outColor = vec4(c, 1.0); return;
    }
    if (vKind == 9) {                                     // a cannon: a steel mount with its barrel pointing down
      int wk = int(vDepth * 8.0 + 0.5);                  // which weapon it fires
      vec3 wc = kindCol(wk == 1 ? 2 : wk == 2 ? 5 : wk == 3 ? 1 : wk == 4 ? 4 : 0);
      vec2 bq = abs(vQ - vec2(0.0, 0.35)) - vec2(0.85, 0.5);
      float mount = length(max(bq, 0.0)) + min(max(bq.x, bq.y), 0.0) - 0.22;
      vec2 brq = abs(vQ - vec2(0.0, -0.55)) - vec2(0.3, 0.6);
      float barrel = length(max(brq, 0.0)) + min(max(brq.x, brq.y), 0.0) - 0.05;
      float sh = min(mount, barrel);
      float a = 1.0 - smoothstep(-aa, aa, sh);
      vec3 c = mix(vec3(0.62, 0.68, 0.78), vec3(0.22, 0.25, 0.32), smoothstep(0.8, -1.2, vQ.y));
      c *= 0.85 + 0.3 * smoothstep(0.3, -0.3, vQ.x);                                       // lit from the left
      c = mix(c, wc, (1.0 - smoothstep(0.08, 0.16, abs(vQ.y - 0.35))) * step(abs(vQ.x), 0.85));   // weapon colour band
      c = mix(c, vec3(0.06, 0.07, 0.1), smoothstep(-0.1, 0.0, sh));                         // outline
      float muzzle = exp(-length(vQ - vec2(0.0, -1.25)) * 3.0) * vFlash * 7.0;
      if (vAux > 0.5) {                                   // buried: dim, no glow, and a pick that says 'dig me out'
        c *= 0.45;
        vec2 p = vQ - vec2(0.0, 0.2);
        vec2 h0 = vec2(-0.5, -0.5), h1 = vec2(0.4, 0.4);                     // the handle
        float hd = length(p - h0 - (h1 - h0) * clamp(dot(p - h0, h1 - h0) / dot(h1 - h0, h1 - h0), 0.0, 1.0)) - 0.08;
        vec2 cc = p - vec2(-0.25, -0.25);                                    // the head: an arc across the handle's end
        float hr = max(max(abs(length(cc) - 0.95) - 0.1, abs(dot(cc, vec2(0.7071, -0.7071))) - 0.6), -dot(cc, vec2(0.7071)));
        float pick = min(hd, hr);
        float pa = 1.0 - smoothstep(-aa, aa, pick);
        vec3 pc = mix(vec3(1.0, 0.78, 0.35), vec3(0.75, 0.5, 0.25), step(hd, hr));
        col = over(vec4(mix(vec3(0.05), pc, 1.0 - smoothstep(-0.07, 0.0, pick)), 1.0 - smoothstep(-aa, aa, pick - 0.07)), vec4(c, a));
        if (col.a < 0.003) discard;
        outColor = col; return;
      }
      col = over(vec4(c, a), vec4(wc, (0.22 + 0.3 * vFar) * exp(-max(sh, 0.0) * 2.0) * (1.0 - smoothstep(2.4, 3.2, d))));
      col = over(vec4(vec3(1.0, 0.85, 0.5), clamp(muzzle, 0.0, 1.0)), col);
      if (col.a < 0.003) discard;
      outColor = col; return;
    }
    if (vKind == 8) {                                     // an ember wisp: a flickering spark of fire
      float core = 1.0 - smoothstep(0.25, 0.75, d + 0.1 * sin(atan(vQ.y, vQ.x) * 5.0 + time * 9.0));
      col = over(vec4(mix(vec3(1.0, 0.5, 0.1), vec3(1.0, 0.95, 0.7), core), core), col);
      if (col.a < 0.003) discard;
      outColor = col; return;
    }
    // zoomed far out: a coloured ring and halo per kind, so a bomb never looks like a ball
    if (vFar > 0.0 && vKind != 0) {
      vec3 kc = kindCol(vKind);
      float ring = (1.0 - smoothstep(0.14, 0.24, abs(d - 1.45))) * vFar;
      if (vKind == 1 || vKind == 3) ring *= 0.55 + 0.45 * step(0.5, fract(time * 3.0));     // bombs blink
      col = over(vec4(kc, ring), col);
      col = over(vec4(kc, 0.25 * vFar * exp(-max(d - 1.0, 0.0) * 1.2) * (1.0 - smoothstep(2.4, 3.2, d))), col);
    }
    // shadow, down and to the right
    float ds = length(vQ - vec2(0.5, -0.65));
    col = over(vec4(0.0, 0.0, 0.0, (1.0 - smoothstep(0.7, 1.15, ds)) * 0.5 * (1.0 - vFar)), col);
    // sphere
    if (d < 1.0 + aa) {
      float z = sqrt(max(0.0, 1.0 - d * d));
      vec3 n = vec3(vQ, z), L = normalize(vec3(-0.5, 0.65, 0.6));
      float diff = max(dot(n, L), 0.0);
      vec3 base = vec3(1.0, 0.95, 0.83);
      if (vKind == 1 || vKind == 3) {                       // bomb: dark iron with a blinking red light
        base = vec3(0.2, 0.18, 0.22);
        if (length(vQ - vec2(0.15, 0.35)) < 0.28) base = vec3(1.0, 0.2, 0.1) * (0.6 + 0.8 * step(0.5, fract(time * 4.0)));
      } else if (vKind == 4) {                              // magnet: red and steel halves, a bright band between
        base = vQ.x < -0.08 ? vec3(0.9, 0.16, 0.2) : vQ.x > 0.08 ? vec3(0.72, 0.76, 0.82) : vec3(1.0, 0.95, 0.9);
      } else if (vKind == 5) {                              // splitter: a green shell in three parts, about to burst
        float sa = fract(atan(vQ.y, vQ.x) / 6.2832 * 3.0 + time * 0.8);
        base = vec3(0.32, 0.78, 0.3) * (0.85 + 0.25 * d);
        if (abs(sa - 0.5) > 0.46 && d > 0.25) base = vec3(0.08, 0.22, 0.07);
        if (d < 0.25) base = vec3(0.85, 1.0, 0.6);
      } else if (vKind == 2) {                              // drill: steel with a spinning spiral
        base = vec3(0.62, 0.7, 0.78) * (0.75 + 0.35 * step(0.5, fract(atan(vQ.y, vQ.x) / 6.2832 * 3.0 + length(vQ) * 1.5 - time * 6.0)));
      }
      if (vKind != 0) base = mix(base, kindCol(vKind), vFar * 0.75);   // far out: the shell takes the kind's colour
      vec3 c = base * (0.32 + 0.82 * diff);
      c += pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 28.0) * 0.7;
      c = mix(c, vec3(0.18, 0.1, 0.05), smoothstep(0.82, 1.0, d) * 0.85);   // dark outline
      col = over(vec4(c, 1.0 - smoothstep(1.0 - aa, 1.0 + aa, d)), col);
    }
    if (col.a < 0.003) discard;
    outColor = col;
  }`;

// debris: little square chips lit like cubes
const DEBRIS_VERT = /* glsl */`
  attribute vec3 color; uniform float size; varying vec3 vCol;
  void main() { vCol = color; gl_PointSize = size; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const DEBRIS_FRAG = /* glsl */`
  varying vec3 vCol;
  void main() {
    vec2 p = gl_PointCoord;
    float s = (p.x < 0.3 || p.y < 0.3) ? 1.3 : (p.x > 0.72 || p.y > 0.72) ? 0.55 : 1.0;
    gl_FragColor = vec4(vCol * s, 1.0);
  }`;

// light colour of each kind of ball: ball, bomb, drill, bomblet, magnet, splitter
const LIGHT_COL = [[1.0, 0.78, 0.5], [1.0, 0.4, 0.15], [0.5, 0.85, 1.0], [1.0, 0.45, 0.2], [1.0, 0.4, 0.5], [0.55, 1.0, 0.5]];

function byteTex(data, w, h) {
  const t = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.generateMipmaps = false; t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Lights that follow balls. A ball keeps its slot while it stays among the nearest (with some
 *  hysteresis), new lights fade in, and a light whose ball died or lost its place fades out where it
 *  was, so pools of light never pop on or off in one frame. */
class LightSlots {
  constructor(n) {
    this.n = n;
    this.uid = new Uint32Array(n);    // ball uid in this slot, 0: free
    this.w = new Float32Array(n);     // fade, 0..1
    this.on = new Uint8Array(n);      // its ball is still chosen this frame
    this.x = new Float32Array(n); this.y = new Float32Array(n);
    this.kind = new Uint8Array(n); this.r = new Float32Array(n); this.sp = new Float32Array(n);
    this.cand = new Int32Array(n); this.cd = new Float32Array(n);
    this.map = new Map();
  }

  /** Chooses up to `max` balls nearest (cx, cy) inside the box ±hw, ±hh (and below minY) and fades the slots. */
  update(b, cx, cy, hw, hh, max, minY, dt, fadeIn = 0.12, fadeOut = 0.2) {
    const n = this.n, uid = this.uid, on = this.on, cand = this.cand, cd = this.cd, map = this.map;
    max = Math.min(max, n);
    map.clear();
    for (let k = 0; k < n; k++) if (uid[k]) map.set(uid[k], k);
    let m = 0;
    for (let i = 0; i < b.n && max > 0; i++) {
      const dx = b.px[i] - cx, dy = b.py[i] - cy;
      if (dx > hw || dx < -hw || dy > hh || dy < -hh || b.py[i] < minY) continue;
      let d = dx * dx + dy * dy;
      const k0 = map.get(b.uid[i]);
      if (k0 !== undefined && this.w[k0] > 0 && this.on[k0]) d *= 0.6;   // hysteresis: it keeps its light unless another is clearly nearer
      if (m === max && d >= cd[max - 1]) continue;
      let k = m < max ? m++ : max - 1;
      while (k > 0 && cd[k - 1] > d) { cd[k] = cd[k - 1]; cand[k] = cand[k - 1]; k--; }
      cd[k] = d; cand[k] = i;
    }
    on.fill(0);
    // chosen balls that already have a slot keep it
    for (let j = 0; j < m; j++) { const k = map.get(b.uid[cand[j]]); if (k !== undefined) { on[k] = 1; cand[j] = -1 - cand[j]; } }
    // the others take a free slot, or one whose light has (almost) faded out. A light that is still bright is
    // never taken over: the new ball waits a few frames for it, so no light ever goes out in one frame
    for (let j = 0; j < m; j++) {
      if (cand[j] < 0) { cand[j] = -1 - cand[j]; continue; }
      let k = -1, lw = 2;
      for (let s = 0; s < n; s++) if (!on[s] && (uid[s] === 0 ? -1 : this.w[s]) < lw) { lw = uid[s] === 0 ? -1 : this.w[s]; k = s; }
      if (k < 0 || lw > 0.08) continue;
      uid[k] = b.uid[cand[j]]; this.w[k] = 0; on[k] = 1;
    }
    map.clear();
    for (let j = 0; j < m; j++) map.set(b.uid[cand[j]], cand[j]);
    for (let k = 0; k < n; k++) {
      if (!uid[k]) continue;
      if (on[k]) {
        const i = map.get(uid[k]);
        this.x[k] = b.px[i]; this.y[k] = b.py[i]; this.kind[k] = b.kind[i]; this.r[k] = b.r[i];
        this.sp[k] = Math.hypot(b.vx[i], b.vy[i]);
        this.w[k] = Math.min(1, this.w[k] + dt / fadeIn);
      } else {
        this.w[k] = Math.max(0, this.w[k] - dt / fadeOut);
        this.sp[k] = 0;
        if (this.w[k] <= 0) uid[k] = 0;
      }
    }
  }
}

export class View {
  constructor(canvas, game) {
    this.game = game;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    // resolution adapts to the device: starts at the screen's own (max 2) and steps down if frames get slow
    // (phones start lighter: their screens are dense and their GPUs smaller)
    const phone = window.matchMedia?.('(pointer: coarse)').matches;
    this.maxRatio = Math.min(window.devicePixelRatio || 1, phone ? 1.5 : 2);
    this.minRatio = 0.5;
    this.renderer.setPixelRatio(phone ? Math.min(this.maxRatio, 1) : this.maxRatio);
    this.adaptive = true;      // set by the game loop: only while playing
    this.autoQuality = true;   // the Quality setting: Auto, or a fixed level
    this.shakeOn = true;       // Screen shake setting
    this.particles = 1;        // Particles setting: 0 off, 0.35 low, 1 full
    this.perf = { t: 0, frames: 0, good: 0 };
    this.renderer.setClearColor(0x120c09);
    this.renderer.sortObjects = true;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
    this.camera.position.z = 5;
    this.camX = W / 2; this.camY = 400; this.zoom = 0.5;

    this.back = makeBackground(game.gen, game.seed, SKY_ABOVE);
    this.back.group.traverse((o) => { if (o.isMesh) o.renderOrder = ORDER.back + (o.renderOrder || 0) * 0.01; });
    this.scene.add(this.back.group);

    // palette: material id → color (raw sRGB bytes, the custom shaders skip color management)
    const pal = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const c = COLOR[i];
      pal[i * 4] = (c >> 16) & 255; pal[i * 4 + 1] = (c >> 8) & 255; pal[i * 4 + 2] = c & 255; pal[i * 4 + 3] = 255;
    }
    const palette = new THREE.DataTexture(pal, 256, 1, THREE.RGBAFormat);
    palette.needsUpdate = true;
    this.time = { value: 0 };
    // up to 8 flying balls near the middle of the screen light up the rock around them
    this.lights = { value: Array.from({ length: 8 }, () => new THREE.Vector4()) };
    this.lightCol = { value: Array.from({ length: 8 }, () => new THREE.Vector3()) };
    this.lightOn = true;
    this.rockSlots = new LightSlots(8);
    this.detail = { value: 1 };
    this.style = { value: 1 };     // 1 = cavern pixel art, 0 = classic

    // bake the surface detail atlas once
    const detailRT = new THREE.WebGLRenderTarget(2048, 1536, {
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: true,
    });
    const bakeScene = new THREE.Scene();
    const bakeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG, depthTest: false, depthWrite: false,
    }));
    bakeQuad.frustumCulled = false;
    bakeScene.add(bakeQuad);
    this.renderer.setRenderTarget(detailRT);
    this.renderer.render(bakeScene, this.camera);
    this.renderer.setRenderTarget(null);
    bakeQuad.geometry.dispose(); bakeQuad.material.dispose();

    // the ground line, so shadows never fall on the sky
    const surf = new Uint8Array(W);
    for (let x = 0; x < W; x++) surf[x] = Math.min(255, Math.floor(game.gen.column(x)[0]));
    const surfTex = byteTex(surf, W, 1);
    // stand-ins for "outside the field": open sky above, solid rock elsewhere
    const airTex = byteTex(new Uint8Array(BPC * BPC), BPC, BPC);
    const rockTex = byteTex(new Uint8Array(BPC * BPC).fill(254), BPC, BPC);

    // one mesh + two small textures per chunk: material (1 byte per block) and wear (4 bytes per block)
    const geo = new THREE.PlaneGeometry(CS, CS);
    this.chunkTex = []; this.chunkMesh = []; this.wearTex = []; this.host = new Uint8Array(BW * BH);
    for (let ci = 0; ci < CX * CY; ci++) {
      this.chunkTex.push(byteTex(new Uint8Array(BPC * BPC), BPC, BPC)); // one texel per block
      // per block: R cracks, G hit flash, B strain code (level 0-3 in bits 0-1, bit 4 = fin), A unused
      const wt = new THREE.DataTexture(new Uint8Array(BPC * BPC * 4), BPC, BPC, THREE.RGBAFormat, THREE.UnsignedByteType);
      wt.magFilter = wt.minFilter = THREE.NearestFilter; wt.generateMipmaps = false; wt.unpackAlignment = 4; wt.needsUpdate = true;
      this.wearTex.push(wt);
    }
    for (let ci = 0; ci < CX * CY; ci++) {
      const cx = ci % CX, cy = (ci / CX) | 0;
      const at = (dx, dy, outside) => {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || x >= CX || y < 0 || y >= CY) return outside(x, y);
        return this.chunkTex[y * CX + x];
      };
      const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG,
        transparent: true, depthTest: false, depthWrite: false,
        uniforms: {
          map: { value: this.chunkTex[ci] },
          mapL: { value: at(-1, 0, () => rockTex) },
          mapR: { value: at(1, 0, () => rockTex) },
          mapU: { value: at(0, -1, () => airTex) },
          mapD: { value: at(0, 1, () => rockTex) },
          mapUL: { value: at(-1, -1, (x, y) => (y < 0 ? airTex : rockTex)) },
          wearMap: { value: this.wearTex[ci] }, palette: { value: palette }, surf: { value: surfTex },
          detailMap: { value: detailRT.texture },
          origin: { value: new THREE.Vector2(cx * CS, cy * CS) }, time: this.time, detail: this.detail, style: this.style, night: this.back.night,
          lights: this.lights, lightCol: this.lightCol,
        },
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(cx * CS + CS / 2, -(cy * CS + CS / 2), 0);
      mesh.renderOrder = ORDER.terrain;
      mesh.visible = false;
      const pre = new THREE.Mesh(geo, new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: PRE_FRAG, colorWrite: false, depthWrite: true, depthTest: true,
        uniforms: { map: mat.uniforms.map, origin: mat.uniforms.origin },
      }));
      pre.position.z = 1; // in front of the backdrop (z 0); opaque, so three.js draws it before every see-through layer
      mesh.add(pre);
      this.scene.add(mesh);
      this.chunkMesh.push(mesh);
    }

    // balls: instanced quads with their own position/velocity attributes
    const max = game.balls.px.length + 48; // + props, robots, cannons and critters, drawn by the same shader
    const quad = new THREE.PlaneGeometry(2, 2);
    const bg = new THREE.InstancedBufferGeometry();
    bg.index = quad.index;
    bg.setAttribute('position', quad.attributes.position);
    this.ballAttr = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.velAttr = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2).setUsage(THREE.DynamicDrawUsage);
    bg.setAttribute('aBall', this.ballAttr);
    bg.setAttribute('aVel', this.velAttr);
    bg.instanceCount = 0;
    this.minR = { value: 1 };
    this.ballMesh = new THREE.Mesh(bg, new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: BALL_VERT, fragmentShader: BALL_FRAG,
      uniforms: { minR: this.minR, time: this.time, style: this.style }, transparent: true, depthTest: false, depthWrite: false,
    }));
    this.ballMesh.frustumCulled = false;
    this.ballMesh.renderOrder = ORDER.balls;
    this.scene.add(this.ballMesh);

    // cannon guides: a faint line from each cannon down to the rock it fires at
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(16 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.guides = new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.35, depthTest: false, depthWrite: false }));
    this.guides.frustumCulled = false; this.guides.renderOrder = ORDER.balls - 0.5;
    this.scene.add(this.guides);

    // debris: ring buffer of points
    this.debrisMax = 8000;
    this.dPos = new Float32Array(this.debrisMax * 3).fill(-1e6);
    this.dVel = new Float32Array(this.debrisMax * 2);
    this.dLife = new Float32Array(this.debrisMax);
    this.dCol = new Float32Array(this.debrisMax * 3);
    this.dNext = 0;
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(this.dPos, 3).setUsage(THREE.DynamicDrawUsage));
    dg.setAttribute('color', new THREE.BufferAttribute(this.dCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.debrisSize = { value: 2 };
    this.debris = new THREE.Points(dg, new THREE.ShaderMaterial({
      vertexShader: DEBRIS_VERT, fragmentShader: DEBRIS_FRAG, uniforms: { size: this.debrisSize },
      transparent: true, depthTest: false, depthWrite: false,
    }));
    this.debris.frustumCulled = false;
    this.debris.renderOrder = ORDER.debris;
    this.scene.add(this.debris);
    // laser beams: one glowing quad per burning column
    const beamMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { time: this.time, alpha: { value: 1 } },
      vertexShader: /* glsl */`out vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        precision highp float; in vec2 vUv; uniform float time, alpha; out vec4 outColor;
        void main() {
          float x = abs(vUv.x - 0.5) * 2.0;
          float flick = 0.85 + 0.15 * sin(time * 50.0 + vUv.y * 40.0);
          float core = exp(-x * x * 40.0), glow = exp(-x * x * 4.0);
          float ripple = 0.5 + 0.5 * sin(vUv.y * 120.0 - time * 30.0);
          vec3 c = vec3(1.0, 0.25, 0.45) * glow * (0.55 + 0.25 * ripple) + vec3(1.0, 0.95, 1.0) * core;
          outColor = vec4(c * flick * alpha, 1.0);
        }`,
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.beams = [];
    const beamGeo = new THREE.PlaneGeometry(1, 1);
    for (let k = 0; k < 12; k++) {
      const m = new THREE.Mesh(beamGeo, beamMat.clone());
      m.material.uniforms.time = this.time;
      m.visible = false; m.frustumCulled = false; m.renderOrder = ORDER.flash + 0.5;
      this.scene.add(m); this.beams.push(m);
    }

    // fx: flashes and dust puffs as soft round points (size in field pixels)
    this.fxMax = 2000;
    const fg = View.pointGeometry(this.fxMax);
    this.fxScale = { value: 1 };
    this.fx = new THREE.Points(fg, new THREE.ShaderMaterial({
      uniforms: { scale: this.fxScale },
      vertexShader: /* glsl */`
        attribute float size; attribute float alpha; varying vec3 vCol; varying float vA; uniform float scale;
        void main() { vCol = color; vA = alpha; gl_PointSize = size * scale; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        varying vec3 vCol; varying float vA;
        void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; gl_FragColor = vec4(vCol, vA * (1.0 - d * d)); }`,
      vertexColors: true, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.fx.frustumCulled = false;
    this.fx.renderOrder = ORDER.flash;
    this.scene.add(this.fx);
    this.dust = new THREE.Points(View.pointGeometry(1500), this.fx.material.clone());
    this.dust.material.blending = THREE.NormalBlending;
    this.dust.material.uniforms.scale = this.fxScale;
    this.dust.frustumCulled = false;
    this.dust.renderOrder = ORDER.dust;
    this.scene.add(this.dust);
    this.dustState = this.makePool(this.dust.geometry, 1500);
    this.flashState = this.makePool(fg, this.fxMax);

    // raw sRGB 0..1 for the custom shaders (they skip color management)
    this.rawColors = [];
    for (let i = 0; i < 256; i++) { const c = COLOR[i]; this.rawColors.push([(c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255]); }

    this.shake = 0;
    this.lens = null; // { sx, sy, size, zoom, px, py } when the magnifier is on
    this.lensCam = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
    this.lensCam.position.z = 5;
  }

  static pointGeometry(n) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3).fill(-1e6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(n), 1).setUsage(THREE.DynamicDrawUsage));
    return g;
  }

  makePool(geo, n) {
    return {
      geo, n, next: 0,
      pos: geo.attributes.position.array, col: geo.attributes.color.array,
      size: geo.attributes.size.array, alpha: geo.attributes.alpha.array,
      life: new Float32Array(n), max: new Float32Array(n), s0: new Float32Array(n), s1: new Float32Array(n),
      a0: new Float32Array(n), vy: new Float32Array(n),
    };
  }

  /** A few grains falling from the bottom of a cracked block (side -1 / 1: off its left / right face instead;
   *  lift brightens them, so grit from groaning rock shows against the dark of the cave). */
  crumble(ci, bi, side = 0, lift = 0) {
    const x0 = (ci % CX) * CS + (bi & 15) * 16, y0 = ((ci / CX) | 0) * CS + (bi >> 4) * 16;
    const id = this.game.field.get(x0, y0);
    if (!id) return;
    const c = this.rawColors[id];
    for (let n = 0; n < 2; n++) {
      const k = this.dNext; this.dNext = (k + 1) % this.debrisMax;
      if (side) { this.dPos[k * 3] = x0 + (side < 0 ? -1 : 17); this.dPos[k * 3 + 1] = -(y0 + 2 + Math.random() * 12); }
      else { this.dPos[k * 3] = x0 + 2 + Math.random() * 12; this.dPos[k * 3 + 1] = -(y0 + 15); }
      this.dPos[k * 3 + 2] = 0;   // the pool starts at z = -1e6 (outside the camera's depth range): bring the grain in
      this.dVel[k * 2] = (Math.random() - 0.5) * 20; this.dVel[k * 2 + 1] = -Math.random() * 30;
      this.dLife[k] = 0.5 + Math.random() * 0.6;
      const sh = 0.6 + Math.random() * 0.4 + lift;
      this.dCol[k * 3] = c[0] * sh + lift * 0.3; this.dCol[k * 3 + 1] = c[1] * sh + lift * 0.25; this.dCol[k * 3 + 2] = c[2] * sh + lift * 0.2;
    }
  }

  /** A ring of flashes and chunky sparks in one colour (chests, crystals). With dust = true the bloom is
   *  a soft, normally blended puff instead of an additive flash (rubble landing, steam), so chains of them
   *  never blink the screen. Additive blooms are capped at 3 per 1/20 s (one settle tick). */
  burst(x, y, c, n, dust = false) {
    const t = this.time.value;
    if (t - (this.burstT ?? -1) >= 0.05) { this.burstT = t; this.burstN = 0; }
    if (dust) this.spawnFx(this.dustState, x, y, c[0], c[1], c[2], 8, 34, 0.35, 0.6, 12);
    else if (this.burstN++ < 3) this.spawnFx(this.flashState, x, y, c[0], c[1], c[2], 10, 90, 1.0, 0.45);
    else this.spawnFx(this.dustState, x, y, c[0], c[1], c[2], 10, 50, 0.35, 0.5, 8);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2, sp = 140 + Math.random() * 220;
      const d = this.dNext; this.dNext = (d + 1) % this.debrisMax;
      this.dPos[d * 3] = x; this.dPos[d * 3 + 1] = -y;
      this.dVel[d * 2] = Math.cos(a) * sp; this.dVel[d * 2 + 1] = Math.sin(a) * sp + 120;
      this.dLife[d] = 0.6 + Math.random() * 0.5;
      this.dCol[d * 3] = c[0]; this.dCol[d * 3 + 1] = c[1]; this.dCol[d * 3 + 2] = c[2];
    }
  }

  /** One soft point: grows from size s0 to s1 and fades out over `life` seconds. */
  spawnFx(p, x, y, r, g, b, s0, s1, a0, life, vy = 0) {
    if (this.reduceFlash) { a0 *= 0.4; s1 *= 0.7; }   // comfort setting: softer flashes
    const k = p.next; p.next = (k + 1) % p.n;
    p.pos[k * 3] = x; p.pos[k * 3 + 1] = -y; p.pos[k * 3 + 2] = 0;
    p.col[k * 3] = r; p.col[k * 3 + 1] = g; p.col[k * 3 + 2] = b;
    p.s0[k] = s0; p.s1[k] = s1; p.a0[k] = a0; p.life[k] = life; p.max[k] = life; p.vy[k] = vy;
  }

  updatePool(p, dt) {
    for (let k = 0; k < p.n; k++) {
      if (p.life[k] <= 0) continue;
      p.life[k] -= dt;
      if (p.life[k] <= 0) { p.pos[k * 3 + 1] = -1e6; p.alpha[k] = 0; continue; }
      const t = 1 - p.life[k] / p.max[k];
      p.size[k] = p.s0[k] + (p.s1[k] - p.s0[k]) * Math.sqrt(t);
      p.alpha[k] = p.a0[k] * (1 - t);
      p.pos[k * 3 + 1] += p.vy[k] * dt;
    }
    const a = p.geo.attributes;
    a.position.needsUpdate = a.color.needsUpdate = a.size.needsUpdate = a.alpha.needsUpdate = true;
  }

  resize(w, h) {
    this.w = w; this.h = h;
    this.renderer.setSize(w, h, false);
    this.clampCamera();
    // setSize clears the canvas: draw again right away, so a layout change never shows an empty frame
    if (this.drawn) this.redraw();
  }

  /** Places the camera (with shake offset sx, sy in field px), snapped to whole device pixels so the
   *  pixel art does not shimmer as the camera moves. */
  placeCamera(sx = 0, sy = 0) {
    const hw = this.w / 2 / this.zoom, hh = this.h / 2 / this.zoom, cam = this.camera;
    const s = this.zoom * this.renderer.getPixelRatio();
    cam.left = -hw; cam.right = hw; cam.top = hh; cam.bottom = -hh;
    const left = Math.round((this.camX + sx - hw) * s) / s, top = Math.round((this.camY - sy - hh) * s) / s;
    cam.position.set(left + hw, -(top + hh), 5);
    cam.updateProjectionMatrix();
    return [hw, hh];
  }

  /** Draws the current state again without advancing anything (after a resize). */
  redraw() {
    this.placeCamera(this.shakeX || 0, this.shakeY || 0);
    this.setScale(this.zoom);
    this.renderer.render(this.scene, this.camera);
    if (this.lens) this.renderLens();
  }

  /** Screen position inside the canvas → field coordinates. */
  toField(sx, sy) {
    return [this.camX + (sx - this.w / 2) / this.zoom, this.camY + (sy - this.h / 2) / this.zoom];
  }

  setZoom(z, sx = this.w / 2, sy = this.h / 2) {
    const [fx, fy] = this.toField(sx, sy);
    this.zoom = Math.min(MAX_ZOOM, Math.max(this.minZoom(), z));
    this.camX = fx - (sx - this.w / 2) / this.zoom;
    this.camY = fy - (sy - this.h / 2) / this.zoom;
    this.clampCamera();
  }
  minZoom() { return Math.min(0.25, (this.w / (W + 120))); }
  fitWidth() { return Math.min(1.2, this.w / (W + 60)); }
  startZoom() { return Math.max(this.fitWidth(), Math.min(1, this.w / 700)); }

  clampCamera() {
    if (!this.w) return;
    const hw = this.w / 2 / this.zoom, hh = this.h / 2 / this.zoom;
    this.camX = hw * 2 >= W + 60 ? W / 2 : Math.min(W + 30 - hw, Math.max(-30 + hw, this.camX));
    this.camY = Math.min(H + 60 - hh, Math.max(-SKY_ABOVE + hh, this.camY));
  }

  /** Per-zoom settings: fine bumps fade out when zoomed far out (they would only shimmer). */
  setScale(zoom) {
    const pr = this.renderer.getPixelRatio();
    this.detail.value = Math.min(1, Math.max(0, (zoom * pr - 0.45) / 0.9));
    this.fxScale.value = zoom * pr;
    this.minR.value = 4.5 / zoom; // a ball is never drawn smaller than 9 screen pixels across
    this.debrisSize.value = Math.max(2, Math.min(30, zoom * 4.5)) * pr;
  }

  /** Quality setting: 'auto' adapts; 'high', 'medium' and 'low' fix the render resolution. */
  setQuality(q) {
    this.autoQuality = q === 'auto';
    // presets: resolution cap, how many balls light the rock, and a cap on cosmetic particles.
    // Low still looks designed: full resolution up to 1×, just fewer lights and particles.
    this.lightMax = q === 'low' ? 2 : q === 'medium' ? 4 : 8;
    this.fxBudget = q === 'low' ? 0.35 : q === 'medium' ? 0.7 : 1;
    const r = q === 'high' ? Math.min(2, this.maxRatio) : q === 'medium' ? Math.min(1.5, this.maxRatio) : q === 'low' ? Math.min(1, this.maxRatio) : null;
    if (r && r !== this.renderer.getPixelRatio()) { this.renderer.setPixelRatio(r); if (this.w) this.renderer.setSize(this.w, this.h, false); }
    this.perf.t = 0; this.perf.frames = 0; this.perf.good = 0;
  }

  /** Lowers the render resolution when the frame rate drops, and raises it again when there is room.
   *  Calm on purpose: changing the resolution itself costs a hitch, so it waits for a clear trend,
   *  and a level that was too slow before is only tried again after a long good stretch. */
  adapt(dt) {
    const p = this.perf;
    p.t += dt; p.frames++;
    if (p.t < 2) return;
    const fps = p.frames / p.t, r = this.renderer.getPixelRatio();
    p.t = 0; p.frames = 0;
    p.bad = fps < 42 ? (p.bad || 0) + 1 : 0;
    let next = r;
    if (p.bad >= 2 && r > this.minRatio) {
      next = Math.max(this.minRatio, r - 0.25); p.good = 0; p.bad = 0; p.failed = r;
      // a level that was too slow twice is not tried again this session (retrying it forever made the
      // picture change resolution every half minute)
      p.fails = p.fails || {};
      if ((p.fails[r] = (p.fails[r] || 0) + 1) >= 2) p.cap = Math.min(p.cap || 9, Math.max(this.minRatio, r - 0.25));
    }
    else if (fps > 57) {
      const need = p.failed && r + 0.25 >= p.failed ? 15 : 4;  // 30 s of smooth frames before trying a level that was too slow
      const top = Math.min(this.maxRatio, p.cap || 9);
      if (++p.good >= need && r < top) { next = Math.min(top, r + 0.25); p.good = 0; }
    } else p.good = 0;
    if (next !== r) { this.renderer.setPixelRatio(next); this.renderer.setSize(this.w, this.h, false); }
  }

  /** Chooses the (up to) 8 balls nearest the middle of the screen as lights for the rock shader.
   *  Lights fade in and out (see LightSlots) and rise smoothly below the surface. */
  pickLights(b, dt) {
    const L = this.lights.value, C = this.lightCol.value, S = this.rockSlots;
    const pad = 96;   // more than a light's radius: a ball just off screen still lights the edge
    S.update(b, this.camX, this.camY, this.w / 2 / this.zoom + pad, this.h / 2 / this.zoom + pad,
      this.lightOn ? (this.lightMax || 8) : 0, 150, dt);
    for (let k = 0; k < 8; k++) {
      const y = S.y[k], f = S.uid[k] ? S.w[k] * smooth(150, 260, y) : 0;
      if (f <= 0) { L[k].w = 0; continue; }
      const kind = S.kind[k], deep = Math.min(1, y / 3000);
      L[k].set(S.x[k], y, kind === 1 ? 80 : 64, (0.35 + 0.9 * deep) * (kind === 0 ? 1 : 1.3) * f);
      const c = LIGHT_COL[kind] || LIGHT_COL[0];
      C[k].set(c[0], c[1], c[2]);
    }
  }

  /** Guide lines under the cannons, down to the first rock. */
  syncGuides(g) {
    const a = this.guides.geometry.attributes.position, p = a.array, f = g.field;
    let k = 0;
    for (const c of g.cannons) {
      if (k >= 8) break;
      let y = c.y + 14;
      while (y < H && !SOLID[f.get(c.x | 0, y | 0)]) y += 8;
      p[k * 6] = c.x; p[k * 6 + 1] = -(c.y + 14); p[k * 6 + 3] = c.x; p[k * 6 + 4] = -y;
      k++;
    }
    this.guides.geometry.setDrawRange(0, k * 2);
    this.guides.visible = k > 0;
    a.needsUpdate = true;
  }

  sync(dt) {
    const g = this.game, f = g.field, b = g.balls;
    this.time.value += dt;
    if (dt > 0 && this.adaptive && this.autoQuality) this.adapt(dt);

    // upload changed chunks: 256 bytes each (one per block), so all of them every frame
    const dl = f.dirtyList;
    for (let k = 0; k < dl.length; k++) {
      const ci = dl[k], m = f.mat[ci];
      f.dirtyFlag[ci] = 0;
      if (!m) continue;
      const tex = this.chunkTex[ci], d = tex.image.data, seen = f.seen, host = this.host, gen = g.gen;
      const bx0 = (ci % CX) * BPC, by0 = ((ci / CX) | 0) * BPC;
      // fog of war: a block you haven't seen is drawn 128 higher (the shader darkens it), and a hidden find,
      // cave or liquid as the plain rock around it
      for (let by = 0, i = 0; by < BPC; by++) for (let bx = 0; bx < BPC; bx++, i++) {
        const id = m[(by << 12) | (bx << 4)], X = bx0 + bx, Y = by0 + by;
        if (X >= BW || Y >= BH || seen[Y * BW + X] || id === BEDROCK) { d[i] = id; continue; }
        const k = Y * BW + X;
        if (HIDDEN[id]) { if (!host[k]) host[k] = gen.hostAt(X * BLOCK + BLOCK / 2, Y * BLOCK + BLOCK / 2) || 1; d[i] = host[k] + 128; }
        else d[i] = id + 128;
      }
      tex.needsUpdate = true;
      this.chunkMesh[ci].visible = true;
    }
    dl.length = 0;
    // hit flashes fade out over about a third of a second
    const fade = Math.ceil(dt * 255 * 3), fl = f.flashList;
    for (let i = fl.length - 1; i >= 0; i--) {
      const ci = (fl[i] / 256) | 0, bi = fl[i] & 255, a = f.flash[ci];
      a[bi] = Math.max(0, a[bi] - fade);
      f.markWear(ci);
      if (a[bi] === 0) { fl[i] = fl[fl.length - 1]; fl.pop(); }
      else if (Math.random() < 0.02 * this.particles && f.wear[ci][bi] > 120) this.crumble(ci, bi);
    }
    // crack, flash and strain textures (16×16 per chunk: cheap). Strain only marks a chunk when a block's
    // level changes (4 levels), so a straining ceiling costs an upload a few times in its life, not every frame
    this.wearUploads = 0;
    while (f.wearList.length) {
      const ci = f.wearList.pop();
      f.wearFlag[ci] = 0;
      if (!f.wear[ci]) continue;
      const wt = this.wearTex[ci], d = wt.image.data, w = f.wear[ci], a = f.flash[ci], lv = f.strainLv;
      const bx0 = (ci % CX) * BPC, by0 = ((ci / CX) | 0) * BPC;
      for (let k = 0; k < BPC * BPC; k++) {
        const X = bx0 + (k & (BPC - 1)), Y = by0 + (k >> 4);
        d[k * 4] = w[k]; d[k * 4 + 1] = a[k]; d[k * 4 + 2] = X < BW && Y < BH ? lv[Y * BW + X] : 0;
      }
      wt.needsUpdate = true; this.wearUploads++;
    }
    // badly cracked blocks shed a little grit now and then
    this.gritT = (this.gritT || 0) + dt;
    if (this.gritT > 0.12 && this.particles) {
      this.gritT = 0;
      for (let n = 0; n < 6; n++) {
        const ci = (Math.random() * CX * CY) | 0, w = f.wear[ci];
        if (!w || !this.chunkMesh[ci].visible) continue;
        const bi = (Math.random() * 256) | 0;
        if (w[bi] > 150) this.crumble(ci, bi);
      }
    }

    // groaning rock sheds grit: the structures in f.hot (seen ones only), at most 8 grains (4 puffs) a frame
    const hot = f.hot;
    if (hot.length && this.particles && dt > 0) {
      const hw = this.w / 2 / this.zoom + 32, hh = this.h / 2 / this.zoom + 32;
      let rate = 0;
      for (const e of hot) rate += e.lv >= 3 ? 6 : 3;
      this.hotAcc = Math.min(4, (this.hotAcc || 0) + dt * rate * this.particles);
      for (let n = 0; n < 4 && this.hotAcc >= 1; n++) {
        this.hotAcc -= 1;
        const e = hot[(this.hotI = ((this.hotI || 0) + 1) % hot.length)];
        if (Math.abs((e.x0 + e.x1 + 1) * 8 - this.camX) > hw + (e.x1 - e.x0) * 8 || Math.abs((e.y0 + e.y1 + 1) * 8 - this.camY) > hh + (e.y1 - e.y0) * 8) continue;
        const X = e.x0 + ((Math.random() * (e.x1 - e.x0 + 1)) | 0), Y = e.y0 + ((Math.random() * (e.y1 - e.y0 + 1)) | 0);
        if ((f.strainLv[Y * BW + X] & 3) < 2) continue;       // not (or no longer) shown as groaning
        const ci = (Y >> 4) * CX + (X >> 4), bi = ((Y & 15) << 4) | (X & 15);
        this.crumble(ci, bi, e.fin ? (f.openAt(X - 1, Y) ? -1 : 1) : 0, 0.5);
      }
    }

    // balls
    const ba = this.ballAttr.array, va = this.velAttr.array;
    for (let i = 0; i < b.n; i++) {
      const o = i * 4;
      ba[o] = b.px[i]; ba[o + 1] = -b.py[i]; ba[o + 2] = b.r[i]; ba[o + 3] = b.kind[i] + Math.min(0.99, Math.max(0, b.py[i] / H));
      va[i * 2] = b.vx[i]; va[i * 2 + 1] = b.vy[i];
    }
    this.pickLights(b, dt);
    let n = b.n;
    const extra = (x, y, r, kind, ph, vx = 0, vy = 0) => {
      if (n >= this.ballAttr.count) return;
      const o = n * 4;
      ba[o] = x; ba[o + 1] = -y; ba[o + 2] = r; ba[o + 3] = kind + ph;
      va[n * 2] = vx; va[n * 2 + 1] = vy; n++;
    };
    // pit props first (behind everything else): x, y (middle), half the height, a grain phase from the column
    for (const p of g.props) extra((p.bx + 0.5) * BLOCK, (p.top + p.bot + 1) / 2 * BLOCK, (p.bot - p.top + 1) * BLOCK / 2, 10, (p.bx * 0.618) % 1 * 0.99);
    for (const r of g.bots) extra(r.x, r.y, 8, 6, 0.5);
    for (const c of g.cannons) {
      c.flash = Math.max(0, (c.flash || 0) - dt);
      extra(c.x, c.y, 11, 9, CANNON_WEAPONS.indexOf(c.w) / 8, c.buried ? 0 : c.flash, c.buried ? 1 : 0);
    }
    this.syncGuides(g);
    const seenAt = (x, y) => f.seen[Math.min(BH - 1, Math.max(0, (y / BLOCK) | 0)) * BW + Math.min(BW - 1, Math.max(0, (x / BLOCK) | 0))];
    for (const c of g.critters) if (seenAt(c.x, c.y)) extra(c.x, c.y, c.kind ? 6 : 9, c.kind ? 8 : 7, (c.phase % 1 + 1) % 1 * 0.99);
    this.ballMesh.geometry.instanceCount = n;
    if (n) {
      this.ballAttr.clearUpdateRanges(); this.ballAttr.addUpdateRange(0, n * 4); this.ballAttr.needsUpdate = true;
      this.velAttr.clearUpdateRanges(); this.velAttr.addUpdateRange(0, n * 2); this.velAttr.needsUpdate = true;
    }
    // robots throw sparks while they drill
    for (const r of g.bots) if (r.spark > 0.1 && this.particles && Math.random() < 0.5) {
      this.spawnFx(this.flashState, r.x, r.y + 12, 0.6, 0.95, 1.0, 3, 12, 0.8, 0.12);
      const k = this.dNext; this.dNext = (k + 1) % this.debrisMax;
      this.dPos[k * 3] = r.x; this.dPos[k * 3 + 1] = -(r.y + 12);
      this.dVel[k * 2] = (Math.random() - 0.5) * 220; this.dVel[k * 2 + 1] = 60 + Math.random() * 120;
      this.dLife[k] = 0.2 + Math.random() * 0.2;
      this.dCol[k * 3] = 1.0; this.dCol[k * 3 + 1] = 0.85; this.dCol[k * 3 + 2] = 0.45;
    }
    // balls diving into water or lava throw up a splash
    const sp = b.splashes;
    for (let i = 0; i < sp.length && this.particles; i += 3) {
      const x = sp[i], y = sp[i + 1], lava = sp[i + 2] === 16;
      const c = lava ? [1.0, 0.5, 0.12] : [0.6, 0.82, 1.0];
      for (let k = 0; k < 6; k++) {
        const j = this.dNext; this.dNext = (j + 1) % this.debrisMax;
        this.dPos[j * 3] = x + (Math.random() - 0.5) * 6; this.dPos[j * 3 + 1] = -y + 2;
        this.dVel[j * 2] = (Math.random() - 0.5) * 160; this.dVel[j * 2 + 1] = 120 + Math.random() * 160;
        this.dLife[j] = 0.3 + Math.random() * 0.3;
        this.dCol[j * 3] = c[0]; this.dCol[j * 3 + 1] = c[1]; this.dCol[j * 3 + 2] = c[2];
      }
      this.spawnFx(this.dustState, x, y, c[0], c[1], c[2], 5, 18, 0.5, 0.4, 10);
    }
    this.splashCount = sp.length / 3;
    sp.length = 0;

    // impacts: a quick warm flash and a puff of dust in the color of what was hit
    const hits = b.hits, hitChance = Math.min(1, 120 / Math.max(1, b.hitN)) * this.particles;
    for (let h = 0; h < b.hitN; h++) {
      if (Math.random() > hitChance) continue;
      const x = hits[h * 3], y = hits[h * 3 + 1], st = hits[h * 3 + 2];
      if (st > 0.25) this.spawnFx(this.flashState, x, y, 1.0, 0.85, 0.6, 4, 10 + 10 * st, 0.55 * st, 0.12);
      const id = f.get(Math.floor(x), Math.floor(y + 3)) || f.get(Math.floor(x), Math.floor(y + 5));
      const c = this.rawColors[id] || this.rawColors[2];
      if (Math.random() < 0.5) this.spawnFx(this.dustState, x + (Math.random() - 0.5) * 4, y, Math.min(1, c[0] * 1.15), Math.min(1, c[1] * 1.15), Math.min(1, c[2] * 1.15), 4, 14 + 10 * st, 0.45, 0.5 + Math.random() * 0.3, 18);
      if (st > 0.15) {                                       // a chip of rock flies off
        const k = this.dNext; this.dNext = (k + 1) % this.debrisMax;
        this.dPos[k * 3] = x + (Math.random() - 0.5) * 6; this.dPos[k * 3 + 1] = -(y + 3);
        this.dVel[k * 2] = (Math.random() - 0.5) * 220; this.dVel[k * 2 + 1] = 90 + Math.random() * 150 * st;
        this.dLife[k] = 0.35 + Math.random() * 0.3;
        const sh = 0.55 + Math.random() * 0.4;
        this.dCol[k * 3] = c[0] * sh; this.dCol[k * 3 + 1] = c[1] * sh; this.dCol[k * 3 + 2] = c[2] * sh;
      }
    }
    b.hitN = 0;
    // explosions: big flash, a ring of dust, shake
    const bl = f.blastLog;
    for (let i = 0; i < bl.length; i += 3) {
      const x = bl[i], y = bl[i + 1], r = bl[i + 2];
      if (this.shakeOn) this.shake = Math.max(this.shake, Math.min(1.2, 0.5 + bl.length * 0.05));
      if (!this.particles) continue;
      this.spawnFx(this.flashState, x, y, 1.0, 0.7, 0.3, r, r * 4.5, 1.0, 0.35);
      this.spawnFx(this.flashState, x, y, 1.0, 0.95, 0.8, r * 0.5, r * 2, 1.0, 0.18);
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2;
        this.spawnFx(this.dustState, x + Math.cos(a) * r, y + Math.sin(a) * r, 0.45, 0.36, 0.3, r * 0.6, r * 1.6, 0.6, 0.9 + Math.random() * 0.5, 25);
      }
    }
    // laser beams and their burn marks
    let bi = 0;
    for (const l of g.lasers) {
      const fade = Math.min(1, l.t * 4, (g.eco.laserTime - l.t) * 8 + 0.2);
      for (let c = 0; c < l.w && bi < this.beams.length; c++) {
        const m = this.beams[bi++], x = (l.x + c + 0.5) * 16, top = -SKY_ABOVE, bot = l.hy[c] || 0;
        m.visible = true;
        m.scale.set(26, bot - top, 1);
        m.position.set(x, -(top + bot) / 2, 0);
        m.material.uniforms.alpha.value = fade;
        if (this.particles && Math.random() < 0.7) {
          this.spawnFx(this.flashState, x + (Math.random() - 0.5) * 10, bot, 1.0, 0.55, 0.4, 6, 22, 0.9, 0.18);
          const k = this.dNext; this.dNext = (k + 1) % this.debrisMax;
          this.dPos[k * 3] = x + (Math.random() - 0.5) * 12; this.dPos[k * 3 + 1] = -bot;
          this.dVel[k * 2] = (Math.random() - 0.5) * 260; this.dVel[k * 2 + 1] = 80 + Math.random() * 200;
          this.dLife[k] = 0.25 + Math.random() * 0.3;
          this.dCol[k * 3] = 1.0; this.dCol[k * 3 + 1] = 0.6 + Math.random() * 0.3; this.dCol[k * 3 + 2] = 0.3;
        }
      }
    }
    for (; bi < this.beams.length; bi++) this.beams[bi].visible = false;
    if (g.lasers.length && this.shakeOn) this.shake = Math.max(this.shake, 0.12);
    // critical hits: a bright star; drills: sparks
    for (let c = 0; c < b.critN && this.particles; c++) {
      this.spawnFx(this.flashState, b.crits[c * 2], b.crits[c * 2 + 1], 1.0, 0.95, 0.45, 8, 34, 0.95, 0.22);
    }
    b.critN = 0;
    for (let c = 0; c < b.sparkN && this.particles; c++) {
      if (Math.random() > 0.6) continue;
      const x = b.sparks[c * 2], y = b.sparks[c * 2 + 1];
      this.spawnFx(this.flashState, x, y, 0.7, 0.9, 1.0, 3, 12, 0.8, 0.12);
      const k = this.dNext; this.dNext = (k + 1) % this.debrisMax;
      this.dPos[k * 3] = x; this.dPos[k * 3 + 1] = -y;
      this.dVel[k * 2] = (Math.random() - 0.5) * 300; this.dVel[k * 2 + 1] = 60 + Math.random() * 160;
      this.dLife[k] = 0.2 + Math.random() * 0.25;
      this.dCol[k * 3] = 1.0; this.dCol[k * 3 + 1] = 0.85; this.dCol[k * 3 + 2] = 0.45;
    }
    b.sparkN = 0;
    this.updatePool(this.flashState, dt);
    this.updatePool(this.dustState, dt);

    // broken blocks burst into chunky pieces and a puff of dust
    const ev = f.events, pieces = Math.round(Math.min(10, 1200 / Math.max(1, f.eventCount)) * this.particles);
    for (let e = 0; e < f.eventCount && pieces > 0; e++) {
      const x = ev[e * 3], y = ev[e * 3 + 1], c = this.rawColors[ev[e * 3 + 2]];
      if (e < 40) this.spawnFx(this.dustState, x, y, Math.min(1, c[0] * 1.1), Math.min(1, c[1] * 1.1), Math.min(1, c[2] * 1.1), 8, 22, 0.5, 0.5 + Math.random() * 0.3, 14);
      for (let n = 0; n < pieces; n++) {
        const k = this.dNext; this.dNext = (k + 1) % this.debrisMax;
        const ox = (Math.random() - 0.5) * 13, oy = (Math.random() - 0.5) * 13, sh = 0.75 + Math.random() * 0.4;
        this.dPos[k * 3] = x + ox; this.dPos[k * 3 + 1] = -y - oy;
        this.dVel[k * 2] = ox * 14 + (Math.random() - 0.5) * 80; this.dVel[k * 2 + 1] = 90 - oy * 12 + Math.random() * 120;
        this.dLife[k] = 0.45 + Math.random() * 0.45;
        this.dCol[k * 3] = c[0] * sh; this.dCol[k * 3 + 1] = c[1] * sh; this.dCol[k * 3 + 2] = c[2] * sh;
      }
    }
    for (let k = 0; k < this.debrisMax; k++) {
      if (this.dLife[k] <= 0) continue;
      this.dLife[k] -= dt;
      if (this.dLife[k] <= 0) { this.dPos[k * 3 + 1] = -1e6; continue; }
      this.dVel[k * 2 + 1] -= 500 * dt;
      this.dPos[k * 3] += this.dVel[k * 2] * dt; this.dPos[k * 3 + 1] += this.dVel[k * 2 + 1] * dt;
    }
    this.debris.geometry.attributes.position.needsUpdate = true;
    this.debris.geometry.attributes.color.needsUpdate = true;

    // camera: shake follows smooth noise (a fresh random offset every frame only made the pixel art buzz)
    let sx = 0, sy = 0;
    if (!this.shakeOn) this.shake = 0;
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 3);
      const t = this.time.value * 38, a = this.shake * 4.5;   // about 6 and 14 Hz: a felt rumble, but smooth from frame to frame
      sx = a * (0.6 * Math.sin(t) + 0.4 * Math.sin(t * 2.31 + 1.7));
      sy = a * (0.6 * Math.sin(t * 1.13 + 4.2) + 0.4 * Math.sin(t * 2.67 + 0.4));
    }
    this.shakeX = sx; this.shakeY = sy;
    const [hw, hh] = this.placeCamera(sx, sy);
    const cam = this.camera;
    this.backLights(dt, hw, hh);
    this.back.update(this.time.value, this.camX, this.camY, this.zoom);
    this.setScale(this.zoom);
    this.renderer.render(this.scene, cam);
    if (this.lens) this.renderLens();
    this.drawn = true;
  }

  /** A shockwave through the cave backdrop (explosions, chests, crystals). */
  pulse(x, y, r) {
    const p = this.pulses || (this.pulses = []);
    if (p.length >= NP) p.shift();
    p.push({ x, y, r, t: 0 });
  }

  /** Feeds the backdrop the lights it reacts to: balls on screen, laser hits and the pointer.
   *  Balls nearest the middle of the screen get the lights, which fade in and out; a ball only makes
   *  ripples while it moves, so a heap of resting balls does not paint sweeping bands. */
  backLights(dt, hw, hh) {
    const L = this.back.lights, R = this.back.lightRip, P = this.back.pulses, b = this.game.balls;
    L.fill(0); P.fill(0); R.fill(0);
    let n = 0;
    const put = (x, y, r, s, rip = 1) => { R[n] = rip; const o = n++ * 4; L[o] = x; L[o + 1] = y; L[o + 2] = r; L[o + 3] = s; };
    const x0 = this.camX - hw - 80, x1 = this.camX + hw + 80, y0 = this.camY - hh - 80, y1 = this.camY + hh + 80;
    for (const l of this.game.lasers) if (n < 3) put((l.x + l.w / 2) * 16, l.hy[0] || 0, 60, 1.3);
    const seen = this.game.field.seen, other = [];
    for (const r of this.game.bots) if (r.x > x0 && r.x < x1 && r.y > y0 && r.y < y1) other.push(r.x, r.y, 36, 0.7, 0.5);
    for (const c of this.game.critters) if (c.kind && seen[Math.min(BH - 1, Math.max(0, (c.y / BLOCK) | 0)) * BW + Math.min(BW - 1, Math.max(0, (c.x / BLOCK) | 0))] && c.x > x0 && c.x < x1 && c.y > y0 && c.y < y1) other.push(c.x, c.y, 50, 0.9, 0.3);
    // balls get what is left after lasers, robots, critters and the pointer (at least 12 lights)
    const S = this.backSlots || (this.backSlots = new LightSlots(NL - 1));
    const room = Math.max(12, NL - 1 - n - other.length / 5);
    S.update(b, this.camX, this.camY, hw + 80, hh + 80, room, -1e9, dt, 0.15, 0.2);
    const calm = this.style.value > 0.5, t = this.time.value;
    for (let k = 0; k < S.n && n < NL - 1; k++) {
      if (!S.uid[k] || S.w[k] <= 0) continue;
      const kind = S.kind[k], w = S.w[k];
      const pulse = kind === 1 ? (calm ? 0.95 + 0.08 * Math.sin(t * 6) : 0.9 + 0.3 * Math.sin(t * 18)) : 0.75;
      put(S.x[k], S.y[k], kind === 1 ? 34 : kind === 2 ? 30 : 24 + S.r[k] * 2, pulse * w, smooth(20, 120, S.sp[k]));
    }
    for (let i = 0; i < other.length && n < NL - 1; i += 5) put(other[i], other[i + 1], other[i + 2], other[i + 3], other[i + 4]);
    if (this.pointer) put(this.pointer[0], this.pointer[1], 70, 0.4, 0.6);  // a soft lantern where you point
    const ps = this.pulses || [];
    for (let i = ps.length - 1; i >= 0; i--) { ps[i].t += dt; if (ps[i].t > 1.1) ps.splice(i, 1); }
    ps.forEach((p, i) => { P[i * 4] = p.x; P[i * 4 + 1] = p.y; P[i * 4 + 2] = p.t; P[i * 4 + 3] = p.r; });
  }

  /** Magnifier: renders a second, zoomed-in view into a square around the pointer. */
  renderLens() {
    const L = this.lens, r = this.renderer, half = L.size / 2;
    const x = Math.round(L.sx - half), yTop = Math.round(L.sy - half);
    const yGl = this.h - yTop - L.size;
    const [fx, fy] = this.toField(L.px ?? L.sx, L.py ?? L.sy);
    const c = this.lensCam, e = half / L.zoom;
    c.left = -e; c.right = e; c.top = e; c.bottom = -e;
    c.position.set(fx, -fy, 5);
    c.updateProjectionMatrix();
    this.setScale(L.zoom);
    r.setScissorTest(true);
    r.setScissor(x, yGl, L.size, L.size);
    r.setViewport(x, yGl, L.size, L.size);
    r.render(this.scene, c);
    r.setScissorTest(false);
    r.setViewport(0, 0, this.w, this.h);
  }
}
