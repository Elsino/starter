// Draws the game state with three.js: 160 chunk textures, balls, debris.
import * as THREE from 'three';
import { W, H, CS, CX, CY } from '../config.js';
import { COLOR } from '../core/materials.js';

export const MAX_ZOOM = 10;
const SKY_ABOVE = 400; // how far the camera may look above the top of the field
import { makeBackground } from './background.js';

const VERT = /* glsl */`
  out vec2 vUv; out vec2 vWorld;
  void main() {
    vUv = uv;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xy;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;
const FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D map; uniform sampler2D wearMap; uniform sampler2D palette; uniform float time;
  in vec2 vUv; in vec2 vWorld; out vec4 outColor;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float idAt(vec2 uv) { return texture(map, uv).r * 255.0; }
  void main() {
    vec2 uv = vec2(vUv.x, 1.0 - vUv.y);          // texture row 0 is the top of the chunk
    float id = idAt(uv);
    if (id < 0.5) discard;                        // air: the picture behind shows through
    vec4 c = texture(palette, vec2((id + 0.5) / 256.0, 0.5));
    vec2 cell = floor(vec2(vWorld.x, -vWorld.y));
    c.rgb *= 0.86 + 0.26 * hash(cell);            // rock grain
    float w = texture(wearMap, uv).r;             // 0 = untouched, 1 = nearly broken
    if (w > 0.0) {
      c.rgb *= 1.0 - 0.5 * w;                     // bruised, darker earth
      float h1 = hash(cell * 1.37 + 5.1), clump = hash(floor(cell / 2.0) + 9.7);
      if (h1 * 0.55 + clump * 0.45 < w * 0.72) c.rgb *= 0.42;          // crack pixels, in 2×2 clumps
      else if (h1 > 1.0 - w * 0.18) c.rgb = mix(c.rgb, vec3(1.0, 0.93, 0.8), 0.18); // chipped light flecks
    }
    if (id > 20.5 && id < 21.5) {                 // TNT: striped, pulsing
      c.rgb *= mod(cell.y, 4.0) < 2.0 ? 1.0 : 0.72;
      c.rgb += 0.12 * sin(time * 6.0 + cell.x * 0.1);
    }
    float t = 1.0 / 256.0;
    if (idAt(uv - vec2(0.0, t)) < 0.5) c.rgb *= 1.22;      // lit edge where air is above
    else if (idAt(uv + vec2(0.0, t)) < 0.5) c.rgb *= 0.72; // shadow where air is below
    if (id > 9.5 && id < 12.5)                    // ore sparkle
      c.rgb += 0.45 * step(0.992, hash(cell + floor(time * 4.0)));
    outColor = vec4(c.rgb, 1.0);
  }`;

export class View {
  constructor(canvas, game) {
    this.game = game;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x120c09);
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
    this.camera.position.z = 5;
    this.camX = W / 2; this.camY = 400; this.zoom = 0.5;

