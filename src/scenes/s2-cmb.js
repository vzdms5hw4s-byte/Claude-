// Scène 2 · Eerste atomen, kosmische achtergrondstraling, donkere tijdperken (0:20–0:40)
// Oranje plasmamist (3000 K) waarin fotonen zigzaggen → recombinatie: de mist trekt op en het licht
// vliegt rechtdoor → de camera trekt terug: het oppervlak van laatste verstrooiing als bol, eerst in
// ware kleur, dan in valse kleuren (verschillen van 1 op 100.000, sterk overdreven) → roodverschuiving
// naar het infrarood → de donkere tijdperken: neutraal gas klontert samen in het donker.
import * as THREE from 'three';
import { SceneBase } from '../core/scene-base.js';
import { COMMON } from '../core/glsl/common.js';
import { SPLAT_VERT, SPLAT_FRAG, pointGeometry, quadSplatGeometry, ADDITIVE } from '../core/glsl/splat.js';
import { FullscreenPass, fsMaterial, makeTarget } from '../core/fullscreen.js';
import { Simplex3 } from '../core/noise.js';
import { CameraPath, Track, ease, smoothstep, clamp, blackbodyRGB } from '../core/math.js';

const R = 10; // straal van het oppervlak van laatste verstrooiing
const SHELL_W = 0.055; // relatieve dikte van de gloeiende schil
const N_PHOTON = 2600;
const N_GAS = 240000;

// ---------------------------------------------------------------- tijdlijn (lokale tijd)
const FOG = new Track([[-2, 1], [2.0, 1], [6.6, 0.25], [8.4, 0]]);
const CLEAR = new Track([[-2, -0.7], [2.0, -0.7], [6.4, 1.3]], ease.inOutSine);
const SKY = new Track([[-2, 0.25], [2.5, 0.25], [6.5, 0.24], [12, 0.24], [15.5, 1.2], [17.5, 1.5], [22, 1.5]]);
const PHOT = new Track([[-2, 0.45], [2.0, 0.5], [4.2, 1.0], [6.8, 1.0], [8.6, 0]]);
const TEMP = new Track([[-2, 3000], [13.0, 3000], [15.6, 1700], [18.5, 1350], [20.8, 1000]], ease.inOutSine);
const MAP = new Track([[8.6, 0], [8.8, 1], [13.0, 1], [14.2, 0]]);
const SWEEP = new Track([[8.8, -1.15], [11.6, 1.15]], ease.inOutSine);
const TRUEAMP = new Track([[6, 0.05], [8.6, 0.22], [13, 0.2], [15, 0.12]]);
const GAS = new Track([[12.5, 0], [15.5, 0.6], [18, 1], [22, 1]]);
const GASP = new Track([[14.5, 0], [17.5, 1], [22, 1.15]]);

const CMB_GLSL = /* glsl */ `
// Anisotropie van de achtergrondstraling: gauss-achtig veld met een spectrum dat lijkt op het echte
// (plateau op grote schaal, een piek bij vlekjes van ~1°, gedempte staart) — op een kleinere hoekschaal.
float cmbField(vec3 n) {
  float s = 0.8 * snoise(n * 1.6 + vec3(1.7, 9.2, 3.3));
  s += 0.7 * snoise(n * 3.3 + vec3(7.1, 2.4, 5.9));
  s += 0.65 * snoise(n * 6.5 + vec3(3.9, 6.6, 1.2));
  s += 0.75 * snoise(n * 13.0 + vec3(5.5, 3.1, 8.4));
  s += 0.95 * snoise(n * 26.0 + vec3(2.2, 7.7, 4.6));
  s += 0.45 * snoise(n * 52.0 + vec3(9.3, 1.8, 6.1));
  s += 0.15 * snoise(n * 104.0 + vec3(4.4, 5.2, 2.9));
  return s * 0.7;
}
// Kleurenschaal zoals op de bekende Planck-kaarten (sRGB-stops → lineair)
vec3 planckMap(float x) {
  x = clamp(x * 0.5 + 0.5, 0.0, 1.0);
  vec3 c;
  if (x < 0.18) c = mix(vec3(0.03, 0.07, 0.45), vec3(0.08, 0.32, 0.92), x / 0.18);
  else if (x < 0.36) c = mix(vec3(0.08, 0.32, 0.92), vec3(0.45, 0.78, 1.0), (x - 0.18) / 0.18);
  else if (x < 0.5) c = mix(vec3(0.45, 0.78, 1.0), vec3(1.0, 0.95, 0.86), (x - 0.36) / 0.14);
  else if (x < 0.64) c = mix(vec3(1.0, 0.95, 0.86), vec3(1.0, 0.72, 0.3), (x - 0.5) / 0.14);
  else if (x < 0.82) c = mix(vec3(1.0, 0.72, 0.3), vec3(0.93, 0.3, 0.05), (x - 0.64) / 0.18);
  else c = mix(vec3(0.93, 0.3, 0.05), vec3(0.42, 0.04, 0.02), (x - 0.82) / 0.18);
  return pow(c, vec3(2.2));
}
`;

