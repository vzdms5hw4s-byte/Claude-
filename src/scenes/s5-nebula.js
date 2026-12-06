// Scène 5 · Een stellaire kraamkamer (1:25–1:45)
// Vlucht door een HII-gebied: een jonge sterrenhoop heeft met zijn uv-straling en sterrenwinden een holte
// geblazen in een koude moleculaire wolk (een 'blister', open naar de kijker). De wanden en de pilaren die
// naar de hoop wijzen zijn donker stof met een fel ionisatiefront aan de verlichte kant; daarvandaan stroomt
// verdampend gas (fotoverdamping) de holte in. In de koppen van de pilaren vormen zich nog sterren: protosterren
// met bipolaire jets (Herbig-Haro-objecten). Dicht bij de hoop staan proplyds: protoplanetaire schijven die
// door de straling worden weggeblazen. Kleuren volgen de echte emissielijnen: Hα/Hβ (roze-rood), [OIII]
// (groenblauw, alleen dicht bij de heetste sterren), [SII]/[NII] (dieprood aan de fronten), blauw strooilicht.
// Eenheid: 1 = 1 lichtjaar. De hoop staat in de oorsprong.
import * as THREE from 'three';
import { SceneBase } from '../core/scene-base.js';
import { COMMON } from '../core/glsl/common.js';
import { SPLAT_VERT, SPLAT_FRAG, pointGeometry, quadSplatGeometry, ADDITIVE } from '../core/glsl/splat.js';
import { FullscreenPass, fsMaterial, makeTarget } from '../core/fullscreen.js';
import { CameraPath, Track, smoothstep, clamp } from '../core/math.js';
import { RNG } from '../core/rng.js';

const NOISE_N = 128;
// gebakken grof veld: doos (lj) en voxelgrootte
const FIELD_MIN = [-22, -22, -19];
const FIELD_VOX = 0.25;
const FIELD_N = [176, 176, 184];
const VOL_DIV = 3; // volumetrie op 1/3 resolutie
const N_BG = 90000;
const N_CLUSTER = 2600;
const N_YSO = 900;
const N_PROPLYD = 80;
const KNOTS = 7;
const BEAM = 24;

// pilaren: richting (vanaf de hoop), straal van top en basis (afstand tot de hoop), dikte top/basis, kopverdikking, kromming
const PILLARS = [
  { d: [-0.25, -0.88, -0.4], rt: 4.3, rb: 12.5, wt: 0.82, wb: 1.75, bulge: 0.28, bend: [0.5, 0.0, 0.35] },
  { d: [-0.47, -0.8, -0.37], rt: 6.1, rb: 11.5, wt: 0.42, wb: 1.0, bulge: 0.14, bend: [-0.2, 0.0, 0.3] },
  { d: [0.72, -0.6, -0.35], rt: 5.3, rb: 12.5, wt: 0.6, wb: 1.45, bulge: 0.2, bend: [0.0, -0.3, 0.4] },
  { d: [-0.82, -0.12, -0.56], rt: 6.0, rb: 12.5, wt: 0.66, wb: 1.6, bulge: 0.22, bend: [0.0, 0.5, 0.2] },
  { d: [0.32, 0.64, -0.7], rt: 6.3, rb: 12.5, wt: 0.52, wb: 1.35, bulge: 0.16, bend: [0.4, 0.0, -0.2] },
  { d: [0.05, -0.42, -0.9], rt: 6.9, rb: 12.0, wt: 0.45, wb: 1.15, bulge: 0.12, bend: [0.3, 0.2, 0.0] },
  { d: [0.86, 0.22, -0.46], rt: 6.6, rb: 12.0, wt: 0.5, wb: 1.2, bulge: 0.14, bend: [0.0, 0.3, -0.3] },
];
const NP = PILLARS.length;
const NG = 16;
const NJ = 6;

const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
const scl = (v, s) => [v[0] * s, v[1] * s, v[2] * s];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

PILLARS.forEach((p) => { p.d = norm(p.d); p.tip = scl(p.d, p.rt); p.base = scl(p.d, p.rb); });
const TIP0 = PILLARS[0].tip;
const STAR_X = [0.3, 0.12, 0.26]; // de zwaarste ster van de hoop

// ---------------------------------------------------------------- tijdsporen (lokale tijd)
const HAZE = new Track([[-1.4, 1.0], [0.6, 0.75], [3.2, 0.0]]);
const FLOW = new Track([[-2, 0.0], [21, 1.0]], (x) => x);

