// Scène 8 · Zonnestelsel (2:30–2:55) en scène 9 · uitzoomen en eindtitel (2:55–3:00)
// Eenheid: 1 = straal van de zon (696.000 km). Afmetingen en afstanden van zon, planeten en manen zijn op ware
// schaal (aarde op 215, Jupiter op 1118, Saturnus op 2050 zonsstralen); de camera springt tussen de 'shots'.
//  A. 4,6 miljard jaar geleden: een stofschijf rond de jonge zon met ringen en lege banen waar planeten
//     ontstaan; de schijf verdwijnt en de camera duikt naar de zon (granulatie, zonnevlekken, randverduistering,
//     chromosfeer, protuberansen, corona).
//  B. Jupiter: zonale banden met turbulentie, de Grote Rode Vlek, witte ovalen; Io werpt haar schaduw.
//  C. Saturnus: afgeplatte bol, ringen D/C/B/A/F met Cassinischeiding en Enckespleet, schaduw van de planeet op
//     de ringen en van de ringen op de planeet.
//  D. De aarde (NASA Blue Marble + Black Marble, publiek domein): wolken met schaduw, oceaanglans, stadslichten,
//     atmosfeer met Rayleigh- en Mie-verstrooiing; daarna trekt de camera terug tot een bleke blauwe stip.
import * as THREE from 'three';
import { SceneBase } from '../core/scene-base.js';
import { COMMON } from '../core/glsl/common.js';
import { SPLAT_VERT, SPLAT_FRAG, pointGeometry, ADDITIVE } from '../core/glsl/splat.js';
import { FullscreenPass, fsMaterial, makeTarget } from '../core/fullscreen.js';
import { smoothstep, smootherstep, clamp, lerp } from '../core/math.js';
import { RNG } from '../core/rng.js';
import { makeNoiseTexture } from '../core/noise3d.js';

const NOISE_N = 128;
const N_BG = 80000;
const N_DISK = 420000;

const KM = 1 / 696000;
const R_J = 69911 * KM, R_S = 60268 * KM, R_E = 6371 * KM, R_MOON = 1737 * KM, R_IO = 1822 * KM, R_EU = 1561 * KM;
const D_J = 1118, D_S = 2050, D_E = 215;
const P_J = [D_J * Math.cos(2.2), 0, D_J * Math.sin(2.2)];
const P_S = [D_S * Math.cos(-0.6), 0, D_S * Math.sin(-0.6)];
const P_E = [D_E * Math.cos(0.9), 0, D_E * Math.sin(0.9)];

// shots: [begin, eind] in lokale tijd, met overvloeiing van 0,6 s
const SHOTS = [[-1.0, 7.9], [7.3, 13.4], [12.8, 19.0], [18.4, 31.5]];
const XF = 0.6;

const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nrm = (a) => scl(a, 1 / len(a));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// draai v om as k (eenheid) over hoek a
const rot = (v, k, a) => {
  const c = Math.cos(a), s = Math.sin(a), kv = cross(k, v), kd = dot(k, v);
  return [v[0] * c + kv[0] * s + k[0] * kd * (1 - c), v[1] * c + kv[1] * s + k[1] * kd * (1 - c), v[2] * c + kv[2] * s + k[2] * kd * (1 - c)];
};
const UP = [0, 1, 0];
// eenheidsvector vanaf een planeet: fase = hoek tussen zon en camera gezien vanaf de planeet, el = hoogte
function viewDir(planet, phase, el) {
  const L = nrm(scl(planet, -1));
  const d = rot(L, UP, phase);
  return nrm(add(scl(d, Math.cos(el)), scl(UP, Math.sin(el))));
}
// as met helling 'tilt' t.o.v. UP, gedraaid zodat de zon 'bsun' rad boven het evenaarsvlak staat
// zoals viewDir, maar fase en hoogte gemeten t.o.v. het evenaarsvlak van een planeet met as 'ax'
function viewDirAxis(planet, ax, phase, el) {
  const L = nrm(scl(planet, -1));
  const Lp = nrm(sub(L, scl(ax, dot(L, ax))));
  const d = rot(Lp, ax, phase);
  return nrm(add(scl(d, Math.cos(el)), scl(ax, Math.sin(el))));
}
function tiltedAxis(planet, tilt, bsun) {
  const L = nrm(scl(planet, -1));
  const perp = nrm(cross(UP, L));
  const c = clamp(Math.sin(bsun) / Math.sin(tilt), -1, 1);
  const psi = Math.acos(c);
  return nrm(add(scl(UP, Math.cos(tilt)), scl(add(scl(L, Math.cos(psi)), scl(perp, Math.sin(psi))), Math.sin(tilt))));
}
// wereld→planeet (rijen = assen x, y, z van het planeetstelsel); spin = draaiing om de as
function planetFrame(axis, spin) {
  let x = nrm(cross(axis, [0.3, 0.1, 1]));
  let z = cross(x, axis);
  const c = Math.cos(spin), s = Math.sin(spin);
  // draai x naar −z (oostwaarts)
  const xr = add(scl(x, c), scl(z, -s));
  const zr = cross(xr, axis);
  const m = new THREE.Matrix3();
  m.set(xr[0], xr[1], xr[2], axis[0], axis[1], axis[2], zr[0], zr[1], zr[2]);
  return m;
}

// ---------------------------------------------------------------- GLSL: alles wat analytisch is (volle resolutie)
const SOLAR_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
${COMMON}
uniform highp sampler3D uNoise;
uniform sampler2D uDay, uNight, uClouds, uSurf;
uniform mat4 uInvProj, uCamWorld;
uniform float uTime, uGain, uPix;
// zon
uniform vec3 uSunO; uniform float uSunVis, uSunI, uCorona, uProm, uFlare;
uniform vec3 uPromC[4]; uniform vec3 uPromN[4]; uniform vec4 uPromR[4];
// planeten: xyz = camera − middelpunt, w = straal; L = richting naar de zon
uniform vec4 uJ, uIo, uEu, uS, uE, uMo;
uniform vec3 uLJ, uLS, uLE;
uniform mat3 uJM, uSM, uEM, uIoM;
uniform float uJVis, uSVis, uEVis;

float sq(float x) { return x * x; }
vec2 nz(vec3 p) { return texture(uNoise, p).rg; }

// straal-bol: geeft t van eerste snijpunt (of -1)
float hitSphere(vec3 o, vec3 d, float r) {
  float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c;
  if (h < 0.0) return -1.0;
  h = sqrt(h);
  float t = -b - h;
  return t > 0.0 ? t : (-b + h > 0.0 ? 0.0 : -1.0);
}

