// Scène 3 · De eerste sterren en het kosmische web (0:40–1:00)
// In het donker klontert gas samen in een knoop van het web. De eerste ster (populatie III: zwaar, heet,
// blauwwit) ontbrandt en ioniseert een bel van gas om zich heen (rood-roze waterstofgloed); meer sterren
// volgen. De camera trekt terug: het kosmische web van filamenten, wanden en knopen vormt zich onder
// invloed van de zwaartekracht, terwijl overal protogalaxieën oplichten. Daarna zoomen we terug in op de
// knoop waar alles begon — de bakermat van onze Melkweg.
import * as THREE from 'three';
import { SceneBase } from '../core/scene-base.js';
import { COMMON } from '../core/glsl/common.js';
import { SPLAT_VERT, SPLAT_FRAG, pointGeometry, quadSplatGeometry, ADDITIVE } from '../core/glsl/splat.js';
import { Simplex3 } from '../core/noise.js';
import { FullscreenPass, fsMaterial, makeTarget } from '../core/fullscreen.js';
import { CameraPath, Track, ease, smoothstep, clamp, blackbodyRGB } from '../core/math.js';

const N_GLOBAL = 520000; // web op grote schaal
const N_LOCAL = 150000; // extra fijn detail rond de oorsprong (helderheid genormaliseerd)
const N_CLUMP = 40000; // dichte gasklonten rond de eerste sterren
const N_GAL = 4200; // sterren en protogalaxieën
const N_HERO = 8;
const WEB_R = 110;
const CELL = 18; // gemiddelde celgrootte van het web
const FOG_R = 9;

// eerste sterren: [positie, ontbrandingstijd, helderheid, max. straal ionisatiebel]
const HERO = [
  [[0, 0, 0], 2.3, 1.0, 3.3],
  [[1.7, 0.9, -1.2], 4.7, 0.55, 2.0],
  [[-1.4, -0.6, -1.9], 5.4, 0.5, 1.8],
  [[0.6, -1.5, 1.1], 6.0, 0.45, 1.7],
  [[-2.3, 1.3, 0.4], 6.6, 0.5, 1.9],
  [[2.6, -0.4, 1.6], 7.3, 0.42, 1.6],
  [[-0.5, 2.2, -2.6], 7.9, 0.48, 1.8],
  [[3.4, 1.9, -0.6], 8.6, 0.4, 1.6],
];

const AMB = new Track([[-2, 1], [1.5, 0.25], [4, 0]]);
const WEBGLOW = new Track([[-2, 0], [3.0, 0], [7.5, 0.35], [11.5, 1.0], [22, 1.1]]);
const LIGHT = new Track([[-2, 1], [9, 1], [14, 0.6]]);

function heroB(i, lt) {
  const [, ti, B] = HERO[i];
  const pre = 0.03 * smoothstep(ti - 1.8, ti - 0.15, lt);
  if (lt < ti) return B * pre;
  const x = lt - ti;
  const on = smoothstep(0, 0.22, x);
  return B * (pre + on * (1 + 1.6 * Math.exp(-x * 2.2)));
}
function heroR(i, lt) {
  const [, ti, , Rm] = HERO[i];
  return lt < ti ? 0 : Rm * (1 - Math.exp(-(lt - ti) / 2.0));
}

const LIGHTS_GLSL = /* glsl */ `
uniform vec4 uHero[${N_HERO}];
uniform float uIonR[${N_HERO}];
uniform vec3 uStarCol;
`;

// ---------------------------------------------------------------- web-deeltjes
const WEB_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
${LIGHTS_GLSL}
in vec3 aTarget;
in vec4 aData; // x seed, y gewicht, z klasse (0 leegte, 1 wand, 2 filament, 3 knoop, 4 klont), w vormingstijd
uniform float uWeb, uLight, uAmb, uNearFade, uDepthK;
uniform vec3 uAmbCol;
void main() {
  float g0 = smoothstep(aData.w - 7.0, aData.w, uTime0);
  float g1 = smoothstep(aData.w - 7.0, aData.w, uTime1);
  vec3 w0 = mix(position, aTarget, g0);
  vec3 w1 = mix(position, aTarget, g1);
  Splat S = splatProject(w0, w1);
  float cls = aData.z, seed = aData.x;
  vec3 cFil = vec3(0.34, 0.36, 1.0);
  vec3 cNode = vec3(1.0, 0.86, 0.66);
  vec3 col = cls > 2.5 ? mix(cFil, cNode, 0.55 + 0.3 * seed) : mix(cFil, vec3(0.55, 0.42, 1.0), seed * 0.6);
  float k = cls > 3.5 ? 1.2 : cls > 2.5 ? 0.9 : cls > 1.5 ? 1.0 : cls > 0.5 ? 0.3 : 0.08;
  vec3 em = col * (uWeb * k * mix(0.25, 1.0, g1));
  vec3 lit = vec3(0.0);
  for (int i = 0; i < ${N_HERO}; i++) {
    float B = uHero[i].w;
    if (B <= 0.0) continue;
    vec3 d = w1 - uHero[i].xyz;
    float r2 = dot(d, d);
    float ion = 1.0 - smoothstep(uIonR[i] * 0.8, uIonR[i] * 1.05, sqrt(r2));
    lit += B * (uStarCol / (r2 + 0.05) * 0.35 + vec3(1.0, 0.3, 0.42) * ion * 0.25);
  }
  em += lit * uLight + uAmbCol * uAmb;
  float rW = (cls > 3.5 ? 0.03 : 0.05) * (0.6 + 0.8 * fract(seed * 7.31));
  float rPx = splatPx(rW, S.z);
  float E = aData.y * 3.14159 * rPx * rPx;
  E *= smoothstep(uNearFade * 0.3, uNearFade, S.z) * exp(-S.z / uDepthK);
  splatEmit(S, rW, em * E);
}`;
const WEB_FRAG = /* glsl */ `
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

