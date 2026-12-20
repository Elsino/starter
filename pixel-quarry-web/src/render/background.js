// Everything behind the rock: the sky (with sun, hills, a far-off town and
// drifting clouds) and the glowing caverns that digging reveals, a different
// one in each real layer of the Earth.
import * as THREE from 'three';
import { W, H } from '../config.js';
import { mulberry32 } from '../core/rng.js';

const Q = 2; // back wall drawn at half resolution, scaled up with nearest filtering

function canvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return [cv, cv.getContext('2d')];
}

function texture(cv, nearest) {
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  if (nearest) t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  return t;
}

function plane(w, h, map, x, y, order, extra = {}) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthTest: false, depthWrite: false, ...extra }));
  m.position.set(x, -y, 0);
  m.renderOrder = order;
  return m;
}

const WALL_VERT = /* glsl */`
  out vec2 vUv; out vec2 vWorld;
  void main() {
    vUv = uv;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xy;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
export const NL = 22, NP = 6; // lights (balls, laser hits, the pointer) and shockwaves the backdrop reacts to
const WALL_FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D map, nearMap, farMap; uniform float time, dim;   // dim 1: the dark cavern style
  uniform vec3 cam;                       // camera x, y and zoom
  uniform vec4 lights[${NL}];             // x, y, radius, strength
  uniform float lightRip[${NL}];          // how much each light ripples the flooded cave (0 for a resting ball)
  uniform vec4 pulses[${NP}];             // x, y, age (s), blast radius
  in vec2 vUv; in vec2 vWorld; out vec4 outColor;
  const vec2 FIELD = vec2(${W}.0, ${H}.0);
  float hash(vec2 p) {
    uvec2 v = uvec2(ivec2(floor(p)) + 65536) * 1664525u + 1013904223u;
    v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; v.x += v.y * 1664525u;
    return float(v.x) * (1.0 / 4294967295.0);
  }
  vec2 uvAt(vec2 q) { return vec2(q.x / FIELD.x, 1.0 - q.y / FIELD.y); }
  void main() {
    vec2 p = vec2(vWorld.x, -vWorld.y);
    if (dim > 0.5) p = (floor(p / 2.0) + 0.5) * 2.0;     // chunky art pixels, like the rock
    float under = smoothstep(215.0, 280.0, p.y);
    // parallax: the cave behind the holes is deep; layers further back move slower
    float par = smoothstep(240.0, 380.0, p.y) * smoothstep(0.25, 0.7, cam.z);
    vec2 rel = p - cam.xy;

    // shockwaves from explosions: a ring that shoves the backdrop outward and flashes
    vec2 warp = vec2(0.0); float flash = 0.0;
    for (int i = 0; i < ${NP}; i++) {
      vec4 s = pulses[i];
      if (s.w <= 0.0) continue;
      vec2 d = p - s.xy; float r = length(d) + 0.001;
      float life = max(0.0, 1.0 - s.z / 1.1), R = s.w * (0.6 + 3.2 * s.z), wdt = 6.0 + s.w * 0.25;
      float ring = exp(-((r - R) * (r - R)) / (wdt * wdt)) * life * life;
      warp += d / r * ring * 9.0;
      flash += ring * 0.45 + life * life * life * exp(-r / (s.w * 1.4)) * 0.9;
    }
    // lights: every ball lights the cave as it passes; in the flooded cave it also makes ripples
    float Ls = 0.0, rip = 0.0; vec2 Ld = vec2(0.0);
    for (int i = 0; i < ${NL}; i++) {
      vec4 l = lights[i];
      if (l.w <= 0.0) continue;
      vec2 d = l.xy - p; float dist = length(d);
      float a = l.w / (1.0 + dist * dist / (l.z * l.z)) * smoothstep(l.z * 4.0, l.z * 2.0, dist);
      Ls += a; Ld += d / (dist + 1.0) * a;
      rip += sin(dist * 0.32 - time * 9.0) * a * smoothstep(2.0, 18.0, dist) * lightRip[i];
    }
    Ls *= under;
    if (Ls > 1.0) Ls = 1.0 + 0.6 * (1.0 - exp(-(Ls - 1.0) / 0.6));   // many lights together saturate softly instead of flaring
    float aq = under * (1.0 - smoothstep(560.0, 680.0, p.y));
    warp += normalize(Ld + 1e-4) * rip * aq * 2.5;

    // far wall: the cave colours, pools of light and everything that lives there
    vec2 q0 = p - rel * 0.3 * par + warp;
    vec3 c = texture(map, uvAt(q0)).rgb;
    vec3 glow = c / max(max(c.r, c.g), max(c.b, 0.05));          // the cave's own light colour
    glow = mix(vec3(1.0, 0.86, 0.62), glow, 0.55);
    // slow light rays drifting through the dust
    float ray = pow(0.5 + 0.5 * sin(q0.x * 0.022 + q0.y * 0.011 + sin(time * 0.22 + q0.y * 0.003) * 2.2), 12.0);
    c += glow * ray * 0.07 * under * (0.6 + 0.4 * sin(time * 0.5 + q0.x * 0.004));
    // caustics in the flooded cave
    float ca = sin(q0.x * 0.045 + time * 0.9 + sin(q0.y * 0.03 + time * 0.5) * 2.0) * sin(q0.y * 0.05 - time * 0.7 + sin(q0.x * 0.02) * 2.0);
    c += vec3(0.3, 0.7, 0.8) * pow(max(ca, 0.0), 3.0) * (0.2 + 0.6 * abs(rip)) * aq;
    // misty rock formations further back
    vec4 fr = texture(farMap, uvAt(p - rel * 0.19 * par + warp * 0.8));
    c = mix(c, fr.rgb * (1.0 + Ls * 0.8), fr.a);
    // nearer formations: ledges, stalactites and pillars, rim-lit by passing balls
    vec2 qn = p - rel * 0.09 * par + warp * 0.6;
    vec4 nr = texture(nearMap, uvAt(qn));
    float behind = texture(nearMap, uvAt(qn + normalize(Ld + 1e-4) * 4.0)).a;
    float rim = max(nr.a - behind, 0.0) * min(Ls * 1.5, 1.6);
    c = mix(c, nr.rgb * (1.0 + Ls * 1.2) + glow * rim * 0.9, nr.a);
    // the cavern style: the back of the cave sinks into the dark, and lights carry further
    c = mix(c, vec3(dot(c, vec3(0.3, 0.5, 0.2))) * vec3(0.7, 0.8, 1.0), 0.45 * dim * under) * (1.0 - 0.72 * dim * under);
    // the light itself, the blast flash
    c += (c * (1.4 + 2.2 * dim) + glow * 0.07) * Ls;
    c += glow * flash * under;

    // glowing motes that drift, twinkle and scatter away from balls
    vec2 id = floor(p / 26.0), f = p - id * 26.0;
    float h = hash(id);
    if (h < 0.4 && under > 0.0) {
      vec2 ctr = 7.0 + vec2(hash(id + 3.0), hash(id + 7.0)) * 12.0;
      ctr += vec2(sin(time * 0.6 + h * 40.0), cos(time * 0.45 + h * 23.0)) * 4.0;
      vec2 mw = id * 26.0 + ctr, push = vec2(0.0);
      for (int i = 0; i < ${NL}; i++) {
        vec4 l = lights[i];
        if (l.w <= 0.0) continue;
        vec2 d = mw - l.xy; float dist = length(d) + 0.001;
        push += d / dist * smoothstep(l.z * 1.6, 0.0, dist) * 9.0;
      }
      ctr += clamp(push, -9.0, 9.0);
      float d = length(f - ctr), tw = 0.55 + 0.45 * sin(time * (1.5 + h * 3.0) + h * 60.0);
      vec3 mc = p.y < 650.0 ? vec3(0.75, 0.95, 1.0)
        : p.y < 1850.0 ? (h < 0.2 ? vec3(1.0, 0.55, 0.9) : vec3(0.55, 1.0, 0.9))
        : p.y < 3250.0 ? vec3(0.6, 1.0, 0.65)
        : p.y < 4650.0 ? vec3(0.8, 0.65, 1.0) : vec3(1.0, 0.65, 0.3);
      float near = min(1.0, length(push) * 0.2);                // stirred-up motes flare
      c += mc * (smoothstep(2.6, 0.0, d) * 0.85 + smoothstep(9.0, 0.0, d) * 0.18) * (tw + near) * under;
    }
    outColor = vec4(c, 1.0);
  }`;

