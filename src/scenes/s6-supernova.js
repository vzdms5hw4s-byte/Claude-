// Scène 6 · Supernova (1:45–2:05)
// Een rode superreus met reusachtige convectiecellen en een uitgedijde, stoffige atmosfeer. Een uitgesneden
// partje toont de 'ui': lagen van waterstof, helium, koolstof/zuurstof, neon/magnesium, silicium/zwavel en een
// ijzeren kern (niet op schaal: in werkelijkheid is de kern duizenden keren kleiner dan de ster). Fusie stopt
// bij ijzer; de kern stort in, kaatst terug en een schokgolf loopt door de lagen naar buiten. Bij de doorbraak
// licht het oppervlak op; daarna dijt de vuurbal homoloog uit (r = v·t). Rayleigh-Taylorvingers mengen de lagen;
// het restant wordt een web van filamenten, gekleurd naar element ([OIII] groenblauw, [SII]/Si oranjerood,
// waterstof roze-rood, ijzer violet), met in het midden een neutronenster met pulsarwindnevel.
// Eenheid: 1 = straal van de superreus (≈ 4 AE).
import * as THREE from 'three';
import { SceneBase } from '../core/scene-base.js';
import { COMMON } from '../core/glsl/common.js';
import { SPLAT_VERT, SPLAT_FRAG, pointGeometry, ADDITIVE } from '../core/glsl/splat.js';
import { FullscreenPass, fsMaterial, makeTarget } from '../core/fullscreen.js';
import { CameraPath, Track, smoothstep, clamp } from '../core/math.js';
import { RNG } from '../core/rng.js';
import { makeNoiseTexture, sampleNoise } from '../core/noise3d.js';

const NOISE_N = 128;
const VOL_DIV = 3;
const N_BG = 70000;
const N_EJ = 240000;
const T_BOUNCE = 7.75; // kern kaatst terug
const T_BREAK = 8.6;   // schokgolf breekt door het oppervlak
const WEDGE_AZ = 0.3;  // richting van het uitgesneden partje

const WEDGE = new Track([[2.6, 0], [5.0, 1.25], [9.2, 1.25]]);
const COLLAPSE = new Track([[7.45, 0], [T_BOUNCE, 1]], (x) => x * x * x);
const SHOCK = new Track([[T_BOUNCE, 0], [T_BREAK, 1]], (x) => Math.pow(x, 0.8));
const EXPO = new Track([[-2, 1.0], [8.6, 1.0], [8.8, 0.95], [9.4, 0.5], [11, 0.62], [14, 0.95], [22, 1.05]]);

// buitenste schokstraal van de uitdijende ejecta (homoloog, licht vertragend door het circumstellaire gas)
const shockR = (tau) => (tau <= 0 ? 1 : 1 + 1.25 * tau / (1 + 0.035 * tau) + 0.5 * (1 - Math.exp(-tau / 0.4)));