// ---------------- zon
vec3 vor(vec3 x) {
  vec3 p = floor(x), f = fract(x);
  float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec3 b = vec3(float(i), float(j), float(k));
    vec3 h = hashi3(ivec3(p + b));
    vec3 r = b + h - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = h.x; } else if (d < d2) d2 = d;
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
const vec3 SPOTS[5] = vec3[5](vec3(0.55, 0.28, 0.79), vec3(0.62, 0.22, 0.75), vec3(-0.3, -0.21, 0.93), vec3(0.85, -0.3, -0.43), vec3(-0.75, 0.33, 0.57));
const float SPR[5] = float[5](0.05, 0.03, 0.04, 0.045, 0.028);
vec3 sunSurface(vec3 n, float mu) {
  float rotA = uTime * 0.01;
  vec3 q = vec3(cos(rotA) * n.x + sin(rotA) * n.z, n.y, -sin(rotA) * n.x + cos(rotA) * n.z);
  // granulatie (≈ 1000 km): cellen met heldere kern en donkere randen; vervaagt als ze kleiner dan een pixel zijn
  const float G = 260.0;
  float cellPx = G * uPix / max(mu, 0.15);
  float gk = 1.0 - smoothstep(0.25, 0.8, cellPx);
  vec3 v = vor(q * G);
  float gran = mix(1.0, 0.78 + 0.3 * smoothstep(0.0, 0.3, v.y - v.x) * (0.75 + 0.5 * v.z) * (1.0 - 0.35 * v.x), gk);
  // supergranulatie-netwerk en fakkels (vooral zichtbaar bij de rand)
  vec3 sg = vor(q * 26.0 + 3.1);
  float net = 1.0 - smoothstep(0.0, 0.12, sg.y - sg.x);
  vec2 mn = nz(q * 1.3 + vec3(0.2, 0.7, 0.1));
  float plage = 0.0, dark = 1.0;
  for (int k = 0; k < 5; k++) {
    float a = acos(clamp(dot(q, normalize(SPOTS[k])), -1.0, 1.0));
    float rr = a / SPR[k];
    // vlek: umbra + penumbra met radiale filamenten
    vec3 tng = normalize(cross(normalize(SPOTS[k]), q) + 1e-5);
    float ang = atan(dot(tng, vec3(0.0, 1.0, 0.0)), dot(tng, vec3(1.0, 0.0, 0.0)));
    float fil = 0.5 + 0.5 * sin(ang * 46.0 + 6.0 * nz(q * 30.0).x);
    float pen = (1.0 - smoothstep(0.85, 1.05, rr)) * (0.42 + 0.18 * fil * smoothstep(0.35, 0.6, rr));
    float umb = 1.0 - smoothstep(0.32, 0.42, rr);
    dark *= 1.0 - pen - umb * 0.36 * (1.0 - pen) - 0.0;
    dark = min(dark, mix(1.0, 0.16, umb));
    plage += exp(-sq((rr - 1.8) / 1.4)) * 0.5 + exp(-sq(rr / 3.5)) * 0.3;
  }
  // randverduistering, per kleur (blauw verduistert sterker)
  vec3 ld = pow(vec3(mu), vec3(0.42, 0.52, 0.68)) * (0.94 + 0.06 * mu);
  float fac = (0.06 * net + 0.12 * plage * (0.6 + mn.x)) * (1.0 - mu) * 2.2;
  vec3 base = vec3(1.0, 0.64, 0.28);
  vec3 col = base * ld * gran * dark * (1.0 + fac);
  // zonnevlam bij de eerste vlekkengroep
  float fa = acos(clamp(dot(q, normalize(SPOTS[0] + vec3(0.02, 0.04, 0.0))), -1.0, 1.0));
  col += vec3(1.0, 0.95, 0.85) * uFlare * (exp(-sq(fa / 0.02)) * 3.0 + exp(-sq(fa / 0.07)) * 0.6) * (0.6 + 0.8 * nz(q * 40.0).x);
  return col * uSunI;
}
float torusD(vec3 x, vec3 c, vec3 n, float R) {
  vec3 d = x - c;
  float h = dot(d, n);
  float rho = length(d - h * n);
  return sqrt(h * h + sq(rho - R));
}
// corona, chromosfeer en protuberansen rondom de zon; o = camera − zon
vec4 sunAtmos(vec3 o, vec3 rd, float tHit) {
  float tc = -dot(o, rd);
  vec3 cp = o + rd * tc;
  float b = length(cp);
  vec3 col = vec3(0.0);
  float h = b - 1.0;
  if (tHit < 0.0 && tc > 0.0) {
    vec3 dir = cp / b;
    vec2 st = nz(dir * 1.2 + vec3(0.0, 0.0, h * 0.05));
    vec2 st2 = nz(dir * 7.0 + vec3(0.3, h * 0.03, 0.0));
    float streamer = pow(clamp(0.5 + 1.3 * st.x + 0.35 * st2.x, 0.0, 2.0), 3.0);
    col += vec3(1.0, 0.82, 0.62) * uCorona * (1.6 * exp(-h / 0.03) + 0.07 * exp(-h / 0.25) * streamer + 0.03 * exp(-h / 1.2) * (0.7 + streamer * 0.3));
    // chromosfeer: dunne rode rand met spiculen
    float sp = 0.5 + 0.5 * nz(dir * 60.0).x;
    col += vec3(1.0, 0.25, 0.2) * uCorona * 6.0 * exp(-max(h, 0.0) / (0.004 + 0.006 * sp)) * smoothstep(-0.002, 0.002, h);
  }
  // protuberansen: buisvormige bogen (torussegmenten) boven het oppervlak
  if (uProm > 0.0 && b < 1.45 && tc > 0.0) {
    float t0 = tc - 0.7, t1 = tc + 0.7;
    if (tHit >= 0.0) t1 = min(t1, tHit);
    if (t1 > t0) {
      const int NP = 28;
      float dt = (t1 - t0) / float(NP);
      float jit = hash12(gl_FragCoord.xy);
      float acc = 0.0;
      for (int i = 0; i < NP; i++) {
        vec3 x = o + rd * (t0 + (float(i) + jit) * dt);
        float r = length(x);
        if (r < 1.0) continue;
        float dens = 0.0;
        for (int k = 0; k < 4; k++) {
          float dd = torusD(x, uPromC[k], uPromN[k], uPromR[k].x);
          float w = uPromR[k].y * (0.7 + 0.6 * nz(x * 3.0 + float(k)).y);
          dens += uPromR[k].z * exp(-sq(dd / w)) * 0.5 / uPromR[k].y;
        }
        if (dens > 1e-3) {
          vec2 fn = nz(x * 9.0 + vec3(0.0, uTime * 0.01, 0.0));
          dens *= pow(clamp(0.6 + 1.6 * fn.x, 0.0, 2.5), 2.0) * smoothstep(1.0, 1.01, r);
          acc += dens * dt;
        }
      }
      col += vec3(1.0, 0.42, 0.22) * uProm * acc;
    }
  }
  return vec4(col, 1.0);
}

// ---------------- Jupiter
const int NJ = 21;
const float JLAT[21] = float[21](-90.0, -60.0, -45.0, -40.0, -36.0, -31.0, -27.0, -20.0, -18.0, -9.0, -6.0, 6.0, 8.0, 17.0, 19.0, 24.0, 30.0, 36.0, 45.0, 60.0, 90.0);
const vec3 JCOL[21] = vec3[21](vec3(0.46, 0.47, 0.5), vec3(0.58, 0.56, 0.53), vec3(0.8, 0.74, 0.64), vec3(0.6, 0.5, 0.4), vec3(0.85, 0.79, 0.68),
  vec3(0.64, 0.5, 0.38), vec3(0.92, 0.87, 0.78), vec3(0.9, 0.84, 0.74), vec3(0.6, 0.41, 0.29), vec3(0.68, 0.47, 0.33), vec3(0.96, 0.92, 0.84),
  vec3(0.95, 0.87, 0.75), vec3(0.6, 0.38, 0.26), vec3(0.66, 0.45, 0.32), vec3(0.93, 0.88, 0.8), vec3(0.7, 0.54, 0.4), vec3(0.88, 0.82, 0.72),
  vec3(0.68, 0.58, 0.49), vec3(0.8, 0.75, 0.66), vec3(0.56, 0.55, 0.53), vec3(0.46, 0.47, 0.5));