// Rock formations behind the open cave: floating ledges with stalactites below and
// stalagmites on top, and the odd pillar. Drawn once into a transparent layer.
function formations(Qn, gen, rand, style) {
  const R = (a, b) => a + rand() * (b - a);
  const cw = Math.ceil(W / Qn), ch = Math.ceil(H / Qn);
  const [cv, g] = canvas(cw, ch);
  g.setTransform(1 / Qn, 0, 0, 1 / Qn, 0, 0);
  // only below the ground
  g.beginPath(); g.moveTo(0, H);
  for (let x = 0; x <= W; x += 8) g.lineTo(x, gen.column(Math.min(W - 1, x))[0] + 70);
  g.lineTo(W, H); g.closePath(); g.clip();
  const zoneOf = (y) => (y < 600 ? 0 : y < 1800 ? 1 : y < 3200 ? 2 : y < 4600 ? 3 : y < 4890 ? 4 : 5);
  const ledge = (x0, x1, y, k) => {
    const th = R(10, 26) * style.scale, top = [], bot = [];
    for (let x = x0; x <= x1; x += 6) {
      const e = Math.sin(Math.PI * (x - x0) / (x1 - x0)) ** 0.6;          // taper at the ends
      top.push([x, y - th * 0.5 * e - R(0, 3) * e]);
    }
    let x = x1;
    while (x > x0) {
      const e = Math.sin(Math.PI * (x - x0) / (x1 - x0)) ** 0.6;
      const yb = y + th * 0.5 * e + R(0, 3) * e;
      if (rand() < 0.35 * style.spikes && e > 0.4) {                     // a stalactite
        const w = R(5, 16) * style.scale, l = (R(0.2, 1) ** 2) * 90 * style.scale * e;
        bot.push([x, yb], [x - w * 0.5 + R(-2, 2), yb + l], [x - w, yb]);
        x -= w;
      } else { bot.push([x, yb]); x -= 6; }
    }
    g.fillStyle = style.fill[k];
    g.beginPath(); g.moveTo(...top[0]);
    for (const pt of top) g.lineTo(...pt);
    for (const pt of bot) g.lineTo(...pt);
    g.closePath(); g.fill();
    // stalagmites standing on the ledge
    for (let i = 1; i < top.length - 1; i++) {
      if (rand() > 0.12 * style.spikes) continue;
      const [tx, ty] = top[i], w = R(4, 12) * style.scale, l = (R(0.2, 1) ** 2) * 50 * style.scale;
      g.beginPath(); g.moveTo(tx - w, ty + 2); g.lineTo(tx - w * 0.4 + R(-2, 2), ty - l); g.lineTo(tx + w * 0.2, ty + 2); g.fill();
    }
    // light catching the top edge
    if (style.rim) {
      g.save(); g.shadowColor = style.rim[k] + '1)'; g.shadowBlur = 6;
      g.strokeStyle = style.rim[k] + '0.55)'; g.lineWidth = 1.6 * Qn * 0.5;
      g.beginPath(); g.moveTo(...top[0]); for (const pt of top) g.lineTo(...pt); g.stroke();
      g.restore();
    }
    return top;
  };
  for (let y = 300 + R(0, style.band); y < H - 30; y += style.band * R(0.75, 1.25)) {
    const k = zoneOf(y);
    let x = R(-300, 0);
    while (x < W) {
      const len = R(160, 560) * style.scale, top = ledge(x, x + len, y + R(-30, 30), k);
      if (rand() < 0.18) {                                                // a pillar down to the next level
        const [px, py] = top[(top.length * R(0.3, 0.7)) | 0], hgt = style.band * R(0.5, 0.9), w = R(10, 24) * style.scale;
        g.fillStyle = style.fill[k];
        g.beginPath();
        g.moveTo(px - w, py); g.quadraticCurveTo(px - w * 0.35, py - hgt * 0.5, px - w * 1.2, py - hgt);
        g.lineTo(px + w * 1.2, py - hgt); g.quadraticCurveTo(px + w * 0.35, py - hgt * 0.5, px + w, py);
        g.closePath(); g.fill();
        ledge(px - R(50, 140) * style.scale, px + R(50, 140) * style.scale, py - hgt, k);   // the shelf it holds up
      }
      x += len + R(80, 380);
    }
  }
  const t = new THREE.CanvasTexture(cv); // raw colours, like the wall
  t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  return t;
}

