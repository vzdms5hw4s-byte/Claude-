// Scène 4 · De Melkweg ontstaat (1:00–1:25)
// Een klonterige protogalaxie, gevoed door koude gasstromen uit het kosmische web, zakt samen tot een draaiende
// schijf. Dichtheidsgolven (gekantelde elliptische banen, Kalnajs 1973) vormen een balk en spiraalarmen. In de
// armen ontstaan steeds nieuwe sterren: blauwe OB-associaties met roze HII-gebieden, stroomafwaarts van de
// stofbanen aan de binnenkant van de armen. Daarna daalt de camera af naar 26.000 lichtjaar van het centrum,
// in een zijarm, waar later de zon zal ontstaan. Eenheid: 1 = 1 kiloparsec (3260 lichtjaar).
import * as THREE from 'three';
import { SceneBase } from '../core/scene-base.js';
import { COMMON } from '../core/glsl/common.js';
import { SPLAT_VERT, SPLAT_FRAG, pointGeometry, quadSplatGeometry, ADDITIVE } from '../core/glsl/splat.js';
import { FullscreenPass, fsMaterial, makeTarget, UPSAMPLE_FRAG } from '../core/fullscreen.js';
import { CameraPath, Track, smoothstep, clamp } from '../core/math.js';

const N_DISK = 820000;
const N_BAR = 150000;
const N_HALO = 36000;
const N_GC = 110, GC_STARS = 160;
const N_CL = 3600, CL_STARS = 22;
const N_STREAM = 48000;
const N_BG = 900;
const N_CLUMP = 14;
const RING_PTS = 720;

const A_BAR = 4.2; // halve balklengte
const K_ARM = 4.3; // winding van de logaritmische spiraal: spoedhoek atan(1/K) ≈ 13°
const K_SPUR = 2.0; // de Orion-zijarm is opener (≈ 27°)
const OMEGA0 = 0.161; // visuele rotatieschaal (vlakke rotatiecurve: ω = v/r)
const omegaAt = (a) => OMEGA0 / Math.sqrt(a * a + 1);
const OMEGA_P = omegaAt(6.5); // patroonsnelheid: corotatie op 6,5 kpc
const PSI0 = Math.PI / 2 + 0.5 * Math.atan(2 * K_ARM); // fase van de baanophoping t.o.v. de ellipsoriëntatie
const THETA_B0 = 0.4;
const R_SUN = 8.0; // 26.000 lichtjaar
const OMEGA_S = omegaAt(R_SUN);
const barAng = (t) => THETA_B0 - OMEGA_P * t;
const armAng = (r, t) => barAng(t) + K_ARM * Math.log(r / A_BAR);
// de plek van de (latere) zon: tussen een hoofdarm en een kleine arm, aan de binnenrand van een zijarm
const PHI_S0 = armAng(R_SUN, 20) + 0.55 + OMEGA_S * 20;
const SPUR0 = PHI_S0 - 0.04;
const sunAng = (t) => PHI_S0 - OMEGA_S * t;
// de kraamkamer in de zijarm, vlak bij de zon (zie clusterCenter in de shader)
const HERO_CL = { r: 7.6, dOff: -0.05, P: 100, ph: 0.9 };
function heroWorld(t) {
  const { r, dOff, P, ph } = HERO_CL;
  const age = (((t + ph * P) % P) + P) % P, tb = t - age;
  const phi = SPUR0 - OMEGA_S * tb + K_SPUR * Math.log(r / R_SUN) + (dOff * Math.sqrt(1 + K_SPUR * K_SPUR)) / r - omegaAt(r) * age;
  return [r * Math.cos(phi), 0, r * Math.sin(phi)];
}

// vorming
const SETTLE = new Track([[-2, 0], [1, 0.05], [9, 0.85], [14, 1]]);
const ARM = new Track([[2, 0], [5, 0.3], [11, 1]]);
const EPS = new Track([[3, 0], [12, 0.08]]);
const EPSBAR = new Track([[6, 0], [14, 0.36]]);
const BARAMT = new Track([[6, 0], [14, 1]]);
const DUST = new Track([[0, 0.2], [8, 0.65], [13, 1]]);
const STREAM = new Track([[-2, 1], [6, 1], [12, 0]]);
const CLUMPGLOW = new Track([[-2, 1], [3.5, 0.9], [10, 0]]);
const OLDGLOW = new Track([[-2, 0.35], [6, 0.75], [12, 1]]);
const RING = new Track([[18.6, 0], [19.8, 1], [22.6, 1], [23.8, 0]]);