vec3 jBand(float lat) {
  vec3 c = JCOL[0];
  for (int i = 0; i < NJ - 1; i++) {
    if (lat >= JLAT[i] && lat < JLAT[i + 1]) { c = mix(JCOL[i], JCOL[i + 1], smoothstep(0.0, 1.0, (lat - JLAT[i]) / (JLAT[i + 1] - JLAT[i]))); }
  }
  return c;
}
vec3 jupiterAlbedo(vec3 p) {
  float lat = degrees(asin(clamp(p.y, -1.0, 1.0)));
  float lon = atan(-p.z, p.x);
  // zonale stroming: ruis langgerekt in lengterichting
  vec3 qa = vec3(p.x * 1.3, p.y * 7.0, p.z * 1.3);
  vec2 n1 = nz(qa * 0.5 + vec3(0.1, 0.3, 0.7));
  vec2 n2 = nz(vec3(p.x * 4.0, p.y * 22.0, p.z * 4.0) * 0.5 + vec3(0.5, 0.2, 0.1));
  vec2 n3 = nz(vec3(p.x * 11.0, p.y * 40.0, p.z * 11.0) * 0.5 + vec3(0.8, 0.6, 0.4));
  vec2 n4 = nz(vec3(p.x * 26.0, p.y * 90.0, p.z * 26.0) * 0.5 + vec3(0.13, 0.77, 0.41) + vec3(n3 * 0.08, 0.0));
  float latw = lat + 2.4 * n1.x + 1.0 * n2.x + 0.45 * n3.y + 0.22 * n4.x;
  vec3 c = jBand(latw);
  c *= 0.9 + 0.16 * n2.y + 0.1 * n3.x + 0.06 * n4.y;
  c = pow(c, vec3(1.5)) * vec3(1.0, 0.97, 0.92);
  // Grote Rode Vlek (22° Z), ellips met wervel
  vec2 e = vec2(mod(lon - 0.6 + PI, TAU) - PI, radians(lat + 22.5));
  e.x *= cos(radians(22.5));
  vec2 ee = e / vec2(0.15, 0.085);
  float re = length(ee);
  if (re < 2.0) {
    float sw = 2.6 * sq(max(1.0 - re, 0.0));
    vec2 sr = vec2(cos(sw) * ee.x - sin(sw) * ee.y, sin(sw) * ee.x + cos(sw) * ee.y);
    vec2 gn = nz(vec3(sr * 0.35, 0.37));
    vec3 core = mix(vec3(0.74, 0.36, 0.22), vec3(0.86, 0.5, 0.34), 0.5 + 0.9 * gn.x);
    c = mix(c, vec3(0.96, 0.91, 0.84), smoothstep(1.55, 1.05, re) * 0.75);
    c = mix(c, core, smoothstep(1.0, 0.78, re + 0.12 * gn.y));
  }
  // witte ovalen op 33° Z
  for (int k = 0; k < 3; k++) {
    vec2 o2 = vec2(mod(lon - 1.4 - 0.55 * float(k) + PI, TAU) - PI, radians(lat + 33.5));
    o2.x *= cos(radians(33.5));
    float ro = length(o2 / vec2(0.045, 0.028));
    c = mix(c, vec3(0.97, 0.95, 0.92), smoothstep(1.0, 0.6, ro) * 0.85);
  }
  return c;
}

// ---------------- Saturnus
const vec3 SATC[7] = vec3[7](vec3(0.6, 0.6, 0.58), vec3(0.78, 0.7, 0.55), vec3(0.88, 0.8, 0.62), vec3(0.95, 0.87, 0.67), vec3(0.86, 0.77, 0.58), vec3(0.74, 0.72, 0.66), vec3(0.56, 0.63, 0.7));
vec3 saturnAlbedo(vec3 p) {
  float lat = asin(clamp(p.y, -1.0, 1.0));
  vec2 n1 = nz(vec3(p.x * 1.5, p.y * 9.0, p.z * 1.5) * 0.5 + 0.21);
  float lw = (lat + 0.035 * n1.x) / 1.5708; // -1..1
  float f = (lw + 1.0) * 3.0;
  int i = int(clamp(floor(f), 0.0, 5.0));
  vec3 c = mix(SATC[i], SATC[i + 1], smoothstep(0.0, 1.0, f - float(i)));
  // fijne banden
  c *= 0.93 + 0.07 * sin(lw * 70.0 + 2.0 * n1.y) + 0.04 * sin(lw * 190.0);
  return pow(c, vec3(1.45)) * vec3(1.0, 0.92, 0.76);
}
float ringTau(float r, float fw) {
  if (r < 1.1 || r > 2.36) return 0.0;
  float e = max(0.002, fw);
  float B = smoothstep(1.527 - e, 1.527 + e, r) - smoothstep(1.951 - e, 1.951 + e, r);
  float C = smoothstep(1.239 - e, 1.239 + e, r) - smoothstep(1.527 - e, 1.527 + e, r);
  float CD = smoothstep(1.951 - e, 1.951 + e, r) - smoothstep(2.025 - e, 2.025 + e, r);
  float A = smoothstep(2.025 - e, 2.025 + e, r) - smoothstep(2.267 - e, 2.267 + e, r);
  float D = smoothstep(1.11, 1.13, r) - smoothstep(1.23, 1.239, r);
  // fijne radiale structuur, gedempt als ze kleiner wordt dan een pixel
  float fs = 0.0;
  fs += 0.35 * sin(r * 211.0 + 1.3) * exp(-sq(211.0 * fw));
  fs += 0.25 * sin(r * 523.0 + 0.4) * exp(-sq(523.0 * fw));
  fs += 0.2 * sin(r * 1307.0 + 2.1) * exp(-sq(1307.0 * fw));
  fs += 0.15 * sin(r * 3011.0 + 0.7) * exp(-sq(3011.0 * fw));
  float tau = D * 0.02 + C * (0.08 + 0.06 * (0.5 + 0.5 * sin(r * 61.0)) * exp(-sq(61.0 * fw))) * (1.0 + 0.5 * fs)
            + B * (1.1 + 1.6 * smoothstep(1.62, 1.75, r)) * (1.0 + 0.45 * fs)
            + CD * (0.08 + 0.05 * sin(r * 400.0) * exp(-sq(400.0 * fw)))
            + A * (0.62 - 0.25 * smoothstep(2.05, 2.25, r)) * (1.0 + 0.3 * fs);
  // Encke- en Keelerspleet; F-ring
  float gE = max(0.0027, fw);
  tau *= 1.0 - (1.0 - smoothstep(0.0, gE, abs(r - 2.214))) * min(1.0, 0.0027 / gE * 1.4);
  tau *= 1.0 - (1.0 - smoothstep(0.0, max(0.0012, fw), abs(r - 2.2645))) * 0.9;
  tau += 0.5 * exp(-sq((r - 2.326) / max(0.0018, fw))) * min(1.0, 0.0018 / max(fw, 0.0018));
  return tau;
}
vec3 ringColor(float r) {
  vec3 c = vec3(0.52, 0.48, 0.43);
  c = mix(c, vec3(0.82, 0.74, 0.62), smoothstep(1.5, 1.56, r));
  c = mix(c, vec3(0.97, 0.89, 0.75), smoothstep(1.62, 1.75, r));
  c = mix(c, vec3(0.62, 0.58, 0.54), smoothstep(1.94, 1.96, r));
  c = mix(c, vec3(0.84, 0.79, 0.7), smoothstep(2.02, 2.04, r));
  return c;
}
// ellipsoïde (afplatting 0,098) in planeeteenheden
const float SFL = 0.902;
float hitSaturn(vec3 o, vec3 d) {
  vec3 s = vec3(1.0, 1.0 / SFL, 1.0);
  vec3 oq = o * s, dq = d * s;
  float a = dot(dq, dq), b = dot(oq, dq), c = dot(oq, oq) - 1.0, h = b * b - a * c;
  if (h < 0.0) return -1.0;
  float t = (-b - sqrt(h)) / a;
  return t > 0.0 ? t : -1.0;
}