    this.scene.add(makeBackground(game.gen, game.seed));
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(W + 4000, SKY_ABOVE + 4), new THREE.MeshBasicMaterial({ color: 0x7cc4f0 }));
    sky.position.set(W / 2, SKY_ABOVE / 2 - 2, -1);
    this.scene.add(sky);

    // palette: material id → color
    const pal = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const c = COLOR[i];
      pal[i * 4] = (c >> 16) & 255; pal[i * 4 + 1] = (c >> 8) & 255; pal[i * 4 + 2] = c & 255; pal[i * 4 + 3] = 255;
    }
    const palette = new THREE.DataTexture(pal, 256, 1, THREE.RGBAFormat);
    palette.needsUpdate = true;
    this.time = { value: 0 };

    // one mesh + 1-byte texture per chunk
    const geo = new THREE.PlaneGeometry(CS, CS);
    const empty = new Uint8Array(CS * CS);
    this.chunkTex = []; this.chunkMesh = []; this.wearTex = [];
    for (let ci = 0; ci < CX * CY; ci++) {
      const tex = new THREE.DataTexture(empty, CS, CS, THREE.RedFormat, THREE.UnsignedByteType);
      tex.magFilter = tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false; tex.unpackAlignment = 1;
      const wtex = new THREE.DataTexture(empty, CS, CS, THREE.RedFormat, THREE.UnsignedByteType);
      wtex.magFilter = wtex.minFilter = THREE.NearestFilter;
      wtex.generateMipmaps = false; wtex.unpackAlignment = 1;
      this.wearTex.push(wtex);
      const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG,
        uniforms: { map: { value: tex }, wearMap: { value: wtex }, palette: { value: palette }, time: this.time },
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set((ci % CX) * CS + CS / 2, -(((ci / CX) | 0) * CS + CS / 2), 0);
      mesh.visible = false;
      this.scene.add(mesh);
      this.chunkTex.push(tex); this.chunkMesh.push(mesh);
    }

    // balls: one instanced circle
    const max = game.balls.px.length;
    this.ballMesh = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 14), new THREE.MeshBasicMaterial({ color: 0xfff1d0 }), max);
    this.ballMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.ballMesh.frustumCulled = false;
    this.ballMesh.position.z = 2;
    this.ballMesh.count = 0;
    this.scene.add(this.ballMesh);
    this.ballRim = new THREE.InstancedMesh(this.ballMesh.geometry, new THREE.MeshBasicMaterial({ color: 0x2a1a10 }), max);
    this.ballRim.instanceMatrix = this.ballMesh.instanceMatrix; // shares positions; scaled up in the shader via onBeforeCompile
    this.ballRim.frustumCulled = false;
    this.ballRim.position.z = 1.9;
    this.ballRim.scale.set(1, 1, 1);
    this.ballRim.material.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position * 1.35;');
    };
    this.ballRim.count = 0;
    this.scene.add(this.ballRim);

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
    this.debris = new THREE.Points(dg, new THREE.PointsMaterial({ size: 2, vertexColors: true, sizeAttenuation: false }));
    this.debris.frustumCulled = false;
    this.debris.position.z = 1;
    this.scene.add(this.debris);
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
      vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.fx.frustumCulled = false;
    this.fx.position.z = 3;
    this.scene.add(this.fx);
    this.dust = new THREE.Points(View.pointGeometry(1500), this.fx.material.clone());
    this.dust.material.blending = THREE.NormalBlending;
    this.dust.material.uniforms.scale = this.fxScale;
    this.dust.frustumCulled = false;
    this.dust.position.z = 1.5;
    this.scene.add(this.dust);
    this.dustState = this.makePool(this.dust.geometry, 1500);
    this.flashState = this.makePool(fg, this.fxMax);

    this.tmpColor = new THREE.Color();
    this.matColors = [];
    for (let i = 0; i < 256; i++) { const c = new THREE.Color(COLOR[i]); this.matColors.push([c.r, c.g, c.b]); }
    // raw sRGB 0..1 for the custom point shaders (they skip color management)
    this.rawColors = [];
    for (let i = 0; i < 256; i++) { const c = COLOR[i]; this.rawColors.push([(c >> 16 & 255) / 255, (c >> 8 & 255) / 255, (c & 255) / 255]); }

    this.shake = 0;
    this.lens = null; // { sx, sy, size, zoom } when the magnifier is on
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

  /** One soft point: grows from size s0 to s1 and fades out over `life` seconds. */
  spawnFx(p, x, y, r, g, b, s0, s1, a0, life, vy = 0) {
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

  sync(dt) {
    const g = this.game, f = g.field, b = g.balls;
    this.time.value += dt;

    // upload changed chunks (at most 16 per frame)
    let uploads = 0;
    while (f.dirtyList.length && uploads < 24) {
      const ci = f.dirtyList.shift();
      f.dirtyFlag[ci] = 0;
      const tex = this.chunkTex[ci];
      tex.image.data = f.mat[ci];
      tex.needsUpdate = true;
      const wt = this.wearTex[ci];
      wt.image.data = f.wear[ci];
      wt.needsUpdate = true;
      this.chunkMesh[ci].visible = true;
      uploads++;
    }

    // balls: write instance matrices directly (scale, then translate)
    const m = this.ballMesh.instanceMatrix.array;
    const minR = 1.6 / this.zoom; // never smaller than ~1.6 screen pixels
    for (let i = 0; i < b.n; i++) {
      const s = Math.max(b.r[i], minR), o = i * 16;
      m[o] = s; m[o + 1] = 0; m[o + 2] = 0; m[o + 3] = 0;
      m[o + 4] = 0; m[o + 5] = s; m[o + 6] = 0; m[o + 7] = 0;
      m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = 1; m[o + 11] = 0;
      m[o + 12] = b.px[i]; m[o + 13] = -b.py[i]; m[o + 14] = 0; m[o + 15] = 1;
    }
    this.ballMesh.count = this.ballRim.count = b.n;
    this.ballMesh.instanceMatrix.needsUpdate = true;
    if (b.n) this.ballMesh.instanceMatrix.addUpdateRange(0, b.n * 16);

    // impacts: a quick warm flash and a puff of dust in the color of what was hit
    const hits = b.hits, hitChance = Math.min(1, 120 / Math.max(1, b.hitN));
    for (let h = 0; h < b.hitN; h++) {
      if (Math.random() > hitChance) continue;
      const x = hits[h * 3], y = hits[h * 3 + 1], st = hits[h * 3 + 2];
      if (st > 0.25) this.spawnFx(this.flashState, x, y, 1.0, 0.85, 0.6, 4, 10 + 10 * st, 0.55 * st, 0.12);
      const id = f.get(Math.floor(x), Math.floor(y + 3)) || f.get(Math.floor(x), Math.floor(y + 5));
      const c = this.rawColors[id] || this.rawColors[2];
      if (Math.random() < 0.5) this.spawnFx(this.dustState, x + (Math.random() - 0.5) * 4, y, Math.min(1, c[0] * 1.15), Math.min(1, c[1] * 1.15), Math.min(1, c[2] * 1.15), 4, 14 + 10 * st, 0.45, 0.5 + Math.random() * 0.3, 18);
    }
    b.hitN = 0;
    // explosions: big flash, a ring of dust, shake
    const bl = f.blastLog;
    for (let i = 0; i < bl.length; i += 3) {
      const x = bl[i], y = bl[i + 1], r = bl[i + 2];
      this.spawnFx(this.flashState, x, y, 1.0, 0.7, 0.3, r, r * 4.5, 1.0, 0.35);
      this.spawnFx(this.flashState, x, y, 1.0, 0.95, 0.8, r * 0.5, r * 2, 1.0, 0.18);
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * Math.PI * 2;
        this.spawnFx(this.dustState, x + Math.cos(a) * r, y + Math.sin(a) * r, 0.45, 0.36, 0.3, r * 0.6, r * 1.6, 0.6, 0.9 + Math.random() * 0.5, 25);
      }
      this.shake = Math.max(this.shake, Math.min(1.2, 0.5 + bl.length * 0.05));
    }
    this.updatePool(this.flashState, dt);
    this.updatePool(this.dustState, dt);
    this.fxScale.value = this.zoom * this.renderer.getPixelRatio();

    // debris from this frame's broken pixels
    const ev = f.events, chance = Math.min(1, 500 / Math.max(1, f.eventCount));
    for (let e = 0; e < f.eventCount; e++) {
      if (Math.random() > chance) continue;
      const k = this.dNext; this.dNext = (k + 1) % this.debrisMax;
      const x = ev[e * 3], y = ev[e * 3 + 1], c = this.matColors[ev[e * 3 + 2]];
      this.dPos[k * 3] = x + 0.5; this.dPos[k * 3 + 1] = -y - 0.5;
      this.dVel[k * 2] = (Math.random() - 0.5) * 180; this.dVel[k * 2 + 1] = 60 + Math.random() * 160;
      this.dLife[k] = 0.5 + Math.random() * 0.5;
      this.dCol[k * 3] = c[0]; this.dCol[k * 3 + 1] = c[1]; this.dCol[k * 3 + 2] = c[2];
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
    this.debris.material.size = Math.max(2, Math.min(7, this.zoom * 2.2)) * this.renderer.getPixelRatio();

    // camera
    const hw = this.w / 2 / this.zoom, hh = this.h / 2 / this.zoom;
    let sx = 0, sy = 0;
    if (this.shake > 0) { this.shake = Math.max(0, this.shake - dt * 3); sx = (Math.random() - 0.5) * this.shake * 8; sy = (Math.random() - 0.5) * this.shake * 8; }
    const cam = this.camera;
    cam.left = -hw; cam.right = hw; cam.top = hh; cam.bottom = -hh;
    cam.position.set(this.camX + sx, -this.camY + sy, 5);
    cam.updateProjectionMatrix();
    this.renderer.render(this.scene, cam);
    if (this.lens) this.renderLens();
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
    const pr = r.getPixelRatio();
    this.fxScale.value = L.zoom * pr;
    this.debris.material.size = Math.min(14, L.zoom * 1.3) * pr;
    r.setScissorTest(true);
    r.setScissor(x, yGl, L.size, L.size);
    r.setViewport(x, yGl, L.size, L.size);
    r.render(this.scene, c);
    r.setScissorTest(false);
    r.setViewport(0, 0, this.w, this.h);
  }
}
