// Scène 7 · Zwart gat (2:05–2:30)
// Een niet-roterend (Schwarzschild) zwart gat met een dunne accretieschijf. Elke lichtstraal wordt vanaf de
// camera terug gevolgd langs een echte lichtbaan (nulgeodeet). In Schwarzschild-coördinaten geldt voor de baan
// d²u/dφ² + u = (3/2)·r_s·u² (u = 1/r); dat is hier geïntegreerd als x'' = −(3/2)·h²·x/r⁵ met r_s = 1 en
// h = |x × x'| behouden (Runge-Kutta 4, stap ∝ r). Zo ontstaan vanzelf de schaduw (straal 3√3/2 ≈ 2,6 r_s),
// de fotonring, het over de schaduw gebogen beeld van de achterkant van de schijf en de lenswerking op de
// sterrenhemel (met een Einsteinring als een heldere ster precies achter het gat staat).
// Schijf: binnenrand bij de laatste stabiele baan (ISCO, 3 r_s), temperatuur T ∝ r^(−3/4)·(1 − √(r_in/r))^(1/4)
// (Shakura-Sunyaev / Novikov-Thorne zonder spin), Keplerbanen met v = c/2 bij de ISCO. Waargenomen frequentie:
// g = √(1 − 3M/r) / (1 + Ω·L_z/E) (Doppler + zwaartekrachtroodverschuiving); helderheid ∝ g³ (bundeling).
// De kleurtemperatuur is geschaald naar zichtbaar licht (de binnenrand straalt in werkelijkheid röntgenlicht) en
// de omloop is vertraagd getoond; de relativistische effecten gebruiken de echte snelheden.
import * as THREE from 'three';
import { SceneBase } from '../core/scene-base.js';
import { COMMON } from '../core/glsl/common.js';
import { FullscreenPass, fsMaterial } from '../core/fullscreen.js';
import { CameraPath, Track, smoothstep } from '../core/math.js';
import { RNG } from '../core/rng.js';
import { makeNoiseTexture } from '../core/noise3d.js';

const NOISE_N = 128;
const GEO_DIV = 2;       // geodeten op halve resolutie; sterren en melkweg op volle resolutie
const R_IN = 3.0;        // ISCO (r_s = 1)
const R_OUT = 15.0;
const T_PEAK = 6000;     // weergegeven piektemperatuur (K)
const T_HERO = 13.6;     // moment waarop een heldere ster achter het gat langs schuift
const HERO_OFF = 0.035;   // rad naast de exacte uitlijning (bijna-ring met twee heldere bogen)

const EXPO = new Track([[-2, 0.95], [6, 1.0], [14, 1.05], [20, 0.85], [26.5, 0.72]]);

// ---------------------------------------------------------------- geodeten + schijf (lage resolutie, 2 uitvoerbuffers)
const GEO_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
layout(location = 0) out vec4 oDisk;
layout(location = 1) out vec4 oDir;
${COMMON}
uniform highp sampler3D uNoise;
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uCamPos;
uniform float uTime, uLum, uOpac, uSpin, uBeam, uRfar, uHaze;
uniform vec2 uRes;

vec2 nz(vec3 p) { return texture(uNoise, p).rg; }
float sq(float x) { return x * x; }
const float RIN = ${R_IN.toFixed(3)};
const float ROUT = ${R_OUT.toFixed(3)};
const float RPK = ${((49 / 36) * R_IN).toFixed(4)};

// temperatuur relatief aan het maximum
float diskT(float r) {
  float f = max(1.0 - sqrt(RIN / r), 0.0) / (1.0 - sqrt(RIN / RPK));
  return pow(r / RPK, -0.75) * pow(f, 0.25);
}