export function makeBackground(gen, seed, skyAbove) {
  const rand = mulberry32(seed + 99);
  const time = { value: 0 };
  const R = (a, b) => a + rand() * (b - a);
  const group = new THREE.Group();

  // ---------- sky above (and beside) the field, as a vertical gradient ----------
  const SKY_LOW = 170; // reaches a little below the top of the field, for the margins left and right of it
  const [scv, sg] = canvas(4, 256);
  const sgr = sg.createLinearGradient(0, 0, 0, 256), f0 = skyAbove / (skyAbove + SKY_LOW);
  sgr.addColorStop(0, '#2b6fc4'); sgr.addColorStop(f0, '#5aa6e6');
  sgr.addColorStop(f0 + (1 - f0) * 0.65, '#a9d3ee'); sgr.addColorStop(1, '#f3dcb8');
  sg.fillStyle = sgr; sg.fillRect(0, 0, 4, 256);
  group.add(plane(W + 6000, skyAbove + SKY_LOW, texture(scv), W / 2, (SKY_LOW - skyAbove) / 2, 0));
  // dark rock beyond the left and right edges of the field
  const [rcv, rg] = canvas(4, 256);
  const rgr = rg.createLinearGradient(0, 0, 0, 256);
  rgr.addColorStop(0, '#2a1c12'); rgr.addColorStop(0.6, '#17141c'); rgr.addColorStop(1, '#3a1608');
  rg.fillStyle = rgr; rg.fillRect(0, 0, 4, 256);
  const rockTex = texture(rcv);
  group.add(plane(3000, H + 400 - 160, rockTex, -1500, 160 + (H + 400 - 160) / 2, 0.05));
  group.add(plane(3000, H + 400 - 160, rockTex, W + 1500, 160 + (H + 400 - 160) / 2, 0.05));

  // ---------- the back wall + sky inside the field ----------
  const cw = W / Q, ch = H / Q;
  const [cv, g] = canvas(cw, ch);
  const cols = [];
  for (let qx = 0; qx <= cw; qx++) cols.push(Array.from(gen.column(Math.min(W - 1, qx * Q))));
  const surf = (qx) => cols[Math.max(0, Math.min(cw, qx | 0))][0] / Q;

  // sky: blue fading into a warm horizon
  const sky = g.createLinearGradient(0, 0, 0, 210 / Q);
  sky.addColorStop(0, '#5aa6e6'); sky.addColorStop(0.55, '#a9d3ee'); sky.addColorStop(1, '#ffe2b5');
  g.fillStyle = sky; g.fillRect(0, 0, cw, 240 / Q);

  // far mountains, a hazy town skyline, near hills
  const ridge = (base, amp, f1, f2, color, ph) => {
    g.fillStyle = color; g.beginPath(); g.moveTo(0, 240 / Q);
    for (let x = 0; x <= cw; x += 2) {
      const y = base - amp * (0.6 * Math.abs(Math.sin(x * f1 + ph)) + 0.4 * Math.sin(x * f2 + ph * 2.3));
      g.lineTo(x, y / Q);
    }
    g.lineTo(cw, 240 / Q); g.fill();
  };
  ridge(150, 60, 0.011, 0.037, '#8fb4d6', 1.3);
  ridge(160, 42, 0.017, 0.051, '#7aa3c9', 4.1);
  // skyline with lit windows
  for (let i = 0; i < 14; i++) {
    const x0 = R(0, cw - 60);
    for (let b = 0; b < 7; b++) {
      const bw = R(5, 11), bh = R(10, 34), bx = x0 + b * R(6, 10), by = 168 / Q - bh;
      g.fillStyle = '#6a8db3'; g.fillRect(bx, by, bw, bh + 30);
      g.fillStyle = 'rgba(255,236,170,0.55)';
      for (let wy = by + 3; wy < by + bh; wy += 4) for (let wx = bx + 2; wx < bx + bw - 1; wx += 3) if (rand() < 0.3) g.fillRect(wx, wy, 1, 1);
    }
  }
  ridge(178, 26, 0.023, 0.07, '#6c9b6e', 2.2);
  // trees standing on the ground line
  for (let i = 0; i < 110; i++) {
    const x = R(4, cw - 4), y = surf(x) + 2, s = R(2.2, 4.5);
    g.fillStyle = '#4a3020'; g.fillRect(x - 0.5, y - s * 1.6, 1.5, s * 1.6);
    g.fillStyle = rand() < 0.5 ? '#3f7a3a' : '#4f8c3c';
    g.beginPath(); g.arc(x, y - s * 1.8, s, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(190,230,120,0.35)';
    g.beginPath(); g.arc(x - s * 0.35, y - s * 2.1, s * 0.45, 0, Math.PI * 2); g.fill();
  }

  // ---------- the hidden caverns behind the rock ----------
  // Every real layer hides its own glowing cave, so digging opens onto colour, not dirt:
  // a flooded cave, a glowing cavern of hanging vines, a green agate cave,
  // a violet agate cave, a sea of liquid iron and the blazing inner core.
  const top = (k, qx) => (k === 0 ? cols[qx][0] + 12 : cols[qx][k]) / Q;
  const bandPath = (k) => {
    g.beginPath(); g.moveTo(0, top(k, 0));
    for (let qx = 1; qx <= cw; qx++) g.lineTo(qx, top(k, qx));
    g.lineTo(cw, ch); g.lineTo(0, ch);
  };
  const themes = [
    ['#145a78', '#0b2f4c'], // flooded cave (topsoil)
    ['#341a55', '#1c0f36'], // glowing vine cavern (clay, rest of the crust)
    ['#11523f', '#0b2f33'], // green agate cave (upper mantle)
    ['#1d2260', '#2a1157'], // violet agate cave (lower mantle)
    ['#5c1a08', '#b0400e'], // sea of liquid iron (outer core)
    ['#c98a22', '#ffe08a'], // inner core
  ];
  const zone = [[160, 600], [600, 1800], [1800, 3200], [3200, 4600], [4600, 4890], [4890, H]];
  for (let k = 0; k < 6; k++) {
    const gr = g.createLinearGradient(0, zone[k][0] / Q, 0, zone[k][1] / Q);
    gr.addColorStop(0, themes[k][0]); gr.addColorStop(1, themes[k][1]);
    g.fillStyle = gr; bandPath(k); g.fill();
  }
  // clip everything after this to below the ground
  g.save();
  bandPath(0); g.clip();
  const ZY = (k) => R(zone[k][0] + 30, zone[k][1] - 20) / Q;
  const glowing = (color, blur, draw) => { g.save(); g.shadowColor = color; g.shadowBlur = blur; draw(); g.restore(); };

  // soft pools of light so no wall is flat
  g.globalCompositeOperation = 'lighter';
  const pools = ['rgba(90,200,255,', 'rgba(200,90,255,', 'rgba(80,255,170,', 'rgba(120,120,255,', 'rgba(255,140,40,', 'rgba(255,240,180,'];
  for (let k = 0; k < 6; k++) {
    const n = Math.round(((zone[k][1] - zone[k][0]) / 1400) * 60) + 6;
    for (let i = 0; i < n; i++) {
      const x = R(0, cw), y = ZY(k), r = R(25, 90);
      const rg2 = g.createRadialGradient(x, y, 0, x, y, r);
      rg2.addColorStop(0, pools[k] + R(0.06, 0.14) + ')'); rg2.addColorStop(1, pools[k] + '0)');
      g.fillStyle = rg2; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }
  g.globalCompositeOperation = 'source-over';
  // fine speckle
  for (let i = 0; i < 40000; i++) {
    g.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.12)';
    g.fillRect(R(0, cw) | 0, R(0, ch) | 0, 1, 1);
  }

  // --- flooded cave: light shafts, ripples, roots, bubbles, fish ---
  g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 22; i++) {
    const x = R(-40, cw), w = R(8, 26), y0 = 150 / Q, y1 = R(420, 600) / Q, lean = R(10, 40);
    const sh = g.createLinearGradient(0, y0, 0, y1);
    sh.addColorStop(0, 'rgba(190,240,255,0.16)'); sh.addColorStop(1, 'rgba(190,240,255,0)');
    g.fillStyle = sh;
    g.beginPath(); g.moveTo(x, y0); g.lineTo(x + w, y0); g.lineTo(x + w + lean, y1); g.lineTo(x + lean, y1); g.fill();
  }
  g.globalCompositeOperation = 'source-over';
  g.lineWidth = 1;
  for (let i = 0; i < 40; i++) {
    const y = ZY(0), a = R(1, 3), f = R(0.03, 0.08), ph = R(0, 6), x0 = R(0, cw), len = R(30, 120);
    g.strokeStyle = 'rgba(170,235,255,0.12)';
    g.beginPath();
    for (let x = x0; x <= x0 + len; x += 2) g.lineTo(x, y + a * Math.sin(x * f + ph));
    g.stroke();
  }
  g.strokeStyle = 'rgba(5,24,38,0.75)';
  const root = (x, y, a, len, w) => {
    if (len < 3 || w < 0.4) return;
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
    root(x2, y2, a + R(-0.5, 0.5), len * 0.75, w * 0.7);
    if (rand() < 0.5) root(x2, y2, a + R(-1.1, 1.1), len * 0.55, w * 0.6);
  };
  for (let i = 0; i < 70; i++) { const x = R(0, cw); root(x, surf(x) + 6, Math.PI / 2 + R(-0.3, 0.3), R(6, 14), 2.2); }
  g.lineWidth = 1;
  for (let i = 0; i < 160; i++) {
    const x = R(0, cw), y = ZY(0), r = R(0.8, 2.6);
    g.strokeStyle = 'rgba(200,245,255,0.45)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
  }
  for (let i = 0; i < 26; i++) {
    const x = R(10, cw - 10), y = R(260, 560) / Q, s = R(2.5, 5), dir = rand() < 0.5 ? 1 : -1;
    glowing('rgba(110,230,255,0.9)', 5, () => {
      g.fillStyle = 'rgba(120,225,240,0.7)';
      g.beginPath(); g.ellipse(x, y, s, s * 0.45, 0, 0, Math.PI * 2); g.fill();
      g.beginPath(); g.moveTo(x - dir * s * 0.8, y); g.lineTo(x - dir * s * 1.6, y - s * 0.5); g.lineTo(x - dir * s * 1.6, y + s * 0.5); g.fill();
    });
  }

  // --- glowing cavern: hanging glow vines, glowworms, pale fossils ---
  for (let i = 0; i < 140; i++) {
    let x = R(0, cw), y = ZY(1) - 30;
    const len = R(20, 60), col = rand() < 0.5 ? 'rgba(120,255,220,0.9)' : 'rgba(255,140,230,0.9)';
    g.strokeStyle = 'rgba(70,130,90,0.5)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y);
    const pts = [];
    for (let k = 0; k < len; k += 3) { x += R(-1.2, 1.2); y += 3; g.lineTo(x, y); if (rand() < 0.3) pts.push([x, y]); }
    g.stroke();
    glowing(col, 5, () => { g.fillStyle = col; for (const [px, py] of pts) { g.beginPath(); g.arc(px, py, 1.2, 0, Math.PI * 2); g.fill(); } });
  }
  glowing('rgba(150,255,240,1)', 4, () => {
    g.fillStyle = 'rgba(170,255,240,0.8)';
    for (let i = 0; i < 500; i++) g.fillRect(R(0, cw), ZY(1), 1, 1);
  });
  g.lineWidth = 1;
  for (let i = 0; i < 50; i++) {
    const x = R(0, cw), y = ZY(1), kind = rand();
    g.strokeStyle = 'rgba(235,220,255,0.32)';
    if (kind < 0.55) {
      const s = R(0.5, 1.1);
      g.beginPath();
      for (let a = 0; a < 14; a += 0.25) { const r = 0.55 * a * s; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
      g.stroke();
    } else {
      g.beginPath(); g.moveTo(x - 10, y); g.lineTo(x + 10, y); g.stroke();
      for (let k = -7; k <= 7; k += 3) { g.beginPath(); g.moveTo(x + k, y - 4 + Math.abs(k) * 0.3); g.lineTo(x + k, y + 4 - Math.abs(k) * 0.3); g.stroke(); }
      g.beginPath(); g.moveTo(x + 10, y); g.lineTo(x + 14, y - 3); g.lineTo(x + 14, y + 3); g.closePath(); g.stroke();
    }
  }

  // --- geodes: agate nodules ---
  const agate = (x, y, r, colors) => {
    for (let k = 0; k < 7; k++) {
      g.fillStyle = colors[k % colors.length];
      g.beginPath(); g.ellipse(x, y, r * (1 - k * 0.13), r * 0.7 * (1 - k * 0.13), 0.3, 0, Math.PI * 2); g.fill();
    }
  };
  for (let i = 0; i < 26; i++) agate(R(0, cw), ZY(2), R(8, 22), ['rgba(30,110,90,0.6)', 'rgba(120,220,170,0.35)', 'rgba(20,80,70,0.6)', 'rgba(200,255,230,0.3)']);
  for (let i = 0; i < 40; i++) {
    const x = R(0, cw), y = R(2000, 2400) / Q, s = R(1.5, 3.5);
    glowing('rgba(220,250,255,1)', 9, () => {
      g.fillStyle = 'rgba(235,250,255,0.9)';
      g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s, y); g.lineTo(x, y + s * 1.4); g.lineTo(x - s, y); g.closePath(); g.fill();
      g.fillRect(x - s * 2.2, y - 0.25, s * 4.4, 0.5); g.fillRect(x - 0.25, y - s * 2.2, 0.5, s * 4.4);
    });
  }
  for (let i = 0; i < 24; i++) agate(R(0, cw), ZY(3), R(8, 22), ['rgba(80,50,150,0.6)', 'rgba(180,140,255,0.35)', 'rgba(50,40,120,0.6)', 'rgba(230,210,255,0.3)']);
  glowing('rgba(255,110,40,0.9)', 6, () => {
    for (let i = 0; i < 26; i++) {
      let x = R(0, cw), y = R(3900, 4550) / Q;
      g.strokeStyle = 'rgba(255,130,60,0.55)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 10; k++) { x += R(-6, 6); y += R(2, 6); g.lineTo(x, y); }
      g.stroke();
    }
  });

  // --- outer core: rivers of liquid iron ---
  glowing('rgba(255,150,40,1)', 10, () => {
    for (let i = 0; i < 22; i++) {
      const y0 = R(4620, 4860) / Q, a = R(3, 10), f = R(0.01, 0.03), ph = R(0, 6), x0 = R(-100, cw), len = R(150, 500);
      g.strokeStyle = rand() < 0.5 ? 'rgba(255,190,80,0.7)' : 'rgba(255,120,30,0.6)';
      g.lineWidth = R(1.5, 4);
      g.beginPath();
      for (let x = x0; x <= x0 + len; x += 3) g.lineTo(x, y0 + a * Math.sin(x * f + ph));
      g.stroke();
    }
  });

  // --- inner core: a bright crystal lattice ---
  const coreTop = cols[0][5] / Q;
  glowing('rgba(255,255,220,1)', 6, () => {
    g.strokeStyle = 'rgba(255,250,215,0.5)'; g.lineWidth = 1;
    for (let x = -ch; x < cw + ch; x += 14) {
      g.beginPath(); g.moveTo(x, coreTop - 20); g.lineTo(x + 140, ch); g.stroke();
      g.beginPath(); g.moveTo(x, coreTop - 20); g.lineTo(x - 140, ch); g.stroke();
    }
  });

  // glowing seams where the layers meet
  for (let k = 1; k <= 5; k++) {
    glowing(k >= 4 ? 'rgba(255,150,60,1)' : 'rgba(200,230,255,0.8)', 6, () => {
      g.strokeStyle = k >= 4 ? 'rgba(255,170,80,0.55)' : 'rgba(210,235,255,0.22)';
      g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(0, top(k, 0));
      for (let qx = 1; qx <= cw; qx++) g.lineTo(qx, top(k, qx));
      g.stroke();
    });
  }
  g.restore(); // end of the below-ground clip

  // the wall is drawn by a small shader that adds moving light: shimmering caustics in
  // the flooded cave and drifting glowing motes (bubbles, spores, sparks, embers)
  const wallTex = new THREE.CanvasTexture(cv); // raw colors: the shader writes them out unchanged
  wallTex.minFilter = THREE.LinearFilter; wallTex.generateMipmaps = false;
  const farMap = formations(4, gen, rand, {
    band: 420, scale: 1.6, spikes: 0.7,
    fill: ['rgba(8,40,58,0.55)', 'rgba(30,14,52,0.55)', 'rgba(8,44,34,0.55)', 'rgba(18,20,70,0.55)', 'rgba(90,26,6,0.5)', 'rgba(170,100,20,0.45)'],
  });
  const nearMap = formations(3, gen, rand, {
    band: 300, scale: 1, spikes: 1,
    fill: ['#04192a', '#12091f', '#04170f', '#0a0a24', '#2a0802', '#5a2c06'],
    rim: ['rgba(140,225,255,', 'rgba(230,140,255,', 'rgba(120,255,180,', 'rgba(150,160,255,', 'rgba(255,160,70,', 'rgba(255,245,200,'],
  });
  const lights = new Float32Array(NL * 4), lightRip = new Float32Array(NL), pulses = new Float32Array(NP * 4), cam = { value: new THREE.Vector3(W / 2, 400, 1) };
  const dim = { value: 1 };
  // depth-tested: the view first marks solid rock in the depth buffer, so the GPU skips this
  // (expensive) shader for every pixel that is hidden behind rock anyway
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthTest: true, depthWrite: false,
    uniforms: { map: { value: wallTex }, nearMap: { value: nearMap }, farMap: { value: farMap }, time, cam, dim,
      lights: { value: lights }, lightRip: { value: lightRip }, pulses: { value: pulses } },
    vertexShader: WALL_VERT, fragmentShader: WALL_FRAG,
  }));
  wall.position.set(W / 2, -H / 2, 0);
  wall.renderOrder = 0.1;
  group.add(wall);

  // ---------- sun ----------
  const [suncv, sun] = canvas(256, 256);
  const sgl = sun.createRadialGradient(128, 128, 0, 128, 128, 128);
  sgl.addColorStop(0, 'rgba(255,252,230,1)'); sgl.addColorStop(0.16, 'rgba(255,244,200,1)');
  sgl.addColorStop(0.2, 'rgba(255,226,150,0.55)'); sgl.addColorStop(0.5, 'rgba(255,210,140,0.18)'); sgl.addColorStop(1, 'rgba(255,200,140,0)');
  sun.fillStyle = sgl; sun.fillRect(0, 0, 256, 256);
  const sunMesh = plane(420, 420, texture(suncv), W * 0.8, -150, 0.2);
  group.add(sunMesh);

  // ---------- day, night and rain: a sky overlay with stars and a moon, and falling rain ----------
  const night = { value: new THREE.Vector2(0, 0) };   // darkness, rain (shared with the terrain shader)
  const skyState = { value: new THREE.Vector4(0, 0, 0, 0) }; // darkness, dusk, rain, moon x
  const nightMesh = new THREE.Mesh(new THREE.PlaneGeometry(W + 6000, skyAbove + 420), new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthTest: false, depthWrite: false,
    uniforms: { sky: skyState, time },
    vertexShader: `out vec2 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = vec2(w.x, -w.y); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `precision highp float; in vec2 vW; uniform vec4 sky; uniform float time; out vec4 o;
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        float y = vW.y, dark = sky.x, dusk = sky.y, rain = sky.z;
        float below = smoothstep(150.0, 330.0, y);                      // fades out under the ground line
        vec3 c = mix(vec3(0.02, 0.04, 0.12), vec3(0.05, 0.08, 0.2), smoothstep(-${skyAbove}.0, 200.0, y));
        float a = dark * 0.82 * (1.0 - below * 0.75);
        // dawn and dusk: a warm band low in the sky
        vec3 warm = vec3(1.0, 0.45, 0.25);
        float wa = dusk * 0.45 * smoothstep(-260.0, 120.0, y) * (1.0 - below);
        c = mix(c, warm, wa / max(0.001, a + wa)); a = a + wa * (1.0 - a);
        // stars, twinkling
        vec2 cell = floor(vW / 7.0);
        float st = step(0.985, h(cell)) * (0.6 + 0.4 * sin(time * (2.0 + 4.0 * h(cell + 3.0)) + h(cell) * 40.0));
        st *= 1.0 - smoothstep(0.6, 1.6, length(fract(vW / 7.0) - 0.5) * 3.0);
        st *= dark * (1.0 - rain) * (1.0 - smoothstep(60.0, 150.0, y));
        c += st; a = max(a, st);
        // the moon, opposite the sun
        vec2 mq = vW - vec2(sky.w, -230.0);
        float md = length(mq), moon = (1.0 - smoothstep(26.0, 28.0, md)) * dark * (1.0 - rain * 0.8);
        float shade = 1.0 - smoothstep(20.0, 30.0, length(mq - vec2(11.0, -6.0)));
        vec3 mc = vec3(0.95, 0.93, 0.82) * (0.85 + 0.15 * h(floor(mq / 4.0)));
        c = mix(c, mix(mc, c, shade * 0.85), moon); a = max(a, moon);
        float glow = exp(-md / 70.0) * 0.25 * dark * (1.0 - rain); c += vec3(0.6, 0.65, 0.8) * glow; a = max(a, glow);
        // rain clouds grey the whole sky
        c = mix(c, vec3(0.32, 0.35, 0.4), rain * 0.5 * (1.0 - dark * 0.6)); a = max(a, rain * 0.45 * (1.0 - below));
        o = vec4(c, a);
      }`,
  }));
  nightMesh.position.set(W / 2, -((420 - skyAbove) / 2 - 90), 0);
  nightMesh.renderOrder = 0.15;
  group.add(nightMesh);
  const rainMesh = new THREE.Mesh(new THREE.PlaneGeometry(W + 6000, skyAbove + 420), new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthTest: false, depthWrite: false,
    uniforms: { sky: skyState, time },
    vertexShader: `out vec2 vW; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = vec2(w.x, -w.y); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `precision highp float; in vec2 vW; uniform vec4 sky; uniform float time; out vec4 o;
      float h(float p) { return fract(sin(p * 127.1) * 43758.5453); }
      void main() {
        float rain = sky.z;
        if (rain < 0.01) discard;
        float a = 0.0;
        for (int i = 0; i < 3; i++) {                                    // three layers of slanted streaks
          float fi = float(i), sp = 5.0 + fi * 3.0;
          vec2 q = vec2(vW.x + vW.y * 0.18, vW.y - time * (520.0 + fi * 160.0));
          float col = floor(q.x / sp), off = h(col + fi * 31.0);
          float y = fract(q.y / (90.0 + 40.0 * off) + off);
          float streak = step(0.55 + 0.4 * (1.0 - rain), h(col * 1.7 + fi)) * smoothstep(0.0, 0.08, y) * smoothstep(0.3, 0.12, y);
          streak *= 1.0 - smoothstep(0.3, 0.6, abs(fract(q.x / sp) - 0.5) * 2.0 * sp / 2.0);
          a = max(a, streak * (0.55 - fi * 0.12));
        }
        a *= rain * (1.0 - smoothstep(200.0, 300.0, vW.y));
        o = vec4(0.75, 0.82, 0.92, a);
      }`,
  }));
  rainMesh.position.copy(nightMesh.position);
  rainMesh.renderOrder = 0.35;
  group.add(rainMesh);

  // ---------- clouds (they drift, and move a little slower than the camera) ----------
  const [ccv, cg] = canvas(256, 110);
  const puff = (x, y, r, c) => { cg.fillStyle = c; cg.beginPath(); cg.arc(x, y, r, 0, Math.PI * 2); cg.fill(); };
  const blobs = [[60, 70, 30], [100, 52, 40], [150, 58, 36], [190, 72, 26], [125, 78, 30], [80, 80, 24]];
  for (const [x, y, r] of blobs) puff(x, y + 5, r, 'rgba(150,180,210,1)');
  for (const [x, y, r] of blobs) puff(x, y, r, 'rgba(255,255,255,1)');
  for (const [x, y, r] of blobs) puff(x - r * 0.25, y - r * 0.3, r * 0.55, 'rgba(255,255,255,1)');
  const cloudTex = texture(ccv);
  const clouds = [];
  for (let i = 0; i < 12; i++) {
    const s = R(0.8, 1.9);
    const m = plane(256 * s, 110 * s, cloudTex, 0, 0, 0.3, { opacity: R(0.7, 0.95) });
    m.userData = { x0: R(-1500, W + 1500), y: i < 7 ? R(-40, 95 - 55 * s) : R(-330, -60), speed: R(4, 12), par: R(0.15, 0.45) };
    clouds.push(m); group.add(m);
  }

  const span = W + 3000;
  return {
    group, lights, lightRip, pulses, night, dim, weather: true,
    update(t, camX, camY = 400, zoom = 1) {
      time.value = t;
      cam.value.set(camX, camY, zoom);
      // a full day lasts 8 minutes; now and then it rains for a while
      const a = ((t / 480 + 0.12) % 1) * Math.PI * 2, sun = Math.sin(a);
      const on = this.weather ? 1 : 0;
      const dark = on * Math.min(1, Math.max(0, (0.15 - sun) / 0.4));
      const dusk = on * Math.exp(-(((sun - 0.02) / 0.16) ** 2));
      const r = (0.5 + 0.5 * Math.sin(t / 53 + 2)) * (0.5 + 0.5 * Math.sin(t / 97 + 4));
      const rain = on * Math.min(1, Math.max(0, (r - 0.45) / 0.2));
      skyState.value.set(dark, dusk, rain, W / 2 - Math.cos(a) * W * 0.6);
      night.value.set(dark, rain);
      nightMesh.visible = dark > 0.005 || dusk > 0.01 || rain > 0.005; // nothing to draw in plain daylight
      rainMesh.visible = rain > 0.005;
      sunMesh.position.set(on ? W / 2 + Math.cos(a) * W * 0.6 : W * 0.8, on ? -(-150 + Math.max(0, 0.6 - sun) * 520) : 150, 0);
      sunMesh.material.opacity = 1 - rain * 0.7;
      const cl = 1 - dark * 0.65, grey = 1 - rain * 0.35;
      for (const m of clouds) m.material.color.setRGB(cl * grey, cl * grey, cl * (0.9 + 0.1 * grey) + dark * 0.08);
      for (const m of clouds) {
        const u = m.userData;
        let x = u.x0 + t * u.speed + camX * u.par;
        x = ((x + 1500) % span + span) % span - 1500;
        m.position.set(x, -u.y, 0);
      }
    },
  };
}