// ---------------------------------------------------------------- gedeelde GLSL
const SN_GLSL = /* glsl */ `
uniform highp sampler3D uNoise;
vec2 nz(vec3 p) { return texture(uNoise, p).rg; }
float sq(float x) { return x * x; }
// lagen van de ui (fractie van de straal, niet op schaal) en hun gloed
const vec3 C_H = vec3(1.0, 0.36, 0.12);
const vec3 C_HE = vec3(1.0, 0.58, 0.2);
const vec3 C_CO = vec3(1.0, 0.8, 0.42);
const vec3 C_NE = vec3(1.0, 0.93, 0.72);
const vec3 C_SI = vec3(0.86, 0.9, 1.0);
const vec3 C_FE = vec3(0.66, 0.76, 1.0);
// emissiekleuren in het restant
const vec3 L_H = vec3(1.0, 0.26, 0.42);
const vec3 L_O = vec3(0.16, 1.0, 0.66);
const vec3 L_S = vec3(1.0, 0.4, 0.16);
const vec3 L_FE = vec3(0.6, 0.52, 1.0);
const vec3 L_HE = vec3(1.0, 0.82, 0.55);
// samenstelling op genormaliseerde straal x' (na verplaatsing door RT-vingers): 0 Fe … 4 H
vec3 remnantColor(float xp) {
  vec3 c = mix(L_FE, L_S, smoothstep(0.3, 0.38, xp));
  c = mix(c, L_O, smoothstep(0.46, 0.54, xp));
  c = mix(c, L_HE, smoothstep(0.68, 0.74, xp));
  c = mix(c, L_H, smoothstep(0.76, 0.84, xp));
  return c;
}
// Rayleigh-Taylorvingers: hoekpatroon (meegeschaald met de uitdijing)
float fingers(vec3 dir) {
  vec2 a = nz(dir * 0.42 + vec3(0.13, 0.61, 0.37));
  return pow(clamp(1.0 - abs(a.x) * 2.6, 0.0, 1.0), 2.0) * (0.6 + 0.8 * abs(a.y));
}
// filamenten in homologe coördinaten q = p / R
float filaments(vec3 q) {
  vec2 a = nz(q * 0.55 + vec3(0.71, 0.29, 0.53));
  vec2 b = nz(q * 1.6 + vec3(0.33, 0.87, 0.11));
  float f = pow(clamp(1.0 - abs(a.x) * 2.8, 0.0, 1.0), 4.0) * 0.8 + pow(clamp(1.0 - abs(b.x) * 3.2, 0.0, 1.0), 4.0) * 0.55;
  return f * (0.5 + abs(a.y) + 0.5 * b.y);
}
`;

// ---------------------------------------------------------------- de rode superreus (volle resolutie, analytisch)
const STAR_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
${COMMON}
${SN_GLSL}
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uCamPos;
uniform float uTime, uRot, uWedge, uCollapse, uShock, uBreak, uFade, uLum, uHalo;

const float WAZ = ${WEDGE_AZ.toFixed(3)};
vec3 rotYp(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }

// lagen: grenzen (H|He|CO|NeMg|SiS|Fe); de binnenste lagen vallen bij de ineenstorting naar binnen
float bnd(int i) {
  float b = i == 0 ? 0.47 : i == 1 ? 0.34 : i == 2 ? 0.245 : i == 3 ? 0.17 : 0.105;
  float fall = i == 4 ? 1.0 : i == 3 ? 0.35 : i == 2 ? 0.12 : 0.0;
  return b * (1.0 - fall * uCollapse * 0.92);
}
vec3 interior(vec3 p, float r) {
  vec3 pr = rotYp(p, uRot);
  vec2 n = nz(pr * 0.5 + vec3(0.0, uTime * 0.01, 0.0));
  float x = r + 0.018 * n.x;
  vec3 c; float k;
  // helderheid neemt naar binnen toe (temperatuur)
  if (x > bnd(0)) {
    // convectieve waterstofmantel: radiale pluimen
    vec2 m = nz(vec3(normalize(pr) * 1.4) + vec3(x * 0.25));
    c = C_H * (0.35 + 0.5 * (1.0 - x)) * (0.75 + 0.6 * m.x);
  }
  else if (x > bnd(1)) c = C_HE * 0.9;
  else if (x > bnd(2)) c = C_CO * 1.2;
  else if (x > bnd(3)) c = C_NE * 1.6;
  else if (x > bnd(4)) c = C_SI * 2.2;
  else c = C_FE * (2.6 + 4.0 * uCollapse);
  // fijne korrel in de lagen
  vec2 g = nz(pr * 2.3 + 0.5);
  c *= 0.85 + 0.3 * g.x;
  // brandende schillen op de grenzen (schilverbranding)
  for (int i = 0; i < 5; i++) {
    float b = bnd(i);
    float w = 0.0035 + 0.002 * float(i);
    c += mix(vec3(1.0, 0.7, 0.4), vec3(0.8, 0.88, 1.0), float(i) / 4.0) * (1.4 + 0.8 * float(i)) * exp(-sq((x - b) / w));
  }
  // schokgolf: alles binnen de schok is wit-heet en door elkaar gemengd
  if (uShock > 0.0) {
    float S = uShock * (1.0 + 0.04 * n.y);
    float inside = 1.0 - smoothstep(S - 0.02, S, x);
    c = mix(c, vec3(0.85, 0.9, 1.0) * (6.0 + 10.0 * (1.0 - x)) * max(0.75 + 0.4 * g.y, 0.35), inside * 0.85);
    c += vec3(0.9, 0.95, 1.0) * 30.0 * exp(-sq((x - S) / 0.012));
  }
  return c;
}
// oppervlak: enkele reusachtige convectiecellen + kleinere korrels
vec3 surface(vec3 nrm, float mu) {
  vec3 q = rotYp(nrm, uRot);
  vec2 a = nz(q * 0.16 + vec3(0.0, uTime * 0.0015, 0.0));
  vec2 b = nz(q * 0.62 + vec3(0.37));
  vec2 c = nz(q * 2.1 + vec3(0.71));
  float lane = exp(-sq(a.x / 0.2));
  float plume = smoothstep(-0.25, 0.45, a.y) * (1.0 - lane);
  float cells = 0.55 + 0.45 * plume - 0.25 * lane;
  float T = 3250.0 + 900.0 * (cells - 0.5) + 320.0 * b.x + 200.0 * c.x;
  float I = pow(T / 3450.0, 5.0) * (0.22 + 0.78 * pow(mu, 0.6));
  vec3 col = blackbody(T) * I * vec3(1.0, 0.74, 0.52);
  // rand iets roder
  col *= mix(vec3(1.0, 0.72, 0.6), vec3(1.0), smoothstep(0.0, 0.5, mu));
  return col;
}
bool inWedge(vec3 p) {
  if (uWedge < 1e-3) return false;
  float a = atan(p.x, p.z) - WAZ;
  a = mod(a + PI, TAU) - PI;
  return abs(a) < 0.5 * uWedge;
}
void main() {
  vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(vp.xyz / vp.w, 0.0)).xyz);
  vec3 ro = uCamPos;
  float b = dot(ro, rd);
  float c = dot(ro, ro) - 1.0;
  float h = b * b - c;
  // stoffige, uitgedijde atmosfeer (stralingsdruk op stof; pluimen van massaverlies)
  vec3 cp = ro - rd * b;
  float imp = length(cp);
  vec3 hd = normalize(cp);
  vec2 hn = nz(vec3(hd * 1.1) + vec3(imp * 0.05, 0.0, uTime * 0.003));
  float halo = 0.3 * exp(-(imp - 1.0) / 0.035) + 0.07 * exp(-(imp - 1.0) / 0.15) + 0.03 * exp(-(imp - 1.0) / 0.5) * (0.5 + 1.2 * max(hn.x + 0.2, 0.0)) + 0.008 * exp(-(imp - 1.0) / 2.5) * (0.6 + hn.y);
  halo *= imp > 1.0 ? 1.0 : 0.0;
  vec3 col = vec3(0.0);
  float T = 1.0;
  if (h > 0.0 && -b + sqrt(h) > 0.0) {
    h = sqrt(h);
    float t0 = -b - h, t1 = -b + h;
    vec3 p0 = ro + rd * t0;
    if (!inWedge(p0)) {
      vec3 nrm = p0;
      float mu = max(dot(nrm, -rd), 0.0);
      col = surface(nrm, mu) * uLum;
      col += vec3(1.0, 0.42, 0.18) * uHalo * 0.2 * exp(-mu / 0.12);
      // doorbraak: het oppervlak flitst blauwwit op
      col = mix(col, vec3(0.75, 0.85, 1.0) * 40.0 * pow(mu, 0.3), uBreak);
      T = 0.0;
    } else {
      float azA = WAZ - 0.5 * uWedge, azB = WAZ + 0.5 * uWedge;
      vec3 nA = vec3(cos(azA), 0.0, -sin(azA)), nB = -vec3(cos(azB), 0.0, -sin(azB));
      float dA = dot(rd, nA), dB = dot(rd, nB);
      float tA = dA < 0.0 ? -dot(ro, nA) / dA : 1e9;
      float tB = dB < 0.0 ? -dot(ro, nB) / dB : 1e9;
      float te = min(tA, tB);
      if (te < t1) {
        vec3 p = ro + rd * te;
        float r = length(p);
        col = interior(p, r) * uLum;
        // lichte afschaduwing langs de snijkant
        col *= 0.8 + 0.2 * smoothstep(0.0, 0.08, 1.0 - r);
        col = mix(col, vec3(0.8, 0.88, 1.0) * 40.0, uBreak);
        T = 0.0;
      }
    }
  }
  col += halo * mix(vec3(1.0, 0.42, 0.18), vec3(0.85, 0.9, 1.0), uBreak) * uHalo * (1.0 + 30.0 * uBreak);
  col *= uFade;
  T = mix(1.0, T, uFade);
  gl_FragColor = vec4(col, T);
}`;

// ---------------------------------------------------------------- vuurbal en restant (volumetrisch, lage resolutie)
const VOL_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
${COMMON}
${SN_GLSL}
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uCamPos;
uniform float uTime, uTau, uR, uThermal, uTemp, uLine, uKappa, uFil, uPWN, uPulse, uCSM;
uniform vec3 uPulsarAx;

void main() {
  vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(vp.xyz / vp.w, 0.0)).xyz);
  vec3 ro = uCamPos;
  float RB = uR * 1.12 + 0.3;
  float b = dot(ro, rd), c = dot(ro, ro) - RB * RB;
  float h = b * b - c;
  if (h <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  h = sqrt(h);
  float t0 = max(-b - h, 0.0), t1 = -b + h;
  if (t1 <= 0.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  float jit = hash12(gl_FragCoord.xy + 0.71);
  const int NS = 72;
  float dt = (t1 - t0) / float(NS);
  vec3 acc = vec3(0.0);
  float T = 1.0;
  for (int i = 0; i < NS; i++) {
    float t = t0 + (float(i) + jit) * dt;
    vec3 p = ro + rd * t;
    float r = length(p);
    float x = r / uR;
    vec3 dir = p / max(r, 1e-4);
    vec3 q = p / uR;
    float fg = fingers(dir);
    vec2 pt = nz(q * 0.8 + vec3(0.5, 0.1, 0.3));
    float xp = x - 0.2 * fg + 0.45 * pt.x;
    float fil = filaments(q);
    // vroeg: hete, ondoorzichtige, kolkende vuurbal (RT-pluimen)
    vec2 tb = nz(q * 1.25 + vec3(0.0, uTau * 0.04, 0.2));
    float tc = nz(q * 3.7 + vec3(0.41, 0.17, uTau * 0.03)).x;
    float turb = clamp(0.45 + 1.3 * tb.x + 0.5 * abs(tb.y) + 0.45 * tc + 0.7 * fg, 0.03, 2.4);
    float shellT = smoothstep(0.0, 0.3, x) * (1.0 - smoothstep(0.88 + 0.1 * fg, 1.0 + 0.06 * fg, x));
    float rhoT = shellT * turb;
    // later: een schil van door de omgekeerde schok verhitte ejecta, geconcentreerd in filamenten en knopen
    float shellL = smoothstep(0.6, 0.84, x + 0.12 * fg) * (1.0 - smoothstep(0.92 + 0.08 * fg, 1.0 + 0.06 * fg, x));
    float rhoL = shellL * (0.004 + 4.0 * pow(fil, 2.8)) * (0.35 + 1.3 * smoothstep(-0.35, 0.45, pt.y));
    float rho = mix(rhoT, rhoL, uFil);
    vec3 E = vec3(0.0);
    float Tl = (0.62 + 0.42 * turb) * (1.32 - 0.48 * x);
    E += blackbody(uTemp * mix(1.0, Tl, 0.55)) * (uThermal * pow(Tl, 4.0)) * rhoT;
    E += remnantColor(clamp(xp, 0.0, 1.0)) * uLine * rhoL;
    // voorwaartse schok in het circumstellaire gas: dunne, ijle, blauwige schil
    float fs = exp(-sq((x - 1.03 - 0.05 * fg) / 0.015)) * (0.1 + 1.6 * fil);
    E += vec3(0.7, 0.8, 1.0) * uCSM * fs;
    // pulsarwindnevel en bundels van de neutronenster
    float pw = exp(-r * r / sq(0.12 * uR + 0.05)) * (0.5 + 1.5 * filaments(p * 2.5 / max(uR, 1.0)));
    E += vec3(0.5, 0.68, 1.0) * uPWN * pw;
    float ca = abs(dot(dir, uPulsarAx));
    E += vec3(0.6, 0.75, 1.0) * uPulse * exp(-sq((1.0 - ca) / 0.0025)) * exp(-r / (0.35 * uR)) / (r + 0.05);
    float sig = uKappa * rhoT;
    float Ts = exp(-sig * dt);
    acc += T * E * (sig > 1e-3 ? (1.0 - Ts) / sig : dt);
    T *= Ts;
    if (T < 0.004) break;
  }
  gl_FragColor = vec4(acc, T);
}`;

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