// ---------------------------------------------------------------- filamenten (Voronoi-ribben als gloeiende buizen)
const FIL_VERT = /* glsl */ `
#define SPLAT_STREAK
#define SPLAT_CHAIN
${COMMON}
${SPLAT_VERT}
in vec3 aP0;
in vec3 aP1;
in vec4 aInfo; // x gewicht, y straal (met profiel), z helderheidsprofiel (helderder bij de knopen), w vormingstijd
uniform float uFil, uDepthK;
uniform vec2 uFilNear;
void main() {
  float g = smoothstep(aInfo.w - 6.0, aInfo.w, uTime);
  float w = aInfo.x;
#ifdef FIL_HALO
  float rW = aInfo.y * mix(2.6, 1.0, g) * 3.4;
  float sb = uFil * 0.025 * pow(w, 2.2) * aInfo.z * g * g;
#else
  float rW = aInfo.y * mix(2.6, 1.0, g);
  float sb = uFil * pow(w, 2.0) * aInfo.z * (0.12 + 0.88 * g * g);
#endif
  Splat S = splatProject(aP0, aP1);
  float rPx = splatPx(rW, S.z);
  float lenPx = length(S.s1 - S.s0);
  vec3 col = mix(vec3(0.34, 0.36, 1.0), vec3(0.74, 0.8, 1.0), clamp(w * 0.3, 0.0, 1.0));
  float E = sb * lenPx * 2.5066 * 0.5 * rPx * smoothstep(uFilNear.x, uFilNear.y, S.z) * exp(-S.z / uDepthK);
  splatEmit(S, rW, col * E);
}`;
const FIL_FRAG = /* glsl */ `
#define SPLAT_STREAK
#define SPLAT_CHAIN
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

// ---------------------------------------------------------------- knopen (halo's waar filamenten samenkomen)
const NODE_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aData; // x massa, y straal, z seed, w vormingstijd
uniform float uNode, uDepthK;
uniform vec2 uFilNear;
void main() {
  float g = smoothstep(aData.w - 6.0, aData.w, uTime);
  Splat S = splatProject(position, position);
  float rW = aData.y * mix(1.8, 1.0, g);
  vec3 col = mix(vec3(0.6, 0.66, 1.0), vec3(1.0, 0.86, 0.7), clamp(aData.x * 0.12, 0.0, 1.0));
  float E = uNode * pow(aData.x, 1.3) * g * g * fluxScale(S.z) * smoothstep(uFilNear.x, uFilNear.y, S.z) * exp(-S.z / uDepthK);
  splatEmit(S, rW, col * E);
}`;

// ---------------------------------------------------------------- sterren / protogalaxieën
const GAL_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aData; // x seed, y helderheid, z ontbrandingstijd, w kleur (0 blauw – 1 warm)
uniform float uGal;
void main() {
  Splat S = splatProject(position, position);
  float x = uTime - aData.z;
  float on = smoothstep(0.0, 0.5, x);
  float flash = x > 0.0 ? 1.0 + 1.2 * exp(-x * 2.5) : 0.0;
  vec3 col = mix(vec3(0.6, 0.72, 1.0), vec3(1.0, 0.9, 0.78), aData.w);
  float E = uGal * aData.y * on * flash * fluxScale(S.z);
  E *= smoothstep(0.4, 1.5, S.z);
  splatEmit(S, 0.004, col * E);
}`;

// ---------------------------------------------------------------- de eerste sterren zelf
const HERO_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
${LIGHTS_GLSL}
in vec4 aData; // x index
uniform float uHeroGain;
void main() {
  int i = int(aData.x + 0.5);
  vec4 h = uHero[0];
  for (int k = 0; k < ${N_HERO}; k++) if (k == i) h = uHero[k];
  Splat S = splatProject(h.xyz, h.xyz);
  float E = uHeroGain * h.w * fluxScale(S.z) * 0.02;
  splatEmit(S, 0.002, uStarCol * E);
}`;

// ---------------------------------------------------------------- gas rond de eerste sterren (volumetrisch)
const FOG_FRAG = /* glsl */ `
precision highp float;
${COMMON}
${LIGHTS_GLSL}
in vec2 vUv;
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uCamPos, uAmbCol;
uniform vec3 uFil[4];
uniform float uTime, uGasD, uGasAbs, uAmb, uR, uFade;
float gasDensity(vec3 x) {
  float d = 2.2 * exp(-dot(x, x) / 2.6);
  for (int i = 0; i < 4; i++) {
    vec3 a = uFil[i];
    float t = max(dot(x, a), 0.0);
    vec3 pr = x - a * t;
    float w = 0.55 + 0.07 * t;
    d += 0.85 * exp(-dot(pr, pr) / (w * w));
  }
  for (int i = 1; i < ${N_HERO}; i++) {
    vec3 dv = x - uHero[i].xyz;
    d += 1.3 * exp(-dot(dv, dv) / 0.32);
  }
  vec3 q = x * 1.5 + swirl(x * 0.7, uTime * 0.1) * 0.6;
  float n = vnoise(q) * 0.6 + vnoise(q * 2.6 + 4.1) * 0.3 + vnoise(q * 6.1 - 2.3) * 0.1;
  d *= clamp(0.45 + 1.3 * n, 0.02, 2.0);
  return d * uGasD * (1.0 - smoothstep(uR * 0.7, uR, length(x)));
}
void main() {
  vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
  vec3 ro = uCamPos;
  float b = dot(ro, rd), c = dot(ro, ro) - uR * uR, h = b * b - c;
  vec3 L = vec3(0.0);
  if (h > 0.0 && uFade > 0.001) {
    h = sqrt(h);
    float t0 = max(-b - h, 0.0), t1 = -b + h;
    if (t1 > t0) {
      const int N = 40;
      float dt = (t1 - t0) / float(N);
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float tr = 1.0;
      for (int s = 0; s < N; s++) {
        vec3 x = ro + rd * (t0 + (float(s) + jit) * dt);
        float d = gasDensity(x);
        if (d < 0.002) continue;
        vec3 em = uAmbCol * uAmb;
        float ionT = 0.0;
        for (int i = 0; i < ${N_HERO}; i++) {
          float B = uHero[i].w;
          if (B <= 0.0) continue;
          vec3 dv = x - uHero[i].xyz;
          float r2 = dot(dv, dv);
          float r = sqrt(r2);
          float R = uIonR[i];
          float ion = R > 0.01 ? 1.0 - smoothstep(R * 0.72, R * 1.02, r) : 0.0;
          float front = R > 0.01 ? exp(-pow((r - R) / (0.12 * R + 0.06), 2.0)) : 0.0;
          em += B * (uStarCol * (0.3 / (r2 + 0.03)) + vec3(1.0, 0.28, 0.4) * (0.12 * ion + 0.5 * front));
          ionT = max(ionT, ion);
        }
        L += tr * d * em * dt;
        tr *= exp(-d * uGasAbs * (1.0 - 0.85 * ionT) * dt);
        if (tr < 0.01) break;
      }
    }
  }
  gl_FragColor = vec4(L * uFade, 1.0);
}`;

