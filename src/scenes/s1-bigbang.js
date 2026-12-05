// Scène 1 · De oerknal (0:00–0:20)
// Duisternis → speldenprik → flits → inflatie → uitdijend, afkoelend plasma met schokgolven
// (akoestische golven in het oerplasma) → oranje gloeiende mist (3000 K) als overgang naar scène 2.
import * as THREE from 'three';
import { SceneBase } from '../core/scene-base.js';
import { COMMON } from '../core/glsl/common.js';
import { SPLAT_VERT, SPLAT_FRAG, pointGeometry, ADDITIVE } from '../core/glsl/splat.js';
import { FullscreenPass, fsMaterial, makeTarget } from '../core/fullscreen.js';
import { Simplex3 } from '../core/noise.js';
import { CameraPath, Track, ease, smoothstep, clamp, blackbodyRGB } from '../core/math.js';
import { smoothNoise1 } from '../core/rng.js';

const N_PLASMA = 700000;
const N_SPARK = 40000;
const N_SHELL = 6;

export function scaleFactor(lt) {
  const x = Math.max(0, lt - 1.5);
  return 0.012 + 7.2 * (1 - Math.exp(-x / 0.3)) + 2.5 * Math.sqrt(x);
}

// Visuele temperatuur (K) — logaritmisch afkoelend naar 3000 K (recombinatie)
const TEMP = new Track([[0, 42000], [1.5, 42000], [3.5, 24000], [8, 15000], [13, 11500], [15.5, 9000], [17, 6300], [18.2, 4600], [19.5, 3600], [21, 3000]], ease.inOutSine);
const BRIGHT = new Track([[0, 0], [1.5, 0], [1.62, 0.75, ease.outCubic], [3, 0.36], [8, 0.24], [12, 0.18], [16, 0.07], [20, 0.025]]);
const FOG = new Track([[0, 0], [1.5, 0], [1.6, 9, ease.outCubic], [2.4, 4.4], [4, 3.0], [8, 2.7], [13, 3.0], [15.5, 6.0], [16.6, 11.0], [17.6, 15.5], [18.6, 18.5], [21, 25.0]]);
const CONTRAST = new Track([[0, 1], [11.5, 1], [17.5, 0.66], [21, 0.56]]);
const COREHOT = new Track([[0, 4], [1.6, 4], [4, 2.2], [9, 0.6], [14, 0]]);
const FOGABS = new Track([[0, 0.5], [5, 1.4], [12, 2.0], [17, 2.0], [21, 1.4]]);
const SPARKS = new Track([[0, 0], [12.5, 0], [14, 1], [17.5, 1], [19.5, 0]]);
const CORE = new Track([[0, 0], [0.35, 0], [1.1, 0.6, ease.inCubic], [1.44, 6.0, ease.inExpo], [1.5, 500, ease.inExpo], [1.58, 70, ease.outCubic], [2.1, 4, ease.outCubic], [3.0, 0, ease.outCubic]]);

const VERT = /* glsl */ `
${COMMON}
${SPLAT_VERT}
in vec4 aData;
uniform float uA0, uA1, uTemp, uBright, uSpark, uSize, uFogK, uNearFade, uCore, uShellW, uMaxPx;
uniform vec4 uShells[${N_SHELL}];
uniform float uShellA[${N_SHELL}];

vec3 plasmaPos(vec3 q, float a, float t, float seed) {
  vec3 w = swirl(q * 2.4 + seed * 2.0, t * 0.32) * 0.045 + swirl(q * 7.5 + 3.1, t * 0.55) * 0.011;
  return (q + w) * a;
}

void main() {
  vec3 q = position;
  float seed = aData.x, type = aData.w;
  if (type > 1.5) {
    // kern van de flits
    Splat S = splatProject(vec3(0.0), vec3(0.0));
    splatEmit(S, 0.001, vec3(0.78, 0.86, 1.0) * uCore);
    return;
  }
  vec3 w0 = plasmaPos(q, uA0, uTime0, seed);
  vec3 w1 = plasmaPos(q, uA1, uTime1, seed);
  Splat S = splatProject(w0, w1);
  float shell = 0.0;
  for (int k = 0; k < ${N_SHELL}; k++) {
    float d = length(q - uShells[k].xyz) - uShells[k].w;
    shell += uShellA[k] * exp(-d * d / (uShellW * uShellW));
  }
  float a = 0.5 * (uA0 + uA1);
  float T = uTemp * (1.0 + 0.22 * aData.y) * (1.0 + 0.3 * shell);
  vec3 col = blackbody(T);
  float rW = uSize * aData.z * a;
  float b;
  if (type < 0.5) {
    float rank = seed > 0.972 ? 2.2 : 0.2;
    b = uBright * rank * (0.2 + aData.y * aData.y * 1.8) * (1.0 + 3.0 * shell);
  } else {
    // nucleosynthese-vonkjes: kort oplichtende kernen
    float ph = fract(uTime * (0.35 + 0.5 * seed) + seed * 17.13);
    float on = smoothstep(0.0, 0.008, ph) * (1.0 - smoothstep(0.01, 0.035, ph));
    b = uSpark * on * 5.0;
    rW *= 0.28;
    col = mix(col, vec3(1.0, 0.92, 0.75), 0.5);
  }
  rW = min(rW, uMaxPx * S.z / uPxScale);
  float rPx = splatPx(rW, S.z);
  float E = b * 3.14159 * rPx * rPx;
  float edge = length(q);
  E *= 1.0 - smoothstep(0.8, 1.0, edge) * (1.0 - min(shell, 1.0));
  E *= exp(-S.z * uFogK) * smoothstep(uNearFade * 0.25, uNearFade, S.z);
  splatEmit(S, rW, col * E);
}
`;