// ---------------------------------------------------------------- gedeeld galaxiemodel (GLSL)
const GAL_GLSL = /* glsl */ `
uniform float uK, uEps, uEpsBar, uABar, uOmega0, uOmegaP, uPsi0, uThetaB0;
uniform float uSettle, uArm, uDust, uBarAmt, uSpur0, uOmegaS;
uniform vec4 uClump[${N_CLUMP}];
#define K_SPUR ${K_SPUR.toFixed(3)}
float omegaAt(float a) { return uOmega0 / sqrt(a * a + 1.0); }
float barAng(float t) { return uThetaB0 - uOmegaP * t; }
float armAng(float r, float t) { return barAng(t) + uK * log(max(r, 0.05) / uABar); }
float spurAng(float r, float t) { return uSpur0 - uOmegaS * t + K_SPUR * log(max(r, 0.05) / ${R_SUN.toFixed(2)}); }
vec2 rotXZ(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
// loodrechte afstand (kpc) tot de dichtstbijzijnde van twee armen (2-voudig symmetrisch)
float armDist(float r, float phi, float pa, float K) {
  float d = phi - pa;
  d -= PI * floor(d / PI + 0.5);
  return d * r / sqrt(1.0 + K * K);
}
float spurDist(float r, float phi, float t) {
  float d = phi - spurAng(r, t);
  d -= TAU * floor(d / TAU + 0.5);
  return d * r / sqrt(1.0 + K_SPUR * K_SPUR);
}
float fMaj(float r) { return smoothstep(0.85 * uABar, 1.3 * uABar, r) * (1.0 - smoothstep(12.5, 16.0, r)); }
float fMin(float r) { return smoothstep(1.3 * uABar, 2.0 * uABar, r) * (1.0 - smoothstep(11.0, 15.0, r)); }
float fSpur(float r) { return smoothstep(6.4, 7.2, r) * (1.0 - smoothstep(9.4, 10.4, r)); }
float hDust() { return 0.09 * mix(3.0, 1.0, uSettle); }
// stofkolomdichtheid in het schijfvlak: stofbanen aan de holle (binnen)kant van de armen, rechte stofbanen
// langs de voorranden van de balk, en vederachtige structuur (meedraaiend met het patroon)
float dustSigma(vec2 xz, float t) {
  float r = length(xz);
  if (r > 16.5 || r < 1e-3) return 0.0;
  float phi = atan(xz.y, xz.x);
  float pa = armAng(r, t);
  float dMa = armDist(r, phi, pa, uK);
  float dMi = armDist(r, phi, pa + 0.5 * PI, uK);
  float dSp = spurDist(r, phi, t);
  vec2 q = rotXZ(xz, -barAng(t));
  float ax = abs(q.x), sx = sign(q.x);
  float lane = exp(-pow((q.y + sx * (0.32 + 0.1 * ax)) / 0.13, 2.0)) * smoothstep(0.35, 0.9, ax) * (1.0 - smoothstep(0.8 * uABar, 1.05 * uABar, ax)) * uBarAmt;
  float s = 0.3 * smoothstep(0.3, 1.5, r)
    + uArm * (1.4 * exp(-pow((dMa - 0.22) / 0.26, 2.0)) * fMaj(r) + 0.65 * exp(-pow((dMi - 0.16) / 0.2, 2.0)) * fMin(r)
              + 0.8 * exp(-pow((dSp - 0.08) / 0.11, 2.0)) * fSpur(r))
    + 1.2 * lane;
  float n = vnoise(vec3(q * 1.9, 0.5)) * 0.6 + vnoise(vec3(q * 4.3, 2.7)) * 0.4;
  s *= clamp(0.72 + 0.85 * n, 0.04, 1.6);
  return uDust * s * exp(-r / 6.0) * (1.0 - smoothstep(13.0, 16.5, r));
}
vec3 clumpPos(int i, float t) {
  vec4 c = uClump[i];
  float rc = c.x * mix(1.0, 0.35, smoothstep(-1.0, 11.0, t));
  float ang = c.y - omegaAt(rc) * t;
  return vec3(rc * cos(ang), c.z * (1.0 - uSettle), rc * sin(ang));
}
`;

// sterren-extinctie (alleen vertex shaders: gebruikt uCamPos uit SPLAT_VERT)
const EXT_GLSL = /* glsl */ `
uniform float uDustK;
float cdfL(float y, float h) { return y < 0.0 ? 0.5 * exp(y / h) : 1.0 - 0.5 * exp(-y / h); }
vec3 extinct(vec3 p, float t) {
  float h = hDust();
  float F = abs(cdfL(uCamPos.y, h) - cdfL(p.y, h));
  if (F < 0.003) return vec3(1.0);
  vec3 d = uCamPos - p;
  float ci = abs(d.y) / max(length(d), 1e-4);
  float tau = uDustK * dustSigma(p.xz, t) * F / max(ci, 0.07);
  return exp(-tau * vec3(0.6, 0.82, 1.12));
}
// middelpunt van een jonge sterrenhoop: geboren in een klont (vroeg) of in een arm (later), daarna meedraaiend
vec3 clusterCenter(vec4 C, vec4 Lc, float t, out float age) {
  float P = Lc.x;
  age = mod(t + Lc.y * P, P);
  float tb = t - age;
  float mode = smoothstep(3.5, 8.5, tb);
  float r = C.x, id = C.z, K = uK, phiB;
  if (id < 1.5) phiB = armAng(r, tb) + id * PI;
  else if (id < 3.5) phiB = armAng(r, tb) + PI * (id - 1.5);
  else if (id < 4.5) { phiB = spurAng(r, tb); K = K_SPUR; }
  else { phiB = fract(Lc.w * 13.7) * TAU - omegaAt(r) * tb; K = 0.0; }
  float phi = phiB + C.y * sqrt(1.0 + K * K) / r - omegaAt(r) * age;
  vec3 pa = vec3(r * cos(phi), 0.0, r * sin(phi));
  if (mode > 0.999) return pa;
  int ci = int(C.w + 0.5);
  vec3 h = hash33(vec3(Lc.w * 91.7, Lc.w * 17.3 + 1.0, 4.2)) - 0.5;
  vec3 pc = clumpPos(ci, t) + h * uClump[ci].w * 2.2 * vec3(1.0, 0.6, 1.0);
  return mix(pc, pa, mode);
}
`;

const PIX_FRAG = /* glsl */ `
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

// ---------------------------------------------------------------- schijfsterren (elliptische banen)
const DISK_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
${GAL_GLSL}
${EXT_GLSL}
in vec4 aOrb;  // a, E0, y0, geboortetijd
in vec4 aStar; // T, L, klont (-1 = geen), oplostijd
in vec3 aCOff; // positie in de klont
uniform float uStarB;
float epsAt(float a) {
  float eb = uEpsBar * (1.0 - smoothstep(0.62 * uABar, uABar, a));
  float ed = uEps * smoothstep(0.95 * uABar, 1.35 * uABar, a) * (1.0 - smoothstep(13.0, 17.0, a));
  return eb + ed;
}
vec3 diskPos(float a, float E0, float y, float t) {
  float tb = barAng(t);
  float th = a < uABar ? tb : tb - uPsi0 + uK * log(a / uABar);
  float E = E0 - (omegaAt(a) - uOmegaP) * t;
  float e = epsAt(a);
  vec2 p = rotXZ(vec2(a * cos(E), a * (1.0 - e) * sin(E)), th);
  return vec3(p.x, y, p.y);
}
vec3 starPos(float t) {
  vec3 p = diskPos(aOrb.x, aOrb.y, aOrb.z * mix(3.0, 1.0, uSettle), t);
  if (aStar.z > -0.5) {
    float k = smoothstep(aStar.w - 2.5, aStar.w, t);
    p = mix(clumpPos(int(aStar.z + 0.5), t) + aCOff, p, k);
  }
  return p;
}
void main() {
  float on = smoothstep(aOrb.w, aOrb.w + 1.2, uTime);
  if (on <= 0.0) { splatCull(); return; }
  vec3 w0 = starPos(uTime0), w1 = starPos(uTime1);
  Splat S = splatProject(w0, w1);
  float E = uStarB * aStar.y * on * fluxScale(S.z) * smoothstep(0.5, 2.5, S.z);
  splatEmit(S, 0.003, blackbody(aStar.x) * extinct(w1, uTime) * E);
}`;