// door differentiële (Kepler)rotatie uitgerekte slierten. Twee fasen worden overgevloeid zodat de
// afschuiving begrensd blijft (anders wordt het patroon oneindig fijn).
float pattern(float r, float phi, float tau, float o, float dl) {
  float om = uSpin * pow(r / RIN, -1.5);
  float u = (phi + om * tau) / TAU;
  float lr = log(r);
  vec2 a = nz(vec3(u * 3.0, lr * 0.9, o));
  vec2 b = nz(vec3(u * 9.0, lr * 3.2, o + 0.37));
  vec2 c = nz(vec3(u * 23.0, lr * 9.0, o + 0.71));
  float d = max(0.5 + 1.25 * a.x + dl * (0.6 * b.x + 0.32 * c.x), 0.0);
  // ringvormige verdichtingen en lege banen
  d *= 0.45 + 0.9 * smoothstep(-0.3, 0.3, a.y + 0.5 * b.y);
  return 0.12 + d;
}
float diskDens(float r, float phi, float dl) {
  const float P = 7.0;
  float t1 = fract(uTime / P), t2 = fract(uTime / P + 0.5);
  float w1 = 1.0 - abs(2.0 * t1 - 1.0);
  float d = w1 * pattern(r, phi, t1 * P, floor(uTime / P) * 0.173, dl)
          + (1.0 - w1) * pattern(r, phi, t2 * P, floor(uTime / P + 0.5) * 0.173 + 0.5, dl);
  // contrast terugwinnen na het overvloeien
  d = pow(d, 1.9);
  // heldere klonten die met de Keplersnelheid meedraaien (vlammen in de schijf)
  for (int k = 0; k < 7; k++) {
    float fk = float(k);
    float rk = RIN * 1.15 + 5.5 * fract(fk * 0.618 + 0.13);
    float pk = fk * 2.39996 - uSpin * pow(rk / RIN, -1.5) * uTime;
    float dp = mod(phi - pk + PI, TAU) - PI;
    d += (1.2 + 0.8 * fract(fk * 0.37)) * exp(-sq((r - rk) / 0.32) - sq(dp * rk / (1.1 + 0.4 * fract(fk * 0.71))));
  }
  // binnenrand (ISCO) en zachte buitenrand; binnen de ISCO valt dun gas spiraalsgewijs naar binnen
  float edge = smoothstep(RIN * 0.96, RIN * 1.1, r) + 0.035 * smoothstep(1.4, RIN, r) * (1.0 - smoothstep(RIN * 0.96, RIN * 1.1, r));
  return d * edge * (1.0 - smoothstep(ROUT * 0.45, ROUT, r));
}

vec3 accel(vec3 x, float h2) {
  float r2 = dot(x, x);
  return -1.5 * h2 * x / (r2 * r2 * sqrt(r2));
}

vec3 viewRay(vec2 uv) {
  vec4 vp = uInvProj * vec4(uv * 2.0 - 1.0, -1.0, 1.0);
  return normalize((uCamWorld * vec4(vp.xyz / vp.w, 0.0)).xyz);
}
// volgt één straal; geeft schijflicht + doorlaatbaarheid, en de ontsnappingsrichting (w = 1 als ontsnapt)
vec4 trace(vec3 rd, out vec4 dirOut) {
  vec3 x = uCamPos, v = rd;
  vec3 hv = cross(x, v);
  float h2 = dot(hv, hv);
  float rc = length(x);
  // L_z/E van het foton: h gedeeld door de snelheid op oneindig (v²/2 − h²/2r³ is behouden)
  float by = hv.y / sqrt(max(1.0 - h2 / (rc * rc * rc), 0.05));
  vec3 acc = vec3(0.0);
  float Tr = 1.0;
  float esc = 0.0;
  float swept = 0.0;
  for (int i = 0; i < 300; i++) {
    float r = length(x);
    float dt = clamp(0.085 * r, 0.02, 6.0);
    vec3 k1v = accel(x, h2), k1x = v;
    vec3 k2v = accel(x + 0.5 * dt * k1x, h2), k2x = v + 0.5 * dt * k1v;
    vec3 k3v = accel(x + 0.5 * dt * k2x, h2), k3x = v + 0.5 * dt * k2v;
    vec3 k4v = accel(x + dt * k3x, h2), k4x = v + dt * k3v;
    vec3 xn = x + dt / 6.0 * (k1x + 2.0 * k2x + 2.0 * k3x + k4x);
    vec3 vn = v + dt / 6.0 * (k1v + 2.0 * k2v + 2.0 * k3v + k4v);
    if (x.y * xn.y <= 0.0 && x.y != xn.y) {
      float f = x.y / (x.y - xn.y);
      vec3 p = mix(x, xn, f);
      float rr = length(p.xz);
      if (rr > 1.4 && rr < ROUT) {
        float phi = atan(p.z, p.x);
        // hogere-orde beelden (straal al > π rond het gat) zijn sterk samengedrukt: fijne details weglaten
        float dens = diskDens(rr, phi, 1.0 - smoothstep(1.9, 2.7, swept));
        if (dens > 1e-3) {
          float Om = sqrt(0.5 / (rr * rr * rr));
          float g = sqrt(max(1.0 - 1.5 / rr, 0.02)) / (1.0 + Om * by);
          float Tt = diskT(max(rr, RIN * 1.001));
          if (rr < RIN) Tt = diskT(RIN * 1.15) * 0.7;
          vec3 col = blackbody(${T_PEAK.toFixed(1)} * Tt * g);
          float I = uLum * pow(Tt, 4.0) * pow(g, uBeam);
          float al = clamp(uOpac * dens, 0.0, 0.97);
          acc += Tr * col * I * min(dens, 2.5);
          Tr *= 1.0 - al;
        }
      }
    }
    // ijle corona boven en onder de schijf
    {
      vec3 pm = 0.5 * (x + xn);
      float rc2 = length(pm.xz);
      float H = 0.07 * rc2 + 0.05;
      float zc = pm.y / H;
      if (abs(zc) < 4.0 && rc2 > RIN * 0.9 && rc2 < ROUT) {
        float Om = sqrt(0.5 / (rc2 * rc2 * rc2));
        float g = sqrt(max(1.0 - 1.5 / rc2, 0.02)) / (1.0 + Om * by);
        float Tt = diskT(max(rc2, RIN * 1.05));
        float prof = exp(-0.5 * zc * zc) * smoothstep(RIN * 0.9, RIN * 1.3, rc2) * (1.0 - smoothstep(ROUT * 0.4, ROUT, rc2));
        acc += Tr * blackbody(${T_PEAK.toFixed(1)} * Tt * g) * (uHaze * pow(Tt, 4.0) * pow(g, uBeam) * prof * length(xn - x) / H);
      }
    }
    swept += length(cross(x, xn)) / (length(x) * length(xn));
    x = xn; v = vn;
    float rn = length(x);
    if (rn < 1.0) break;
    if (rn > uRfar && dot(x, v) > 0.0) { esc = 1.0; break; }
    if (Tr < 0.01) break;
  }
  dirOut = vec4(esc > 0.5 ? normalize(v) : vec3(0.0), esc);
  return vec4(acc, Tr);
}