const FRAG = /* glsl */ `
${SPLAT_FRAG}
void main() { gl_FragColor = vec4(splatShade(), 1.0); }
`;

// Volumetrische plasmagloed (kwart resolutie): emissie + absorptie, schokschillen, kerngloed.
const FOG_FRAG = /* glsl */ `
precision highp float;
${COMMON}
in vec2 vUv;
uniform mat4 uInvProj, uCamWorld;
uniform vec3 uCamPos, uBaseCol, uHotCol, uCoolCol;
uniform float uA, uTime, uFogBright, uFogAbs, uCoreGlow, uShellW, uContrast, uCoreHot, uFlashes;
uniform vec4 uShells[${N_SHELL}];
uniform float uShellA[${N_SHELL}];
void main() {
  vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
  vec3 ro = uCamPos;
  vec3 L = vec3(0.0);
  float R = uA * 1.1;
  float b = dot(ro, rd), c = dot(ro, ro) - R * R, h = b * b - c;
  if (h > 0.0 && uFogBright > 0.0) {
    h = sqrt(h);
    float t0 = max(-b - h, 0.0), t1 = -b + h;
    if (t1 > 0.0) {
      const int N = 30;
      float dt = (t1 - t0) / float(N);
      float dq = dt / uA;
      float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      float tr = 1.0;
      for (int i = 0; i < N; i++) {
        vec3 x = ro + rd * (t0 + (float(i) + jit) * dt);
        vec3 q = x / uA;
        float r = length(q);
        float base = 1.0 - smoothstep(0.2, 1.06 + 0.12 * vnoise(q * 3.3 + 7.7), r);
        vec3 wq = q * 1.9 + swirl(q * 1.6, uTime * 0.25) * 0.55;
        float n1 = vnoise(wq + vec3(0.0, 0.0, uTime * 0.06));
        float n2 = vnoise(wq * 2.7 - vec3(uTime * 0.05));
        float n3 = vnoise(wq * 6.3 + vec3(uTime * 0.11, 0.0, 0.0));
        float ridge = clamp(1.0 - abs(n1 * 0.8 + n2 * 0.3 + n3 * 0.12) * 1.9, 0.0, 1.0);
        float r2 = ridge * ridge;
        float r6 = r2 * r2 * r2;
        float big = smoothstep(-0.45, 0.55, vnoise(q * 0.95 + vec3(3.7, 1.1, uTime * 0.03)));
        float dens = base * mix(0.5 * (0.45 + 0.55 * big), (0.0006 + 3.6 * r6 + 0.015 * r2) * (0.25 + 0.75 * big), uContrast);
        float smoke = base * mix(0.55, 0.3 + 0.7 * (0.5 + 0.5 * n1), uContrast);
        float hot = 1.0 + uCoreHot * exp(-r * r / 0.1);
        float shell = 0.0;
        for (int k = 0; k < ${N_SHELL}; k++) {
          float d = length(q - uShells[k].xyz) - uShells[k].w;
          shell += uShellA[k] * exp(-d * d / (uShellW * uShellW * 2.2));
        }
        vec3 tint = mix(uCoolCol, uBaseCol, smoothstep(0.15, 0.7, ridge));
        vec3 em = mix(tint, uHotCol, clamp(shell * 0.5 + r6 * 0.5 + (hot - 1.0) * 0.3, 0.0, 1.0)) * (dens * hot * (1.0 + 2.5 * shell) + shell * (1.0 + 1.5 * ridge) * step(r, 1.1));
        L += tr * em * dq;
        tr *= exp(-smoke * uFogAbs * dq);
        if (tr < 0.01) break;
      }
      L *= uFogBright;
    }
  }
  // nucleosynthese: zachte lichtflitsen op willekeurige plekken in het plasma
  if (uFlashes > 0.0) {
    for (int k = 0; k < 24; k++) {
      float fk = float(k);
      vec3 hp = hash33(vec3(fk * 1.37, 4.1, 9.7));
      float rate = 0.9 + hp.z * 0.9;
      float ph = fract(uTime * rate + hp.x * 7.31);
      float cyc = floor(uTime * rate + hp.x * 7.31);
      vec3 cp = (hash33(vec3(fk, cyc, 3.3)) * 2.0 - 1.0) * 0.55 * uA;
      vec3 d = cp - ro;
      float along = dot(d, rd);
      if (along <= 0.0) continue;
      float perp2 = max(dot(d, d) - along * along, 0.0);
      float rad = 0.03 * uA * (0.6 + 0.8 * ph);
      float pulse = smoothstep(0.0, 0.1, ph) * (1.0 - smoothstep(0.15, 0.6, ph));
      L += uHotCol * uFlashes * pulse * exp(-perp2 / (rad * rad)) * exp(-along * 0.12) * 1.0;
    }
  }
  // gloed rond de kern (flits)
  vec3 toC = normalize(-ro);
  float ang = acos(clamp(dot(rd, toC), -1.0, 1.0));
  L += vec3(0.8, 0.88, 1.0) * uCoreGlow * (0.06 / (ang * ang + 0.0009) + 0.8 * exp(-ang * 2.0));
  gl_FragColor = vec4(L, 1.0);
}`;