// ---------------------------------------------------------------- periodieke 3D-ruis (RG: twee onafhankelijke fbm's)
let noiseData = null;
// JS-kopie van texture(uNoise, p).rg (trilineair, herhalend) voor camerapadcontrole
function nzJS(x, y, z) {
  const N = NOISE_N, d = noiseData;
  const u = x * N - 0.5, v = y * N - 0.5, w = z * N - 0.5;
  const i = Math.floor(u), j = Math.floor(v), k = Math.floor(w);
  const fx = u - i, fy = v - j, fz = w - k;
  const m = (a) => ((a % N) + N) % N;
  const out = [0, 0];
  for (let c = 0; c < 8; c++) {
    const dx = c & 1, dy = (c >> 1) & 1, dz = (c >> 2) & 1;
    const wt = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy) * (dz ? fz : 1 - fz);
    const idx = ((m(k + dz) * N + m(j + dy)) * N + m(i + dx)) * 2;
    out[0] += wt * d[idx]; out[1] += wt * d[idx + 1];
  }
  return out;
}
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function fieldCoarseJS(p, globs) {
  const r = Math.hypot(p[0], p[1], p[2]);
  const dir = scl(p, 1 / Math.max(r, 1e-4));
  const a = nzJS(dir[0] * 0.22 + 0.31, dir[1] * 0.22 + 0.77, dir[2] * 0.22 + 0.13);
  const Rb = 8.4 + 4.0 * a[0];
  const open = sstep(0, 0.42, dir[2] + 0.6 * a[1] - 0.04);
  let F = Math.min(r - Rb, 18 - r) - 11 * open;
  const smax = (A, B, k) => { const h = Math.min(1, Math.max(0, 0.5 + 0.5 * (A - B) / k)); return B + (A - B) * h + k * h * (1 - h); };
  for (const P of PILLARS) {
    const ab = sub(P.base, P.tip), ap = sub(p, P.tip);
    const L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2;
    const s = Math.min(1, Math.max(0, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / L2));
    const q = sub(sub(ap, scl(ab, s)), scl(P.bend, Math.sin(Math.PI * s)));
    const rad = P.wt + (P.wb - P.wt) * Math.pow(s, 0.85) + P.bulge * Math.exp(-(((s - 0.06) / 0.07) ** 2));
    F = smax(F, rad - Math.hypot(q[0], q[1], q[2]), 0.6);
  }
  for (const g of globs) {
    const q = [p[0] - g.x, p[1] - g.y, p[2] - g.z];
    const td = norm([g.x, g.y, g.z]), L = g.w * 4.5;
    const al = Math.min(1, Math.max(0, (q[0] * td[0] + q[1] * td[1] + q[2] * td[2]) / L));
    const qq = sub(q, scl(td, al * L));
    F = Math.max(F, g.w * (1 - 0.8 * al) - Math.hypot(qq[0], qq[1], qq[2]));
  }
  const m = sstep(0.15, 0.5, dir[2]) * sstep(9.5, 13, r) * (1 - sstep(21, 26, r));
  if (m > 0) {
    const w = nzJS(p[0] * 0.031 + 0.5, p[1] * 0.031 + 0.2, p[2] * 0.031 + 0.9);
    F = Math.max(F, (0.05 - Math.abs(w[0])) * 3.4 + 0.9 * (w[1] - 0.28) - 2.2 * (1 - m));
  }
  const n = nzJS(p[0] * 0.11 + 0.37, p[1] * 0.11 + 0.37, p[2] * 0.11 + 0.37);
  return F + 0.72 * n[0] + 0.5 * (Math.abs(n[1]) - 0.25);
}
function makeNoiseTexture(rng) {
  const N = NOISE_N;
  const out = new Float32Array(N * N * N * 2);
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  for (let ch = 0; ch < 2; ch++) {
    let amp = 1;
    for (const P of [4, 8, 16]) {
      const g = new Float32Array(P * P * P * 3);
      for (let i = 0; i < P * P * P; i++) { const v = rng.onSphere(); g[i * 3] = v[0]; g[i * 3 + 1] = v[1]; g[i * 3 + 2] = v[2]; }
      const c = N / P;
      const fw = new Float32Array(c), fx = new Float32Array(c);
      for (let k = 0; k < c; k++) { fx[k] = (k + 0.5) / c; fw[k] = fade(fx[k]); }
      for (let z = 0; z < N; z++) {
        const kz = Math.floor(z / c), oz = z % c, z0 = kz % P, z1 = (kz + 1) % P, tz = fx[oz], wz = fw[oz];
        for (let y = 0; y < N; y++) {
          const ky = Math.floor(y / c), oy = y % c, y0 = ky % P, y1 = (ky + 1) % P, ty = fx[oy], wy = fw[oy];
          for (let x = 0; x < N; x++) {
            const kx = Math.floor(x / c), ox = x % c, x0 = kx % P, x1 = (kx + 1) % P, tx = fx[ox], wx = fw[ox];
            const dot = (ix, iy, iz, dx, dy, dz) => { const j = ((iz * P + iy) * P + ix) * 3; return g[j] * dx + g[j + 1] * dy + g[j + 2] * dz; };
            const n000 = dot(x0, y0, z0, tx, ty, tz), n100 = dot(x1, y0, z0, tx - 1, ty, tz);
            const n010 = dot(x0, y1, z0, tx, ty - 1, tz), n110 = dot(x1, y1, z0, tx - 1, ty - 1, tz);
            const n001 = dot(x0, y0, z1, tx, ty, tz - 1), n101 = dot(x1, y0, z1, tx - 1, ty, tz - 1);
            const n011 = dot(x0, y1, z1, tx, ty - 1, tz - 1), n111 = dot(x1, y1, z1, tx - 1, ty - 1, tz - 1);
            const a = n000 + (n100 - n000) * wx, b = n010 + (n110 - n010) * wx;
            const cc = n001 + (n101 - n001) * wx, d = n011 + (n111 - n011) * wx;
            const e = a + (b - a) * wy, f = cc + (d - cc) * wy;
            out[((z * N + y) * N + x) * 2 + ch] += amp * (e + (f - e) * wz);
          }
        }
      }
      amp *= 0.5;
    }
  }
  // normaliseer elk kanaal op standaardafwijking 0,35
  for (let ch = 0; ch < 2; ch++) {
    let s = 0, s2 = 0;
    const M = N * N * N;
    for (let i = 0; i < M; i++) { const v = out[i * 2 + ch]; s += v; s2 += v * v; }
    const mean = s / M, sd = Math.sqrt(s2 / M - mean * mean);
    for (let i = 0; i < M; i++) out[i * 2 + ch] = ((out[i * 2 + ch] - mean) / sd) * 0.35;
  }
  const half = new Uint16Array(out.length);
  noiseData = out;
  for (let i = 0; i < out.length; i++) half[i] = THREE.DataUtils.toHalfFloat(out[i]);
  const tex = new THREE.Data3DTexture(half, N, N, N);
  tex.format = THREE.RGFormat;
  tex.type = THREE.HalfFloatType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------- gedeelde GLSL: het dichtheidsveld (analytische vormen)
const NEB_SHAPES = /* glsl */ `
uniform highp sampler3D uNoise;
uniform vec3 uPT[${NP}];
uniform vec3 uPB[${NP}];
uniform vec4 uPR[${NP}];   // dikte top, dikte basis, kopverdikking, -
uniform vec3 uPBend[${NP}];
uniform vec4 uGl[${NG}];   // positie, straal
uniform float uDustK;

vec2 nz(vec3 p) { return texture(uNoise, p).rg; }
float sq(float x) { return x * x; }
float smax(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (a - b) / k, 0.0, 1.0); return mix(b, a, h) + k * h * (1.0 - h); }

// komvormige wolkwand rond de hoop, open naar +z (de kijker)
float bowlF(float r, vec3 dir) {
  vec2 a = nz(dir * 0.22 + vec3(0.31, 0.77, 0.13));
  float Rb = 8.4 + 4.0 * a.x;
  float open = smoothstep(0.0, 0.42, dir.z + 0.6 * a.y - 0.04);
  return min(r - Rb, 18.0 - r) - 11.0 * open;
}
float pillarF(vec3 p, int i) {
  vec3 a = uPT[i], b = uPB[i];
  vec3 ab = b - a, ap = p - a;
  vec4 R = uPR[i];
  vec3 cen = 0.5 * (a + b);
  float bound = 0.5 * length(ab) + R.y + 1.8;
  if (dot(p - cen, p - cen) > bound * bound) return -9.0;
  float s = clamp(dot(ap, ab) / dot(ab, ab), 0.0, 1.0);
  vec3 q = ap - ab * s - uPBend[i] * sin(3.14159 * s);
  float rad = mix(R.x, R.y, pow(s, 0.85)) + R.z * exp(-sq((s - 0.06) / 0.07));
  return rad - length(q);
}
// komeetvormige globules: kop naar de hoop, staart van de hoop af
float globF(vec3 p, int i) {
  vec4 g = uGl[i];
  vec3 q = p - g.xyz;
  float L = g.w * 4.5;
  if (dot(q, q) > sq(L + g.w + 1.2)) return -9.0;
  vec3 td = normalize(g.xyz);
  float al = clamp(dot(q, td) / L, 0.0, 1.0);
  return g.w * (1.0 - 0.8 * al) - length(q - td * al * L);
}
// ijle stofsluiers voor de opening (silhouetten tegen de gloed)
float wispF(vec3 p, float r, vec3 dir) {
  float m = smoothstep(0.15, 0.5, dir.z) * smoothstep(9.5, 13.0, r) * (1.0 - smoothstep(21.0, 26.0, r));
  if (m <= 0.0) return -9.0;
  vec2 n = nz(p * 0.031 + vec3(0.5, 0.2, 0.9));
  return (0.05 - abs(n.x)) * 3.4 + 0.9 * (n.y - 0.28) - 2.2 * (1.0 - m);
}
// vormen zonder ruis
float shapeF(vec3 p, out float r, out vec3 dir) {
  r = length(p);
  dir = p / max(r, 1e-4);
  float F = bowlF(r, dir);
  for (int i = 0; i < ${NP}; i++) F = smax(F, pillarF(p, i), 0.6);
  for (int i = 0; i < ${NG}; i++) F = max(F, globF(p, i));
  F = max(F, wispF(p, r, dir));
  return F;
}
// grove klonten (één fetch, drie octaven)
float lumps(vec3 p) {
  vec2 n = nz(p * 0.11 + 0.37);
  return 0.72 * n.x + 0.5 * (abs(n.y) - 0.25);
}
`;

// runtime: het grove veld komt uit een vooraf gebakken 3D-textuur (0,25 lj per voxel)
const NEB_GLSL = /* glsl */ `
uniform highp sampler3D uNoise;
uniform highp sampler3D uField;
uniform vec3 uBoxMin, uBoxInv;
uniform float uDustK;
vec2 nz(vec3 p) { return texture(uNoise, p).rg; }
float sq(float x) { return x * x; }
float fieldCoarse(vec3 p) {
  vec3 u = (p - uBoxMin) * uBoxInv;
  if (any(lessThan(u, vec3(0.0))) || any(greaterThan(u, vec3(1.0)))) return -9.0;
  return texture(uField, u).r;
}
float rhoOf(float F) { return smoothstep(-0.2, 0.3, F); }
// optische diepte van p naar de camera (voor sterren en jets)
vec3 extinctTo(vec3 p, vec3 cam) {
  vec3 d = cam - p;
  float L = length(d);
  d /= max(L, 1e-4);
  float Lm = min(L, 30.0);
  float tau = 0.0;
  for (int k = 0; k < 14; k++) {
    float s = (float(k) + 0.5) / 14.0;
    vec3 q = p + d * (s * s * Lm);
    tau += rhoOf(fieldCoarse(q)) * (2.0 * s / 14.0) * Lm;
  }
  return exp(-uDustK * tau * vec3(0.78, 1.0, 1.28));
}
`;

const BAKE_FRAG = /* glsl */ `
precision highp float;
${NEB_SHAPES}
uniform float uLayer;
uniform vec3 uBoxMin, uVox;
void main() {
  vec3 p = uBoxMin + vec3(gl_FragCoord.xy, uLayer + 0.5) * uVox;
  float r; vec3 dir;
  float F = shapeF(p, r, dir);
  if (F > -2.2) F += lumps(p);
  gl_FragColor = vec4(F, 0.0, 0.0, 1.0);
}`;

// ---------------------------------------------------------------- volumetrische raymarch
const VOL_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
${COMMON}
${NEB_GLSL}
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uCamPos;
uniform float uTime, uPixAng, uLum, uRim, uFlow, uDiff, uScat, uCore, uHaze, uFlowT, uOIII;
uniform vec3 uHazeP;
uniform vec2 uRes;

float field(vec3 p, float fp, out float r, out vec3 dir) {
  r = length(p);
  dir = p / max(r, 1e-4);
  float F = fieldCoarse(p);
  if (F < -2.2) return F;
  float la = clamp(log2(0.55 / (3.0 * fp)), 0.0, 1.0);
  if (la > 0.0) {
    vec2 n2 = nz(p * 0.45 + 0.71);
    F += la * (0.24 * n2.x + 0.2 * (abs(n2.y) - 0.25));
    float lb = clamp(log2(0.14 / (3.0 * fp)), 0.0, 1.0);
    if (lb > 0.0) {
      vec2 n3 = nz(p * 1.8 + 0.13);
      F += lb * (0.09 * n3.x + 0.08 * (abs(n3.y) - 0.25));
    }
  }
  return F;
}
// schaduw: optische diepte richting de hoop (grof, oplopende stappen)
float shadowT(vec3 p, float r) {
  vec3 d = -p / max(r, 1e-4);
  float tau = 0.0, s = 0.0, st = 0.09;
  for (int k = 0; k < 9; k++) {
    s += st;
    if (s > r - 0.6) break;
    tau += rhoOf(fieldCoarse(p + d * s)) * st;
    st *= 1.38;
  }
  return exp(-uDustK * 0.8 * tau);
}

// buitennormaal-richting t.o.v. het licht: dot(∇F, p/r) (∇F wijst de wolk in)
float facingL(vec3 p, vec3 dir) {
  const vec2 k = vec2(1.0, -1.0);
  const float e = 0.13;
  vec3 g = k.xyy * fieldCoarse(p + k.xyy * e) + k.yyx * fieldCoarse(p + k.yyx * e)
         + k.yxy * fieldCoarse(p + k.yxy * e) + k.xxx * fieldCoarse(p + k.xxx * e);
  return dot(normalize(g + 1e-5), dir);
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 vp = uInvProj * vec4(ndc, -1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(vp.xyz / vp.w, 0.0)).xyz);
  vec3 ro = uCamPos;
  const float RB = 34.0;
  float b = dot(ro, rd), c = dot(ro, ro) - RB * RB;
  float h = b * b - c;
  if (h <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  h = sqrt(h);
  float t0 = max(-b - h, 0.0), t1 = -b + h;
  if (t1 <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  // interleaved gradient noise als vaste jitter per pixel
  float jit = hash12(gl_FragCoord.xy + 0.37);
  vec3 cH = vec3(1.0, 0.26, 0.46);  // Hα + Hβ
  vec3 cO = vec3(0.1, 0.86, 0.8);   // [OIII] 501 nm
  vec3 cS = vec3(1.0, 0.36, 0.17);  // [SII]/[NII] aan de fronten
  vec3 cSc = vec3(0.55, 0.7, 1.0);  // blauw strooilicht van de hoop
  vec3 T3 = vec3(1.0);
  vec3 acc = vec3(0.0);
  float t = t0;
  float dt = max(0.04, 0.012 * t0) * (0.25 + jit);
  t += dt;
  for (int i = 0; i < 150; i++) {
    if (t > t1 || T3.g < 0.003) break;
    vec3 p = ro + rd * t;
    float fp = t * uPixAng;
    float r; vec3 dir;
    float F = field(p, fp, r, dir);
    float minS = max(0.035, 0.011 * t);
    float ds = F < -1.1 ? clamp(0.45 * (-F - 0.9), minS, 0.6) : minS;
    float wF = clamp(0.045 + 0.016 * t, 0.06, 0.16);
    if (F > -3.0 * wF && F < 2.0 * wF) ds = min(ds, 0.7 * wF);
    ds *= 0.6 + 0.8 * fract(jit + float(i) * 0.6180339);
    // emissie
    float rho = rhoOf(F);
    float illum = uLum / (r * r + 0.8);
    float illumD = uLum / (r * r + 5.0);
    float sh = 1.0;
    if (F > -0.8 && F < 1.2) sh = shadowT(p, r);
    else if (F >= 1.2) sh = 0.0;
    float front = exp(-sq((F + 0.6 * wF - 0.03) / wF)) * (0.16 / wF);
    float lit = 1.0;
    if (F > -0.6 && F < 0.7 && sh > 0.02) lit = 0.06 + 0.94 * pow(max(facingL(p, dir), 0.0), 1.3);
    float fO = smoothstep(6.0, 1.5, r) * sh;
    // fotoverdampingsstroom: radiaal uitgerekte slierten die van de fronten de holte in stromen
    float flow = 0.0;
    if (F > -2.5 && F < 0.2) {
      vec2 fn = nz(vec3(dir * 1.7) + vec3(r * 0.022 - uFlowT * 0.006));
      flow = exp(min(F, 0.0) / 0.6) * smoothstep(-0.15, 0.55, fn.x + 0.2) * (0.6 + 0.8 * abs(fn.y));
    }
    // diffuus geïoniseerd gas met sluiers
    vec2 dn = nz(p * 0.05 + vec3(0.13, 0.52, 0.29));
    float veil = pow(clamp(1.0 - abs(dn.x) * 2.0, 0.0, 1.0), 4.0);
    float diff = (0.3 + 0.5 * (dn.y + 0.35) + 0.6 * veil) * (0.25 + 1.8 * exp(min(F, 0.0) / 1.4)) * (F < 0.4 ? 1.0 : 0.0);
    vec3 E = illum * sh * (uRim * lit * front * mix(cH, cS, 0.4) + uFlow * flow * cH) + illumD * sh * uDiff * diff * mix(cH, cO * 1.5, fO);
    E += uScat * rho * illum * sh * lit * mix(vec3(1.0, 0.72, 0.5), cSc, 0.35 + 0.5 * fO);
    E += uCore * exp(-r * r / 2.2) * mix(cO, vec3(0.8, 0.9, 1.0), 0.5);
    // [OIII]-kern: dubbel geïoniseerde zuurstof rond de heetste sterren, met sluierstructuur
    E += uOIII * exp(-r * r / 12.0) * (0.35 + 1.3 * veil + 0.4 * dn.y) * cO * (F < 0.0 ? 1.0 : 0.0);
    // nevel waar de camera uit komt
    vec3 hp = p - uHazeP;
    float hz = uHaze * exp(-dot(hp, hp) / 50.0);
    E += hz * vec3(1.0, 0.62, 0.72);
    vec3 sig = uDustK * rho * vec3(0.78, 1.0, 1.28) + hz * 0.02;
    vec3 Ts = exp(-sig * ds);
    vec3 w = mix(vec3(ds), (1.0 - Ts) / max(sig, vec3(1e-4)), step(vec3(1e-3), sig));
    acc += T3 * E * w;
    T3 *= Ts;
    t += ds;
  }
  gl_FragColor = vec4(acc, T3.g);
}`;

// bicubische samenstelling: doel = doel · transmissie + emissie
const COMP_FRAG = /* glsl */ `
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
void main() {
  vec2 res = 1.0 / uTexel;
  vec2 st = vUv * res - 0.5;
  vec2 i = floor(st), f = fract(st);
  vec4 xc = cubic(f.x), yc = cubic(f.y);
  vec4 c = i.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 off = (c + vec4(xc.yw, yc.yw) / s) * uTexel.xxyy;
  vec4 s0 = texture(uTex, off.xz), s1 = texture(uTex, off.yz), s2 = texture(uTex, off.xw), s3 = texture(uTex, off.yw);
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  vec4 v = mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
  gl_FragColor = vec4(max(v.rgb, 0.0), clamp(v.a, 0.0, 1.0));
}`;

const PIX_FRAG = /* glsl */ `
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

// ---------------------------------------------------------------- achtergrondsterren (Melkwegveld)
const BG_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aS; // richting, helderheid
in float aT;
uniform float uBG;
void main() {
  vec3 p = uCamPos + aS.xyz * 900.0;
  Splat S = splatProject(p, p);
  splatEmit(S, 0.0, blackbody(aT) * uBG * aS.w * fluxScale(900.0));
}`;

// ---------------------------------------------------------------- sterren in de nevel (hoop, jonge sterren)
const STAR_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
${NEB_GLSL}
in vec4 aP; // positie, helderheid
in vec2 aT; // temperatuur, ingebed (0..1)
uniform float uStarB;
void main() {
  Splat S = splatProject(aP.xyz, aP.xyz);
  if (S.ok < 0.5) { splatCull(); return; }
  vec3 ext = extinctTo(aP.xyz, uCamPos);
  float E = uStarB * aP.w * fluxScale(S.z) * smoothstep(0.08, 0.5, S.z);
  // dichtbij: geen eindeloos felle punten (de film-'sensor' heeft een minimale spotgrootte)
  splatEmit(S, 0.004, blackbody(aT.x) * ext * E);
}`;

// grote zachte gloed rond de zwaarste sterren (licht verstrooid in het omringende gas)
const HALO_VERT = /* glsl */ `
#define SPLAT_QUAD
${COMMON}
${SPLAT_VERT}
${NEB_GLSL}
in vec4 aP; // positie, helderheid
in vec2 aT;
uniform float uHalo;
void main() {
  Splat S = splatProject(aP.xyz, aP.xyz);
  if (S.ok < 0.5) { splatCull(); return; }
  vec3 ext = extinctTo(aP.xyz, uCamPos);
  float R = 0.016 + 0.014 * aT.y;
  float E = uHalo * aP.w * fluxScale(S.z) * smoothstep(0.15, 0.6, S.z);
  splatEmit(S, R, mix(blackbody(aT.x), vec3(0.7, 0.85, 1.0), 0.4) * ext * E);
}`;
const HALO_FRAG = /* glsl */ `
#define SPLAT_QUAD
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

// ---------------------------------------------------------------- jets van protosterren (Herbig-Haro-objecten)
const JET_GLSL = /* glsl */ `
uniform vec4 uJS[${NJ}]; // bron, halve lengte
uniform vec4 uJA[${NJ}]; // as, helderheid
uniform float uJet;
vec3 jetAxis(int j, float side, float s, float t) {
  vec3 a = uJA[j].xyz;
  vec3 u = normalize(cross(a, vec3(0.31, 0.83, 0.47)));
  vec3 v = cross(a, u);
  // trage precessie van de straalas: kronkelende knopenrij
  float ph = 2.1 * s * uJS[j].w + 0.25 * t + float(j) * 1.7;
  float amp = 0.035 * s * uJS[j].w;
  return uJS[j].xyz + a * side * s * uJS[j].w + (u * cos(ph) + v * sin(ph)) * amp;
}`;
const KNOT_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
${NEB_GLSL}
${JET_GLSL}
in vec4 aK; // jet, kant, fase, grootte
vec3 knotPos(float t, out float s) {
  int j = int(aK.x + 0.5);
  s = fract(aK.z + t * 0.035);
  return jetAxis(j, aK.y, s, t);
}
void main() {
  int j = int(aK.x + 0.5);
  float s0, s1;
  vec3 w0 = knotPos(uTime0, s0), w1 = knotPos(uTime1, s1);
  if (abs(s1 - s0) > 0.5) { splatCull(); return; }
  Splat S = splatProject(w0, w1);
  if (S.ok < 0.5) { splatCull(); return; }
  float f = smoothstep(0.0, 0.08, s1) * (1.0 - smoothstep(0.78, 1.0, s1)) * (0.4 + 0.6 * (1.0 - s1));
  float R = aK.w * (0.012 + 0.03 * s1) * uJS[j].w;
  vec3 col = mix(vec3(1.0, 0.55, 0.66), vec3(1.0, 0.3, 0.34), s1);
  float E = uJet * 0.12 * uJA[j].w * f * fluxScale(S.z) * R * R * 3.0;
  splatEmit(S, R, col * extinctTo(w1, uCamPos) * E);
}`;
const BEAM_VERT = /* glsl */ `
#define SPLAT_STREAK
#define SPLAT_CHAIN
${COMMON}
${SPLAT_VERT}
${NEB_GLSL}
${JET_GLSL}
in vec4 aB; // jet, kant, s0, s1
void main() {
  int j = int(aB.x + 0.5);
  vec3 a = jetAxis(j, aB.y, aB.z, uTime), b = jetAxis(j, aB.y, aB.w, uTime);
  Splat S = splatProject(a, b);
  if (S.ok < 0.5) { splatCull(); return; }
  float sm = 0.5 * (aB.z + aB.w);
  float rW = 0.006 * uJS[j].w * (1.0 + 2.0 * sm);
  float rPx = max(rW * uPxScale / S.z, 0.6);
  float lenPx = length(S.s1 - S.s0);
  float sb = uJet * 0.05 * uJA[j].w * pow(1.0 - sm, 1.5) * smoothstep(0.0, 0.06, sm);
  float E = sb * lenPx * 2.5066 * rPx * smoothstep(0.1, 0.6, S.z);
  splatEmit(S, rW, vec3(1.0, 0.34, 0.4) * extinctTo(0.5 * (a + b), uCamPos) * E);
}`;
const BEAM_FRAG = /* glsl */ `
#define SPLAT_STREAK
#define SPLAT_CHAIN
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

// ---------------------------------------------------------------- proplyds: verdampende schijfjes met staart van de hoop af
const PROP_VERT = /* glsl */ `
#define SPLAT_STREAK
#define SPLAT_TAIL 0.0
${COMMON}
${SPLAT_VERT}
${NEB_GLSL}
in vec4 aP; // positie, grootte
uniform float uProp;
void main() {
  vec3 head = aP.xyz;
  vec3 tail = head + normalize(head) * aP.w * 5.0;
  Splat S = splatProject(tail, head);
  if (S.ok < 0.5) { splatCull(); return; }
  float r = length(head);
  float E = uProp * aP.w * aP.w * fluxScale(S.z) / (r * r + 0.5) * smoothstep(0.1, 0.5, S.z);
  splatEmit(S, aP.w * 0.6, vec3(1.0, 0.42, 0.5) * extinctTo(head, uCamPos) * E);
}`;
const PROP_FRAG = /* glsl */ `
#define SPLAT_STREAK
#define SPLAT_TAIL 0.0
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

export default class NebulaScene extends SceneBase {
  async init() {
    const rng = this.rng;
    const U = this.U;
    const gauss = () => rng.normal();

    this.noiseTex = makeNoiseTexture(new RNG(rng.u32()));

    // globules in de holte, vooral langs de achterwand
    const globs = [];
    while (globs.length < NG) {
      const d = rng.onSphere();
      if (d[2] > 0.25) continue;
      const r = rng.range(4.6, 7.8);
      globs.push(new THREE.Vector4(d[0] * r, d[1] * r, d[2] * r, rng.range(0.1, 0.32)));
    }
    // de kop van de hoofdpilaar krijgt een paar losse 'vingers' en een EGG
    globs[0].set(...add(TIP0, [0.95, 0.35, 0.55]), 0.18);
    globs[1].set(...add(TIP0, [-0.7, 0.55, 0.9]), 0.13);
    this.globs = globs;
    this.fieldJS = (p) => fieldCoarseJS(p, globs);

    Object.assign(U, {
      uNoise: { value: this.noiseTex },
      uPT: { value: PILLARS.map((p) => new THREE.Vector3(...p.tip)) },
      uPB: { value: PILLARS.map((p) => new THREE.Vector3(...p.base)) },
      uPR: { value: PILLARS.map((p) => new THREE.Vector4(p.wt, p.wb, p.bulge, 0)) },
      uPBend: { value: PILLARS.map((p) => new THREE.Vector3(...p.bend)) },
      uGl: { value: globs },
      uDustK: { value: 5.0 },
      uBG: { value: 1 },
      uStarB: { value: 1 },
      uHalo: { value: 1 },
      uJet: { value: 1 },
      uProp: { value: 1 },
    });

    // ---------------- grof dichtheidsveld vooraf bakken (laag voor laag in een 3D-doel)
    {
      const [nx, ny, nzl] = FIELD_N;
      const rt = new THREE.WebGL3DRenderTarget(nx, ny, nzl, { type: THREE.HalfFloatType, format: THREE.RedFormat, depthBuffer: false });
      rt.texture.minFilter = rt.texture.magFilter = THREE.LinearFilter;
      rt.texture.wrapS = rt.texture.wrapT = rt.texture.wrapR = THREE.ClampToEdgeWrapping;
      const bake = new FullscreenPass(fsMaterial(BAKE_FRAG, {
        ...U, uLayer: { value: 0 }, uBoxMin: { value: new THREE.Vector3(...FIELD_MIN) }, uVox: { value: new THREE.Vector3(FIELD_VOX, FIELD_VOX, FIELD_VOX) },
      }));
      const r = this.engine.renderer;
      const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      for (let z = 0; z < nzl; z++) {
        bake.material.uniforms.uLayer.value = z;
        r.setRenderTarget(rt, z);
        r.render(bake.scene, ortho);
      }
      r.setRenderTarget(null);
      bake.material.dispose();
      this.fieldRT = rt;
      U.uField = { value: rt.texture };
      U.uBoxMin = { value: new THREE.Vector3(...FIELD_MIN) };
      U.uBoxInv = { value: new THREE.Vector3(1 / (nx * FIELD_VOX), 1 / (ny * FIELD_VOX), 1 / (nzl * FIELD_VOX)) };
    }

    // ---------------- jets: uit de kop van de hoofdpilaar, uit globules en een vrijstaande protoster
    const jets = [];
    const perp = (d) => { const u = norm(crs(d, [0.2, 0.9, 0.3])); return u; };
    const p0 = PILLARS[0];
    jets.push({ src: add(p0.tip, scl(p0.d, 0.45)), axis: norm(add(perp(p0.d), scl(p0.d, -0.25))), L: 1.3, b: 1.0 });
    jets.push({ src: add(p0.tip, add(scl(p0.d, 1.6), [0.45, 0.1, 0.2])), axis: norm(add(crs(p0.d, [1, 0, 0]), [0.2, 0.1, 0])), L: 0.9, b: 0.7 });
    jets.push({ src: add(PILLARS[2].tip, scl(PILLARS[2].d, 0.35)), axis: perp(PILLARS[2].d), L: 1.1, b: 0.8 });
    jets.push({ src: [globs[0].x, globs[0].y, globs[0].z], axis: norm([0.3, 0.9, -0.2]), L: 0.7, b: 0.6 });
    jets.push({ src: add(PILLARS[3].tip, scl(PILLARS[3].d, 0.3)), axis: perp(PILLARS[3].d), L: 1.0, b: 0.6 });
    jets.push({ src: [2.6, -1.9, -3.4], axis: norm([0.8, 0.2, 0.55]), L: 0.8, b: 0.5 });
    U.uJS = { value: jets.map((j) => new THREE.Vector4(...j.src, j.L)) };
    U.uJA = { value: jets.map((j) => new THREE.Vector4(...j.axis, j.b)) };
    this.jets = jets;

    // ---------------- achtergrondsterren: Melkwegband
    {
      const g = pointGeometry(N_BG);
      const S = new Float32Array(N_BG * 4), T = new Float32Array(N_BG);
      const gn = norm([0.35, 0.9, 0.25]);
      const e1 = norm(crs(gn, [0, 0, 1])), e2 = crs(gn, e1);
      for (let i = 0; i < N_BG; i++) {
        let d;
        if (rng.chance(0.62)) {
          const a = rng.range(0, Math.PI * 2), lat = gauss() * 0.16 + gauss() * 0.05;
          const cl = Math.cos(lat);
          d = norm(add(add(scl(e1, Math.cos(a) * cl), scl(e2, Math.sin(a) * cl)), scl(gn, Math.sin(lat))));
        } else d = rng.onSphere();
        const L = Math.min(rng.powerLaw(1, 2000, -2.35), 900);
        S.set([d[0], d[1], d[2], L], i * 4);
        T[i] = rng.chance(0.25) ? rng.range(7000, 22000) : rng.range(3000, 6500);
      }
      g.setAttribute('aS', new THREE.BufferAttribute(S, 4));
      g.setAttribute('aT', new THREE.BufferAttribute(T, 1));
      this.bg = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: BG_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      this.bg.frustumCulled = false;
      this.bgScene = new THREE.Scene();
      this.bgScene.add(this.bg);
    }

    // ---------------- de jonge hoop (Plummer-bol, massasegregatie) en jonge sterren in de wanden
    {
      const N = N_CLUSTER + N_YSO;
      const P = new Float32Array(N * 4), T = new Float32Array(N * 2);
      const halo = [];
      const imf = () => { // Kroupa: α = 1,3 onder 0,5 M☉, 2,3 erboven
        if (rng.chance(0.37)) return rng.powerLaw(0.1, 0.5, -1.3);
        return rng.powerLaw(0.5, 70, -2.3);
      };
      for (let i = 0; i < N_CLUSTER; i++) {
        let M = imf();
        if (i === 0) M = 62;
        else if (i < 7) M = rng.range(22, 45);
        const a = 0.45 * (M > 8 ? 0.45 : 1);
        const u = rng.range(0.02, 0.995);
        const r = Math.min(a / Math.sqrt(Math.pow(u, -2 / 3) - 1), 3.5);
        const d = rng.onSphere();
        let pos = scl(d, r);
        if (i === 0) pos = STAR_X;
        const Teff = M < 1.5 ? 3400 + 1500 * M : 5800 * Math.pow(M, 0.55);
        const L = Math.pow(M, 1.6);
        P.set([pos[0], pos[1], pos[2], L], i * 4);
        T.set([Math.min(Teff, 46000), 0], i * 2);
        if (M > 20) halo.push([pos, L, Teff]);
      }
      for (let i = N_CLUSTER; i < N; i++) {
        // T-Tauri-sterren in en rond de wanden en pilaarkoppen (koel, deels ingebed)
        let pos;
        if (rng.chance(0.12)) {
          const pl = PILLARS[rng.int(NP)];
          const s = rng.next() * 0.6;
          pos = add(add(pl.tip, scl(sub(pl.base, pl.tip), s)), scl(rng.onSphere(), pl.wt * rng.range(0.3, 2.5)));
        } else {
          const d = rng.onSphere();
          if (d[2] > 0.3) d[2] = -d[2];
          pos = scl(d, rng.range(4.5, 11));
        }
        const M = rng.powerLaw(0.15, 3, -1.8);
        P.set([pos[0], pos[1], pos[2], Math.pow(M, 1.6) * 0.8], i * 4);
        T.set([3200 + 900 * M, 1], i * 2);
      }
      const g = pointGeometry(N);
      g.setAttribute('aP', new THREE.BufferAttribute(P, 4));
      g.setAttribute('aT', new THREE.BufferAttribute(T, 2));
      this.stars = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: STAR_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      this.stars.frustumCulled = false;
      const hg = quadSplatGeometry(halo.length);
      const hP = new Float32Array(halo.length * 4), hT = new Float32Array(halo.length * 2);
      halo.forEach((h, i) => { hP.set([...h[0], h[1]], i * 4); hT.set([h[2], rng.next()], i * 2); });
      hg.setAttribute('aP', new THREE.InstancedBufferAttribute(hP, 4));
      hg.setAttribute('aT', new THREE.InstancedBufferAttribute(hT, 2));
      this.halo = new THREE.Mesh(hg, new THREE.ShaderMaterial({ vertexShader: HALO_VERT, fragmentShader: HALO_FRAG, uniforms: U, ...ADDITIVE }));
      this.halo.frustumCulled = false;
    }

    // ---------------- jets
    {
      const NK = NJ * 2 * KNOTS;
      const g = pointGeometry(NK);
      const K = new Float32Array(NK * 4);
      let n = 0;
      for (let j = 0; j < NJ; j++) for (const side of [-1, 1]) for (let k = 0; k < KNOTS; k++) {
        K.set([j, side, (k + rng.range(-0.45, 0.45)) / KNOTS, rng.range(0.25, 1.3) * (k === KNOTS - 1 ? 1.6 : 1)], n * 4); n++;
      }
      g.setAttribute('aK', new THREE.BufferAttribute(K, 4));
      this.knots = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: KNOT_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      this.knots.frustumCulled = false;
      const NB = NJ * 2 * BEAM;
      const bg = quadSplatGeometry(NB);
      const B = new Float32Array(NB * 4);
      n = 0;
      for (let j = 0; j < NJ; j++) for (const side of [-1, 1]) for (let k = 0; k < BEAM; k++) { B.set([j, side, k / BEAM, (k + 1) / BEAM], n * 4); n++; }
      bg.setAttribute('aB', new THREE.InstancedBufferAttribute(B, 4));
      this.beams = new THREE.Mesh(bg, new THREE.ShaderMaterial({ vertexShader: BEAM_VERT, fragmentShader: BEAM_FRAG, uniforms: U, ...ADDITIVE }));
      this.beams.frustumCulled = false;
    }

    // ---------------- proplyds
    {
      const g = quadSplatGeometry(N_PROPLYD);
      const P = new Float32Array(N_PROPLYD * 4);
      for (let i = 0; i < N_PROPLYD; i++) {
        const d = rng.onSphere();
        const r = rng.range(0.6, 3.0);
        P.set([d[0] * r, d[1] * r, d[2] * r, rng.range(0.006, 0.02)], i * 4);
      }
      g.setAttribute('aP', new THREE.InstancedBufferAttribute(P, 4));
      this.props = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: PROP_VERT, fragmentShader: PROP_FRAG, uniforms: U, ...ADDITIVE }));
      this.props.frustumCulled = false;
    }

    this.scene.add(this.beams, this.knots, this.props, this.halo, this.stars);

    // ---------------- volumetrie
    this.vol = new FullscreenPass(fsMaterial(VOL_FRAG, {
      ...U,
      uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
      uTime: { value: 0 }, uPixAng: { value: 0.003 }, uLum: { value: 1 }, uRim: { value: 1 }, uFlow: { value: 1 }, uDiff: { value: 1 },
      uScat: { value: 1 }, uCore: { value: 1 }, uOIII: { value: 0 }, uHaze: { value: 0 }, uFlowT: { value: 0 }, uHazeP: { value: new THREE.Vector3() },
      uRes: { value: new THREE.Vector2() },
    }));
    this.comp = new FullscreenPass(fsMaterial(COMP_FRAG, { uTex: { value: null }, uTexel: { value: new THREE.Vector2() } }, {
      transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    }));

    // ---------------- camera: uit de gloed, langs de kop van de hoofdpilaar, naar de hoop
    const T = TIP0;
    this.hazeP = [3.0, 1.4, 27];
    this.path = new CameraPath({
      pos: [[-1.4, [2.0, -3.0, 27]], [3, [2.2, -0.6, 17.5]], [7.5, [1.7, -2.5, 8.0]], [11, add(T, [3.0, 0.2, 3.2])],
        [14.2, [1.01, -7.32, -0.74]], [17.6, [1.5, -1.1, 1.6]], [21.4, [1.2, -0.5, 1.45]]],
      look: [[-1.4, [0, -1.2, 0]], [3, [-0.3, -1.6, 0]], [7.5, add(T, [0.3, 0.3, 0.4])], [11, add(T, [0.0, 0.5, 0.0])],
        [14.2, scl(T, 0.5)], [17.6, [0, 0, 0]], [21.4, STAR_X]],
      fov: [[-1.4, 50], [6, 48], [11, 50], [14.2, 52], [21.4, 44]],
      roll: [[-1.4, 0.03], [8, -0.06], [14, 0.08], [21.4, 0.0]],
      drift: 0.005, driftSpeed: 0.12, seed: 55, startVel: 'linear', endVel: 'linear',
    });
  }

  resize(w, h) {
    super.resize(w, h);
    this.rtVol?.dispose();
    this.vw = Math.max(2, Math.round(w / VOL_DIV));
    this.vh = Math.max(2, Math.round(h / VOL_DIV));
    this.rtVol = makeTarget(this.vw, this.vh, { float: this.engine.floatBlend });
  }

  cameraAt(lt) {
    const pose = this.path.sample(lt);
    const d = Math.hypot(pose.pos[0] - pose.look[0], pose.pos[1] - pose.look[1], pose.pos[2] - pose.look[2]);
    pose.focus = d;
    pose.aperture = 0.0012;
    pose.near = 0.01;
    pose.splatNear = 0.01;
    return pose;
  }

  render(ctx) {
    const { renderer, target, lt, shutter } = ctx;
    const U = this.U;
    this.setupCamera(lt, shutter);
    const cam = this.camera;
    U.uBG.value = 0.9;
    U.uStarB.value = 0.00005;
    U.uHalo.value = 0.00002;
    U.uJet.value = 25.0;
    U.uProp.value = 0.25;

    const vu = this.vol.material.uniforms;
    vu.uInvProj.value.copy(cam.projectionMatrixInverse);
    vu.uCamWorld.value.copy(cam.matrixWorld);
    vu.uCamPos.value.copy(cam.position);
    vu.uTime.value = lt;
    vu.uFlowT.value = lt;
    vu.uPixAng.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / this.vh;
    vu.uLum.value = 14.0;
    vu.uRim.value = 3.0;
    vu.uFlow.value = 0.34;
    vu.uDiff.value = 0.018;
    vu.uScat.value = 0.25;
    vu.uCore.value = 0.02;
    vu.uOIII.value = 0.036;
    vu.uHaze.value = HAZE.at(lt) * 0.4;
    vu.uHazeP.value.set(...this.hazeP);
    vu.uRes.value.set(this.vw, this.vh);
    this.vol.render(renderer, this.rtVol, true);

    // achtergrondsterren → samenstelling met transmissie → sterren en jets in de nevel
    renderer.setRenderTarget(target);
    renderer.render(this.bgScene, cam);
    const cu = this.comp.material.uniforms;
    cu.uTex.value = this.rtVol.texture;
    cu.uTexel.value.set(1 / this.vw, 1 / this.vh);
    this.comp.render(renderer, target);
    renderer.setRenderTarget(target);
    renderer.render(this.scene, cam);
  }

  grade(lt) {
    return {
      exposure: 1.0,
      bloom: 0.16,
      halation: 0.12,
      streak: 0.0,
      streakThreshold: 60.0,
      streakTint: [0.85, 0.92, 1.0],
      punch: 0.38,
      saturation: 1.08,
      contrast: 0.14,
      lift: [0.002, 0.0, 0.002],
      shadowTint: [1.02, 0.96, 1.04],
      highTint: [1.03, 1.0, 0.96],
      vignette: 0.4,
      grain: 0.05,
      aberration: 0.002,
    };
  }

  dispose() {
    super.dispose();
    this.bg?.geometry.dispose();
    this.rtVol?.dispose();
    this.noiseTex?.dispose();
    this.fieldRT?.dispose();
  }
}