// ---------------- aarde: atmosfeer (enkelvoudige verstrooiing, eenheden: aardstraal)
const float RA = 1.0 + 70.0 / 6371.0;
const float HR = 8.0 / 6371.0, HM = 1.2 / 6371.0;
const vec3 BR = vec3(5.8e-6, 13.5e-6, 33.1e-6) * 6.371e6;
const float BM = 21e-6 * 6.371e6;
vec2 sphereT(vec3 o, vec3 d, float r) {
  float b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c;
  if (h < 0.0) return vec2(-1.0);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}
vec2 lightDepth(vec3 p, vec3 L) {
  vec2 ts = sphereT(p, L, RA);
  float tl = max(ts.y, 0.0);
  vec2 od = vec2(0.0);
  float ds = tl / 6.0;
  for (int j = 0; j < 6; j++) {
    vec3 q = p + L * (float(j) + 0.5) * ds;
    float hq = length(q) - 1.0;
    if (hq < 0.0) return vec2(1e4);
    od += vec2(exp(-hq / HR), exp(-hq / HM)) * ds;
  }
  return od;
}
vec3 atmosphere(vec3 o, vec3 d, float tMax, vec3 L, out vec3 trans) {
  trans = vec3(1.0);
  vec2 ts = sphereT(o, d, RA);
  if (ts.y < 0.0) return vec3(0.0);
  float t0 = max(ts.x, 0.0), t1 = min(ts.y, tMax);
  if (t1 <= t0) return vec3(0.0);
  const int N = 16;
  float ds = (t1 - t0) / float(N);
  vec2 odv = vec2(0.0);
  vec3 sR = vec3(0.0), sM = vec3(0.0);
  for (int i = 0; i < N; i++) {
    vec3 p = o + d * (t0 + (float(i) + 0.5) * ds);
    float h = max(length(p) - 1.0, 0.0);
    vec2 dd = vec2(exp(-h / HR), exp(-h / HM)) * ds;
    odv += dd;
    vec2 odl = lightDepth(p, L);
    vec3 att = exp(-(BR * (odv.x + odl.x) + BM * 1.1 * (odv.y + odl.y)));
    sR += dd.x * att;
    sM += dd.y * att;
  }
  trans = exp(-(BR * odv.x + BM * 1.1 * odv.y));
  float mu = dot(d, L);
  float pR = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  const float g = 0.76;
  float pM = 3.0 / (8.0 * PI) * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  return 16.0 * (sR * BR * pR + sM * BM * pM);
}
vec4 texE(sampler2D t, vec2 uv) {
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5);
  return textureGrad(t, uv, dx, dy);
}
vec3 earthSurface(vec3 n, vec3 L, vec3 V) {
  vec3 p = uEM * n;
  float lat = asin(clamp(p.y, -1.0, 1.0));
  float lon = atan(-p.z, p.x);
  vec2 uv = vec2(lon / TAU + 0.5, lat / PI + 0.5);
  vec3 day = texE(uDay, uv).rgb;
  vec3 ngt = texE(uNight, uv).rgb;
  float cl = smoothstep(0.06, 0.75, texE(uClouds, uv).r);
  vec4 sf = texE(uSurf, uv);
  float water = smoothstep(0.9, 0.99, sf.r) * (1.0 - step(0.02, sf.g));
  // wolkenschaduw: wolken iets richting zon verschoven
  vec3 Lp = uEM * L;
  vec2 sh = vec2(-Lp.z, Lp.y) * 0.0025;
  float cls = smoothstep(0.06, 0.75, texE(uClouds, uv + vec2(sh.x / max(cos(lat), 0.2), sh.y)).r);
  float NdL = dot(n, L);
  // zonlicht door de atmosfeer (rood bij de terminator)
  vec3 sunT = exp(-(BR * HR + BM * 1.1 * HM) * min(1.0 / max(NdL + 0.02, 0.012), 40.0));
  float lit = smoothstep(-0.02, 0.06, NdL) * max(NdL, 0.0);
  vec3 ground = day * (1.0 - 0.55 * cls * (1.0 - cl));
  // oceaanglans
  vec3 H = normalize(L + V);
  float NdH = max(dot(n, H), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  float spec = water * (1.0 - cl) * fres * (pow(NdH, 420.0) * 14.0 + pow(NdH, 60.0) * 0.6);
  vec3 col = (ground * lit + vec3(1.0, 0.95, 0.85) * spec * step(0.0, NdL)) * sunT;
  col = mix(col, vec3(0.96, 0.97, 1.0) * lit * sunT * 1.05, cl * 0.92);
  // stadslichten aan de nachtzijde
  float lights = pow(max(ngt.r - 0.9 * ngt.b, 0.0), 0.8) * 14.0;
  float night = smoothstep(0.05, -0.12, NdL);
  col += vec3(1.0, 0.66, 0.32) * lights * night * (1.0 - 0.7 * cl) * 0.55;
  return col;
}

// algemene belichting van rotsachtige/ijzige manen
vec3 moonAlbedo(vec3 p, int kind) {
  vec2 a = nz(p * 0.9 + 0.3), b = nz(p * 3.1 + 0.6);
  if (kind == 0) { // Io: zwavelgeel met vulkanische vlekken
    vec3 c = mix(vec3(0.92, 0.82, 0.42), vec3(0.86, 0.6, 0.3), smoothstep(-0.2, 0.5, a.x));
    c = mix(c, vec3(0.25, 0.18, 0.12), smoothstep(0.55, 0.75, b.y) * 0.8);
    return c * (0.9 + 0.2 * b.x);
  } else if (kind == 1) { // Europa: ijs met bruine lijnen
    float line = exp(-sq(b.x / 0.04)) + 0.6 * exp(-sq(a.y / 0.03));
    return mix(vec3(0.88, 0.85, 0.8), vec3(0.6, 0.42, 0.3), clamp(line, 0.0, 1.0) * 0.7);
  }
  // maan: zeeën en hooglanden
  float mare = smoothstep(0.05, 0.3, a.x + 0.4 * b.y);
  return mix(vec3(0.62, 0.6, 0.57), vec3(0.32, 0.31, 0.3), mare) * (0.9 + 0.15 * b.x);
}

void main() {
  vec4 vp = uInvProj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(vp.xyz / vp.w, 0.0)).xyz);
  vec3 col = vec3(0.0);
  float T = 1.0;
  float tBest = 1e30;

  // ---------------- zon
  if (uSunVis > 0.0) {
    float ts = hitSphere(uSunO, rd, 1.0);
    vec4 at = sunAtmos(uSunO, rd, ts);
    if (ts >= 0.0) {
      vec3 p = uSunO + rd * ts;
      float mu = max(dot(p, -rd), 0.0);
      col = sunSurface(p, mu) * uSunVis;
      T = 1.0 - uSunVis;
      tBest = ts;
    }
    col += at.rgb * uSunVis;
  }

  // ---------------- Jupiter + Io + Europa
  if (uJVis > 0.0) {
    float tj = hitSphere(uJ.xyz, rd, uJ.w);
    float ti = hitSphere(uIo.xyz, rd, uIo.w);
    float te = hitSphere(uEu.xyz, rd, uEu.w);
    if (tj > 0.0 && (ti < 0.0 || tj < ti) && (te < 0.0 || tj < te)) {
      vec3 P = uJ.xyz + rd * tj;
      vec3 n = P / uJ.w;
      vec3 a = jupiterAlbedo(uJM * n);
      float NdL = dot(n, uLJ);
      float mu = max(dot(n, -rd), 0.0);
      // schaduw van Io (met halfschaduw)
      vec3 toIo = (uJ.xyz - uIo.xyz) - P;
      float tio = dot(toIo, uLJ);
      float shadow = 1.0;
      if (tio > 0.0) {
        float dio = length(toIo - uLJ * tio);
        shadow = smoothstep(uIo.w * 0.85, uIo.w * 1.15, dio);
      }
      float lit = max(NdL, 0.0);
      vec3 c = a * pow(lit, 0.85) * (0.72 + 0.28 * pow(mu, 0.3)) * shadow;
      // nevelrand
      c += vec3(0.25, 0.3, 0.4) * 0.12 * pow(1.0 - mu, 3.0) * smoothstep(-0.1, 0.3, NdL);
      col = c * uJVis; T = 1.0 - uJVis;
    }
    if (ti > 0.0 && (tj < 0.0 || ti < tj)) {
      vec3 P = uIo.xyz + rd * ti; vec3 n = P / uIo.w;
      col = moonAlbedo(uIoM * n, 0) * max(dot(n, uLJ), 0.0) * uJVis; T = 1.0 - uJVis;
    }
    if (te > 0.0 && (tj < 0.0 || te < tj)) {
      vec3 P = uEu.xyz + rd * te; vec3 n = P / uEu.w;
      col = moonAlbedo(uIoM * n, 1) * max(dot(n, uLJ), 0.0) * uJVis; T = 1.0 - uJVis;
    }
  }

  // ---------------- Saturnus en ringen (planeeteenheden)
  if (uSVis > 0.0) {
    vec3 o = uSM * (uS.xyz / uS.w), d = uSM * rd;
    vec3 L = uSM * uLS;
    float tp = hitSaturn(o, d);
    vec3 pc = vec3(0.0);
    bool hitP = tp > 0.0;
    if (hitP) {
      vec3 P = o + d * tp;
      vec3 n = normalize(P * vec3(1.0, 1.0 / (SFL * SFL), 1.0));
      float NdL = dot(n, L);
      float mu = max(dot(n, -d), 0.0);
      // schaduw van de ringen op de planeet
      float rs = 1.0;
      if (abs(L.y) > 1e-3) {
        float tr = -P.y / L.y;
        if (tr > 0.0) { float rr = length((P + L * tr).xz); rs = exp(-ringTau(rr, 0.004) / abs(L.y)); }
      }
      pc = saturnAlbedo(n) * pow(max(NdL, 0.0), 0.9) * (0.75 + 0.25 * pow(mu, 0.4)) * mix(1.0, rs, 0.92);
    }
    // ringen
    vec3 sc = hitP ? pc : vec3(0.0);
    float sT = hitP ? 0.0 : 1.0;
    if (abs(d.y) > 1e-6) {
      float tr = -o.y / d.y;
      if (tr > 0.0 && (!hitP || tr < tp)) {
        vec3 R = o + d * tr;
        float r = length(R.xz);
        float fw = length(fwidth(R.xz));
        float tau = ringTau(r, fw);
        if (tau > 1e-4) {
          float muV = abs(d.y), mu0 = abs(L.y);
          bool litSide = sign(o.y) == sign(L.y);
          // schaduw van de planeet op de ringen
          float ps = hitSaturn(R + L * 1e-4, L) > 0.0 ? 0.0 : 1.0;
          vec3 alb = pow(ringColor(r), vec3(1.4)) * 0.85;
          float refl = litSide ? (1.0 - exp(-tau * (1.0 / mu0 + 1.0 / muV))) * mu0 / (mu0 + muV) * 1.6
                               : 1.4 * tau * exp(-tau / muV) * mu0 / max(muV, 0.05) * 0.4;
          vec3 rc = alb * refl * ps;
          float tv = exp(-tau / muV);
          sc = rc + tv * sc;
          sT *= tv;
        }
      }
    }
    if (hitP || sT < 1.0) {
      col = sc * uSVis + col * mix(1.0, sT, uSVis);
      T *= mix(1.0, sT, uSVis);
    }
  }

  // ---------------- aarde + maan
  if (uEVis > 0.0) {
    vec3 o = uE.xyz / uE.w;
    vec2 tsE = sphereT(o, rd, 1.0);
    float tE = tsE.x > 0.0 ? tsE.x : 1e9;
    vec3 L = uLE;
    vec3 tr;
    vec3 inS = atmosphere(o, rd, tE, L, tr);
    vec3 ec = vec3(0.0);
    float eT = 1.0;
    if (tE < 1e8) {
      vec3 n = normalize(o + rd * tE);
      ec = earthSurface(n, L, -rd);
      eT = 0.0;
    }
    float tm = hitSphere(uMo.xyz, rd, uMo.w);
    if (tm > 0.0 && (tE > 1e8 || tm < tE)) {
      vec3 P = uMo.xyz + rd * tm; vec3 n = P / uMo.w;
      ec = moonAlbedo(n * 1.3, 2) * max(dot(n, L), 0.0) * 0.9;
      eT = 0.0;
    }
    if (eT < 0.5) {
      col = mix(col, ec * tr + inS, uEVis);
      T *= 1.0 - uEVis;
    } else {
      float ta = dot(tr, vec3(0.3333));
      col = col * mix(vec3(1.0), tr, uEVis) + inS * uEVis;
      T *= mix(1.0, ta, uEVis);
    }
  }

  gl_FragColor = vec4(col * uGain, T);
}`;

// ---------------------------------------------------------------- splats
const PIX_FRAG = /* glsl */ `
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

