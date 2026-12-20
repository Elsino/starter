// Draws the game state with three.js: 160 chunk textures, balls, debris.
import * as THREE from 'three';
import { W, H, CS, CX, CY } from '../config.js';
import { COLOR } from '../core/materials.js';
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
  uniform sampler2D map; uniform sampler2D palette; uniform float time;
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
    this.chunkTex = []; this.chunkMesh = [];
    for (let ci = 0; ci < CX * CY; ci++) {
      const tex = new THREE.DataTexture(empty, CS, CS, THREE.RedFormat, THREE.UnsignedByteType);
      tex.magFilter = tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false; tex.unpackAlignment = 1;
      const mat = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG,
        uniforms: { map: { value: tex }, palette: { value: palette }, time: this.time },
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
    this.tmpColor = new THREE.Color();
    this.matColors = [];
    for (let i = 0; i < 256; i++) { const c = new THREE.Color(COLOR[i]); this.matColors.push([c.r, c.g, c.b]); }

    this.shake = 0;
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
    this.zoom = Math.min(4, Math.max(this.minZoom(), z));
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
    this.camY = Math.min(H + 60 - hh, Math.max(-80 + hh, this.camY));
  }

  sync(dt) {
    const g = this.game, f = g.field, b = g.balls;
    this.time.value += dt;

    // upload changed chunks (at most 16 per frame)
    let uploads = 0;
    while (f.dirtyList.length && uploads < 16) {
      const ci = f.dirtyList.shift();
      f.dirtyFlag[ci] = 0;
      const tex = this.chunkTex[ci];
      tex.image.data = f.mat[ci];
      tex.needsUpdate = true;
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

    // debris from this frame's broken pixels
    const ev = f.events, chance = Math.min(1, 300 / Math.max(1, f.eventCount));
    for (let e = 0; e < f.eventCount; e++) {
      if (Math.random() > chance) continue;
      const k = this.dNext; this.dNext = (k + 1) % this.debrisMax;
      const x = ev[e * 3], y = ev[e * 3 + 1], c = this.matColors[ev[e * 3 + 2]];
      this.dPos[k * 3] = x + 0.5; this.dPos[k * 3 + 1] = -y - 0.5;
      this.dVel[k * 2] = (Math.random() - 0.5) * 140; this.dVel[k * 2 + 1] = 40 + Math.random() * 120;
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
    this.debris.material.size = Math.max(1.5, Math.min(5, this.zoom * 1.6)) * this.renderer.getPixelRatio();

    // camera
    const hw = this.w / 2 / this.zoom, hh = this.h / 2 / this.zoom;
    let sx = 0, sy = 0;
    if (this.shake > 0) { this.shake = Math.max(0, this.shake - dt * 3); sx = (Math.random() - 0.5) * this.shake * 8; sy = (Math.random() - 0.5) * this.shake * 8; }
    const cam = this.camera;
    cam.left = -hw; cam.right = hw; cam.top = hh; cam.bottom = -hh;
    cam.position.set(this.camX + sx, -this.camY + sy, 5);
    cam.updateProjectionMatrix();
    this.renderer.render(this.scene, cam);
  }
}