void main() {
  vec3 rd = viewRay(vUv);
  vec4 dir;
  vec4 c = trace(rd, dir);
  // rond de kritische impactparameter (b ≈ 3√3/2 r_s: fotonring en hogere-orde beelden) 2×2 extra stralen
  vec3 hv = cross(uCamPos, rd);
  float rc = length(uCamPos);
  float bimp = sqrt(dot(hv, hv) / max(1.0 - dot(hv, hv) / (rc * rc * rc), 0.05));
  if (abs(bimp - 2.65) < 0.45) {
    vec4 dd;
    vec2 px = 1.0 / uRes;
    c += trace(viewRay(vUv + px * vec2(-0.25, -0.25)), dd);
    c += trace(viewRay(vUv + px * vec2(0.25, -0.25)), dd);
    c += trace(viewRay(vUv + px * vec2(-0.25, 0.25)), dd);
    c += trace(viewRay(vUv + px * vec2(0.25, 0.25)), dd);
    c *= 0.2;
  }
  oDisk = c;
  oDir = dir;
}`;

// ---------------------------------------------------------------- volle resolutie: sterren, melkweg, schijf
const COMP_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
${COMMON}
uniform highp sampler3D uNoise;
uniform sampler2D uDisk, uDir;
uniform vec2 uLoRes;
uniform float uPix, uStarB, uGal;
uniform vec3 uGalN, uGalC, uHeroDir;
uniform float uHeroB;
vec2 nz(vec3 p) { return texture(uNoise, p).rg; }
float sq(float x) { return x * x; }

vec4 cubic(float v) {
  vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
  vec4 s = n * n * n;
  float x = s.x, y = s.y - 4.0 * s.x, z = s.z - 4.0 * s.y + 6.0 * s.x;
  return vec4(x, y, z, 6.0 - x - y - z) * (1.0 / 6.0);
}
vec4 bicubic(sampler2D tex, vec2 uv, vec2 res) {
  vec2 texel = 1.0 / res;
  vec2 st = uv * res - 0.5;
  vec2 i = floor(st), f = fract(st);
  vec4 xc = cubic(f.x), yc = cubic(f.y);
  vec4 c = i.xxyy + vec2(-0.5, 1.5).xyxy;
  vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
  vec4 off = (c + vec4(xc.yw, yc.yw) / s) * texel.xxyy;
  vec4 s0 = texture(tex, off.xz), s1 = texture(tex, off.yz), s2 = texture(tex, off.xw), s3 = texture(tex, off.yw);
  float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
  return mix(mix(s3, s2, sx), mix(s1, s0, sx), sy);
}

// kubusvlak-raster met per cel hooguit één ster
vec3 faceDir(int f, vec2 uv) {
  return f == 0 ? vec3(1.0, uv.x, uv.y) : f == 1 ? vec3(-1.0, uv.x, uv.y) : f == 2 ? vec3(uv.x, 1.0, uv.y)
       : f == 3 ? vec3(uv.x, -1.0, uv.y) : f == 4 ? vec3(uv.x, uv.y, 1.0) : vec3(uv.x, uv.y, -1.0);
}
vec3 starLayer(vec3 d, float N, float dens, float fluxScale, float meanF, int seed, float fw) {
  vec3 ad = abs(d);
  int f; vec2 uv;
  if (ad.x >= ad.y && ad.x >= ad.z) { f = d.x > 0.0 ? 0 : 1; uv = d.yz / ad.x; }
  else if (ad.y >= ad.z) { f = d.y > 0.0 ? 2 : 3; uv = d.xz / ad.y; }
  else { f = d.z > 0.0 ? 4 : 5; uv = d.xy / ad.z; }
  vec2 g = (uv * 0.5 + 0.5) * N;
  ivec2 c0 = ivec2(floor(g));
  float cell = 2.0 / N;
  float sig = 0.5 * fw;
  float far = smoothstep(0.3, 0.9, fw / cell);
  vec3 col = vec3(0.0);
  if (far < 0.999) {
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      ivec2 c = c0 + ivec2(i, j);
      if (c.x < 0 || c.y < 0 || c.x >= int(N) || c.y >= int(N)) continue;
      vec3 h = hashi3(ivec3(c, f + seed * 8));
      if (h.z > dens) continue;
      vec3 h2 = hashi3(ivec3(c, f + seed * 8 + 97));
      vec2 sp = (vec2(c) + 0.1 + 0.8 * h.xy) / N * 2.0 - 1.0;
      vec3 sd = normalize(faceDir(f, sp));
      vec3 dd = d - sd;
      float F = fluxScale * min(pow(max(h2.x, 1e-4), -1.0 / 1.35), 400.0);
      float T = h2.y < 0.3 ? mix(7000.0, 26000.0, h2.z * h2.z) : mix(3000.0, 6800.0, h2.z);
      col += blackbody(T) * F * exp(-dot(dd, dd) / (2.0 * sig * sig)) * (uPix * uPix) / (sig * sig);
    }
  }
  // sterk verkleind (vlak bij de fotonring): gemiddelde helderheid i.p.v. losse sterren
  float avg = dens * meanF * fluxScale / (cell * cell) * 6.2832 * uPix * uPix;
  return mix(col, vec3(1.0, 0.95, 0.9) * avg, far);
}

vec3 galaxy(vec3 d) {
  float lat = dot(d, uGalN);
  vec3 q = d * 0.5 + 0.5;
  vec2 a = nz(q * 0.6 + vec3(0.11, 0.53, 0.29));
  vec2 b = nz(q * 1.7 + vec3(0.41, 0.07, 0.83));
  vec2 c = nz(q * 4.3 + vec3(0.77, 0.31, 0.19));
  float cen = exp(-pow(acos(clamp(dot(d, uGalC), -1.0, 1.0)) / 0.55, 2.0));
  float w = 0.09 + 0.05 * cen + 0.03 * a.y;
  float band = exp(-sq(lat / w)) * (0.55 + 0.6 * a.x + 0.3 * b.x + 0.15 * c.x);
  float bulge = cen * exp(-sq(lat / (0.16 + 0.04 * a.x)));
  // stoflanen langs het midden
  float lane = exp(-sq((lat - 0.01 * b.y) / (0.022 + 0.012 * a.y))) * smoothstep(-0.2, 0.35, b.x + 0.6 * c.y);
  float dust = 1.0 - 0.85 * clamp(lane + 0.4 * smoothstep(0.1, 0.5, c.x) * exp(-sq(lat / 0.05)), 0.0, 1.0);
  vec3 col = vec3(0.78, 0.8, 0.9) * band + vec3(1.0, 0.82, 0.6) * bulge * 1.6;
  col += vec3(0.5, 0.6, 0.9) * 0.05 * exp(-sq(lat / 0.45));
  return col * dust;
}

void main() {
  vec4 dk = bicubic(uDisk, vUv, uLoRes);
  // escaperichting: handmatig bilineair op float32 (alleen ontsnapte stralen tellen mee)
  vec2 st = vUv * uLoRes - 0.5;
  ivec2 i0 = ivec2(floor(st));
  vec2 fr = fract(st);
  ivec2 mx = ivec2(uLoRes) - 1;
  vec4 t00 = texelFetch(uDir, clamp(i0, ivec2(0), mx), 0);
  vec4 t10 = texelFetch(uDir, clamp(i0 + ivec2(1, 0), ivec2(0), mx), 0);
  vec4 t01 = texelFetch(uDir, clamp(i0 + ivec2(0, 1), ivec2(0), mx), 0);
  vec4 t11 = texelFetch(uDir, clamp(i0 + ivec2(1, 1), ivec2(0), mx), 0);
  vec4 w = vec4((1.0 - fr.x) * (1.0 - fr.y), fr.x * (1.0 - fr.y), (1.0 - fr.x) * fr.y, fr.x * fr.y) * vec4(t00.w, t10.w, t01.w, t11.w);
  float m = w.x + w.y + w.z + w.w;
  vec3 d = t00.xyz * w.x + t10.xyz * w.y + t01.xyz * w.z + t11.xyz * w.w;
  d = m > 1e-5 ? normalize(d) : vec3(0.0, 0.0, 1.0);
  float fw = max(length(fwidth(d)), uPix * 0.9);
  vec3 sky = vec3(0.0);
  if (m > 1e-5) {
    sky += starLayer(d, 46.0, 0.4, 1.0, 9.0, 1, fw) * uStarB;
    sky += starLayer(d, 140.0, 0.4, 0.12, 9.0, 2, fw) * uStarB;
    sky += starLayer(d, 420.0, 0.4, 0.008, 9.0, 3, fw) * uStarB;
    sky += galaxy(d) * uGal;
    // heldere ster achter het gat (Einsteinring bij uitlijning)
    vec3 dh = d - uHeroDir;
    float sg = 0.5 * fw;
    sky += vec3(0.8, 0.88, 1.0) * uHeroB * exp(-dot(dh, dh) / (2.0 * sg * sg)) * (uPix * uPix) / (sg * sg);
  }
  vec3 col = dk.rgb + clamp(dk.a, 0.0, 1.0) * sky * clamp(m, 0.0, 1.0);
  gl_FragColor = vec4(col, 1.0);
}`;