const BG_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aS;
in float aT;
uniform float uBG, uGain;
uniform vec3 uCP0, uCP1;
void main() {
  Splat S = splatProject(uCP0 + aS.xyz * 900.0, uCP1 + aS.xyz * 900.0);
  splatEmit(S, 0.0, blackbody(aT) * uBG * uGain * aS.w * fluxScale(900.0));
}`;

// protoplanetaire schijf: ringen van stof en gas, Kepler-rotatie (versneld), verdwijnt van binnen naar buiten
const DISK_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aD; // r, φ0, hoogte (in schaalhoogtes), helderheid
in vec4 aC; // kleur, verdwijntijd
uniform float uDiskB, uGain, uOmega;
vec3 pos(float t) {
  float phi = aD.y + uOmega * pow(aD.x / 60.0, -1.5) * t;
  float H = 0.035 * aD.x * pow(aD.x / 1000.0, 0.22);
  return vec3(aD.x * cos(phi), aD.z * H, aD.x * sin(phi));
}
void main() {
  vec3 w0 = pos(uTime0), w1 = pos(uTime1);
  Splat S = splatProject(w0, w1);
  float fade = 1.0 - smoothstep(aC.w - 0.8, aC.w + 0.4, uTime);
  if (S.ok < 0.5 || fade <= 0.0 || uDiskB <= 0.0) { splatCull(); return; }
  // verstrooid sterlicht ∝ 1/r²·(flaring); sterk afgezwakt weergegeven
  float E = aD.w * uDiskB * uGain * fade * pow(aD.x / 200.0, -0.75);
  float rW = 0.022 * aD.x;
  splatEmit(S, rW, aC.rgb * E * fluxScale(S.z) * rW * rW * 3.0);
}`;

