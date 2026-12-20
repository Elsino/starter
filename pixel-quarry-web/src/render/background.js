// Everything behind the rock: the sky (with sun, hills, a far-off town and
// drifting clouds) and the hidden back wall that digging reveals: roots, a
// buried village, fossils, olivine and diamonds, bridgmanite, rivers of liquid
// iron and the crystal lattice of the inner core.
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

export function makeBackground(gen, seed, skyAbove) {
  const rand = mulberry32(seed + 99);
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

  // the back wall, layer by layer along the real (wavy) boundaries
  const bands = [
    ['#3e2918', '#2e1d11'], // topsoil
    ['#3f2415', '#2b1810'], // clay (rest of the crust)
    ['#2b3431', '#212827'], // upper mantle (olivine-green rock)
    ['#24232f', '#191823'], // lower mantle
    ['#3c1208', '#64200a'], // outer core (liquid iron)
    ['#8a5414', '#d49a2a'], // inner core
  ];
  const top = (k, qx) => (k === 0 ? cols[qx][0] + 12 : cols[qx][k]) / Q;
  for (let k = 0; k < 6; k++) {
    const y0 = (k === 0 ? 150 : cols[0][k]) / Q, y1 = (k === 5 ? H : cols[0][k + 1]) / Q;
    const gr = g.createLinearGradient(0, y0, 0, y1);
    gr.addColorStop(0, bands[k][0]); gr.addColorStop(1, bands[k][1]);
    g.fillStyle = gr;
    g.beginPath(); g.moveTo(0, top(k, 0));
    for (let qx = 1; qx <= cw; qx++) g.lineTo(qx, top(k, qx));
    g.lineTo(cw, ch); g.lineTo(0, ch); g.fill();
  }
  // clip everything after this to below the ground
  g.save();
  g.beginPath(); g.moveTo(0, top(0, 0));
  for (let qx = 1; qx <= cw; qx++) g.lineTo(qx, top(0, qx));
  g.lineTo(cw, ch); g.lineTo(0, ch); g.clip();

  // soft blotches and grain so the wall reads as rock, not paint
  for (let i = 0; i < 5000; i++) {
    const x = R(0, cw), y = R(0, ch), r = R(2, 16);
    g.fillStyle = rand() < 0.5 ? 'rgba(255,240,220,0.025)' : 'rgba(0,0,0,0.07)';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 70000; i++) {
    g.fillStyle = rand() < 0.45 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.16)';
    g.fillRect(R(0, cw) | 0, R(0, ch) | 0, 1, 1);
  }
  // strata lines in the crust
  g.lineWidth = 1;
  for (let i = 0; i < 70; i++) {
    const y = R(330, 1780) / Q, a = R(2, 6), f = R(0.005, 0.02), ph = R(0, 6);
    g.strokeStyle = rand() < 0.5 ? 'rgba(255,210,160,0.05)' : 'rgba(0,0,0,0.12)';
    g.beginPath();
    for (let x = 0; x <= cw; x += 4) g.lineTo(x, y + a * Math.sin(x * f + ph));
    g.stroke();
  }
  // a faint glowing seam along every layer boundary
  for (let k = 1; k <= 5; k++) {
    g.strokeStyle = k >= 4 ? 'rgba(255,150,60,0.35)' : 'rgba(255,220,170,0.1)';
    g.lineWidth = k >= 4 ? 2 : 1;
    g.beginPath(); g.moveTo(0, top(k, 0));
    for (let qx = 1; qx <= cw; qx++) g.lineTo(qx, top(k, qx));
    g.stroke();
  }

  // roots just under the grass
  g.strokeStyle = 'rgba(120,80,45,0.55)';
  const root = (x, y, a, len, w) => {
    if (len < 3 || w < 0.4) return;
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    g.lineWidth = w; g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
    root(x2, y2, a + R(-0.5, 0.5), len * 0.75, w * 0.7);
    if (rand() < 0.5) root(x2, y2, a + R(-1.1, 1.1), len * 0.55, w * 0.6);
  };
  for (let i = 0; i < 60; i++) { const x = R(0, cw); root(x, surf(x) + 6, Math.PI / 2 + R(-0.3, 0.3), R(6, 12), 2); }

  // a buried village in the topsoil and clay
  for (let i = 0; i < 34; i++) {
    const x = R(0, cw - 24), base = R(300, 560) / Q, w = R(10, 18), h = R(8, 15);
    g.fillStyle = 'rgba(150,92,52,0.5)'; g.fillRect(x, base - h, w, h);
    g.fillStyle = 'rgba(110,50,32,0.6)';
    g.beginPath(); g.moveTo(x - 2, base - h); g.lineTo(x + w / 2, base - h - 7); g.lineTo(x + w + 2, base - h); g.fill();
    g.fillStyle = 'rgba(255,205,120,0.4)';
    g.fillRect(x + 2, base - h + 3, 3, 3); g.fillRect(x + w - 5, base - h + 3, 3, 3);
    g.fillStyle = 'rgba(60,32,18,0.6)'; g.fillRect(x + w / 2 - 1.5, base - 5, 3, 5);
    if (rand() < 0.15) { // a little church tower
      g.fillStyle = 'rgba(150,92,52,0.5)'; g.fillRect(x + w, base - h - 10, 5, h + 10);
      g.fillStyle = 'rgba(110,50,32,0.6)';
      g.beginPath(); g.moveTo(x + w - 1, base - h - 10); g.lineTo(x + w + 2.5, base - h - 17); g.lineTo(x + w + 6, base - h - 10); g.fill();
    }
  }
  // old pipes and a mine cart track
  g.strokeStyle = 'rgba(120,130,140,0.25)'; g.lineWidth = 2;
  for (let i = 0; i < 8; i++) { const y = R(640, 1000) / Q, x = R(0, cw - 200); g.beginPath(); g.moveTo(x, y); g.lineTo(x + R(80, 200), y); g.stroke(); }

  // fossils in the deep crust: ammonites, fish and a long-necked skeleton or two
  g.lineWidth = 1;
  for (let i = 0; i < 70; i++) {
    const x = R(0, cw), y = R(700, 1750) / Q, kind = rand();
    g.strokeStyle = 'rgba(232,220,190,0.35)';
    if (kind < 0.55) {
      const s = R(0.5, 1.1);
      g.beginPath();
      for (let a = 0; a < 14; a += 0.25) { const r = 0.55 * a * s; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
      g.stroke();
    } else if (kind < 0.9) {
      g.beginPath(); g.moveTo(x - 10, y); g.lineTo(x + 10, y); g.stroke();
      for (let k = -7; k <= 7; k += 3) { g.beginPath(); g.moveTo(x + k, y - 4 + Math.abs(k) * 0.3); g.lineTo(x + k, y + 4 - Math.abs(k) * 0.3); g.stroke(); }
      g.beginPath(); g.moveTo(x + 10, y); g.lineTo(x + 14, y - 3); g.lineTo(x + 14, y + 3); g.closePath(); g.stroke();
    } else {
      g.beginPath();
      for (let k = 0; k < 40; k++) { const px = x + k * 1.6, py = y - 14 * Math.sin(Math.min(1, k / 14) * Math.PI / 2) + (k > 14 ? (k - 14) * 0.3 : 0); g.lineTo(px, py); }
      g.stroke();
      for (let k = 16; k < 34; k += 3) { g.beginPath(); g.moveTo(x + k * 1.6, y - 10); g.lineTo(x + k * 1.6, y - 3); g.stroke(); }
    }
  }

  // crystals: olivine and diamonds in the upper mantle, bridgmanite in the lower
  const crystal = (x, y, s, fill, edge, glow) => {
    g.save();
    if (glow) { g.shadowColor = glow; g.shadowBlur = s * 1.5; }
    const n = 2 + (rand() * 3 | 0);
    for (let k = 0; k < n; k++) {
      const a = -Math.PI / 2 + R(-0.7, 0.7), l = s * R(1.2, 2.2), w = s * 0.45;
      const tx = x + Math.cos(a) * l, ty = y + Math.sin(a) * l;
      const nx = -Math.sin(a) * w, ny = Math.cos(a) * w;
      g.fillStyle = fill; g.strokeStyle = edge; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x + nx, y + ny); g.lineTo(tx, ty); g.lineTo(x - nx, y - ny); g.closePath(); g.fill(); g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.25)';
      g.beginPath(); g.moveTo(x + nx * 0.4, y + ny * 0.4); g.lineTo(tx, ty); g.lineTo(x, y); g.closePath(); g.fill();
    }
    g.restore();
  };
  for (let i = 0; i < 120; i++) crystal(R(0, cw), R(1900, 3150) / Q, R(2, 6), 'rgba(110,190,90,0.5)', 'rgba(190,240,160,0.5)', 'rgba(140,230,110,0.6)');
  for (let i = 0; i < 30; i++) {
    const x = R(0, cw), y = R(2000, 2400) / Q, s = R(1.5, 3.5);
    g.save(); g.shadowColor = 'rgba(200,240,255,0.9)'; g.shadowBlur = 8;
    g.fillStyle = 'rgba(225,245,255,0.75)';
    g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s, y); g.lineTo(x, y + s * 1.4); g.lineTo(x - s, y); g.closePath(); g.fill();
    g.restore();
  }
  for (let i = 0; i < 90; i++) crystal(R(0, cw), R(3300, 4550) / Q, R(2, 7), 'rgba(140,100,170,0.32)', 'rgba(200,170,230,0.35)', 'rgba(170,120,230,0.4)');
  // glowing cracks deep in the lower mantle
  g.save(); g.shadowColor = 'rgba(255,110,40,0.9)'; g.shadowBlur = 6;
  for (let i = 0; i < 26; i++) {
    let x = R(0, cw), y = R(3900, 4550) / Q;
    g.strokeStyle = 'rgba(255,120,50,0.45)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 10; k++) { x += R(-6, 6); y += R(2, 6); g.lineTo(x, y); }
    g.stroke();
  }
  g.restore();

  // outer core: rivers of liquid iron
  g.save(); g.shadowColor = 'rgba(255,140,40,1)'; g.shadowBlur = 10;
  for (let i = 0; i < 18; i++) {
    const y0 = R(4620, 4860) / Q, a = R(3, 10), f = R(0.01, 0.03), ph = R(0, 6), x0 = R(-100, cw), len = R(150, 500);
    g.strokeStyle = rand() < 0.5 ? 'rgba(255,170,60,0.6)' : 'rgba(255,110,30,0.55)';
    g.lineWidth = R(1.5, 4);
    g.beginPath();
    for (let x = x0; x <= x0 + len; x += 3) g.lineTo(x, y0 + a * Math.sin(x * f + ph));
    g.stroke();
  }
  g.restore();

  // inner core: a bright crystal lattice
  const coreTop = cols[0][5] / Q;
  g.save(); g.shadowColor = 'rgba(255,255,220,1)'; g.shadowBlur = 6;
  g.strokeStyle = 'rgba(255,250,215,0.45)'; g.lineWidth = 1;
  for (let x = -ch; x < cw + ch; x += 14) {
    g.beginPath(); g.moveTo(x, coreTop - 20); g.lineTo(x + 140, ch); g.stroke();
    g.beginPath(); g.moveTo(x, coreTop - 20); g.lineTo(x - 140, ch); g.stroke();
  }
  g.restore();
  // heat haze rising from the core
  const heat = g.createLinearGradient(0, 4300 / Q, 0, ch);
  heat.addColorStop(0, 'rgba(255,100,30,0)'); heat.addColorStop(1, 'rgba(255,170,60,0.35)');
  g.fillStyle = heat; g.fillRect(0, 4300 / Q, cw, ch - 4300 / Q);
  g.restore(); // end of the below-ground clip

  group.add(plane(W, H, texture(cv, true), W / 2, H / 2, 0.1));

  // ---------- sun ----------
  const [suncv, sun] = canvas(256, 256);
  const sgl = sun.createRadialGradient(128, 128, 0, 128, 128, 128);
  sgl.addColorStop(0, 'rgba(255,252,230,1)'); sgl.addColorStop(0.16, 'rgba(255,244,200,1)');
  sgl.addColorStop(0.2, 'rgba(255,226,150,0.55)'); sgl.addColorStop(0.5, 'rgba(255,210,140,0.18)'); sgl.addColorStop(1, 'rgba(255,200,140,0)');
  sun.fillStyle = sgl; sun.fillRect(0, 0, 256, 256);
  group.add(plane(420, 420, texture(suncv), W * 0.8, -150, 0.2));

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
    group,
    update(time, camX) {
      for (const m of clouds) {
        const u = m.userData;
        let x = u.x0 + time * u.speed + camX * u.par;
        x = ((x + 1500) % span + span) % span - 1500;
        m.position.set(x, -u.y, 0);
      }
    },
  };
}