const BG_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aS;
in float aT;
uniform float uBG;
void main() {
  vec3 p = uCamPos + aS.xyz * 900.0;
  Splat S = splatProject(p, p);
  splatEmit(S, 0.0, blackbody(aT) * uBG * aS.w * fluxScale(900.0));
}`;

// ejectaknopen: homologe banen p = d · x · R(t)
const EJ_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
${SN_GLSL}
in vec4 aE; // richting (xyz), x (fractie van R)
in vec4 aF; // laag-x' (kleur), helderheid, grootte, vingersterkte
uniform float uR0, uR1, uEj, uEjHot, uTemp;
void main() {
  vec3 w0 = aE.xyz * aE.w * uR0, w1 = aE.xyz * aE.w * uR1;
  Splat S = splatProject(w0, w1);
  if (S.ok < 0.5 || uEj + uEjHot <= 0.0) { splatCull(); return; }
  float rW = aF.z * uR1;
  vec3 col = remnantColor(aF.x) * uEj + blackbody(uTemp) * uEjHot;
  float E = aF.y * fluxScale(S.z) * rW * rW * 3.14159;
  splatEmit(S, rW, col * E);
}`;

// de neutronenster zelf
const NS_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
uniform float uNS;
void main() {
  vec3 p = vec3(0.0);
  Splat S = splatProject(p, p);
  if (uNS <= 0.0) { splatCull(); return; }
  splatEmit(S, 0.002, vec3(0.7, 0.82, 1.0) * uNS * fluxScale(S.z));
}`;

export default class SupernovaScene extends SceneBase {
  async init() {
    const rng = this.rng;
    const U = this.U;
    const gauss = () => rng.normal();
    const nt = makeNoiseTexture(new RNG(rng.u32()), NOISE_N);
    this.noiseTex = nt.tex;
    const nzJS = (x, y, z) => sampleNoise(nt.data, NOISE_N, x, y, z);
    Object.assign(U, {
      uNoise: { value: this.noiseTex },
      uBG: { value: 1 }, uR0: { value: 1 }, uR1: { value: 1 }, uEj: { value: 0 }, uEjHot: { value: 0 }, uTemp: { value: 6000 }, uNS: { value: 0 },
    });

    // ---------------- achtergrondsterren
    {
      const g = pointGeometry(N_BG);
      const S = new Float32Array(N_BG * 4), T = new Float32Array(N_BG);
      const gn = [0.1, 0.96, -0.26], l = Math.hypot(...gn);
      for (let k = 0; k < 3; k++) gn[k] /= l;
      for (let i = 0; i < N_BG; i++) {
        let d = rng.onSphere();
        if (rng.chance(0.55)) {
          // in de Melkwegband: projecteer naar het vlak en verstrooi
          const dn = d[0] * gn[0] + d[1] * gn[1] + d[2] * gn[2];
          const lat = gauss() * 0.18;
          d = [d[0] - dn * gn[0], d[1] - dn * gn[1], d[2] - dn * gn[2]];
          const dl = Math.hypot(...d);
          d = [d[0] / dl * Math.cos(lat) + gn[0] * Math.sin(lat), d[1] / dl * Math.cos(lat) + gn[1] * Math.sin(lat), d[2] / dl * Math.cos(lat) + gn[2] * Math.sin(lat)];
        }
        S.set([d[0], d[1], d[2], Math.min(rng.powerLaw(1, 2000, -2.4), 800)], i * 4);
        T[i] = rng.chance(0.3) ? rng.range(7000, 25000) : rng.range(3000, 6500);
      }
      g.setAttribute('aS', new THREE.BufferAttribute(S, 4));
      g.setAttribute('aT', new THREE.BufferAttribute(T, 1));
      this.bgScene = new THREE.Scene();
      const bg = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: BG_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      bg.frustumCulled = false;
      this.bgScene.add(bg);
    }

    // ---------------- ejectaknopen langs dezelfde filamenten als het volume (afwijzingssteekproef op de GPU-ruis)
    {
      const g = pointGeometry(N_EJ);
      const E = new Float32Array(N_EJ * 4), F = new Float32Array(N_EJ * 4);
      const p3 = (v) => Math.pow(Math.max(0, Math.min(1, v)), 3);
      let n = 0, guard = 0;
      while (n < N_EJ && guard < N_EJ * 60) {
        guard++;
        const d = rng.onSphere();
        const a = nzJS(d[0] * 0.42 + 0.13, d[1] * 0.42 + 0.61, d[2] * 0.42 + 0.37);
        const fg = Math.pow(Math.max(0, Math.min(1, 1 - Math.abs(a[0]) * 2.6)), 2) * (0.6 + 0.8 * Math.abs(a[1]));
        const x = 0.45 + 0.55 * Math.pow(rng.next(), 0.6) + 0.06 * fg;
        const q = [d[0] * x, d[1] * x, d[2] * x];
        const A = nzJS(q[0] * 0.55 + 0.71, q[1] * 0.55 + 0.29, q[2] * 0.55 + 0.53);
        const B = nzJS(q[0] * 1.6 + 0.33, q[1] * 1.6 + 0.87, q[2] * 1.6 + 0.11);
        const p4 = (v) => Math.pow(Math.max(0, Math.min(1, v)), 4);
        const fil = (p4(1 - Math.abs(A[0]) * 2.8) * 0.8 + p4(1 - Math.abs(B[0]) * 3.2) * 0.55) * (0.5 + Math.abs(A[1]) + 0.5 * B[1]);
        if (rng.next() > Math.pow(Math.max(fil, 0) * 1.3, 3.0)) continue;
        const P = nzJS(q[0] * 0.8 + 0.5, q[1] * 0.8 + 0.1, q[2] * 0.8 + 0.3);
        const xp = x - 0.2 * fg + 0.45 * P[0];
        E.set([d[0], d[1], d[2], x], n * 4);
        F.set([Math.max(0, Math.min(1, xp)), Math.exp(gauss() * 0.7) * (0.5 + fil), rng.range(0.0012, 0.004), fg], n * 4);
        n++;
      }
      g.setDrawRange(0, n);
      g.setAttribute('aE', new THREE.BufferAttribute(E, 4));
      g.setAttribute('aF', new THREE.BufferAttribute(F, 4));
      this.ej = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: EJ_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      this.ej.frustumCulled = false;
      const ng = pointGeometry(1);
      this.ns = new THREE.Points(ng, new THREE.ShaderMaterial({ vertexShader: NS_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      this.ns.frustumCulled = false;
      this.scene.add(this.ej, this.ns);
    }

    const BLEND_T = {
      transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    };
    const camU = () => ({ uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() } });
    this.star = new FullscreenPass(fsMaterial(STAR_FRAG, {
      ...camU(), uNoise: U.uNoise, uTime: { value: 0 }, uRot: { value: 0 }, uWedge: { value: 0 }, uCollapse: { value: 0 }, uShock: { value: 0 },
      uBreak: { value: 0 }, uFade: { value: 1 }, uLum: { value: 1 }, uHalo: { value: 1 },
    }, BLEND_T));
    this.vol = new FullscreenPass(fsMaterial(VOL_FRAG, {
      ...camU(), uNoise: U.uNoise, uTime: { value: 0 }, uTau: { value: 0 }, uR: { value: 1 }, uThermal: { value: 0 }, uTemp: { value: 6000 },
      uLine: { value: 0 }, uKappa: { value: 0 }, uFil: { value: 0 }, uPWN: { value: 0 }, uPulse: { value: 0 }, uCSM: { value: 0 },
      uPulsarAx: { value: new THREE.Vector3(0, 1, 0) },
    }));
    this.comp = new FullscreenPass(fsMaterial(COMP_FRAG, { uTex: { value: null }, uTexel: { value: new THREE.Vector2() } }, BLEND_T));

    // ---------------- camera
    const sph = (d, az, el) => [d * Math.cos(el) * Math.sin(az), d * Math.sin(el), d * Math.cos(el) * Math.cos(az)];
    this.path = new CameraPath({
      pos: [[-1.4, sph(4.6, 1.15, 0.12)], [2.6, sph(3.7, 0.95, 0.2)], [5.4, sph(2.75, WEDGE_AZ + 0.42, 0.26)], [7.6, sph(2.15, WEDGE_AZ + 0.36, 0.2)],
        [8.7, sph(2.3, WEDGE_AZ + 0.34, 0.19)], [10.2, sph(7.5, WEDGE_AZ + 0.2, 0.16)], [13.6, sph(20, WEDGE_AZ - 0.15, 0.22)], [21.6, sph(33, WEDGE_AZ - 0.75, 0.32)]],
      look: [[-1.4, [0, 0, 0]], [21.6, [0, 0, 0]]],
      fov: [[-1.4, 34], [5, 38], [8.6, 40], [13, 44], [21.6, 46]],
      roll: [[-1.4, -0.04], [8, 0.03], [14, -0.05], [21.6, 0.02]],
      drift: 0.004, driftSpeed: 0.15, seed: 66, startVel: 'linear', endVel: 'linear',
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
    // korte schok in het beeld bij de doorbraak
    const k = Math.exp(-Math.max(0, lt - T_BREAK) * 3.5) * smoothstep(T_BREAK - 0.05, T_BREAK + 0.05, lt) * 0.025;
    if (k > 1e-5) {
      pose.look = pose.look.map((v, i) => v + k * Math.sin(lt * (37 + i * 11) + i));
    }
    // scherpstellen op de voorkant van ster of vuurbal
    pose.focus = Math.max(0.5, Math.hypot(...pose.pos) - 0.75 * shockR(lt - T_BREAK));
    pose.aperture = 0.0006;
    pose.near = 0.01;
    pose.splatNear = 0.01;
    return pose;
  }

  render(ctx) {
    const { renderer, target, lt, shutter } = ctx;
    const U = this.U;
    this.setupCamera(lt, shutter);
    const cam = this.camera;
    const tau = lt - T_BREAK;
    const setCam = (u) => { u.uInvProj.value.copy(cam.projectionMatrixInverse); u.uCamWorld.value.copy(cam.matrixWorld); u.uCamPos.value.copy(cam.position); };

    // ster
    const su = this.star.material.uniforms;
    setCam(su);
    su.uTime.value = lt;
    su.uRot.value = lt * 0.012;
    su.uWedge.value = WEDGE.at(lt);
    su.uCollapse.value = COLLAPSE.at(lt);
    su.uShock.value = lt > T_BOUNCE ? SHOCK.at(lt) : 0;
    su.uBreak.value = smoothstep(T_BREAK - 0.12, T_BREAK, lt);
    su.uFade.value = 1 - smoothstep(T_BREAK + 0.05, T_BREAK + 0.55, lt);
    su.uLum.value = 0.75;
    su.uHalo.value = 1.0;

    // vuurbal / restant
    const R = shockR(tau);
    const vu = this.vol.material.uniforms;
    setCam(vu);
    vu.uTime.value = lt;
    vu.uTau.value = tau;
    vu.uR.value = R;
    const Temp = 3900 + 17000 * Math.exp(-Math.max(tau, 0) / 0.32);
    vu.uTemp.value = Temp;
    // bronfunctie S = uThermal/uKappa: verblindend bij de doorbraak, daarna afkoelend plateau
    const kap = 14 * Math.exp(-Math.max(tau, 0) / 0.9) / R;
    vu.uThermal.value = tau > -0.2 ? kap * (1.7 + 30 * Math.exp(-Math.max(tau, 0) / 0.18)) * smoothstep(-0.15, 0.1, tau) : 0;
    vu.uLine.value = 0.2 * smoothstep(1.8, 5.0, tau) * (0.7 + 0.3 * Math.exp(-Math.max(tau - 5, 0) / 8));
    vu.uKappa.value = kap;
    vu.uFil.value = smoothstep(0.6, 4.0, tau);
    vu.uPWN.value = 0.25 * smoothstep(4.0, 7.0, tau);
    vu.uPulse.value = 0.004 * smoothstep(6.0, 8.0, tau);
    vu.uCSM.value = 0.22 * smoothstep(1.5, 4.0, tau) * Math.exp(-Math.max(tau - 4, 0) / 10);
    const pa = lt * 1.6;
    vu.uPulsarAx.value.set(Math.sin(0.5) * Math.cos(pa), Math.cos(0.5), Math.sin(0.5) * Math.sin(pa));

    // ejectaknopen
    const tau0 = U.uTime0.value - T_BREAK, tau1 = U.uTime1.value - T_BREAK;
    U.uR0.value = shockR(tau0);
    U.uR1.value = shockR(tau1);
    U.uEj.value = 0.16 * smoothstep(2.0, 5.0, tau);
    U.uEjHot.value = 0.0;
    U.uTemp.value = Temp;
    U.uNS.value = 0.02 * smoothstep(5.0, 7.0, tau);
    U.uBG.value = 0.4;

    renderer.setRenderTarget(target);
    renderer.render(this.bgScene, cam);
    if (su.uFade.value > 0.001) this.star.render(renderer, target);
    if (tau > -0.2) {
      this.vol.render(renderer, this.rtVol, true);
      const cu = this.comp.material.uniforms;
      cu.uTex.value = this.rtVol.texture;
      cu.uTexel.value.set(1 / this.vw, 1 / this.vh);
      this.comp.render(renderer, target);
    }
    renderer.setRenderTarget(target);
    renderer.render(this.scene, cam);
  }

  grade(lt) {
    return {
      exposure: EXPO.at(lt),
      bloom: 0.17,
      halation: 0.12,
      streak: 0.0,
      streakThreshold: 60.0,
      streakTint: [0.85, 0.92, 1.0],
      punch: 0.4,
      saturation: 1.1 + 0.22 * smoothstep(9.0, 9.8, lt) * (1 - smoothstep(11.5, 13.5, lt)),
      contrast: 0.15,
      lift: [0.0, 0.0, 0.002],
      shadowTint: [1.0, 0.97, 1.04],
      highTint: [1.03, 1.0, 0.96],
      vignette: 0.42,
      grain: 0.05,
      aberration: 0.0025,
    };
  }

  dispose() {
    super.dispose();
    this.bgScene?.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    this.rtVol?.dispose();
    this.noiseTex?.dispose();
  }
}