// puntbronnen: jonge zon, protoplaneten, aarde en maan als stip
const PT_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aP; // xyz positie, index
uniform vec4 uPt[8]; // xyz kleur·flux, w = straal (wereld)
uniform vec3 uPtPos[8];
uniform float uGain;
void main() {
  int k = int(aP.w);
  vec3 p = uPtPos[k];
  Splat S = splatProject(p, p);
  if (dot(uPt[k].xyz, vec3(1.0)) <= 0.0) { splatCull(); return; }
  splatEmit(S, uPt[k].w, uPt[k].xyz * uGain);
}`;

const ADD_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
void main() { gl_FragColor = vec4(texture(uTex, vUv).rgb, 1.0); }`;

export default class SolarScene extends SceneBase {
  async init() {
    const rng = this.rng;
    const U = this.U;
    const eng = this.engine;
    const nt = makeNoiseTexture(new RNG(rng.u32()), NOISE_N);
    this.noiseTex = nt.tex;
    const [day, night, clouds, surf] = await Promise.all([
      eng.loadTexture('assets/earth/day.jpg', { srgb: true, repeat: true }),
      eng.loadTexture('assets/earth/night.jpg', { srgb: true, repeat: true }),
      eng.loadTexture('assets/earth/clouds.jpg', { repeat: true }),
      eng.loadTexture('assets/earth/surface.png', { repeat: true }),
    ]);
    Object.assign(U, { uBG: { value: 0.4 }, uGain: { value: 1 }, uDiskB: { value: 1 }, uOmega: { value: 0.5 }, uCP0: { value: new THREE.Vector3() }, uCP1: { value: new THREE.Vector3() } });

    // ---------------- achtergrondsterren met melkwegband
    {
      const g = pointGeometry(N_BG);
      const S = new Float32Array(N_BG * 4), T = new Float32Array(N_BG);
      const gn = nrm([0.35, 0.88, -0.32]);
      for (let i = 0; i < N_BG; i++) {
        let d = rng.onSphere();
        if (rng.chance(0.5)) {
          const dn = dot(d, gn);
          const lat = rng.normal() * 0.16;
          d = nrm(sub(d, scl(gn, dn)));
          d = add(scl(d, Math.cos(lat)), scl(gn, Math.sin(lat)));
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

    // ---------------- protoplanetaire schijf (ringen met lege banen bij de planeetbanen)
    {
      const g = pointGeometry(N_DISK);
      const D = new Float32Array(N_DISK * 4), C = new Float32Array(N_DISK * 4);
      const gaps = [[D_J, 0.16], [D_S, 0.14], [4100, 0.12], [6450, 0.1], [11500, 0.07]];
      let n = 0, guard = 0;
      while (n < N_DISK && guard < N_DISK * 8) {
        guard++;
        const r = 60 * Math.pow(21500 / 60, rng.next());
        let acc = 1;
        for (const [rg, w] of gaps) acc *= 1 - 0.93 * Math.exp(-(((r - rg) / (rg * w)) ** 2));
        // heldere ringen net buiten de lege banen
        let ring = 0;
        for (const [rg, w] of gaps) ring += 0.9 * Math.exp(-(((r - rg * (1 + 2.2 * w)) / (rg * w * 0.9)) ** 2));
        acc *= 0.55 + ring;
        acc *= 1 - smoothstep(14000, 21500, r);
        if (rng.next() > acc / 1.5) continue;
        const z = rng.normal();
        const warm = clamp(Math.log(r / 60) / Math.log(21500 / 60));
        const col = [1.0, 0.66 - 0.2 * warm, 0.4 - 0.22 * warm];
        D.set([r, rng.range(0, Math.PI * 2), z, Math.exp(rng.normal() * 0.5) * (0.6 + ring * 0.6)], n * 4);
        // verdwijnt binnen 2,6–6 s; binnenkant eerst (fotoverdamping) en ook van buiten naar binnen
        const tc = 2.9 + 1.9 * Math.min(warm * 1.3, 1) * (0.85 + 0.3 * rng.next());
        C.set([col[0], col[1], col[2], tc], n * 4);
        n++;
      }
      g.setDrawRange(0, n);
      g.setAttribute('aD', new THREE.BufferAttribute(D, 4));
      g.setAttribute('aC', new THREE.BufferAttribute(C, 4));
      this.diskScene = new THREE.Scene();
      const pts = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: DISK_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      pts.frustumCulled = false;
      this.diskScene.add(pts);
    }

    // ---------------- puntbronnen
    {
      const g = pointGeometry(8);
      const P = new Float32Array(8 * 4);
      for (let i = 0; i < 8; i++) P.set([0, 0, 0, i], i * 4);
      g.setAttribute('aP', new THREE.BufferAttribute(P, 4));
      U.uPt = { value: Array.from({ length: 8 }, () => new THREE.Vector4()) };
      U.uPtPos = { value: Array.from({ length: 8 }, () => new THREE.Vector3()) };
      this.ptScene = new THREE.Scene();
      const pts = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: PT_VERT, fragmentShader: PIX_FRAG, uniforms: U, ...ADDITIVE }));
      pts.frustumCulled = false;
      this.ptScene.add(pts);
    }

    // ---------------- analytische pass
    const BLEND_T = {
      transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor,
      blendEquationAlpha: THREE.AddEquation, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    };
    const V = () => ({ value: new THREE.Vector3() });
    const V4 = () => ({ value: new THREE.Vector4() });
    const M3 = () => ({ value: new THREE.Matrix3() });
    this.solar = new FullscreenPass(fsMaterial(SOLAR_FRAG, {
      uNoise: { value: this.noiseTex }, uDay: { value: day }, uNight: { value: night }, uClouds: { value: clouds }, uSurf: { value: surf },
      uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uTime: { value: 0 }, uGain: { value: 1 }, uPix: { value: 0.001 },
      uSunO: V(), uSunVis: { value: 0 }, uSunI: { value: 1 }, uCorona: { value: 0 }, uProm: { value: 0 }, uFlare: { value: 0 },
      uPromC: { value: Array.from({ length: 4 }, () => new THREE.Vector3()) }, uPromN: { value: Array.from({ length: 4 }, () => new THREE.Vector3(0, 1, 0)) },
      uPromR: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
      uJ: V4(), uIo: V4(), uEu: V4(), uS: V4(), uE: V4(), uMo: V4(), uLJ: V(), uLS: V(), uLE: V(),
      uJM: M3(), uSM: M3(), uEM: M3(), uIoM: M3(), uJVis: { value: 0 }, uSVis: { value: 0 }, uEVis: { value: 0 },
    }, BLEND_T));
    this.addPass = new FullscreenPass(fsMaterial(ADD_FRAG, { uTex: { value: null } }, {
      transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    }));

    // ---------------- geometrie van de planeten
    this.axJ = tiltedAxis(P_J, 0.054, 0.03);
    this.axS = tiltedAxis(P_S, 0.4665, 0.3);
    this.axE = tiltedAxis(P_E, 0.4091, 0.3);
    // aarde: draai zodat de zon boven ~5° O staat aan het begin van shot D
    {
      const L = nrm(scl(P_E, -1));
      const m0 = planetFrame(this.axE, 0);
      const lp = v3(L).applyMatrix3(m0);
      const lon0 = Math.atan2(-lp.z, lp.x);
      this.spinE0 = lon0 - (-62 * Math.PI) / 180;
    }
    // protuberansen op de rand zoals gezien vanaf het eindpunt van shot A
    {
      const cam = this.camA(7.6).pos;
      const vd = nrm(scl(cam, -1));
      const u0 = nrm(cross(vd, UP)), u1 = cross(u0, vd);
      const proms = [[0.55, 0.09, 0.07, 0.016, 1.0], [1.15, 0.05, 0.11, 0.012, 0.7], [-0.5, 0.06, 0.05, 0.01, 0.8], [2.3, 0.04, 0.16, 0.02, 0.5]];
      const P = this.solar.material.uniforms;
      proms.forEach(([ang, lift, R, w, b], k) => {
        const limb = nrm(add(scl(u0, Math.cos(ang)), scl(u1, Math.sin(ang))));
        const tang = nrm(cross(limb, vd));
        const c = scl(limb, 1 + lift - R * 0.5);
        // vlak van de boog: bevat de radiale richting en de raaklijn, licht gekanteld
        const n = nrm(add(cross(limb, tang), scl(vd, 0.3 * (k % 2 ? 1 : -1))));
        P.uPromC.value[k].set(...c);
        P.uPromN.value[k].set(...n);
        P.uPromR.value[k].set(R, w, b, 0);
      });
    }
    this.rtShot = null;
  }