// ---------------------------------------------------------------- balk, bulge, halo, bolhopen
const POP_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
${GAL_GLSL}
${EXT_GLSL}
in vec4 aP;    // positie (balk: eenheidscoördinaten)
in vec4 aStar; // T, L, soort (0 balk, 1 bulge, 2 halo, 3 bolhoop), seed
uniform float uStarB;
vec3 popPos(float t) {
  float kind = aStar.z;
  vec3 p = aP.xyz;
  if (kind < 0.5) {
    vec3 s = vec3(mix(2.1, uABar, uBarAmt), mix(2.2, 1.0, uSettle), mix(2.1, 1.45, uBarAmt));
    vec3 q = p * s;
    vec2 xz = rotXZ(q.xz, barAng(t));
    return vec3(xz.x, q.y, xz.y);
  }
  if (kind < 1.5) {
    float r = length(p.xz);
    vec2 xz = rotXZ(p.xz, -0.6 * omegaAt(max(r, 0.3)) * t);
    return vec3(xz.x, p.y * mix(1.4, 1.0, uSettle), xz.y);
  }
  return p;
}
void main() {
  vec3 w0 = popPos(uTime0), w1 = popPos(uTime1);
  Splat S = splatProject(w0, w1);
  float E = uStarB * aStar.y * fluxScale(S.z);
  splatEmit(S, 0.003, blackbody(aStar.x) * extinct(w1, uTime) * E);
}`;

// ---------------------------------------------------------------- jonge sterren (OB-associaties)
const YOUNG_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
${GAL_GLSL}
${EXT_GLSL}
in vec4 aC; // r, loodrechte offset, arm (0/1 hoofd, 2/3 klein, 4 zijarm, 5 kernring), klont
in vec4 aL; // periode, fase, grootte, seed
in vec4 aO; // offset in de hoop (xyz), T
in float aLum;
uniform float uYoungB;
void main() {
  float age0, age1;
  vec3 c0 = clusterCenter(aC, aL, uTime0, age0) + aO.xyz;
  vec3 c1 = clusterCenter(aC, aL, uTime1, age1) + aO.xyz;
  float P = aL.x;
  float life = P * mix(0.35, 0.95, clamp((32000.0 - aO.w) / 26000.0, 0.0, 1.0));
  float on = smoothstep(0.0, 0.06 * P, age1) * (1.0 - smoothstep(life - 0.12 * P, life, age1));
  if (on <= 0.0) { splatCull(); return; }
  Splat S = splatProject(c0, c1);
  float frag = aL.x > 50.0 ? 1.4 : 0.15 + 1.2 * smoothstep(-0.3, 0.7, vnoise(vec3(aC.x * 0.8, aC.z * 5.3, 1.0)));
  float E = uYoungB * aLum * on * frag * fluxScale(S.z) * smoothstep(0.3, 1.5, S.z);
  splatEmit(S, 0.003, blackbody(aO.w) * extinct(c1, uTime) * E);
}`;

// ---------------------------------------------------------------- HII-gebieden (roze waterstofgloed)
const HII_VERT = /* glsl */ `
#define SPLAT_QUAD
${COMMON}
${SPLAT_VERT}
${GAL_GLSL}
${EXT_GLSL}
in vec4 aC;
in vec4 aL;
in vec4 aOff; // offset (xyz) en groottefactor (< 0: groenblauwe [OIII]-kern)
uniform float uHII;
void main() {
  float age0, age1;
  vec3 c0 = clusterCenter(aC, aL, uTime0, age0) + aOff.xyz;
  vec3 c1 = clusterCenter(aC, aL, uTime1, age1) + aOff.xyz;
  float P = aL.x;
  float hon = smoothstep(0.0, 0.05 * P, age1) * (1.0 - smoothstep(0.22 * P, 0.6 * P, age1));
  if (hon <= 0.0) { splatCull(); return; }
  float R = aL.z * (0.55 + 1.3 * age1 / P) * abs(aOff.w);
  Splat S = splatProject(c0, c1);
  float hl = 0.35 + 1.3 * pow(fract(aL.w * 3.1), 2.0);
  vec3 col = mix(vec3(1.0, 0.3, 0.42), vec3(1.0, 0.46, 0.6), fract(aL.w * 7.3 + aOff.x * 31.0));
  if (aOff.w < 0.0) col = vec3(0.42, 0.85, 0.88);
  float frag = aL.x > 50.0 ? 1.4 : 0.15 + 1.2 * smoothstep(-0.3, 0.7, vnoise(vec3(aC.x * 0.8, aC.z * 5.3, 1.0)));
  float E = uHII * hl * hon * frag * 3.14159 * R * R * fluxScale(S.z);
  splatEmit(S, R, col * extinct(c1, uTime) * E);
}`;
const HII_FRAG = /* glsl */ `
#define SPLAT_QUAD
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

// ---------------------------------------------------------------- koude gasstromen uit het web
const STREAM_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aS; // s0, zijdelings 1, zijdelings 2, stroom
in vec2 aS2; // seed, helderheid
uniform vec4 uStreamD[4]; // eindhoek, beginhoogte, draaiing, breedte
uniform float uStreamB;
vec3 streamPos(float t, out float s) {
  vec4 sd = uStreamD[int(aS.w + 0.5)];
  s = fract(aS.x + t / 9.0);
  float R = mix(46.0, 6.5, pow(s, 0.75));
  float ang = sd.x + sd.z * (1.0 - s);
  float w = sd.w * (0.35 + 1.6 * (1.0 - s));
  vec3 rad = vec3(cos(ang), 0.0, sin(ang));
  return rad * R + vec3(0.0, sd.y * pow(1.0 - s, 1.6), 0.0) + rad * aS.y * w + vec3(0.0, aS.z * w * 0.6, 0.0);
}
void main() {
  float s0, s1;
  vec3 w0 = streamPos(uTime0, s0), w1 = streamPos(uTime1, s1);
  float f = smoothstep(0.0, 0.15, s1) * (1.0 - smoothstep(0.82, 1.0, s1));
  if (f * uStreamB <= 0.0 || abs(s1 - s0) > 0.5) { splatCull(); return; }
  Splat S = splatProject(w0, w1);
  vec3 col = mix(vec3(0.55, 0.68, 1.0), vec3(1.0, 0.5, 0.62), step(0.8, aS2.x));
  float E = uStreamB * aS2.y * f * fluxScale(S.z);
  splatEmit(S, 0.08, col * E);
}`;