// ---------------------------------------------------------------- het web als gloeiend volume (gebakken 3D-dichtheid)
const WEBVOL_FRAG = /* glsl */ `
precision highp float;
precision highp sampler3D;
${COMMON}
in vec2 vUv;
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uCamPos;
uniform sampler3D uDens;
uniform float uBound, uR, uTime, uVol, uDistK, uNearK;
vec3 webCol(float d) {
  vec3 c = mix(vec3(0.22, 0.16, 0.8), vec3(0.42, 0.48, 1.0), smoothstep(0.02, 0.3, d));
  return mix(c, vec3(0.9, 0.82, 0.95), smoothstep(0.55, 1.0, d));
}
void main() {
  vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
  vec3 ro = uCamPos;
  float b = dot(ro, rd), c = dot(ro, ro) - uR * uR, h = b * b - c;
  vec3 L = vec3(0.0);
  if (h > 0.0) {
    h = sqrt(h);
    float t0 = max(-b - h, 0.0), t1 = min(-b + h, t0 + 4.0 * uDistK);
    if (t1 > t0) {
      const int N = 64;
      float dt = (t1 - t0) / float(N);
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      for (int i = 0; i < N; i++) {
        float t = t0 + (float(i) + jit) * dt;
        vec3 x = ro + rd * t;
        vec2 dd = texture(uDens, x / (2.0 * uBound) + 0.5).rg;
        float r = length(x);
        float tf = -2.5 + 0.15 * r;
        float g = smoothstep(tf - 7.0, tf, uTime);
        float d = mix(dd.g * dd.g, dd.r * dd.r, g);
        float e = pow(d, 3.2) * 10.0 * mix(0.04, 1.0, g * g);
        float atten = exp(-t / uDistK) * smoothstep(0.0, uNearK, t);
        L += webCol(d) * e * atten * dt;
      }
    }
  }
  gl_FragColor = vec4(L * uVol, 1.0);
}`;

const UPS_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
vec4 cubic(float v) {
  vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
  vec4 s = n * n * n;
  float x = s.x, y = s.y - 4.0 * s.x, z = s.z - 4.0 * s.y + 6.0 * s.x;
  return vec4(x, y, z, 6.0 - x - y - z) * (1.0 / 6.0);
}
vec3 bicubic(vec2 uv) {
  vec2 res = 1.0 / uTexel;
  vec2 st = uv * res - 0.5;
  vec2 i = floor(st), f = fract(st);
  vec4 xc = cubic(f.x), yc = cubic(f.y);
  vec4 c = i.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 off = (c + vec4(xc.yw, yc.yw) / s) * uTexel.xxyy;
  vec3 s0 = texture(uTex, off.xz).rgb, s1 = texture(uTex, off.yz).rgb, s2 = texture(uTex, off.xw).rgb, s3 = texture(uTex, off.yw).rgb;
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}
void main() { gl_FragColor = vec4(bicubic(vUv), 1.0); }`;

const SPLAT_PIX = /* glsl */ `
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