  resize(w, h) {
    super.resize(w, h);
    this.rtShot?.dispose();
    this.rtShot = makeTarget(w, h, { float: this.engine.floatBlend });
  }

  // ---------------- camera's per shot
  camA(lt) {
    // van de hele schijf naar de rand van de zon (logaritmische zoom)
    const l0 = Math.log(9.5e4), l1 = Math.log(2.4e4), l2 = Math.log(3.5);
    const d = Math.exp(l0 + (l1 - l0) * smoothstep(-1, 3.4, lt) + (l2 - l1) * smootherstep(2.8, 7.3, lt)) * (1 - 0.02 * Math.max(lt - 7.3, 0));
    const az = lerp(0.35, 1.25, smoothstep(-1, 8, lt));
    const el = lerp(0.62, 0.42, smoothstep(-1, 4.5, lt)) - 0.3 * smoothstep(4.5, 7.2, lt);
    const pos = [d * Math.cos(el) * Math.sin(az), d * Math.sin(el), d * Math.cos(el) * Math.cos(az)];
    // eindcompositie: kijk naar een punt net binnen de rand zodat de protuberansen in beeld staan
    const vd = nrm(scl(pos, -1));
    const u0 = nrm(cross(vd, UP)), u1 = cross(u0, vd);
    const k = smoothstep(4.5, 7.4, lt);
    const look = scl(add(scl(u0, Math.cos(0.9)), scl(u1, Math.sin(0.9))), 0.82 * k);
    return { pos, look, fov: lerp(36, 30, smoothstep(2, 7.5, lt)), roll: 0.03 };
  }
  camB(lt) {
    const u = smoothstep(7.3, 13.4, lt);
    const dir = viewDir(P_J, lerp(1.05, 0.85, u), lerp(0.1, 0.16, u));
    const d = lerp(4.2, 3.4, u) * R_J;
    const pos = add(P_J, scl(dir, d));
    const side = nrm(cross(dir, UP));
    const look = add(P_J, scl(side, -0.32 * R_J));
    return { pos, look, fov: 34, roll: -0.04 + 0.03 * u };
  }
  camC(lt) {
    const u = smoothstep(12.8, 19.0, lt);
    const dir = viewDirAxis(P_S, this.axS, lerp(0.5, 0.75, u), lerp(0.36, 0.3, u));
    const d = lerp(5.6, 4.6, u) * R_S;
    const pos = add(P_S, scl(dir, d));
    const side = nrm(cross(dir, UP));
    const look = add(P_S, scl(side, -0.35 * R_S));
    return { pos, look, fov: 38, roll: 0.06 - 0.03 * u };
  }
  camD(lt) {
    const u = smoothstep(18.4, 24.6, lt);
    const dir = viewDir(P_E, lerp(1.5, 1.32, u), lerp(0.2, 0.3, u));
    // terugtrekken tot een stip na 24,6 s
    const pb = smootherstep(24.0, 30.8, lt);
    const d = Math.exp(lerp(Math.log(lerp(3.9, 3.2, u)), Math.log(9000), pb)) * R_E;
    const pos = add(P_E, scl(dir, d));
    const side = nrm(cross(dir, UP));
    const look = add(add(P_E, scl(side, -0.3 * R_E * (1 - pb))), scl(UP, -0.14 * d * smoothstep(24.2, 26.2, lt)));
    return { pos, look, fov: lerp(32, 26, pb), roll: 0.02 };
  }
  shotPose(k, lt) { return [this.camA, this.camB, this.camC, this.camD][k].call(this, lt); }
  weights(lt) {
    return SHOTS.map(([a, b], i) => {
      const fin = i === 0 ? 1 : smoothstep(a, a + XF, lt);
      const fout = i === SHOTS.length - 1 ? 1 : 1 - smoothstep(b - XF, b, lt);
      return fin * fout;
    });
  }
  cameraAt(lt) {
    const k = this.shot ?? this.weights(lt).reduce((bi, w, i, ws) => (w > ws[bi] ? i : bi), 0);
    const pose = this.shotPose(k, lt);
    pose.focus = len(sub(pose.look, pose.pos));
    pose.aperture = 0;
    pose.near = 1e-4;
    pose.splatNear = 1e-4;
    return pose;
  }