// ---------------------------------------------------------------- verre achtergrondstelsels
const BG_VERT = /* glsl */ `
#define SPLAT_STREAK
${COMMON}
${SPLAT_VERT}
in vec3 aA;
in vec3 aB;
in vec4 aG; // helderheid, kleur, straal
uniform float uBG;
void main() {
  Splat S = splatProject(aA, aB);
  vec3 col = mix(vec3(0.7, 0.78, 1.0), vec3(1.0, 0.86, 0.68), aG.y);
  splatEmit(S, aG.z, col * uBG * aG.x * fluxScale(S.z));
}`;
const BG_FRAG = /* glsl */ `
#define SPLAT_STREAK
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

// ---------------------------------------------------------------- 'hier ontstaat de zon'-markering
const RING_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aR; // hoek, soort (0 ring, 1 stip)
uniform float uRing, uSunAng;
void main() {
  vec3 c = vec3(${R_SUN.toFixed(2)} * cos(uSunAng), 0.05, ${R_SUN.toFixed(2)} * sin(uSunAng));
  vec3 p = aR.y < 0.5 ? c + vec3(cos(aR.x), 0.0, sin(aR.x)) * 0.9 : c;
  Splat S = splatProject(p, p);
  float r = aR.y < 0.5 ? 0.012 : 0.03;
  float E = uRing * fluxScale(S.z) * (aR.y < 0.5 ? (6.2832 * 0.9 / ${RING_PTS}.0) * 2.0 * r : 3.0 * 3.14159 * r * r);
  splatEmit(S, r, vec3(1.0, 0.9, 0.76) * E);
}`;

// ---------------------------------------------------------------- diffuse sterrengloed + stof (raymarch)
const GLOW_FRAG = /* glsl */ `
precision highp float;
${COMMON}
${GAL_GLSL}
in vec2 vUv;
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uCamPos;
uniform float uTime, uDustK, uOld, uYoung, uBar, uBulge, uClumpGlow, uFormR;
uniform float uClumpB[${N_CLUMP}];
float erfG(float x) { x = clamp(x, -4.0, 4.0); return tanh(1.1283792 * x * (1.0 + 0.0894 * x * x)); }
float sech2(float x) { float c = cosh(clamp(x, -12.0, 12.0)); return 1.0 / (c * c); }
// ∫ exp(-|o + t d - c|^2 / 2s^2) dt over [t0, t1] (d genormaliseerd)
float gaussLine(vec3 o, vec3 d, vec3 c, float s, float t0, float t1) {
  vec3 oc = c - o;
  float tc = dot(oc, d);
  float b2 = max(dot(oc, oc) - tc * tc, 0.0);
  float k = 0.70710678 / s;
  return exp(-b2 / (2.0 * s * s)) * s * 1.2533141 * (erfG((t1 - tc) * k) - erfG((t0 - tc) * k));
}
float gaussLineFlat(vec3 o, vec3 d, float s, float q) {
  vec3 o2 = vec3(o.x, o.y / q, o.z), d2 = vec3(d.x, d.y / q, d.z);
  float l = length(d2);
  return gaussLine(o2, d2 / l, vec3(0.0), s, 0.0, 1e4) / l;
}
void main() {
  vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
  vec3 ro = uCamPos;
  vec3 L = vec3(0.0), T = vec3(1.0);
  // schijf: plaat |y| < Y en cilinder r < 17
  float Y = mix(5.5, 2.4, uSettle);
  float ta, tb;
  if (abs(rd.y) < 1e-5) { ta = abs(ro.y) < Y ? 0.0 : 1.0; tb = abs(ro.y) < Y ? 1e4 : 0.0; }
  else { float a1 = (-Y - ro.y) / rd.y, a2 = (Y - ro.y) / rd.y; ta = min(a1, a2); tb = max(a1, a2); }
  float A = dot(rd.xz, rd.xz), B = dot(ro.xz, rd.xz), Cc = dot(ro.xz, ro.xz) - 17.0 * 17.0;
  float disc = B * B - A * Cc;
  if (disc > 0.0 && A > 1e-8) {
    float sq = sqrt(disc);
    ta = max(ta, (-B - sq) / A); tb = min(tb, (-B + sq) / A);
  } else if (Cc > 0.0) { tb = ta - 1.0; }
  ta = max(ta, 0.0);
  if (tb > ta) {
    const int N = 56;
    float dt = (tb - ta) / float(N);
    float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float hO = 0.32 * mix(3.2, 1.0, uSettle), hY = 0.12 * mix(4.0, 1.0, uSettle), hD = hDust();
    float hB = 0.5 * mix(2.0, 1.0, uSettle);
    vec3 cOld = vec3(1.0, 0.86, 0.7), cYoung = vec3(0.46, 0.62, 1.0), cBar = vec3(1.0, 0.74, 0.48);
    float ba = mix(2.1, uABar, uBarAmt), bb = mix(2.1, 1.45, uBarAmt);
    for (int i = 0; i < N; i++) {
      vec3 x = ro + rd * (ta + (float(i) + jit) * dt);
      float r = length(x.xz);
      if (r < 1e-3) continue;
      float phi = atan(x.z, x.x);
      float pa = armAng(r, uTime);
      float dMa = armDist(r, phi, pa, uK), dMi = armDist(r, phi, pa + 0.5 * PI, uK);
      float dSp = spurDist(r, phi, uTime);
      float grow = 1.0 - smoothstep(uFormR - 3.0, uFormR + 4.0, r);
      float sOld = exp(-r / 2.8) * (0.35 + 0.65 * smoothstep(0.45 * uABar, 1.1 * uABar, r)) * (1.0 - smoothstep(10.0, 17.0, r))
        * (1.0 + uArm * (0.75 * exp(-dMa * dMa / 0.36) * fMaj(r) + 0.3 * exp(-dMi * dMi / 0.25) * fMin(r))) * grow;
      vec2 q = rotXZ(x.xz, -barAng(uTime));
      float ptch = clamp(0.55 + 0.9 * vnoise(vec3(q * 0.9, 7.7)), 0.1, 1.5);
      float sY = uArm * exp(-r / 5.0) * ptch * (exp(-pow((dMa + 0.12) / 0.32, 2.0)) * fMaj(r)
        + 0.55 * exp(-pow((dMi + 0.1) / 0.27, 2.0)) * fMin(r) + 0.6 * exp(-pow((dSp + 0.05) / 0.22, 2.0)) * fSpur(r));
      float m2 = q.x * q.x / (ba * ba) + q.y * q.y / (bb * bb);
      float rhoBar = exp(-2.4 * pow(m2, 0.6)) * exp(-abs(x.y) / hB);
      vec3 j = cOld * (sOld * sech2(x.y / hO) / (2.0 * hO) * uOld) + cYoung * (sY * sech2(x.y / hY) / (2.0 * hY) * uYoung) + cBar * (rhoBar * uBar);
      float dd = dustSigma(x.xz, uTime) * exp(-abs(x.y) / hD) / (2.0 * hD);
      L += T * j * dt;
      T *= exp(-uDustK * dd * dt * vec3(0.6, 0.82, 1.12));
    }
  }
  // bulge: twee afgeplatte gaussen, analytisch langs de straal; half achter het stof
  float bl = 1.0 * gaussLineFlat(ro, rd, 0.34, 0.8) + 0.3 * gaussLineFlat(ro, rd, 1.1, 0.7);
  L += vec3(1.0, 0.78, 0.55) * bl * uBulge * (0.5 + 0.5 * T);
  // klonten in de protogalaxie (blauwwit met roze waas)
  if (uClumpGlow > 0.0) {
    for (int i = 0; i < ${N_CLUMP}; i++) {
      float b = uClumpB[i];
      if (b <= 0.0) continue;
      vec3 c = clumpPos(i, uTime);
      float s = uClump[i].w;
      L += uClumpGlow * b * (vec3(0.72, 0.8, 1.0) * gaussLine(ro, rd, c, s, 0.0, 1e4) / (s * s)
                           + vec3(1.0, 0.35, 0.5) * 0.25 * gaussLine(ro, rd, c, 2.2 * s, 0.0, 1e4) / (s * s));
    }
  }
  gl_FragColor = vec4(L, 1.0);
}`;