const UPS_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;
// bicubische (B-spline) bemonstering met 4 bilineaire taps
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

export default class BigBang extends SceneBase {
  async init() {
    const rng = this.rng;
    const sx = new Simplex3(rng.u32());
    const N = N_PLASMA + N_SPARK + 1;
    const geo = pointGeometry(N);
    const pos = geo.attributes.position.array;
    const data = new Float32Array(N * 4);
    const p = [0, 0, 0];
    let n = 0;
    // Filamentaire verdeling: rejection sampling op ruggengraat-ruis
    while (n < N_PLASMA) {
      rng.inSphere(p);
      const r = Math.hypot(p[0], p[1], p[2]);
      const wx = p[0] * 1.7 + 0.35 * sx.noise(p[0] * 1.2, p[1] * 1.2 + 5.1, p[2] * 1.2);
      const wy = p[1] * 1.7 + 0.35 * sx.noise(p[0] * 1.2 + 9.7, p[1] * 1.2, p[2] * 1.2 - 3.3);
      const wz = p[2] * 1.7 + 0.35 * sx.noise(p[0] * 1.2 - 4.4, p[1] * 1.2 + 2.2, p[2] * 1.2 + 8.8);
      const rid = sx.ridged(wx + 3.3, wy, wz, 3);
      const fall = 1 - smoothstep(0.7, 1.0, r);
      const dens = (0.003 + Math.pow(Math.min(rid, 1), 5.0)) * fall;
      if (rng.next() * 0.75 > dens) continue;
      pos[n * 3] = p[0]; pos[n * 3 + 1] = p[1]; pos[n * 3 + 2] = p[2];
      data[n * 4] = rng.next();
      data[n * 4 + 1] = clamp(Math.pow(rid, 1.5) * 1.1 + rng.normal() * 0.12, 0, 1.4);
      data[n * 4 + 2] = 0.55 + rng.next() * 0.9 + (rng.chance(0.02) ? 1.5 : 0);
      data[n * 4 + 3] = 0;
      n++;
    }
    while (n < N_PLASMA + N_SPARK) {
      rng.inSphere(p);
      pos[n * 3] = p[0] * 0.95; pos[n * 3 + 1] = p[1] * 0.95; pos[n * 3 + 2] = p[2] * 0.95;
      data[n * 4] = rng.next();
      data[n * 4 + 1] = rng.next();
      data[n * 4 + 2] = 0.6 + rng.next() * 0.6;
      data[n * 4 + 3] = 1;
      n++;
    }
    data[n * 4 + 3] = 2; // kern
    geo.setAttribute('aData', new THREE.BufferAttribute(data, 4));
    this.shells = this.makeShells();
    const U = this.U;
    Object.assign(U, {
      uA0: { value: 1 }, uA1: { value: 1 }, uTemp: { value: 40000 }, uBright: { value: 1 }, uSpark: { value: 0 },
      uSize: { value: 0.0032 }, uFogK: { value: 0.0 }, uNearFade: { value: 0.5 }, uCore: { value: 0 }, uMaxPx: { value: 3 },
      uShellW: { value: 0.03 },
      uShells: { value: Array.from({ length: N_SHELL }, () => new THREE.Vector4()) },
      uShellA: { value: new Array(N_SHELL).fill(0) },
    });
    this.mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: U, ...ADDITIVE });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.scene.add(this.points);

    this.fog = new FullscreenPass(fsMaterial(FOG_FRAG, {
      uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
      uCamPos: { value: new THREE.Vector3() }, uBaseCol: { value: new THREE.Vector3() }, uHotCol: { value: new THREE.Vector3() }, uCoolCol: { value: new THREE.Vector3() },
      uA: { value: 1 }, uTime: { value: 0 }, uFogBright: { value: 0 }, uFogAbs: { value: 1 }, uCoreGlow: { value: 0 }, uContrast: { value: 1 }, uCoreHot: { value: 0 }, uFlashes: { value: 0 },
      uShellW: U.uShellW, uShells: U.uShells, uShellA: U.uShellA,
    }));
    this.ups = new FullscreenPass(fsMaterial(UPS_FRAG, { uTex: { value: null }, uTexel: { value: new THREE.Vector2() } }, { ...ADDITIVE }));

    this.path = new CameraPath({
      pos: [[0, [0, 0.6, 24]], [1.5, [0, 0.58, 23.4]], [3.5, [0.3, 0.4, 19.5]], [6.2, [1.0, -0.2, 12.0]], [9.5, [2.0, -0.7, 6.4]], [13.5, [2.7, 0.1, 3.2]], [17.5, [2.5, 0.9, 1.2]], [22, [2.0, 1.4, -0.6]]],
      look: [[0, [0, 0, 0]], [3, [0, 0, 0]], [7, [0.2, -0.1, -0.5]], [12, [-0.6, 0.25, -2.5]], [17, [-1.2, 0.55, -4.0]], [22, [-1.6, 0.8, -5.0]]],
      fov: [[0, 36], [3, 40], [10, 46], [22, 50]],
      roll: [[0, 0], [6, -0.06], [14, 0.08], [22, 0.12]],
      drift: 0.012, driftSpeed: 0.12, seed: 11, endVel: 'linear',
    });
  }

  makeShells() {
    const rng = this.rng;
    // r(x) = r0 + v·tau·(1 − e^(−x/tau)): de hoofdschok loopt naar de rand van de vuurbal
    const shells = [
      { c: [0, 0, 0], t0: 1.5, r0: 0.55, v: 0.7, tau: 0.6, amp: 2.4, decay: 2.4 },
      { c: [0, 0, 0], t0: 1.62, r0: 0.25, v: 0.45, tau: 1.6, amp: 1.3, decay: 3.2 },
    ];
    for (let i = 0; i < N_SHELL - 2; i++) {
      const c = rng.inSphere().map((v) => v * 0.42);
      shells.push({ c, t0: 3.4 + i * 2.1 + rng.next() * 0.6, r0: 0, v: 0.1, tau: 30, amp: 1.0, decay: 5.5 });
    }
    return shells;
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
    // schok bij de oerknal
    const shake = 0.06 * smoothstep(1.48, 1.56, lt) * Math.exp(-Math.max(0, lt - 1.56) / 0.9);
    if (shake > 1e-4) {
      for (let k = 0; k < 3; k++) pose.look[k] += smoothNoise1(lt * 22 + k * 31.1, 77 + k) * shake * 6;
      pose.pos[1] += smoothNoise1(lt * 17, 99) * shake;
    }
    pose.focus = 3.2;
    pose.aperture = 0.0028;
    pose.near = 0.05;
    return pose;
  }

  updateShells(lt) {
    const U = this.U;
    this.shells.forEach((s, k) => {
      const x = lt - s.t0;
      const r = x > 0 ? s.r0 + s.v * s.tau * (1 - Math.exp(-x / s.tau)) : 0;
      const a = x > 0 ? s.amp * Math.exp(-x / s.decay) * smoothstep(0, 0.12, x) : 0;
      U.uShells.value[k].set(s.c[0], s.c[1], s.c[2], r);
      U.uShellA.value[k] = a;
    });
  }

  render(ctx) {
    const { renderer, target, lt, shutter } = ctx;
    const U = this.U;
    this.setupCamera(lt, shutter);
    U.uA0.value = scaleFactor(lt - shutter / 2);
    U.uA1.value = scaleFactor(lt + shutter / 2);
    const T = TEMP.at(lt);
    U.uTemp.value = T;
    U.uBright.value = BRIGHT.at(lt);
    U.uSpark.value = SPARKS.at(lt) * 0.25;
    U.uCore.value = CORE.at(lt) * 60;
    U.uFogK.value = 0.09 + 0.05 * smoothstep(8, 20, lt);
    U.uNearFade.value = 0.6;
    U.uMaxPx.value = 0.0026 * this.h;
    this.updateShells(lt);
    // mist
    const a = scaleFactor(lt);
    const fu = this.fog.material.uniforms;
    fu.uInvProj.value.copy(this.camera.projectionMatrixInverse);
    fu.uCamWorld.value.copy(this.camera.matrixWorld);
    fu.uCamPos.value.copy(this.camera.position);
    const bc = blackbodyRGB(T), hc = blackbodyRGB(T * 1.45);
    fu.uBaseCol.value.set(...bc);
    fu.uHotCol.value.set(...hc);
    // koele/dunne delen: vroeg violet-blauw, laat dieper rood-oranje (lagere temperatuur)
    const con = CONTRAST.at(lt), kc = 0.35 + 0.65 * (1 - con), wl = smoothstep(13.5, 17.5, lt);
    const cl = blackbodyRGB(T * 0.62);
    fu.uCoolCol.value.set(
      bc[0] * (0.78 + 0.22 * kc) * (1 - wl) + cl[0] * 0.88 * wl,
      bc[1] * (0.6 + 0.4 * kc) * (1 - wl) + cl[1] * 0.88 * wl,
      bc[2] * (1.05 - 0.05 * kc) * (1 - wl) + cl[2] * 0.88 * wl);
    fu.uA.value = a;
    fu.uTime.value = lt;
    fu.uFogBright.value = FOG.at(lt) * 0.16;
    fu.uFogAbs.value = FOGABS.at(lt);
    fu.uCoreGlow.value = CORE.at(lt) * 0.02;
    fu.uContrast.value = CONTRAST.at(lt);
    fu.uFlashes.value = SPARKS.at(lt);
    fu.uCoreHot.value = COREHOT.at(lt);
    this.fog.render(renderer, this.rtFog, true);
    // samenstellen: mist (opgeschaald) + deeltjes
    const uu = this.ups.material.uniforms;
    uu.uTex.value = this.rtFog.texture;
    uu.uTexel.value.set(1 / this.fw, 1 / this.fh);
    this.ups.render(renderer, target);
    renderer.setRenderTarget(target);
    renderer.render(this.scene, this.camera);
  }

  grade(lt) {
    const flash = smoothstep(1.45, 1.6, lt) * Math.exp(-Math.max(0, lt - 1.6) / 0.5);
    const late = smoothstep(14.0, 18.5, lt);
    const mixv = (a, b) => a.map((v, i) => v + (b[i] - v) * late);
    return {
      exposure: 0.95 + 0.3 * late,
      bloom: 0.07 + 0.35 * flash + 0.05 * late,
      halation: 0.05 + 0.25 * flash + 0.06 * late,
      streak: 0.12 * smoothstep(0.8, 1.5, lt) * (1 - smoothstep(1.7, 2.4, lt)),
      streakThreshold: 30.0,
      streakTint: [0.55, 0.72, 1.0],
      punch: 0.4 + 0.15 * late,
      saturation: 1.15 + 0.25 * late,
      contrast: 0.14 + 0.04 * late,
      lift: mixv([-0.004, -0.004, 0.0], [0.002, -0.002, -0.006]),
      shadowTint: mixv([0.93, 0.9, 1.12], [1.08, 0.95, 0.84]),
      highTint: mixv([1.04, 1.0, 0.93], [1.05, 1.0, 0.9]),
      vignette: 0.36,
      grain: 0.045,
      aberration: 0.003,
    };
  }
}