export default class CosmicWeb extends SceneBase {
  async init() {
    const rng = this.rng;
    const U = this.U;

    // ---------------- Voronoi-centra: een regelmatige tetraëder maakt de oorsprong tot knoop
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rng.range(0, 6.28), rng.range(0, 6.28), rng.range(0, 6.28)));
    const centers = [];
    const tetDirs = [];
    for (const v of [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]]) {
      const d = new THREE.Vector3(...v).normalize().applyQuaternion(q);
      tetDirs.push(d.clone());
      centers.push(d.clone().multiplyScalar(9));
    }
    const minD = CELL * 0.62;
    let tries = 0;
    while (centers.length < 1400 && tries < 60000) {
      tries++;
      const p = new THREE.Vector3(...rng.inSphere()).multiplyScalar(WEB_R + CELL);
      if (p.length() < 14) continue;
      let ok = true;
      for (const c of centers) if (c.distanceToSquared(p) < minD * minD) { ok = false; break; }
      if (ok) centers.push(p);
    }
    this.centers = centers;
    // filamenten vanuit de centrale knoop: weg van elk tetraëdercentrum
    this.fil = tetDirs.map((d) => d.clone().negate());

    // rooster voor snelle zoekacties
    const G = CELL, grid = new Map();
    const key = (i, j, k) => ((i + 64) * 128 + (j + 64)) * 128 + (k + 64);
    centers.forEach((c, idx) => {
      const k = key(Math.floor(c.x / G), Math.floor(c.y / G), Math.floor(c.z / G));
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(idx);
    });
    const near = new Int32Array(4), nd = new Float64Array(4);
    const nearest4 = (x, y, z) => {
      nd.fill(Infinity);
      const gi = Math.floor(x / G), gj = Math.floor(y / G), gk = Math.floor(z / G);
      for (let rad = 1; rad <= 2; rad++) {
        for (let i = gi - rad; i <= gi + rad; i++) for (let j = gj - rad; j <= gj + rad; j++) for (let k = gk - rad; k <= gk + rad; k++) {
          if (rad === 2 && Math.abs(i - gi) < 2 && Math.abs(j - gj) < 2 && Math.abs(k - gk) < 2) continue;
          const list = grid.get(key(i, j, k));
          if (!list) continue;
          for (const idx of list) {
            const c = centers[idx];
            const d = (c.x - x) ** 2 + (c.y - y) ** 2 + (c.z - z) ** 2;
            if (d < nd[3]) {
              let m = 3;
              while (m > 0 && nd[m - 1] > d) { nd[m] = nd[m - 1]; near[m] = near[m - 1]; m--; }
              nd[m] = d; near[m] = idx;
            }
          }
        }
        if (nd[3] < (rad * G) ** 2) break;
      }
      return near;
    };
    // projectie op de middelloodvlakken (alternerend) → wand, filament of knoop
    const P = [0, 0, 0];
    const projectPlane = (a, b) => {
      const ca = centers[a], cb = centers[b];
      let nx = cb.x - ca.x, ny = cb.y - ca.y, nz = cb.z - ca.z;
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const mx = (ca.x + cb.x) / 2, my = (ca.y + cb.y) / 2, mz = (ca.z + cb.z) / 2;
      const s = (P[0] - mx) * nx + (P[1] - my) * ny + (P[2] - mz) * nz;
      P[0] -= nx * s; P[1] -= ny * s; P[2] -= nz * s;
    };
    const toWeb = (x, y, z, cls) => {
      P[0] = x; P[1] = y; P[2] = z;
      const nb = nearest4(x, y, z);
      const a = nb[0], b = nb[1], c = nb[2], d = nb[3];
      if (cls === 1) projectPlane(a, b);
      else if (cls === 2) for (let it = 0; it < 10; it++) { projectPlane(a, b); projectPlane(a, c); }
      else if (cls === 3) for (let it = 0; it < 16; it++) { projectPlane(a, b); projectPlane(a, c); projectPlane(a, d); }
      return P;
    };

    // ---------------- deeltjes
    const N = N_GLOBAL + N_LOCAL + N_CLUMP;
    const geo = pointGeometry(N);
    const pos = geo.attributes.position.array;
    const tgt = new Float32Array(N * 3);
    const dat = new Float32Array(N * 4);
    const rhoG = N_GLOBAL / ((4 / 3) * Math.PI * WEB_R ** 3);
    const sL = 8.5;
    const rhoL = (r) => (N_LOCAL / ((2 * Math.PI) ** 1.5 * sL ** 3)) * Math.exp(-(r * r) / (2 * sL * sL));
    const tmp = [0, 0, 0];
    // massaweging (adhesiemodel): een filament verzamelt massa ∝ oppervlak van de Delaunay-driehoek van zijn drie
    // generatoren; een glad grootschalig veld (superclusters) laat heldere filamenten in samenhangende families
    // voorkomen, met de oorsprong als rijke knoop. Zo blijft het web verbonden: geen losse 'takjes'.
    const sxF = new Simplex3(rng.u32());
    const bigF = (x, y, z) => 0.62 * sxF.noise(x / 46, y / 46, z / 46) + 0.38 * sxF.noise(x / 21 + 7.1, y / 21 - 3.3, z / 21 + 1.7)
      + 0.9 * Math.exp(-(x * x + y * y + z * z) / (2 * 26 * 26));
    const massF = (x, y, z) => Math.exp(1.15 * bigF(x, y, z));
    const triArea = (i, j, k) => {
      const A = centers[i], B = centers[j], C = centers[k];
      const ux = B.x - A.x, uy = B.y - A.y, uz = B.z - A.z, vx = C.x - A.x, vy = C.y - A.y, vz = C.z - A.z;
      return 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    };
    let meanTri = 0;
    for (let i = 0; i < 3000; i++) {
      rng.inSphere(tmp);
      const nb = nearest4(tmp[0] * WEB_R, tmp[1] * WEB_R, tmp[2] * WEB_R);
      meanTri += triArea(nb[0], nb[1], nb[2]) / 3000;
    }
    let n = 0;
    const addParticle = (x, y, z, local) => {
      const u = rng.next();
      const cls = u < 0.08 ? 0 : u < 0.28 ? 1 : u < 0.74 ? 2 : 3;
      const p = cls === 0 ? [x, y, z] : toWeb(x, y, z, cls);
      let fac = 1;
      if (cls > 0) {
        fac = massF(p[0], p[1], p[2]);
        if (cls === 2) fac *= Math.pow(triArea(near[0], near[1], near[2]) / meanTri, 1.5);
        fac = Math.min(Math.max(fac, 0.08), 6);
      }
      const sig = cls === 3 ? 0.45 + 0.75 * rng.next() : cls === 2 ? 0.28 + 0.35 * rng.next() : 0.55;
      const tx = p[0] + rng.normal() * sig, ty = p[1] + rng.normal() * sig, tz = p[2] + rng.normal() * sig;
      const r0 = Math.hypot(tx, ty, tz);
      pos[n * 3] = x; pos[n * 3 + 1] = y; pos[n * 3 + 2] = z;
      tgt[n * 3] = tx; tgt[n * 3 + 1] = ty; tgt[n * 3 + 2] = tz;
      const rr = Math.hypot(x, y, z);
      const w = rhoG / (rhoG + rhoL(rr));
      dat[n * 4] = rng.next();
      dat[n * 4 + 1] = w * (0.5 + rng.next()) * fac;
      dat[n * 4 + 2] = cls;
      dat[n * 4 + 3] = -2.5 + 0.15 * r0;
      n++;
    };
    for (let i = 0; i < N_GLOBAL; i++) {
      rng.inSphere(tmp);
      addParticle(tmp[0] * WEB_R, tmp[1] * WEB_R, tmp[2] * WEB_R, false);
    }
    for (let i = 0; i < N_LOCAL; i++) {
      addParticle(rng.normal() * sL, rng.normal() * sL, rng.normal() * sL, true);
    }
    // klonten rond de eerste sterren
    for (let i = 0; i < N_CLUMP; i++) {
      const h = HERO[i % N_HERO];
      const s = (i % N_HERO === 0 ? 0.75 : 0.42) * (0.6 + 0.7 * rng.next());
      const x = h[0][0] + rng.normal() * s, y = h[0][1] + rng.normal() * s, z = h[0][2] + rng.normal() * s;
      pos[n * 3] = x; pos[n * 3 + 1] = y; pos[n * 3 + 2] = z;
      tgt[n * 3] = x; tgt[n * 3 + 1] = y; tgt[n * 3 + 2] = z;
      dat[n * 4] = rng.next();
      dat[n * 4 + 1] = 0.012 * (0.5 + rng.next());
      dat[n * 4 + 2] = 4;
      dat[n * 4 + 3] = -10;
      n++;
    }
    geo.setAttribute('aTarget', new THREE.BufferAttribute(tgt, 3));
    geo.setAttribute('aData', new THREE.BufferAttribute(dat, 4));
    this.densTex = this.bakeDensity(tgt, dat, N_GLOBAL + N_LOCAL);

    const heroUniforms = {
      uHero: { value: Array.from({ length: N_HERO }, () => new THREE.Vector4()) },
      uIonR: { value: new Array(N_HERO).fill(0) },
      uStarCol: { value: new THREE.Vector3(...blackbodyRGB(40000)) },
    };
    Object.assign(U, heroUniforms, {
      uWeb: { value: 0 }, uLight: { value: 1 }, uAmb: { value: 0 }, uNearFade: { value: 0.6 },
      uAmbCol: { value: new THREE.Vector3(0.5, 0.12, 0.05) },
      uGal: { value: 1 }, uHeroGain: { value: 1 },
    });
    this.webMat = new THREE.ShaderMaterial({ vertexShader: WEB_VERT, fragmentShader: WEB_FRAG, uniforms: U, ...ADDITIVE });
    this.web = new THREE.Points(geo, this.webMat);
    this.web.frustumCulled = false;

    // ---------------- protogalaxieën: in knopen en langs filamenten
    const gg = pointGeometry(N_GAL);
    const gp = gg.attributes.position.array;
    const gd = new Float32Array(N_GAL * 4);
    // protogalaxieën volgen de massa: trek ze uit de knoop- en filamentdeeltjes (zware knopen krijgen er meer)
    const nodeIdx = [], filIdx = [];
    for (let i = 0; i < N_GLOBAL; i++) {
      if (dat[i * 4 + 2] === 3) nodeIdx.push(i);
      else if (dat[i * 4 + 2] === 2) filIdx.push(i);
    }
    for (let i = 0; i < N_GAL; i++) {
      const fromNode = rng.chance(0.8);
      const list = fromNode ? nodeIdx : filIdx;
      const j = list[rng.int(list.length)];
      const s = fromNode ? 0.35 : 0.2;
      const px = tgt[j * 3] + rng.normal() * s, py = tgt[j * 3 + 1] + rng.normal() * s, pz = tgt[j * 3 + 2] + rng.normal() * s;
      gp[i * 3] = px; gp[i * 3 + 1] = py; gp[i * 3 + 2] = pz;
      const r0 = Math.hypot(px, py, pz);
      gd[i * 4] = rng.next();
      gd[i * 4 + 1] = Math.exp(rng.normal() * 0.9) * (fromNode ? 1.2 : 0.6) * (r0 < 12 ? 0.35 : 1) * Math.min(massF(px, py, pz), 4);
      gd[i * 4 + 2] = Math.max(7.0, 2.5 + 0.1 * r0 + rng.next() * 5.5);
      gd[i * 4 + 3] = rng.next();
    }
    gg.setAttribute('aData', new THREE.BufferAttribute(gd, 4));
    this.galMat = new THREE.ShaderMaterial({ vertexShader: GAL_VERT, fragmentShader: SPLAT_PIX, uniforms: U, ...ADDITIVE });
    this.gal = new THREE.Points(gg, this.galMat);
    this.gal.frustumCulled = false;

    // ---------------- de eerste sterren
    const hg = pointGeometry(N_HERO);
    const hd = new Float32Array(N_HERO * 4);
    for (let i = 0; i < N_HERO; i++) hd[i * 4] = i;
    hg.setAttribute('aData', new THREE.BufferAttribute(hd, 4));
    this.heroMat = new THREE.ShaderMaterial({ vertexShader: HERO_VERT, fragmentShader: SPLAT_PIX, uniforms: U, ...ADDITIVE });
    this.heroPts = new THREE.Points(hg, this.heroMat);
    this.heroPts.frustumCulled = false;

    // ---------------- het web als graaf: Voronoi-hoekpunten (knopen) en -ribben (filamenten)
    const sx = new Simplex3(rng.u32());
    const verts = [], vKey = new Map();
    const det3 = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const circum = (ids) => {
      const p0 = centers[ids[0]];
      const A = [], bb = [];
      for (let r = 1; r < 4; r++) {
        const pc = centers[ids[r]];
        A.push([2 * (pc.x - p0.x), 2 * (pc.y - p0.y), 2 * (pc.z - p0.z)]);
        bb.push(pc.lengthSq() - p0.lengthSq());
      }
      const D = det3(A);
      if (Math.abs(D) < 1e-9) return null;
      const col = (k) => A.map((row, i) => row.map((v, j) => (j === k ? bb[i] : v)));
      return [det3(col(0)) / D, det3(col(1)) / D, det3(col(2)) / D];
    };
    const sortKey = (a, b2, c, d) => { const s4 = [a, b2, c, d].sort((x, y) => x - y); return { s4, k: ((s4[0] * 2048 + s4[1]) * 2048 + s4[2]) * 2048 + s4[3] }; };
    for (let i = 0; i < 240000; i++) {
      rng.inSphere(tmp);
      const nb = nearest4(tmp[0] * WEB_R, tmp[1] * WEB_R, tmp[2] * WEB_R);
      const { s4: ids, k } = sortKey(nb[0], nb[1], nb[2], nb[3]);
      if (vKey.has(k)) continue;
      vKey.set(k, -1);
      const x = circum(ids);
      if (!x || Math.hypot(x[0], x[1], x[2]) > WEB_R) continue;
      const nb2 = nearest4(x[0], x[1], x[2]);
      if (sortKey(nb2[0], nb2[1], nb2[2], nb2[3]).k !== k) continue;
      vKey.set(k, verts.length);
      verts.push({ p: x, ids, m: 0 });
    }
    const triMap = new Map();
    verts.forEach((v, vi) => {
      for (let o = 0; o < 4; o++) {
        const t = v.ids.filter((_, j) => j !== o);
        const k = (t[0] * 2048 + t[1]) * 2048 + t[2];
        if (!triMap.has(k)) triMap.set(k, []);
        triMap.get(k).push(vi);
      }
    });
    let edges = [];
    for (const [k, list] of triMap) {
      if (list.length !== 2) continue;
      const A = verts[list[0]].p, B = verts[list[1]].p;
      const L = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
      if (L < 0.4 || L > 60) continue;
      const t0 = Math.floor(k / (2048 * 2048)), t1 = Math.floor(k / 2048) % 2048, t2 = k % 2048;
      const wa = Math.pow(triArea(t0, t1, t2) / meanTri, 1.5);
      const wf = massF((A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2);
      edges.push({ a: list[0], b: list[1], A, B, L, w: wa * wf * Math.exp(rng.normal() * 0.25) });
    }
    const ws = edges.map((e) => e.w).sort((x, y) => x - y);
    const wCut = ws[Math.floor(ws.length * 0.22)], wMed = ws[Math.floor(ws.length * 0.75)];
    edges = edges.filter((e) => e.w >= wCut);
    for (const e of edges) { verts[e.a].m += e.w / wMed; verts[e.b].m += e.w / wMed; }
    this.graphInfo = { verts: verts.length, edges: edges.length };
    // filamentsegmenten met een zachte kronkel
    const segs = [];
    edges.forEach((e, ei) => {
      const n = Math.max(3, Math.min(28, Math.round(e.L / 1.0)));
      const dx = (e.B[0] - e.A[0]) / e.L, dy = (e.B[1] - e.A[1]) / e.L, dz = (e.B[2] - e.A[2]) / e.L;
      const u = Math.abs(dy) < 0.9 ? new THREE.Vector3(dz, 0, -dx).normalize() : new THREE.Vector3(0, -dz, dy).normalize();
      const v = new THREE.Vector3(dx, dy, dz).cross(u);
      const amp = 0.15 + 0.035 * e.L;
      const pts = [];
      for (let k = 0; k <= n; k++) {
        const f = k / n, env = Math.sin(Math.PI * f);
        const o1 = sx.noise(ei * 1.73, f * 2.3, 0.5) * amp * env, o2 = sx.noise(ei * 1.73 + 40, f * 2.3, 3.1) * amp * env;
        pts.push([e.A[0] + (e.B[0] - e.A[0]) * f + u.x * o1 + v.x * o2, e.A[1] + (e.B[1] - e.A[1]) * f + u.y * o1 + v.y * o2, e.A[2] + (e.B[2] - e.A[2]) * f + u.z * o1 + v.z * o2]);
      }
      const wn = e.w / wMed;
      const rad = 0.055 + 0.085 * Math.sqrt(Math.min(wn, 4));
      for (let k = 0; k < n; k++) {
        const end = (1 - Math.sin(Math.PI * (k + 0.5) / n)) ** 2; // 1 bij de knopen, 0 halverwege
        segs.push([pts[k], pts[k + 1], Math.min(wn, 5), rad * (1 + 0.6 * end), 1 + 0.9 * end]);
      }
    });
    const fg = quadSplatGeometry(segs.length);
    const a0 = new Float32Array(segs.length * 3), a1 = new Float32Array(segs.length * 3), ai = new Float32Array(segs.length * 4);
    segs.forEach((sg, i) => {
      a0.set(sg[0], i * 3); a1.set(sg[1], i * 3);
      const rm = Math.hypot((sg[0][0] + sg[1][0]) / 2, (sg[0][1] + sg[1][1]) / 2, (sg[0][2] + sg[1][2]) / 2);
      ai.set([sg[2], sg[3], sg[4], -2.5 + 0.15 * rm], i * 4);
    });
    fg.setAttribute('aP0', new THREE.InstancedBufferAttribute(a0, 3));
    fg.setAttribute('aP1', new THREE.InstancedBufferAttribute(a1, 3));
    fg.setAttribute('aInfo', new THREE.InstancedBufferAttribute(ai, 4));
    Object.assign(U, { uFil: { value: 0 }, uNode: { value: 0 }, uFilNear: { value: new THREE.Vector2(3, 10) }, uDepthK: { value: 60 } });
    this.filMat = new THREE.ShaderMaterial({ vertexShader: FIL_VERT, fragmentShader: FIL_FRAG, uniforms: U, ...ADDITIVE });
    this.fils = new THREE.Mesh(fg, this.filMat);
    this.fils.frustumCulled = false;
    // zachte gasomhulling rond de zwaardere filamenten
    this.filHaloMat = new THREE.ShaderMaterial({ vertexShader: '#define FIL_HALO\n' + FIL_VERT, fragmentShader: FIL_FRAG, uniforms: U, ...ADDITIVE });
    this.filHalo = new THREE.Mesh(fg, this.filHaloMat);
    this.filHalo.frustumCulled = false;
    // knopen
    const ng = pointGeometry(verts.length);
    const np = ng.attributes.position.array, ndat = new Float32Array(verts.length * 4);
    verts.forEach((vv, i) => {
      np.set(vv.p, i * 3);
      const m = vv.m * Math.exp(rng.normal() * 0.4);
      ndat.set([m, 0.35 + 0.45 * Math.cbrt(Math.max(m, 0.05)), rng.next(), -2.5 + 0.15 * Math.hypot(vv.p[0], vv.p[1], vv.p[2])], i * 4);
    });
    ng.setAttribute('aData', new THREE.BufferAttribute(ndat, 4));
    this.nodeMat = new THREE.ShaderMaterial({ vertexShader: NODE_VERT, fragmentShader: SPLAT_PIX, uniforms: U, ...ADDITIVE });
    this.nodes = new THREE.Points(ng, this.nodeMat);
    this.nodes.frustumCulled = false;

    this.scene.add(this.filHalo, this.fils, this.nodes, this.web, this.gal, this.heroPts);

    // ---------------- gas rond de eerste sterren
    this.fog = new FullscreenPass(fsMaterial(FOG_FRAG, {
      uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
      uAmbCol: U.uAmbCol, uFil: { value: this.fil }, uTime: { value: 0 }, uGasD: { value: 1 }, uGasAbs: { value: 1.2 },
      uAmb: { value: 0 }, uR: { value: FOG_R }, uFade: { value: 1 },
      uHero: U.uHero, uIonR: U.uIonR, uStarCol: U.uStarCol,
    }));
    this.ups = new FullscreenPass(fsMaterial(UPS_FRAG, { uTex: { value: null }, uTexel: { value: new THREE.Vector2() } }, { ...ADDITIVE }));
    this.webVol = new FullscreenPass(fsMaterial(WEBVOL_FRAG, {
      uInvProj: this.fog.material.uniforms.uInvProj, uCamWorld: this.fog.material.uniforms.uCamWorld, uCamPos: this.fog.material.uniforms.uCamPos,
      uDens: { value: this.densTex }, uBound: { value: WEB_R + 2 }, uR: { value: WEB_R }, uTime: { value: 0 },
      uVol: { value: 0 }, uDistK: { value: 60 }, uNearK: { value: 4 },
    }, { ...ADDITIVE }));

    this.path = new CameraPath({
      pos: [[-2, [1.0, 0.4, 4.6]], [2.3, [0.85, 0.32, 3.5]], [5.0, [1.7, 1.0, 5.4]], [8.0, [5.0, 3.0, 12.5]], [11.0, [14, 8, 30]], [14.5, [34, 15, 56]], [17.0, [44, 14, 46]], [19.5, [28, 9, 30]], [22.5, [11, 4, 12]]],
      look: [[-2, [0, 0, 0]], [8, [0, 0, 0]], [11, [-2, -1, -3]], [14.5, [-6, -3, -8]], [17.0, [-2, -1, -3]], [22.5, [0, 0, 0]]],
      fov: [[-2, 40], [3, 42], [9, 46], [15, 50], [22.5, 44]],
      roll: [[-2, -0.05], [6, 0.04], [13, 0.12], [22.5, 0.02]],
      drift: 0.01, driftSpeed: 0.11, seed: 31, startVel: 'linear', endVel: 'linear',
    });
  }

  // Bakt de webdichtheid in een 3D-textuur: R = gevormd web, G = vroege, bijna gladde verdeling (sqrt-gecodeerd)
  bakeDensity(tgt, dat, count) {
    const GN = 176, B = WEB_R + 2;
    const grid = new Float32Array(GN * GN * GN);
    const idx = (i, j, k) => (k * GN + j) * GN + i;
    for (let p = 0; p < count; p++) {
      const w = dat[p * 4 + 1];
      const fx = (tgt[p * 3] / (2 * B) + 0.5) * GN - 0.5, fy = (tgt[p * 3 + 1] / (2 * B) + 0.5) * GN - 0.5, fz = (tgt[p * 3 + 2] / (2 * B) + 0.5) * GN - 0.5;
      const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
      if (ix < 0 || iy < 0 || iz < 0 || ix >= GN - 1 || iy >= GN - 1 || iz >= GN - 1) continue;
      const ax = fx - ix, ay = fy - iy, az = fz - iz;
      for (let c = 0; c < 8; c++) {
        const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
        grid[idx(ix + dx, iy + dy, iz + dz)] += w * (dx ? ax : 1 - ax) * (dy ? ay : 1 - ay) * (dz ? az : 1 - az);
      }
    }
    const blur = (src, passes) => {
      let a = src, b = new Float32Array(a.length);
      for (let pass = 0; pass < passes; pass++) {
        for (let axis = 0; axis < 3; axis++) {
          const st = axis === 0 ? 1 : axis === 1 ? GN : GN * GN;
          for (let k = 0; k < GN; k++) for (let j = 0; j < GN; j++) for (let i = 0; i < GN; i++) {
            const o = idx(i, j, k);
            const c = axis === 0 ? i : axis === 1 ? j : k;
            const l = c > 0 ? a[o - st] : a[o], r = c < GN - 1 ? a[o + st] : a[o];
            b[o] = 0.25 * l + 0.5 * a[o] + 0.25 * r;
          }
          const t = a; a = b; b = t;
        }
      }
      return a;
    };
    const fin = blur(grid, 1);
    const early = blur(fin, 5);
    // normalisatie op een hoog percentiel
    const sample = [];
    for (let i = 0; i < fin.length; i += 37) if (fin[i] > 0) sample.push(fin[i]);
    sample.sort((x, y) => x - y);
    const ref = sample[Math.floor(sample.length * 0.995)] || 1;
    let mean = 0;
    for (let i = 0; i < early.length; i++) mean += early[i];
    mean /= early.length;
    const out = new Uint8Array(GN * GN * GN * 2);
    for (let i = 0; i < fin.length; i++) {
      const f = Math.min(fin[i] / ref, 1);
      const e = Math.min(Math.max(mean + 0.45 * (early[i] - mean), 0) / ref, 1);
      out[i * 2] = Math.round(Math.sqrt(f) * 255);
      out[i * 2 + 1] = Math.round(Math.sqrt(e) * 255);
    }
    const tex = new THREE.Data3DTexture(out, GN, GN, GN);
    tex.format = THREE.RGFormat;
    tex.type = THREE.UnsignedByteType;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = tex.wrapR = THREE.ClampToEdgeWrapping;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    return tex;
  }

  resize(w, h) {
    super.resize(w, h);
    this.rtFog?.dispose();
    this.fw = Math.max(2, Math.round(w / 4));
    this.fh = Math.max(2, Math.round(h / 4));
    this.rtFog = makeTarget(this.fw, this.fh, { float: this.engine.floatBlend });
  }

  cameraAt(lt) {
    const pose = this.path.sample(lt);
    pose.focus = Math.hypot(...pose.pos) * 0.95;
    pose.aperture = 0.0022;
    pose.near = 0.05;
    return pose;
  }

  render(ctx) {
    const { renderer, target, lt, shutter } = ctx;
    const U = this.U;
    this.setupCamera(lt, shutter);
    const cam = this.camera;
    for (let i = 0; i < N_HERO; i++) {
      const p = HERO[i][0];
      U.uHero.value[i].set(p[0], p[1], p[2], heroB(i, lt));
      U.uIonR.value[i] = heroR(i, lt);
    }
    const amb = AMB.at(lt);
    U.uAmb.value = amb * 0.01;
    U.uWeb.value = WEBGLOW.at(lt) * 0.25;
    const cd = cam.position.length();
    U.uFil.value = WEBGLOW.at(lt) * 0.07;
    U.uNode.value = WEBGLOW.at(lt) * 0.012;
    U.uFilNear.value.set(1.5 + 0.11 * cd, 4 + 0.32 * cd);
    U.uDepthK.value = 18 + 0.55 * cd;
    U.uLight.value = LIGHT.at(lt) * 0.05;
    U.uNearFade.value = 0.5;
    U.uGal.value = 0.0035;
    U.uHeroGain.value = 1;

    const fu = this.fog.material.uniforms;
    fu.uInvProj.value.copy(cam.projectionMatrixInverse);
    fu.uCamWorld.value.copy(cam.matrixWorld);
    fu.uCamPos.value.copy(cam.position);
    fu.uTime.value = lt;
    fu.uAmb.value = amb * 0.5;
    fu.uGasD.value = 1.0;
    fu.uGasAbs.value = 1.1;
    fu.uFade.value = 0.06;
    this.fog.render(renderer, this.rtFog, true);
    const wv = this.webVol.material.uniforms;
    wv.uTime.value = lt;
    const camDist = cam.position.length();
    wv.uVol.value = WEBGLOW.at(lt) * 0.0006;
    wv.uDistK.value = 20 + 0.25 * camDist;
    wv.uNearK.value = 3 + 0.12 * camDist;
    this.webVol.render(renderer, this.rtFog, false);

    renderer.setRenderTarget(target);
    const uu = this.ups.material.uniforms;
    uu.uTex.value = this.rtFog.texture;
    uu.uTexel.value.set(1 / this.fw, 1 / this.fh);
    this.ups.render(renderer, target);
    renderer.setRenderTarget(target);
    renderer.render(this.scene, cam);
  }

  grade(lt) {
    const ign = Math.exp(-Math.max(0, lt - 2.3) / 0.6) * smoothstep(2.1, 2.4, lt);
    return {
      exposure: 1.1,
      bloom: 0.1 + 0.25 * ign,
      halation: 0.08 + 0.2 * ign,
      streak: 0.18 + 0.3 * ign,
      streakThreshold: 8.0,
      streakTint: [0.6, 0.75, 1.0],
      punch: 0.45,
      saturation: 1.15,
      contrast: 0.16,
      lift: [0.0, 0.0, 0.003],
      shadowTint: [0.95, 0.97, 1.08],
      highTint: [1.02, 1.0, 0.97],
      vignette: 0.4,
      grain: 0.05,
      aberration: 0.003,
    };
  }
}