  renderShot(k, ctx, dst, w) {
    const { renderer, lt, shutter } = ctx;
    this.shot = k;
    this.setupCamera(lt, shutter);
    this.shot = null;
    const cam = this.camera;
    const U = this.U;
    U.uCP0.value.copy(this.cam0.position);
    U.uCP1.value.copy(this.cam1.position);
    const S = this.solar.material.uniforms;
    const cp = this.pose.pos;
    S.uInvProj.value.copy(cam.projectionMatrixInverse);
    // rotatiedeel van de camera; posities gaan relatief mee
    S.uCamWorld.value.copy(cam.matrixWorld).setPosition(0, 0, 0);
    S.uTime.value = lt;
    S.uPix.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / this.h;
    S.uSunVis.value = 0; S.uJVis.value = 0; S.uSVis.value = 0; S.uEVis.value = 0;
    for (const p of U.uPt.value) p.set(0, 0, 0, 0);
    U.uDiskB.value = 0;
    let gain = 1;
    const angR = (R, pos) => R / Math.max(len(sub(pos, cp)), 1e-9) / S.uPix.value;

    if (k === 0) {
      // jonge zon + schijf
      S.uSunO.value.set(...cp);
      const aR = angR(1, [0, 0, 0]);
      const vis = smoothstep(1.2, 3.0, aR);
      S.uSunVis.value = vis;
      S.uSunI.value = 1.7;
      S.uCorona.value = 0.16;
      S.uProm.value = 1.3 * smoothstep(5.5, 7.0, lt);
      S.uFlare.value = 1.2 * Math.exp(-(((lt - 6.6) / 0.35) ** 2)) + 0.25 * smoothstep(6.6, 7.4, lt);
      U.uDiskB.value = 0.065 * (1 - smoothstep(3.7, 4.9, lt));
      U.uOmega.value = 0.55;
      // de jonge zon als stip zolang ze kleiner is dan een paar pixels; plus protoplaneten
      const dSun = len(cp);
      void dSun;
      const pf = (1 - vis) * 400;
      U.uPt.value[0].set(1.0 * pf, 0.86 * pf, 0.66 * pf, 0);
      U.uPtPos.value[0].set(0, 0, 0);
      const pr = [[D_J, 1.4, 1.0], [D_S, 3.8, 0.7], [4100, 5.1, 0.45], [6450, 0.6, 0.4]];
      pr.forEach(([r, ph, b], i) => {
        const phi = ph + 0.55 * Math.pow(r / 60, -1.5) * lt;
        U.uPtPos.value[i + 1].set(r * Math.cos(phi), 0, r * Math.sin(phi));
        const z = len(sub([r * Math.cos(phi), 0, r * Math.sin(phi)], cp));
        const f = b * 5 * (1 - smoothstep(4.0, 5.2, lt));
        U.uPt.value[i + 1].set(f, f * 0.7, f * 0.45, 0);
      });
      // belichting: ver weg is de schijf het onderwerp; dichtbij het oppervlak van de zon
      gain = lerp(1.0, 0.55, smoothstep(3.5, 7.0, lt));
      U.uBG.value = 0.4 * (1 - smoothstep(4.5, 6.5, lt));
    } else if (k === 1) {
      const sp = lt * 0.035; // tijdsverloop: Jupiter draait zichtbaar
      S.uJM.value.copy(planetFrame(this.axJ, sp));
      S.uIoM.value.copy(planetFrame(this.axJ, 0.4));
      S.uJ.value.set(...sub(cp, P_J), R_J);
      const L = nrm(scl(P_J, -1));
      S.uLJ.value.set(...L);
      // Io tussen zon en Jupiter (schaduw op de wolken), Europa verder weg
      const side = nrm(cross(UP, L));
      const ioA = 0.12 - 0.025 * (lt - 7.3);
      const ioP = add(P_J, scl(nrm(add(scl(L, Math.cos(ioA)), scl(side, Math.sin(ioA)))), 5.9 * R_J));
      const euA = -1.25 + 0.012 * (lt - 7.3);
      const euP = add(P_J, add(scl(nrm(add(scl(L, Math.cos(euA)), scl(side, Math.sin(euA)))), 9.4 * R_J), [0, 0.35 * R_J, 0]));
      S.uIo.value.set(...sub(cp, ioP), R_IO);
      S.uEu.value.set(...sub(cp, euP), R_EU);
      S.uJVis.value = 1;
      gain = 1.35;
      U.uBG.value = 0.12;
    } else if (k === 2) {
      S.uSM.value.copy(planetFrame(this.axS, lt * 0.02));
      S.uS.value.set(...sub(cp, P_S), R_S);
      S.uLS.value.set(...nrm(scl(P_S, -1)));
      S.uSVis.value = 1;
      gain = 1.05;
      U.uBG.value = 0.12;
    } else {
      S.uEM.value.copy(planetFrame(this.axE, this.spinE0 + (lt - 18.4) * 0.03));
      S.uE.value.set(...sub(cp, P_E), R_E);
      const L = nrm(scl(P_E, -1));
      S.uLE.value.set(...L);
      // maan: achter de aarde, schuin opzij, zodat ze bij het terugtrekken in beeld komt
      const dir = nrm(sub(cp, P_E));
      const side = nrm(cross(dir, UP));
      const moonP = add(P_E, scl(nrm(add(add(scl(dir, -0.75), scl(side, -0.62)), scl(UP, 0.2))), 60.3 * R_E));
      S.uMo.value.set(...sub(cp, moonP).map((v) => v / R_E), R_MOON / R_E);
      const aE = angR(R_E, P_E);
      S.uEVis.value = smoothstep(0.8, 2.2, aE);
      // als stip: aarde en maan
      const dE = len(sub(cp, P_E)), dM = len(sub(cp, moonP));
      // fysieke flux (∝ oppervlak), met een ondergrens zodat de stip zichtbaar blijft
      const fs = (z) => (U.uPxScale.value / z) ** 2;
      const fe = (1 - S.uEVis.value) * Math.max(0.3 * Math.PI * R_E * R_E * fs(dE), 26.0);
      U.uPtPos.value[5].set(...P_E);
      U.uPt.value[5].set(fe * 0.55, fe * 0.72, fe, 0);
      const fm = (1 - smoothstep(0.8, 2.2, angR(R_MOON, moonP))) * Math.max(0.12 * Math.PI * R_MOON * R_MOON * fs(dM), 4.0);
      U.uPtPos.value[6].set(...moonP);
      U.uPt.value[6].set(fm * 0.9, fm * 0.88, fm * 0.85, 0);
      gain = 1.05;
      U.uBG.value = 0.12 + 0.1 * smoothstep(25, 29, lt);
    }
    S.uGain.value = gain * w;
    U.uGain.value = gain * w;

    renderer.setRenderTarget(dst);
    if (dst !== ctx.target) { renderer.setClearColor(0x000000, 1); renderer.clear(true, true, false); }
    renderer.render(this.bgScene, cam);
    if (k === 0 && U.uDiskB.value > 0) renderer.render(this.diskScene, cam);
    renderer.render(this.ptScene, cam);
    // de analytische pass rekent met camera in de oorsprong (precisie)
    this.solar.render(renderer, dst);
  }

  render(ctx) {
    const ws = this.weights(ctx.lt);
    let first = true;
    ws.forEach((w, k) => {
      if (w < 1e-3) return;
      if (first) { this.renderShot(k, ctx, ctx.target, w); first = false; return; }
      this.renderShot(k, ctx, this.rtShot, w);
      this.addPass.material.uniforms.uTex.value = this.rtShot.texture;
      this.addPass.render(ctx.renderer, ctx.target);
    });
  }

  grade(lt) {
    return {
      exposure: 1.0,
      bloom: 0.16,
      halation: 0.1,
      streak: 0.0,
      streakThreshold: 60.0,
      streakTint: [1.0, 0.95, 0.88],
      punch: 0.35,
      saturation: 1.05,
      contrast: 0.12,
      lift: [0.0, 0.0, 0.002],
      shadowTint: [1.0, 0.98, 1.03],
      highTint: [1.03, 1.0, 0.96],
      vignette: 0.42,
      grain: 0.045,
      aberration: 0.0018,
    };
  }

  dispose() {
    super.dispose();
    for (const s of [this.bgScene, this.diskScene, this.ptScene]) s?.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
    this.rtShot?.dispose();
    this.noiseTex?.dispose();
    this.solar?.material.dispose();
  }
}
