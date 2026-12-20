// The hidden picture behind the field. Digging makes rock transparent, so this
// shows through: sky, a buried town, fossils, crystal caverns and lava.
import * as THREE from 'three';
import { W, H } from '../config.js';
import { mulberry32 } from '../core/rng.js';

const Q = 4; // drawn at quarter resolution, scaled up with nearest filtering for a pixel-art look

export function makeBackground(gen, seed) {
  const cw = W / Q, ch = H / Q;
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const g = cv.getContext('2d');
  const rand = mulberry32(seed + 99);

  // back walls of each layer, following the real layer boundaries
  const walls = ['#24170e', '#301a10', '#22232a', '#16171e', '#210b08'];
  const surface = new Float32Array(cw);
  for (let qx = 0; qx < cw; qx++) {
    const c = gen.column(qx * Q);
    surface[qx] = c[0];
    const ys = [c[0] + 12, c[1], c[2], c[3], c[4], H]; // wall starts a little below the surface, so sky never looks blocky
    for (let k = 0; k < 5; k++) {
      g.fillStyle = walls[k];
      g.fillRect(qx, Math.floor(ys[k] / Q), 1, Math.ceil((ys[k + 1] - ys[k]) / Q) + 1);
    }
  }
  // grain
  for (let i = 0; i < 26000; i++) {
    const x = rand() * cw, y = rand() * ch;
    g.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.18)';
    g.fillRect(x | 0, y | 0, 1 + (rand() * 2 | 0), 1);
  }
  // sky, drawn last above the surface so nothing speckles it
  const sky = g.createLinearGradient(0, 0, 0, 55);
  sky.addColorStop(0, '#7cc4f0'); sky.addColorStop(1, '#f6d7a7');
  g.fillStyle = sky;
  for (let qx = 0; qx < cw; qx++) g.fillRect(qx, 0, 1, Math.ceil((surface[qx] + 12) / Q));

  // buried town in the clay (rows of little houses)
  for (let i = 0; i < 26; i++) {
    const x = rand() * (cw - 20), base = 190 + rand() * 230, w = 8 + rand() * 9, h = 6 + rand() * 8;
    g.fillStyle = 'rgba(120,70,40,0.55)';
    g.fillRect(x, base - h, w, h);
    g.beginPath(); g.moveTo(x - 1, base - h); g.lineTo(x + w / 2, base - h - 5); g.lineTo(x + w + 1, base - h); g.fill();
    g.fillStyle = 'rgba(255,200,120,0.35)';
    g.fillRect(x + 2, base - h + 2, 2, 2); g.fillRect(x + w - 4, base - h + 2, 2, 2);
  }
  // fossils in the stone: ammonite spirals and fish bones
  g.lineWidth = 1;
  for (let i = 0; i < 40; i++) {
    const x = rand() * cw, y = 470 + rand() * 330;
    g.strokeStyle = 'rgba(225,215,190,0.33)';
    if (rand() < 0.6) {
      g.beginPath();
      for (let a = 0; a < 12; a += 0.3) { const r = 0.6 * a; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
      g.stroke();
    } else {
      g.beginPath(); g.moveTo(x - 9, y); g.lineTo(x + 9, y); g.stroke();
      for (let k = -6; k <= 6; k += 3) { g.beginPath(); g.moveTo(x + k, y - 3); g.lineTo(x + k, y + 3); g.stroke(); }
    }
  }
  // crystal caverns in the deep rock
  for (let i = 0; i < 70; i++) {
    const x = rand() * cw, y = 820 + rand() * 330, s = 2 + rand() * 6;
    g.fillStyle = `rgba(${90 + rand() * 60},${200 + rand() * 55},230,0.45)`;
    g.beginPath(); g.moveTo(x, y - s * 1.6); g.lineTo(x + s / 2, y); g.lineTo(x - s / 2, y); g.fill();
  }
  // lava glow near the bottom
  const lava = g.createLinearGradient(0, 1150, 0, ch);
  lava.addColorStop(0, 'rgba(255,90,20,0)'); lava.addColorStop(1, 'rgba(255,110,30,0.45)');
  g.fillStyle = lava; g.fillRect(0, 1150, cw, ch - 1150);

  const tex = new THREE.CanvasTexture(cv);
  tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ map: tex }));
  mesh.position.set(W / 2, -H / 2, -1);
  return mesh;
}