export default class MilkyWay extends SceneBase {
  async init() {
    const rng = this.rng;
    const U = this.U;
    const gauss = () => rng.normal();
    const atanh = (x) => 0.5 * Math.log((1 + x) / (1 - x));

    // ---------------- klonten van de protogalaxie
    this.clumps = [];
    const clumpU = [];
    for (let i = 0; i < N_CLUMP; i++) {
      const c = { r0: rng.range(1.5, 9.5), ph: rng.range(0, Math.PI * 2), y0: rng.normal() * 1.4, size: rng.range(0.35, 0.8), fade: rng.range(4.0, 10.0), b: rng.range(0.5, 1.2) };
      this.clumps.push(c);
      clumpU.push(new THREE.Vector4(c.r0, c.ph, c.y0, c.size));
    }

    Object.assign(U, {
      uK: { value: K_ARM }, uEps: { value: 0 }, uEpsBar: { value: 0 }, uABar: { value: A_BAR }, uOmega0: { value: OMEGA0 },
      uOmegaP: { value: OMEGA_P }, uPsi0: { value: PSI0 }, uThetaB0: { value: THETA_B0 }, uSettle: { value: 0 }, uArm: { value: 0 },
      uDust: { value: 0 }, uBarAmt: { value: 0 }, uSpur0: { value: SPUR0 }, uOmegaS: { value: OMEGA_S },
      uClump: { value: clumpU }, uDustK: { value: 22.0 },
      uStarB: { value: 0.6e-4 }, uYoungB: { value: 1.0e-4 }, uHII: { value: 1.0 }, uStreamB: { value: 0 }, uBG: { value: 1 },
      uStreamD: { value: [] }, uRing: { value: 0 }, uSunAng: { value: 0 },
    });

    // ---------------- sterpopulaties: temperatuur en lichtkracht
    const lum = (T, s = 0.45) => Math.pow(T / 5800, 2.5) * Math.exp(gauss() * s);
    const oldStar = () => {
      const u = rng.next();
      if (u < 0.06) { const T = rng.range(3900, 4800); return [T, lum(T) * rng.range(4, 14)]; } // reuzen
      const T = u < 0.45 ? rng.range(3200, 4000) : u < 0.8 ? rng.range(4000, 5200) : rng.range(5200, 6000);
      return [T, lum(T)];
    };
    const diskStar = () => {
      const u = rng.next();
      if (u < 0.04) { const T = rng.range(3900, 4800); return [T, lum(T) * rng.range(3, 10)]; }
      const T = u < 0.32 ? rng.range(3200, 4000) : u < 0.62 ? rng.range(4000, 5300) : u < 0.82 ? rng.range(5300, 6300)
        : u < 0.93 ? rng.range(6300, 7500) : u < 0.985 ? rng.range(7500, 10000) : rng.range(10000, 18000);
      return [T, lum(T)];
    };
    const youngStar = () => {
      const u = rng.next();
      const T = u < 0.12 ? rng.range(30000, 42000) : u < 0.5 ? rng.range(12000, 28000) : u < 0.8 ? rng.range(7800, 11000) : rng.range(6000, 7800);
      return [T, lum(T, 0.6)];
    };

    // ---------------- schijf
    {
      const g = pointGeometry(N_DISK);
      const orb = new Float32Array(N_DISK * 4), st = new Float32Array(N_DISK * 4), co = new Float32Array(N_DISK * 3);
      for (let i = 0; i < N_DISK; i++) {
        let a;
        do { a = 2.8 * -Math.log(rng.next() * rng.next() + 1e-12); } while (a < 0.35 || a > 16.5);
        const thick = rng.chance(0.12);
        const tb = thick ? rng.range(-3, 1.5) : Math.min(13, -2 + 11 * Math.pow(a / 16, 1.1) + gauss() * 1.6);
        const hz = thick ? 0.85 : tb > 6 ? 0.16 : tb > 2 ? 0.28 : 0.4;
        const y = hz * atanh(clamp(rng.range(-1, 1), -0.995, 0.995));
        orb.set([a, rng.range(0, Math.PI * 2), y, tb], i * 4);
        let [T, L] = tb < 2 ? oldStar() : diskStar();
        let cl = -1, td = 0;
        if (tb < 3.5 && rng.chance(0.42)) {
          cl = rng.int(N_CLUMP);
          const c = this.clumps[cl];
          td = c.fade + gauss() * 0.8;
          co.set([gauss() * c.size, gauss() * c.size * 0.6, gauss() * c.size], i * 3);
          L *= 0.5;
          if (rng.chance(0.35)) { T = rng.range(9000, 26000); L = lum(T, 0.5) * 0.3; } // jonge, blauwe klontsterren
        }
        st.set([T, L, cl, td], i * 4);
      }
      g.setAttribute('aOrb', new THREE.BufferAttribute(orb, 4));
      g.setAttribute('aStar', new THREE.BufferAttribute(st, 4));
      g.setAttribute('aCOff', new THREE.BufferAttribute(co, 3));
      this.disk = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: DISK_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      this.disk.frustumCulled = false;
    }

    // ---------------- balk, bulge, halo en bolhopen
    {
      const NP = N_BAR + N_HALO + N_GC * GC_STARS;
      const g = pointGeometry(NP);
      const P = new Float32Array(NP * 4), st = new Float32Array(NP * 4);
      let n = 0;
      for (let i = 0; i < N_BAR; i++) {
        let p;
        if (i < N_BAR * 0.7) {
          // balk: boxy/pinda-vorm in eenheidscoördinaten
          for (;;) {
            const u = rng.range(-1.6, 1.6), w = rng.range(-1.6, 1.6), vv = rng.range(-1, 1);
            const h = 0.35 + 0.25 * Math.min(Math.abs(u), 1.2);
            const dens = Math.exp(-2.4 * Math.pow(u * u + w * w, 0.6)) * Math.exp(-Math.abs(vv) / h);
            if (rng.next() < dens) { p = [u, vv, w, 0]; break; }
          }
        } else {
          const s = rng.chance(0.5) ? 0.6 : 1.2;
          p = [gauss() * s, gauss() * s * 0.8, gauss() * s, 1];
        }
        const [T, L] = oldStar();
        P.set(p, n * 4); st.set([T, L * (p[3] > 0.5 ? 0.35 : 0.6), p[3], rng.next()], n * 4); n++;
      }
      for (let i = 0; i < N_HALO; i++) {
        const r = rng.powerLaw(1.5, 45, -1.2);
        const d = rng.onSphere();
        const u = rng.next();
        const T = u < 0.1 ? rng.range(4000, 4700) : rng.range(4600, 6000);
        P.set([d[0] * r, d[1] * r * 0.75, d[2] * r, 2], n * 4);
        st.set([T, (u < 0.1 ? rng.range(5, 20) : 0.5) * Math.exp(gauss() * 0.4), 2, rng.next()], n * 4); n++;
      }
      for (let c = 0; c < N_GC; c++) {
        const r = rng.powerLaw(2, 35, -0.6), d = rng.onSphere();
        const cx = d[0] * r, cy = d[1] * r * 0.8, cz = d[2] * r;
        const ap = rng.range(0.004, 0.012), gl = rng.range(0.6, 2.2);
        for (let k = 0; k < GC_STARS; k++) {
          const rp = Math.min(10 * ap, ap / Math.sqrt(Math.pow(rng.range(0.02, 1), -2 / 3) - 1));
          const dd = rng.onSphere();
          const T = rng.chance(0.15) ? rng.range(4000, 4800) : rng.range(5200, 6600);
          P.set([cx + dd[0] * rp, cy + dd[1] * rp, cz + dd[2] * rp, 3], n * 4);
          st.set([T, gl * Math.exp(gauss() * 0.5), 3, rng.next()], n * 4); n++;
        }
      }
      g.setAttribute('aP', new THREE.BufferAttribute(P, 4));
      g.setAttribute('aStar', new THREE.BufferAttribute(st, 4));
      this.pops = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: POP_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      this.pops.frustumCulled = false;
    }

    // ---------------- jonge sterrenhopen en HII-gebieden
    {
      const cls = [];
      for (let i = 0; i < N_CL; i++) {
        const u = rng.next();
        let id, r, dOff;
        if (u < 0.55 || u >= 0.94) {
          id = rng.int(2);
          do { r = A_BAR * 0.95 + rng.exp(3.5); } while (r > 15.5);
          dOff = -0.1 + gauss() * 0.16;
        } else if (u < 0.8) {
          id = 2 + rng.int(2);
          do { r = A_BAR * 1.4 + rng.exp(3.2); } while (r > 14);
          dOff = -0.1 + gauss() * 0.16;
        } else if (u < 0.89) {
          id = 4; r = rng.range(6.7, 10.0); dOff = -0.03 + gauss() * 0.08;
        } else {
          id = 5; r = clamp(0.78 + gauss() * 0.12, 0.5, 1.1); dOff = gauss() * 0.05;
        }
        const size = clamp(0.07 * Math.exp(gauss() * 0.45), 0.03, 0.22) * (id === 5 ? 0.6 : 1);
        cls.push([r, dOff, id, rng.int(N_CLUMP), rng.range(5, 9.5), rng.next(), size, rng.next()]);
      }
      // de sterrenkraamkamer waar de camera naartoe vliegt (geen cyclus: blijft aan tijdens de nadering)
      cls.push([HERO_CL.r, HERO_CL.dOff, 4, 0, HERO_CL.P, HERO_CL.ph, 0.3, 0.3]);
      const NC = cls.length;
      // deelwolken van de kraamkamer: roze waterstofknopen en een groenblauwe zuurstofkern
      const subs = [];
      for (let k = 0; k < 48; k++) {
        const rr = 0.32 * Math.pow(rng.next(), 0.7), d = rng.onSphere();
        const teal = k < 6;
        subs.push([d[0] * rr * (teal ? 0.3 : 1), d[1] * rr * 0.45, d[2] * rr * (teal ? 0.3 : 1), (teal ? -1 : 1) * rng.range(0.18, 0.5)]);
      }
      const NH = NC + subs.length;
      // HII
      const hg = quadSplatGeometry(NH);
      const hC = new Float32Array(NH * 4), hL = new Float32Array(NH * 4), hO = new Float32Array(NH * 4);
      cls.forEach((c, i) => { hC.set(c.slice(0, 4), i * 4); hL.set(c.slice(4, 8), i * 4); hO.set([0, 0, 0, 1], i * 4); });
      subs.forEach((o, k) => { const i = NC + k, c = cls[NC - 1]; hC.set(c.slice(0, 4), i * 4); hL.set(c.slice(4, 8), i * 4); hO.set(o, i * 4); });
      hg.setAttribute('aOff', new THREE.InstancedBufferAttribute(hO, 4));
      hg.setAttribute('aC', new THREE.InstancedBufferAttribute(hC, 4));
      hg.setAttribute('aL', new THREE.InstancedBufferAttribute(hL, 4));
      this.hii = new THREE.Mesh(hg, new THREE.ShaderMaterial({ vertexShader: HII_VERT, fragmentShader: HII_FRAG, uniforms: U, ...ADDITIVE }));
      this.hii.frustumCulled = false;
      // sterren
      const NY = NC * CL_STARS;
      const yg = pointGeometry(NY);
      const yC = new Float32Array(NY * 4), yL = new Float32Array(NY * 4), yO = new Float32Array(NY * 4), yB = new Float32Array(NY);
      let n = 0;
      for (const c of cls) {
        const sc = 0.03 + 0.8 * c[6];
        for (let k = 0; k < CL_STARS; k++) {
          const [T, L] = youngStar();
          yC.set(c.slice(0, 4), n * 4); yL.set(c.slice(4, 8), n * 4);
          yO.set([gauss() * sc, gauss() * sc * 0.45, gauss() * sc, T], n * 4);
          yB[n] = L; n++;
        }
      }
      yg.setAttribute('aC', new THREE.BufferAttribute(yC, 4));
      yg.setAttribute('aL', new THREE.BufferAttribute(yL, 4));
      yg.setAttribute('aO', new THREE.BufferAttribute(yO, 4));
      yg.setAttribute('aLum', new THREE.BufferAttribute(yB, 1));
      this.young = new THREE.Points(yg, new THREE.ShaderMaterial({ vertexShader: YOUNG_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      this.young.frustumCulled = false;
    }

    // ---------------- koude gasstromen
    {
      const g = pointGeometry(N_STREAM);
      const a = new Float32Array(N_STREAM * 4), b = new Float32Array(N_STREAM * 2);
      const sd = [];
      for (let k = 0; k < 4; k++) sd.push(new THREE.Vector4(k * Math.PI / 2 + rng.range(-0.4, 0.4), rng.sign() * rng.range(8, 20), rng.range(1.0, 1.8), rng.range(1.3, 2.2)));
      U.uStreamD.value = sd;
      for (let i = 0; i < N_STREAM; i++) {
        a.set([rng.next(), gauss(), gauss(), i % 4], i * 4);
        b.set([rng.next(), Math.exp(gauss() * 0.6)], i * 2);
      }
      g.setAttribute('aS', new THREE.BufferAttribute(a, 4));
      g.setAttribute('aS2', new THREE.BufferAttribute(b, 2));
      this.streams = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: STREAM_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      this.streams.frustumCulled = false;
    }

    // ---------------- achtergrondstelsels
    {
      const g = quadSplatGeometry(N_BG);
      const A = new Float32Array(N_BG * 3), B = new Float32Array(N_BG * 3), G = new Float32Array(N_BG * 4);
      const Rb = 2500;
      for (let i = 0; i < N_BG; i++) {
        const d = new THREE.Vector3(...rng.onSphere());
        const t1 = new THREE.Vector3(...rng.onSphere()).cross(d).normalize();
        const size = Rb * 0.0016 * Math.exp(gauss() * 0.5);
        const el = rng.range(0, 0.8) * size;
        const c = d.clone().multiplyScalar(Rb);
        A.set(c.clone().addScaledVector(t1, -el).toArray(), i * 3);
        B.set(c.clone().addScaledVector(t1, el).toArray(), i * 3);
        G.set([Math.exp(gauss() * 0.8), rng.next(), size * 0.5, 0], i * 4);
      }
      g.setAttribute('aA', new THREE.InstancedBufferAttribute(A, 3));
      g.setAttribute('aB', new THREE.InstancedBufferAttribute(B, 3));
      g.setAttribute('aG', new THREE.InstancedBufferAttribute(G, 4));
      this.bg = new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: BG_VERT, fragmentShader: BG_FRAG, uniforms: U, ...ADDITIVE }));
      this.bg.frustumCulled = false;
    }

    // ---------------- markering
    {
      const g = pointGeometry(RING_PTS + 1);
      const a = new Float32Array((RING_PTS + 1) * 4);
      for (let i = 0; i < RING_PTS; i++) a.set([(i / RING_PTS) * Math.PI * 2, 0, 0, 0], i * 4);
      a.set([0, 1, 0, 0], RING_PTS * 4);
      g.setAttribute('aR', new THREE.BufferAttribute(a, 4));
      this.ring = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: RING_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      this.ring.frustumCulled = false;
    }

    this.scene.add(this.bg, this.streams, this.pops, this.disk, this.young, this.hii, this.ring);

    // ---------------- diffuse gloed
    this.glow = new FullscreenPass(fsMaterial(GLOW_FRAG, {
      uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
      uTime: { value: 0 }, uOld: { value: 1 }, uYoung: { value: 1 }, uBar: { value: 1 }, uBulge: { value: 1 }, uClumpGlow: { value: 0 },
      uFormR: { value: 16 }, uClumpB: { value: new Array(N_CLUMP).fill(0) },
      uK: U.uK, uEps: U.uEps, uEpsBar: U.uEpsBar, uABar: U.uABar, uOmega0: U.uOmega0, uOmegaP: U.uOmegaP, uPsi0: U.uPsi0,
      uThetaB0: U.uThetaB0, uSettle: U.uSettle, uArm: U.uArm, uDust: U.uDust, uBarAmt: U.uBarAmt, uSpur0: U.uSpur0,
      uOmegaS: U.uOmegaS, uClump: U.uClump, uDustK: U.uDustK,
    }));
    this.ups = new FullscreenPass(fsMaterial(UPSAMPLE_FRAG, { uTex: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } }, { ...ADDITIVE }));