export default class BlackHoleScene extends SceneBase {
  async init() {
    const rng = this.rng;
    const nt = makeNoiseTexture(new RNG(rng.u32()), NOISE_N);
    this.noiseTex = nt.tex;
    const camU = () => ({ uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() } });
    this.geo = new FullscreenPass(fsMaterial(GEO_FRAG, {
      ...camU(), uNoise: { value: this.noiseTex }, uTime: { value: 0 }, uLum: { value: 1 }, uOpac: { value: 0.8 }, uSpin: { value: 1 },
      uBeam: { value: 3 }, uRfar: { value: 100 }, uHaze: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) },
    }, { glslVersion: THREE.GLSL3 }));
    this.comp = new FullscreenPass(fsMaterial(COMP_FRAG, {
      uNoise: { value: this.noiseTex }, uDisk: { value: null }, uDir: { value: null }, uLoRes: { value: new THREE.Vector2(1, 1) },
      uPix: { value: 0.001 }, uStarB: { value: 1 }, uGal: { value: 1 }, uGalN: { value: new THREE.Vector3(0, 1, 0) },
      uGalC: { value: new THREE.Vector3(1, 0, 0) }, uHeroDir: { value: new THREE.Vector3(0, 0, -1) }, uHeroB: { value: 0 },
    }));

    // ---------------- camera: van ver weg naar binnen, langs de schijf en dan erboven
    const sph = (d, az, el) => [d * Math.cos(el) * Math.sin(az), d * Math.sin(el), d * Math.cos(el) * Math.cos(az)];
    this.path = new CameraPath({
      pos: [[-1.4, sph(95, 0.85, 0.2)], [3, sph(72, 0.95, 0.16)], [8, sph(44, 1.15, 0.1)], [T_HERO, sph(27, 1.45, 0.055)],
        [18.5, sph(19, 1.82, 0.12)], [22.5, sph(14.5, 2.15, 0.25)], [26.5, sph(12, 2.4, 0.33)]],
      look: [[-1.4, [0, 0, 0]], [26.5, [0, 0, 0]]],
      fov: [[-1.4, 27], [8, 34], [T_HERO, 44], [20, 52], [26.5, 56]],
      roll: [[-1.4, 0.05], [10, -0.06], [18, 0.04], [26.5, -0.05]],
      drift: 0.003, driftSpeed: 0.15, seed: 77, startVel: 'linear', endVel: 'linear',
    });
    // de heldere ster staat (bijna) recht achter het gat gezien vanaf de camera op T_HERO
    const ch = this.path.sample(T_HERO).pos;
    const ln = Math.hypot(...ch);
    const back = ch.map((v) => -v / ln);
    const side = [back[2], 0, -back[0]];
    const ls = Math.hypot(...side);
    this.heroDir = new THREE.Vector3(...back.map((v, i) => v + HERO_OFF * (side[i] / ls * 0.8 + (i === 1 ? 0.6 : 0)))).normalize();
    // melkwegband schuin achter het gat langs op t ≈ 6 s
    const c6 = this.path.sample(6).pos;
    const b6 = new THREE.Vector3(...c6).normalize().negate();
    this.galN = new THREE.Vector3().crossVectors(b6, new THREE.Vector3(0.42, 1, 0.15).normalize()).normalize();
    this.galC = b6.clone().applyAxisAngle(this.galN, 0.35).normalize();
  }

  resize(w, h) {
    super.resize(w, h);
    this.rtGeo?.dispose();
    this.gw = Math.max(2, Math.round(w / GEO_DIV));
    this.gh = Math.max(2, Math.round(h / GEO_DIV));
    this.rtGeo = new THREE.WebGLRenderTarget(this.gw, this.gh, {
      count: 2, type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
    });
    for (const t of this.rtGeo.textures) { t.colorSpace = THREE.NoColorSpace; }
    this.rtGeo.textures[1].minFilter = this.rtGeo.textures[1].magFilter = THREE.NearestFilter;
  }

  cameraAt(lt) {
    const pose = this.path.sample(lt);
    pose.focus = Math.hypot(...pose.pos);
    pose.aperture = 0;
    pose.near = 0.05;
    return pose;
  }

  render(ctx) {
    const { renderer, target, lt, shutter } = ctx;
    this.setupCamera(lt, shutter);
    const cam = this.camera;
    const gu = this.geo.material.uniforms;
    gu.uInvProj.value.copy(cam.projectionMatrixInverse);
    gu.uCamWorld.value.copy(cam.matrixWorld);
    gu.uCamPos.value.copy(cam.position);
    gu.uTime.value = lt;
    gu.uLum.value = 1.1;
    gu.uOpac.value = 0.75;
    gu.uSpin.value = (2 * Math.PI) / 3.2; // omlooptijd bij de ISCO in beeld: 3,2 s
    gu.uBeam.value = 3.0;
    gu.uHaze.value = 0.018;
    gu.uRes.value.set(this.gw, this.gh);
    gu.uRfar.value = Math.max(2 * cam.position.length(), 80);
    renderer.setRenderTarget(this.rtGeo);
    renderer.render(this.geo.scene, ORTHO);

    const cu = this.comp.material.uniforms;
    cu.uDisk.value = this.rtGeo.textures[0];
    cu.uDir.value = this.rtGeo.textures[1];
    cu.uLoRes.value.set(this.gw, this.gh);
    cu.uPix.value = (2 * Math.tan((cam.fov * Math.PI) / 360)) / this.h;
    cu.uStarB.value = 0.26;
    cu.uGal.value = 0.022;
    cu.uGalN.value.copy(this.galN);
    cu.uGalC.value.copy(this.galC);
    cu.uHeroDir.value.copy(this.heroDir);
    cu.uHeroB.value = 140 * smoothstep(5, 9, lt);
    this.comp.render(renderer, target);
  }

  grade(lt) {
    return {
      exposure: EXPO.at(lt),
      bloom: 0.2,
      halation: 0.1,
      streak: 0.0,
      streakThreshold: 60.0,
      streakTint: [0.85, 0.92, 1.0],
      punch: 0.35,
      saturation: 1.08,
      contrast: 0.12,
      lift: [0.0, 0.0, 0.002],
      shadowTint: [1.0, 0.98, 1.04],
      highTint: [1.03, 1.0, 0.95],
      vignette: 0.4,
      grain: 0.045,
      aberration: 0.002,
    };
  }

  dispose() {
    super.dispose();
    this.rtGeo?.dispose();
    this.noiseTex?.dispose();
    this.geo?.material.dispose();
    this.comp?.material.dispose();
  }
}

const ORTHO = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