// ---------------------------------------------------------------- volumetrische pass (kwart resolutie)
const FOG_FRAG = /* glsl */ `
precision highp float;
${COMMON}
${CMB_GLSL}
in vec2 vUv;
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uCamPos;
uniform float uTime, uR, uShellW;
uniform float uFog, uClear, uFogAbs;
uniform vec3 uFogCol, uFogHot;
uniform float uShellFront, uShellBack, uMapAmt;
uniform vec3 uShellCol;
uniform float uGas, uGasEmit, uGasAbs;
uniform vec3 uGasCol;
uniform mat3 uGlobeRot;

vec2 sphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd), c = dot(ro, ro) - r * r, h = b * b - c;
  if (h < 0.0) return vec2(1e9, -1e9);
  h = sqrt(h);
  return vec2(-b - h, -b + h);
}
vec3 shellEmit(vec3 ro, vec3 rd, float t0, float t1) {
  if (t1 <= t0) return vec3(0.0);
  vec3 n = normalize(ro + rd * (0.5 * (t0 + t1)));
  float f = cmbField(uGlobeRot * n);
  return uShellCol * max(1.0 + uMapAmt * f, 0.0) * (t1 - t0);
}
// oerplasma (zoals aan het eind van scène 1) met opklaringsdrempel
float plasma(vec3 x, out float hot) {
  vec3 q = x * 0.115;
  vec3 wq = q * 1.9 + swirl(q * 1.6, uTime * 0.25) * 0.55;
  float n1 = vnoise(wq + vec3(0.0, 0.0, uTime * 0.06));
  float n2 = vnoise(wq * 2.7 - vec3(uTime * 0.05));
  float n3 = vnoise(wq * 6.3 + vec3(uTime * 0.11, 0.0, 0.0));
  float ridge = clamp(1.0 - abs(n1 * 0.8 + n2 * 0.3 + n3 * 0.12) * 1.9, 0.0, 1.0);
  float big = smoothstep(-0.45, 0.55, vnoise(q * 0.95 + vec3(3.7, 1.1, uTime * 0.03)));
  float r2 = ridge * ridge, r6 = r2 * r2 * r2;
  float dens = mix(0.5 * (0.45 + 0.55 * big), (0.0006 + 3.6 * r6 + 0.015 * r2) * (0.25 + 0.75 * big), 0.72);
  float keep = 0.5 + 0.5 * (n1 * 0.6 + n2 * 0.4) + 0.55 * ridge;
  dens *= smoothstep(uClear, uClear + 0.4, keep);
  hot = r6;
  return dens;
}
// neutraal gas in de donkere tijdperken: klonten en slierten
float gasDens(vec3 x) {
  vec3 q = x * 0.3 + vec3(5.1, 2.7, 8.3);
  vec3 w = vec3(vnoise(q * 0.5 + 3.1), vnoise(q * 0.5 + 7.7), vnoise(q * 0.5 + 1.9));
  q += w * 0.8;
  float c = 0.55 * vnoise(q) + 0.3 * vnoise(q * 2.1 + 9.4) + 0.15 * vnoise(q * 4.3 + 2.2);
  return smoothstep(0.02, 0.42, c);
}

void main() {
  vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
  vec3 ro = uCamPos;
  vec3 L = vec3(0.0);
  float tr = 1.0;
  vec2 so = sphere(ro, rd, uR * (1.0 + uShellW));
  vec2 si = sphere(ro, rd, uR);
  if (so.y > 0.0) {
    float a0 = max(so.x, 0.0), a1 = so.y;
    if (si.y > 0.0 && si.x < si.y) {
      float b0 = max(si.x, 0.0), b1 = si.y;
      L += shellEmit(ro, rd, a0, b0) * uShellFront;
      if (uFog > 0.001 || uGas > 0.001) {
        const int N = 32;
        float span = min(b1 - b0, 2.4 * uR);
        float dt = span / float(N);
        float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        for (int i = 0; i < N; i++) {
          vec3 x = ro + rd * (b0 + (float(i) + jit) * dt);
          vec3 em = vec3(0.0);
          float ab = 0.0;
          if (uFog > 0.001) {
            float hot;
            float d = plasma(x, hot) * uFog;
            em += mix(uFogCol, uFogHot, clamp(hot * 0.6, 0.0, 1.0)) * d;
            ab += d * uFogAbs;
          }
          if (uGas > 0.001) {
            float g = gasDens(x) * uGas;
            em += uGasCol * g * uGasEmit;
            ab += g * uGasAbs;
          }
          L += tr * em * dt;
          tr *= exp(-ab * dt);
          if (tr < 0.01) break;
        }
      }
      L += tr * shellEmit(ro, rd, b1, a1) * uShellBack;
    } else {
      L += shellEmit(ro, rd, a0, a1) * uShellFront;
    }
  }
  gl_FragColor = vec4(L, 1.0);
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

// ---------------------------------------------------------------- de bol van laatste verstrooiing
const GLOBE_VERT = /* glsl */ `
out vec3 vN;
out vec3 vW;
void main() {
  vN = normal;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const GLOBE_FRAG = /* glsl */ `
precision highp float;
${COMMON}
${CMB_GLSL}
in vec3 vN;
in vec3 vW;
uniform vec3 uCamPos, uTrueCol, uSweepAxis;
uniform mat3 uGlobeRot;
uniform float uOpacity, uMap, uSweep, uScan, uTrueAmp, uMapBright;
void main() {
  vec3 m = uGlobeRot * normalize(vN);
  float f = cmbField(m);
  vec3 vd = normalize(uCamPos - vW);
  float mu = max(dot(normalize(vW), vd), 0.0);
  // ware kleur: gloeiende plasmaschil (rand iets helderder); valse kleur: kaart op een bol (rand donkerder)
  vec3 trueC = uTrueCol * max(1.0 + uTrueAmp * f, 0.0) * mix(1.45, 0.95, pow(mu, 0.5));
  float s = dot(normalize(vN), uSweepAxis);
  float rev = 1.0 - smoothstep(uSweep - 0.01, uSweep + 0.01, s);
  vec3 mapC = planckMap(f) * uMapBright * mix(0.5, 1.0, pow(mu, 0.45));
  vec3 col = mix(trueC, mapC, uMap * rev);
  float line = exp(-pow((s - uSweep) / 0.006, 2.0)) + 0.25 * exp(-pow((s - uSweep) / 0.04, 2.0));
  col += vec3(0.85, 0.93, 1.0) * uScan * line * uMapBright * 0.9;
  gl_FragColor = vec4(col * uOpacity, 1.0);
}`;

// ---------------------------------------------------------------- fotonen (lichtsporen)
const PHOT_VERT = /* glsl */ `
#define SPLAT_STREAK
${COMMON}
${SPLAT_VERT}
in vec4 aData;
uniform float uWalkL, uRate, uSpeed, uTrailB, uTrailF, uPhot, uFogK, uDecA, uDecB;
uniform vec3 uPhotCol;

vec3 walkPt(float seed, float k) { return hash33(vec3(seed * 97.31, k, 4.7)) * 2.0 - 1.0; }
vec3 photonPos(vec3 H, float seed, float t, out float freeAmt) {
  float td = mix(uDecA, uDecB, fract(seed * 13.7 + 0.31));
  float s = min(t, td) * uRate + seed * 50.0;
  float k = floor(s), f = s - k;
  vec3 a = walkPt(seed, k), b = walkPt(seed, k + 1.0);
  vec3 p = H + uWalkL * mix(a, b, f);
  freeAmt = 0.0;
  if (t > td) {
    vec3 d = b - a;
    p += d / max(length(d), 1e-4) * uSpeed * (t - td);
    freeAmt = smoothstep(0.0, 0.35, t - td);
  }
  return p;
}
void main() {
  vec3 H = aData.xyz;
  float seed = aData.w;
  float fr1, fr0;
  vec3 p1 = photonPos(H, seed, uTime1, fr1);
  float tl = mix(uTrailB, uTrailF, fr1);
  vec3 p0 = photonPos(H, seed, uTime1 - tl, fr0);
  Splat S = splatProject(p0, p1);
  float rW = 0.005 * (0.7 + 0.6 * fract(seed * 7.1));
  float rPx = splatPx(rW, S.z);
  float lenPx = length(S.s1 - S.s0);
  float b = uPhot * mix(0.35, 1.0, fr1) * (0.15 + 2.4 * pow(fract(seed * 3.7), 3.0));
  float E = b * (3.14159 * rPx * rPx + 2.5 * lenPx * max(rPx, 0.62));
  E *= exp(-S.z * uFogK) * smoothstep(0.15, 0.6, S.z);
  vec3 col = mix(uPhotCol, vec3(1.0, 0.93, 0.82), 0.35 * fr1);
  splatEmit(S, rW, col * E);
}`;
const PHOT_FRAG = /* glsl */ `
#define SPLAT_STREAK
#define SPLAT_TAIL 0.05
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

// ---------------------------------------------------------------- neutraal gas (deeltjes)
const GAS_VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aData;
in vec3 aVel;
uniform float uGasB, uD0, uD1;
uniform vec3 uGasTint;
void main() {
  vec3 w0 = position + aVel * uD0;
  vec3 w1 = position + aVel * uD1;
  Splat S = splatProject(w0, w1);
  float rW = 0.016 * aData.z;
  float rPx = splatPx(rW, S.z);
  float E = uGasB * aData.y * 3.14159 * max(rPx * rPx, 0.4);
  E *= smoothstep(0.3, 1.2, S.z) * exp(-S.z * 0.06);
  vec3 col = uGasTint * mix(vec3(1.0, 0.86, 0.8), vec3(0.8, 0.85, 1.0), aData.x);
  splatEmit(S, rW, col * E);
}`;
const GAS_FRAG = /* glsl */ `
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }`;

export default class CMB extends SceneBase {
  async init() {
    const rng = this.rng;
    const sx = new Simplex3(rng.u32());
    const U = this.U;

    // fotonen
    const pg = quadSplatGeometry(N_PHOTON);
    const pd = new Float32Array(N_PHOTON * 4);
    const p = [0, 0, 0];
    for (let i = 0; i < N_PHOTON; i++) {
      rng.inSphere(p);
      pd[i * 4] = p[0] * 7.5;
      pd[i * 4 + 1] = p[1] * 5.0;
      pd[i * 4 + 2] = p[2] * 7.5 - 2.0;
      pd[i * 4 + 3] = rng.next();
    }
    pg.setAttribute('aData', new THREE.InstancedBufferAttribute(pd, 4));
    Object.assign(U, {
      uWalkL: { value: 0.16 }, uRate: { value: 5.5 }, uSpeed: { value: 5.5 }, uTrailB: { value: 0.07 }, uTrailF: { value: 0.2 },
      uPhot: { value: 1 }, uFogK: { value: 0.3 }, uDecA: { value: 2.6 }, uDecB: { value: 5.6 },
      uPhotCol: { value: new THREE.Vector3(...blackbodyRGB(4300)) },
      uGasB: { value: 0 }, uD0: { value: 0 }, uD1: { value: 0 }, uGasTint: { value: new THREE.Vector3(1, 1, 1) },
    });
    this.photMat = new THREE.ShaderMaterial({ vertexShader: PHOT_VERT, fragmentShader: PHOT_FRAG, uniforms: U, ...ADDITIVE });
    this.photons = new THREE.Mesh(pg, this.photMat);
    this.photons.frustumCulled = false;

    // neutraal gas: klonterige verdeling binnen de bol, met een kleine val naar de dichtste delen
    const gg = pointGeometry(N_GAS);
    const gp = gg.attributes.position.array;
    const gdat = new Float32Array(N_GAS * 4);
    const gvel = new Float32Array(N_GAS * 3);
    const dens = (x, y, z) => {
      const q = [x * 0.3 + 5.1, y * 0.3 + 2.7, z * 0.3 + 8.3];
      const c = 0.55 * sx.noise(q[0], q[1], q[2]) + 0.3 * sx.noise(q[0] * 2.1 + 9.4, q[1] * 2.1, q[2] * 2.1) + 0.15 * sx.noise(q[0] * 4.3, q[1] * 4.3 + 2.2, q[2] * 4.3);
      return c;
    };
    let n = 0;
    while (n < N_GAS) {
      rng.inSphere(p);
      const x = p[0] * R * 0.97, y = p[1] * R * 0.97, z = p[2] * R * 0.97;
      const c = dens(x, y, z);
      const a = smoothstep(0.05, 0.5, c);
      if (rng.next() > a * a * 0.9 + 0.004) continue;
      gp[n * 3] = x; gp[n * 3 + 1] = y; gp[n * 3 + 2] = z;
      gdat[n * 4] = rng.next();
      gdat[n * 4 + 1] = 0.3 + 0.7 * a + (rng.chance(0.03) ? 1.2 : 0);
      gdat[n * 4 + 2] = 0.6 + rng.next() * 0.9;
      // gradiënt → beweging richting dichtere gebieden (zwaartekracht)
      const e = 0.15;
      const gx = dens(x + e, y, z) - dens(x - e, y, z), gy = dens(x, y + e, z) - dens(x, y - e, z), gz = dens(x, y, z + e) - dens(x, y, z - e);
      const gl = Math.hypot(gx, gy, gz) + 1e-6;
      const sp = 0.05 + 0.05 * rng.next();
      gvel[n * 3] = (gx / gl) * sp; gvel[n * 3 + 1] = (gy / gl) * sp; gvel[n * 3 + 2] = (gz / gl) * sp;
      n++;
    }
    gg.setAttribute('aData', new THREE.BufferAttribute(gdat, 4));
    gg.setAttribute('aVel', new THREE.BufferAttribute(gvel, 3));
    this.gasMat = new THREE.ShaderMaterial({ vertexShader: GAS_VERT, fragmentShader: GAS_FRAG, uniforms: U, ...ADDITIVE });
    this.gas = new THREE.Points(gg, this.gasMat);
    this.gas.frustumCulled = false;

    this.scene.add(this.photons);
    this.scene.add(this.gas);

    // bol
    this.globeScene = new THREE.Scene();
    this.globeMat = new THREE.ShaderMaterial({
      vertexShader: GLOBE_VERT, fragmentShader: GLOBE_FRAG,
      uniforms: {
        uCamPos: { value: new THREE.Vector3() }, uTrueCol: { value: new THREE.Vector3() },
        uSweepAxis: { value: new THREE.Vector3(1.0, 0.12, 0.3).normalize() },
        uGlobeRot: { value: new THREE.Matrix3() },
        uOpacity: { value: 0 }, uMap: { value: 0 }, uSweep: { value: -2 }, uScan: { value: 0 }, uTrueAmp: { value: 0.05 }, uMapBright: { value: 0.9 },
      },
      ...ADDITIVE,
      side: THREE.FrontSide,
    });
    this.globe = new THREE.Mesh(new THREE.SphereGeometry(R, 256, 128), this.globeMat);
    this.globe.frustumCulled = false;
    this.globeScene.add(this.globe);

    // volumetrisch
    this.fog = new FullscreenPass(fsMaterial(FOG_FRAG, {
      uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
      uTime: { value: 0 }, uR: { value: R }, uShellW: { value: SHELL_W },
      uFog: { value: 1 }, uClear: { value: -1 }, uFogAbs: { value: 0.2 },
      uFogCol: { value: new THREE.Vector3() }, uFogHot: { value: new THREE.Vector3() },
      uShellFront: { value: 0 }, uShellBack: { value: 1 }, uMapAmt: { value: 0.03 }, uShellCol: { value: new THREE.Vector3() },
      uGas: { value: 0 }, uGasEmit: { value: 0.0 }, uGasAbs: { value: 0.3 }, uGasCol: { value: new THREE.Vector3() },
      uGlobeRot: this.globeMat.uniforms.uGlobeRot,
    }));
    this.ups = new FullscreenPass(fsMaterial(UPS_FRAG, { uTex: { value: null }, uTexel: { value: new THREE.Vector2() } }, { ...ADDITIVE }));

    this.path = new CameraPath({
      pos: [[-2, [0, 0, 2.4]], [2.0, [0, 0.1, 1.2]], [4.4, [0.05, 0.2, 2.6]], [7.0, [0.6, 0.8, 15]], [8.8, [2.6, 2.0, 37]], [13.0, [14, 6.5, 41]], [15.2, [9.0, 3.6, 22]], [17.2, [3.4, 1.0, 8.4]], [22, [0.2, -0.4, 0.5]]],
      look: [[-2, [0, 0, -10]], [4.4, [0, 0, -8]], [7.0, [-1.0, 0, 0]], [8.8, [-5.5, -0.8, 0]], [13.0, [-8.0, -1.0, 0]], [15.2, [-1.5, -0.3, -1]], [17.2, [-2.0, -0.6, -6]], [22, [-4.0, -1.2, -12]]],
      fov: [[-2, 50], [4.4, 48], [8.0, 38], [12.5, 36], [15.5, 42], [18, 50], [22, 52]],
      roll: [[-2, 0.12], [3, 0.06], [9, -0.04], [14, 0.03], [22, -0.06]],
      drift: 0.01, driftSpeed: 0.12, seed: 23, startVel: 'linear', endVel: 'linear',
    });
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
    const d = Math.hypot(...pose.pos);
    pose.focus = d > R * 1.3 ? d - R * 0.6 : 2.5;
    pose.aperture = 0.0016;
    pose.near = 0.05;
    return pose;
  }

  render(ctx) {
    const { renderer, target, lt, shutter } = ctx;
    const U = this.U;
    this.setupCamera(lt, shutter);
    const cam = this.camera;
    const camDist = cam.position.length();

    // temperatuur en helderheid van het licht (Stefan-Boltzmann: ∝ T⁴)
    const T = TEMP.at(lt);
    const lum = Math.pow(T / 3000, 4);
    const tc = blackbodyRGB(T);
    const rot = new THREE.Matrix4().makeRotationY(0.6 + lt * 0.035).multiply(new THREE.Matrix4().makeRotationX(0.25));
    this.globeMat.uniforms.uGlobeRot.value.setFromMatrix4(rot);

    // bol
    const op = smoothstep(R * 1.08, R * 1.65, camDist);
    const gu = this.globeMat.uniforms;
    gu.uCamPos.value.copy(cam.position);
    gu.uOpacity.value = op;
    gu.uTrueCol.value.set(tc[0] * 0.44 * lum, tc[1] * 0.44 * lum, tc[2] * 0.44 * lum);
    gu.uMap.value = MAP.at(lt);
    gu.uSweep.value = SWEEP.at(lt);
    gu.uScan.value = smoothstep(8.8, 9.3, lt) * (1 - smoothstep(11.0, 11.6, lt));
    gu.uTrueAmp.value = TRUEAMP.at(lt);
    gu.uMapBright.value = 0.62;

    // volumetrisch
    const fu = this.fog.material.uniforms;
    fu.uInvProj.value.copy(cam.projectionMatrixInverse);
    fu.uCamWorld.value.copy(cam.matrixWorld);
    fu.uCamPos.value.copy(cam.position);
    fu.uTime.value = lt + 20;
    fu.uFog.value = FOG.at(lt) * 0.16;
    fu.uClear.value = CLEAR.at(lt);
    fu.uFogAbs.value = 0.34;
    const fc = blackbodyRGB(3000), fh = blackbodyRGB(4300);
    fu.uFogCol.value.set(...fc);
    fu.uFogHot.value.set(...fh);
    const sky = SKY.at(lt);
    fu.uShellCol.value.set(tc[0] * lum, tc[1] * lum, tc[2] * lum);
    fu.uShellBack.value = (1 - op) * sky * 1.1;
    fu.uShellFront.value = (0.13 - 0.05 * MAP.at(lt)) * op + 0.5 * (1 - op) * Math.min(sky, 1);
    fu.uMapAmt.value = 0.04 + 0.05 * smoothstep(6, 9, lt);
    fu.uGas.value = GAS.at(lt);
    fu.uGasEmit.value = 0.016;
    fu.uGasAbs.value = 0.75;
    fu.uGasCol.value.set(0.42, 0.42, 0.5);
    this.fog.render(renderer, this.rtFog, true);

    // fotonen en gas
    U.uPhot.value = PHOT.at(lt) * 0.4;
    U.uFogK.value = 0.32 * FOG.at(lt) + 0.09;
    U.uGasB.value = GASP.at(lt) * 0.007;
    U.uD0.value = Math.max(0, lt - shutter / 2 - 12);
    U.uD1.value = Math.max(0, lt + shutter / 2 - 12);
    const gt = blackbodyRGB(Math.max(T, 1400));
    U.uGasTint.value.set(0.5 + 0.5 * gt[0], 0.5 + 0.5 * gt[1], 0.5 + 0.5 * gt[2]);
    this.photons.visible = PHOT.at(lt) > 0.001;
    this.gas.visible = GASP.at(lt) > 0.001;

    // samenstellen
    renderer.setRenderTarget(target);
    if (op > 0.001) renderer.render(this.globeScene, cam);
    const uu = this.ups.material.uniforms;
    uu.uTex.value = this.rtFog.texture;
    uu.uTexel.value.set(1 / this.fw, 1 / this.fh);
    this.ups.render(renderer, target);
    renderer.setRenderTarget(target);
    renderer.render(this.scene, cam);
  }

  grade(lt) {
    const warm = 1 - smoothstep(5.5, 8.5, lt);
    const dark = smoothstep(13.5, 18, lt);
    const m3 = (a, b, c) => a.map((v, i) => v * warm + b[i] * (1 - warm) * (1 - dark) + c[i] * (1 - warm) * dark);
    return {
      exposure: 1.25 * warm + (1 - warm) * (1.05 * (1 - dark) + 1.15 * dark),
      bloom: 0.12 * warm + (1 - warm) * (0.11 * (1 - dark) + 0.06 * dark),
      halation: 0.11 * warm + (1 - warm) * 0.06,
      punch: 0.55 * warm + (1 - warm) * 0.4,
      saturation: 1.4 * warm + (1 - warm) * ((1.12 + 0.4 * (1 - MAP.at(lt))) * (1 - dark) + 0.95 * dark),
      contrast: 0.18 * warm + (1 - warm) * (0.16 * (1 - dark) + 0.12 * dark),
      lift: m3([0.002, -0.002, -0.006], [0.0, 0.0, 0.002], [0.0, 0.0, 0.003]),
      shadowTint: m3([1.08, 0.95, 0.84], [0.97, 0.98, 1.05], [0.98, 0.97, 1.04]),
      highTint: m3([1.05, 1.0, 0.9], [1.02, 1.0, 0.97], [1.03, 1.0, 0.96]),
      vignette: 0.36 + 0.08 * (1 - warm),
      grain: 0.045 + 0.012 * dark,
      aberration: 0.003,
    };
  }
}