    // ---------------- camera: eerst rond de vormende schijf, daarna (meedraaiend met de zon) naar 8 kpc
    const sph = (d, az, el) => [d * Math.cos(el) * Math.cos(az), d * Math.sin(el), d * Math.cos(el) * Math.sin(az)];
    const phiSc = PHI_S0 - OMEGA_S * 16.5; // zonshoek in het meedraaiende cameraframe (t ≥ 19)
    const Sc = [R_SUN * Math.cos(phiSc), 0, R_SUN * Math.sin(phiSc)];
    const rh = [Math.cos(phiSc), 0, Math.sin(phiSc)], th = [-Math.sin(phiSc), 0, Math.cos(phiSc)];
    const at = (r, t, u) => [Sc[0] + rh[0] * r + th[0] * t, u, Sc[2] + rh[2] * r + th[2] * t];
    this.sunCam = Sc;
    // kraamkamer in het cameraframe
    const fa = this.frameAngle(25.4), hw = heroWorld(25.4);
    const H = [Math.cos(-fa) * hw[0] - Math.sin(-fa) * hw[2], 0, Math.sin(-fa) * hw[0] + Math.cos(-fa) * hw[2]];
    const hr = Math.hypot(H[0], H[2]);
    const hAt = (r, u) => [H[0] * (1 + r / hr), u, H[2] * (1 + r / hr)];
    this.path = new CameraPath({
      pos: [[-1.2, sph(15, 2.0, 0.42)], [2.5, sph(19.5, 2.25, 0.52)], [7, sph(30, 2.6, 0.74)], [11.5, sph(33.5, 3.0, 0.98)], [15.5, sph(31, 3.35, 1.0)],
        [19, at(9.5, 1.5, 9.0)], [22, at(4.4, 0.6, 2.6)], [24.5, hAt(1.0, 0.5)], [26.4, hAt(0.08, 0.1)]],
      look: [[-1.2, [0, 0, 0]], [11.5, [0, 0, 0]], [15.5, Sc.map((v) => v * 0.2)], [19, Sc.map((v) => v * 0.75)], [22, Sc], [24.5, H], [26.4, hAt(-0.3, 0.0)]],
      fov: [[-1.2, 46], [5, 44], [12, 40], [17, 42], [22, 46], [26.4, 54]],
      roll: [[-1.2, 0.06], [8, -0.03], [16, 0.02], [26.4, -0.05]],
      drift: 0.006, driftSpeed: 0.1, seed: 44, startVel: 'linear', endVel: 'linear',
    });
  }

  resize(w, h) {
    super.resize(w, h);
    this.rtGlow?.dispose();
    this.gw = Math.max(2, Math.round(w / 2));
    this.gh = Math.max(2, Math.round(h / 2));
    this.rtGlow = makeTarget(this.gw, this.gh, { float: this.engine.floatBlend });
  }

  // draaihoek van het cameraframe: vanaf t = 14 draait de camera geleidelijk mee met de schijf op 8 kpc
  frameAngle(lt) {
    if (lt <= 14) return 0;
    const n = 48, t1 = Math.min(lt, 19);
    let s = 0;
    for (let i = 0; i < n; i++) s += smoothstep(14, 19, 14 + ((i + 0.5) / n) * (t1 - 14));
    s *= (t1 - 14) / n;
    if (lt > 19) s += lt - 19;
    return -OMEGA_S * s;
  }

  cameraAt(lt) {
    const pose = this.path.sample(lt);
    const a = this.frameAngle(lt), c = Math.cos(a), s = Math.sin(a);
    const rot = (p) => [c * p[0] - s * p[2], p[1], s * p[0] + c * p[2]];
    pose.pos = rot(pose.pos);
    pose.look = rot(pose.look);
    const d = Math.hypot(pose.pos[0] - pose.look[0], pose.pos[1] - pose.look[1], pose.pos[2] - pose.look[2]);
    pose.focus = d;
    pose.aperture = 0.0008 + 0.0022 * smoothstep(21, 25, lt);
    pose.near = 0.002;
    pose.splatNear = 0.002;
    return pose;
  }

  render(ctx) {
    const { renderer, target, lt, shutter } = ctx;
    const U = this.U;
    this.setupCamera(lt, shutter);
    const cam = this.camera;
    U.uSettle.value = SETTLE.at(lt);
    U.uArm.value = ARM.at(lt);
    U.uEps.value = EPS.at(lt);
    U.uEpsBar.value = EPSBAR.at(lt);
    U.uBarAmt.value = BARAMT.at(lt);
    U.uDust.value = DUST.at(lt);
    U.uStreamB.value = STREAM.at(lt) * 0.00025;
    U.uRing.value = RING.at(lt) * 0.3;
    U.uSunAng.value = sunAng(lt);
    U.uBG.value = 0.4;

    const gu = this.glow.material.uniforms;
    gu.uInvProj.value.copy(cam.projectionMatrixInverse);
    gu.uCamWorld.value.copy(cam.matrixWorld);
    gu.uCamPos.value.copy(cam.position);
    gu.uTime.value = lt;
    gu.uOld.value = OLDGLOW.at(lt) * 2.2;
    gu.uYoung.value = 0.9;
    gu.uBar.value = 1.5 * (0.4 + 0.6 * BARAMT.at(lt));
    gu.uBulge.value = 0.5;
    const cg = CLUMPGLOW.at(lt);
    gu.uClumpGlow.value = cg * 0.012;
    for (let i = 0; i < N_CLUMP; i++) gu.uClumpB.value[i] = this.clumps[i].b * (1 - smoothstep(this.clumps[i].fade - 2, this.clumps[i].fade, lt));
    gu.uFormR.value = 16 * Math.pow(clamp((lt + 2) / 11, 0.02, 1.5), 1 / 1.1);
    this.glow.render(renderer, this.rtGlow, true);

    renderer.setRenderTarget(target);
    const uu = this.ups.material.uniforms;
    uu.uTex.value = this.rtGlow.texture;
    uu.uTexel.value.set(1 / this.gw, 1 / this.gh);
    this.ups.render(renderer, target);
    renderer.setRenderTarget(target);
    renderer.render(this.scene, cam);
  }

  grade(lt) {
    return {
      exposure: 1.0,
      bloom: 0.14,
      halation: 0.1,
      streak: 0.03,
      streakThreshold: 30.0,
      streakTint: [1.0, 0.9, 0.8],
      punch: 0.42,
      saturation: 1.12,
      contrast: 0.15,
      lift: [0.0, 0.0, 0.002],
      shadowTint: [0.96, 0.97, 1.06],
      highTint: [1.04, 1.0, 0.94],
      vignette: 0.42,
      grain: 0.05,
      aberration: 0.002,
    };
  }
}
