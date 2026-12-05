// Post-processing: bloom (mip-keten), anamorfe streep, overgangen, accumulatie, eindcompositie
// (AgX-tonemapping, grading, vignettering, chromatische aberratie, ondertitels, filmkorrel).
import * as THREE from 'three';
import { FullscreenPass, fsMaterial, makeTarget } from './fullscreen.js';
import { COMMON } from './glsl/common.js';

const ADD_BLEND = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneFactor,
  transparent: true,
};

// ---------------------------------------------------------------- Bloom
const DOWN_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uKaris;
vec3 s(vec2 o) { return texture(uSrc, vUv + o * uTexel).rgb; }
float w(vec3 c) { return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))); }
void main() {
  vec3 a = s(vec2(-2.0, 2.0)), b = s(vec2(0.0, 2.0)), c = s(vec2(2.0, 2.0));
  vec3 d = s(vec2(-2.0, 0.0)), e = s(vec2(0.0, 0.0)), f = s(vec2(2.0, 0.0));
  vec3 g = s(vec2(-2.0, -2.0)), h = s(vec2(0.0, -2.0)), i = s(vec2(2.0, -2.0));
  vec3 j = s(vec2(-1.0, 1.0)), k = s(vec2(1.0, 1.0)), l = s(vec2(-1.0, -1.0)), m = s(vec2(1.0, -1.0));
  vec3 col;
  if (uKaris > 0.5) {
    vec3 g0 = (a + b + d + e) * 0.25, g1 = (b + c + e + f) * 0.25, g2 = (d + e + g + h) * 0.25, g3 = (e + f + h + i) * 0.25, g4 = (j + k + l + m) * 0.25;
    float w0 = w(g0) * 0.125, w1 = w(g1) * 0.125, w2 = w(g2) * 0.125, w3 = w(g3) * 0.125, w4 = w(g4) * 0.5;
    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
  } else {
    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}`;

const UP_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uWeight;
vec3 s(vec2 o) { return texture(uSrc, vUv + o * uTexel).rgb; }
void main() {
  vec3 c = s(vec2(-1.0, 1.0)) + 2.0 * s(vec2(0.0, 1.0)) + s(vec2(1.0, 1.0))
         + 2.0 * s(vec2(-1.0, 0.0)) + 4.0 * s(vec2(0.0)) + 2.0 * s(vec2(1.0, 0.0))
         + s(vec2(-1.0, -1.0)) + 2.0 * s(vec2(0.0, -1.0)) + s(vec2(1.0, -1.0));
  gl_FragColor = vec4(c * (uWeight / 16.0), 1.0);
}`;

export class Bloom {
  constructor(levels = 7) {
    this.levels = levels;
    this.mips = [];
    this.down = new FullscreenPass(fsMaterial(DOWN_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uKaris: { value: 0 } }));
    this.up = new FullscreenPass(fsMaterial(UP_FRAG, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 1 } }, ADD_BLEND));
  }
  setSize(w, h) {
    this.mips.forEach((m) => m.dispose());
    this.mips = [];
    for (let i = 0; i < this.levels; i++) {
      const mw = Math.max(2, Math.round(w / 2 ** (i + 1)));
      const mh = Math.max(2, Math.round(h / 2 ** (i + 1)));
      this.mips.push(makeTarget(mw, mh));
    }
    this.w = w; this.h = h;
  }
  render(renderer, srcTex) {
    let src = srcTex, sw = this.w, sh = this.h;
    const du = this.down.material.uniforms;
    for (let i = 0; i < this.levels; i++) {
      du.uSrc.value = src;
      du.uTexel.value.set(1 / sw, 1 / sh);
      du.uKaris.value = i === 0 ? 1 : 0;
      this.down.render(renderer, this.mips[i]);
      src = this.mips[i].texture; sw = this.mips[i].width; sh = this.mips[i].height;
    }
    const uu = this.up.material.uniforms;
    for (let i = this.levels - 1; i > 0; i--) {
      uu.uSrc.value = this.mips[i].texture;
      uu.uTexel.value.set(1 / this.mips[i].width, 1 / this.mips[i].height);
      uu.uWeight.value = 1.0;
      this.up.render(renderer, this.mips[i - 1]);
    }
    return this.mips[0].texture;
  }
  get norm() { return 1 / this.levels; }
}

// ---------------------------------------------------------------- Anamorfe streep
const STREAK_PRE = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform float uThreshold;
void main() {
  vec3 c = texture(uSrc, vUv).rgb;
  float l = max(max(c.r, c.g), c.b);
  float k = max(l - uThreshold, 0.0) / max(l, 1e-4);
  gl_FragColor = vec4(c * k, 1.0);
}`;
const STREAK_BLUR = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform vec2 uStep;
void main() {
  vec3 c = texture(uSrc, vUv).rgb * 0.2;
  c += (texture(uSrc, vUv + uStep).rgb + texture(uSrc, vUv - uStep).rgb) * 0.17;
  c += (texture(uSrc, vUv + 2.0 * uStep).rgb + texture(uSrc, vUv - 2.0 * uStep).rgb) * 0.12;
  c += (texture(uSrc, vUv + 3.0 * uStep).rgb + texture(uSrc, vUv - 3.0 * uStep).rgb) * 0.07;
  c += (texture(uSrc, vUv + 4.0 * uStep).rgb + texture(uSrc, vUv - 4.0 * uStep).rgb) * 0.04;
  gl_FragColor = vec4(c, 1.0);
}`;

export class Streak {
  constructor() {
    this.pre = new FullscreenPass(fsMaterial(STREAK_PRE, { uSrc: { value: null }, uThreshold: { value: 4 } }));
    this.blur = new FullscreenPass(fsMaterial(STREAK_BLUR, { uSrc: { value: null }, uStep: { value: new THREE.Vector2() } }));
    this.a = null; this.b = null;
  }
  setSize(w, h) {
    this.a?.dispose(); this.b?.dispose();
    this.w = Math.max(2, Math.round(w / 4)); this.h = Math.max(2, Math.round(h / 8));
    this.a = makeTarget(this.w, this.h); this.b = makeTarget(this.w, this.h);
  }
  render(renderer, srcTex, threshold) {
    this.pre.material.uniforms.uSrc.value = srcTex;
    this.pre.material.uniforms.uThreshold.value = threshold;
    this.pre.render(renderer, this.a);
    let src = this.a, dst = this.b;
    const steps = [1, 4, 16, 48];
    for (const s of steps) {
      this.blur.material.uniforms.uSrc.value = src.texture;
      this.blur.material.uniforms.uStep.value.set(s / this.w, 0);
      this.blur.render(renderer, dst);
      [src, dst] = [dst, src];
    }
    return src.texture;
  }
}

// ---------------------------------------------------------------- Overgangen en accumulatie
const TRANSITION_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D uA, uB;
uniform float uW, uZoomA, uZoomB, uLensA, uFlash, uDip, uAspect;
uniform vec2 uLensCenter;
vec3 zoomSample(sampler2D t, vec2 uv, float amt) {
  if (amt <= 0.0) return texture(t, uv).rgb;
  vec3 s = vec3(0.0);
  vec2 d = uv - 0.5;
  for (int i = 0; i < 10; i++) {
    float k = 1.0 - amt * float(i) / 9.0;
    s += texture(t, 0.5 + d * k).rgb;
  }
  return s / 10.0;
}
void main() {
  vec2 uvA = vUv;
  if (uLensA > 0.0) {
    vec2 d = (vUv - uLensCenter) * vec2(uAspect, 1.0);
    float r = max(length(d), 1e-4);
    // puntlens: beta = theta - thetaE^2/theta  (we samplen de bronpositie)
    float beta = r - uLensA * uLensA / r;
    vec2 src = d / r * beta;
    uvA = uLensCenter + src / vec2(uAspect, 1.0);
    uvA = abs(uvA);
    uvA = 1.0 - abs(1.0 - uvA);
  }
  vec3 a = zoomSample(uA, uvA, uZoomA);
  if (uLensA > 0.0) a *= smoothstep(uLensA * 0.9, uLensA * 1.4, length((vUv - uLensCenter) * vec2(uAspect, 1.0)));
  vec3 b = zoomSample(uB, vUv, uZoomB);
  vec3 c = mix(a, b, uW);
  c = c * (1.0 - uDip) + vec3(uFlash);
  gl_FragColor = vec4(c, 1.0);
}`;

const ACCUM_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform sampler2D uSrc;
uniform float uWeight;
void main() { gl_FragColor = vec4(texture(uSrc, vUv).rgb * uWeight, 1.0); }`;

export class Compositor {
  constructor() {
    this.trans = new FullscreenPass(fsMaterial(TRANSITION_FRAG, {
      uA: { value: null }, uB: { value: null }, uW: { value: 0 }, uZoomA: { value: 0 }, uZoomB: { value: 0 },
      uLensA: { value: 0 }, uFlash: { value: 0 }, uDip: { value: 0 }, uAspect: { value: 1 }, uLensCenter: { value: new THREE.Vector2(0.5, 0.5) },
    }));
    this.copy = new FullscreenPass(fsMaterial(ACCUM_FRAG, { uSrc: { value: null }, uWeight: { value: 1 } }));
    this.accum = new FullscreenPass(fsMaterial(ACCUM_FRAG, { uSrc: { value: null }, uWeight: { value: 1 } }, ADD_BLEND));
  }
}

// ---------------------------------------------------------------- Eindcompositie
const FINAL_FRAG = /* glsl */ `
precision highp float;
${COMMON}
in vec2 vUv;
uniform sampler2D uHdr, uBloom, uStreak, uCaptions;
uniform vec2 uOutRes;
uniform vec4 uActive;
uniform float uExposure, uBloomStrength, uBloomNorm, uHalation, uStreakStrength, uPunch;
uniform vec3 uStreakTint;
uniform float uSaturation, uContrast;
uniform vec3 uLift, uGamma, uGain, uShadowTint, uHighTint;
uniform float uVignette, uGrain, uGrainSize, uAberration, uFade, uFrame, uCaptionAlpha;

const mat3 LIN_SRGB_TO_REC2020 = mat3(vec3(0.6274, 0.0691, 0.0164), vec3(0.3293, 0.9195, 0.0880), vec3(0.0433, 0.0113, 0.8956));
const mat3 LIN_REC2020_TO_SRGB = mat3(vec3(1.6605, -0.1246, -0.0182), vec3(-0.5876, 1.1329, -0.1006), vec3(-0.0728, -0.0083, 1.1187));
const mat3 AGX_INSET = mat3(vec3(0.856627153315983, 0.137318972929847, 0.11189821299995), vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903), vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
const mat3 AGX_OUTSET = mat3(vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826), vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294), vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
vec3 agxContrast(vec3 x) {
  vec3 x2 = x * x, x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agx(vec3 c, float punch) {
  const float minEv = -12.47393, maxEv = 4.026069;
  c = LIN_SRGB_TO_REC2020 * c;
  c = AGX_INSET * c;
  c = max(c, 1e-10);
  c = clamp((log2(c) - minEv) / (maxEv - minEv), 0.0, 1.0);
  c = agxContrast(c);
  // look: "punchy" mengbaar
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 p = pow(max(c, 0.0), vec3(mix(1.0, 1.35, punch)));
  float lp = dot(p, vec3(0.2126, 0.7152, 0.0722));
  c = lp + mix(1.0, 1.4, punch) * (p - lp);
  c = AGX_OUTSET * c;
  c = pow(max(vec3(0.0), c), vec3(2.2));
  c = LIN_REC2020_TO_SRGB * c;
  return clamp(c, 0.0, 1.0);
}
vec3 toSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float vnoise2(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i), b = hash12(i + vec2(1.0, 0.0)), c = hash12(i + vec2(0.0, 1.0)), d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
void main() {
  vec2 px = gl_FragCoord.xy;
  vec2 uv = (px - uActive.xy) / uActive.zw;
  bool inside = uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0;
  vec3 col = vec3(0.0);
  float lum = 0.0;
  if (inside) {
    vec2 cc = uv - 0.5;
    float aspect = uActive.z / uActive.w;
    float r = length(cc * vec2(aspect, 1.0)) / length(vec2(aspect, 1.0) * 0.5);
    vec2 off = cc * uAberration * r * r;
    vec3 hdr = vec3(texture(uHdr, uv - off).r, texture(uHdr, uv).g, texture(uHdr, uv + off).b);
    vec3 bloom = texture(uBloom, uv).rgb * uBloomNorm;
    vec3 streak = texture(uStreak, uv).rgb;
    col = mix(hdr, bloom, uBloomStrength);
    col += bloom * uHalation * vec3(1.0, 0.36, 0.14);
    col += streak * uStreakTint * uStreakStrength;
    col *= uExposure;
    col *= 1.0 - uVignette * pow(clamp(r, 0.0, 1.0), 2.4);
    col = agx(col, uPunch);
    // grading (display-lineair)
    col = col * uGain + uLift * (1.0 - col);
    col = pow(max(col, 0.0), 1.0 / uGamma);
    float l = luma(col);
    col *= mix(uShadowTint, uHighTint, smoothstep(0.03, 0.5, l));
    col = mix(vec3(luma(col)), col, uSaturation);
    vec3 sc = clamp(col, 0.0, 1.0);
    col = mix(col, sc * sc * (3.0 - 2.0 * sc), uContrast);
    col *= 1.0 - uFade;
    lum = luma(col);
  }
  vec3 s = toSrgb(col);
  // ondertitels (premultiplied, sRGB)
  vec4 cap = texture(uCaptions, px / uOutRes) * uCaptionAlpha;
  s = s * (1.0 - cap.a) + cap.rgb;
  if (inside) {
    // filmkorrel: twee octaven value-noise, verse seed per frame
    float seed = uFrame * 0.6180339 + 0.123;
    vec2 o1 = vec2(hash11(seed), hash11(seed + 7.31)) * 4096.0;
    vec2 o2 = vec2(hash11(seed + 3.17), hash11(seed + 11.9)) * 4096.0;
    float g = vnoise2(px / uGrainSize + o1) * 0.7 + vnoise2(px / (uGrainSize * 0.5) + o2) * 0.3 - 0.5;
    float gc = vnoise2(px / uGrainSize + o2 + 51.0) - 0.5;
    float amp = uGrain * (0.22 + 0.78 * smoothstep(0.0, 0.18, lum)) * (1.0 - 0.55 * lum);
    s += amp * (g + vec3(0.12, -0.04, 0.1) * gc);
  }
  // dither tegen banding
  float dz = hash12(px + fract(uFrame * 0.731) * 97.0) + hash12(px + 31.7 + fract(uFrame * 0.317) * 59.0) - 1.0;
  s += dz / 255.0;
  gl_FragColor = vec4(clamp(s, 0.0, 1.0), 1.0);
}`;

export const DEFAULT_GRADE = {
  exposure: 1.0,
  bloom: 0.06,
  halation: 0.0,
  streak: 0.0,
  streakThreshold: 6.0,
  streakTint: [0.55, 0.7, 1.0],
  punch: 0.35,
  saturation: 1.0,
  contrast: 0.0,
  lift: [0, 0, 0],
  gamma: [1, 1, 1],
  gain: [1, 1, 1],
  shadowTint: [1, 1, 1],
  highTint: [1, 1, 1],
  vignette: 0.32,
  grain: 0.035,
  grainSize: 1.3,
  aberration: 0.0025,
  fade: 0,
};

export function blendGrades(list) {
  // list: [{grade, w}] — gewogen gemiddelde van alle parameters
  const out = {};
  let wsum = 0;
  for (const { w } of list) wsum += w;
  for (const key of Object.keys(DEFAULT_GRADE)) {
    const d = DEFAULT_GRADE[key];
    if (Array.isArray(d)) {
      out[key] = [0, 0, 0];
      for (const { grade, w } of list) {
        const v = grade[key] ?? d;
        for (let j = 0; j < 3; j++) out[key][j] += (v[j] * w) / wsum;
      }
    } else {
      out[key] = 0;
      for (const { grade, w } of list) out[key] += ((grade[key] ?? d) * w) / wsum;
    }
  }
  return out;
}

export class FinalPass {
  constructor() {
    const v3 = (a) => new THREE.Vector3(...a);
    this.pass = new FullscreenPass(fsMaterial(FINAL_FRAG, {
      uHdr: { value: null }, uBloom: { value: null }, uStreak: { value: null }, uCaptions: { value: null },
      uOutRes: { value: new THREE.Vector2() }, uActive: { value: new THREE.Vector4() },
      uExposure: { value: 1 }, uBloomStrength: { value: 0.06 }, uBloomNorm: { value: 1 / 7 }, uHalation: { value: 0 },
      uStreakStrength: { value: 0 }, uStreakTint: { value: v3([1, 1, 1]) }, uPunch: { value: 0.35 },
      uSaturation: { value: 1 }, uContrast: { value: 0 },
      uLift: { value: v3([0, 0, 0]) }, uGamma: { value: v3([1, 1, 1]) }, uGain: { value: v3([1, 1, 1]) },
      uShadowTint: { value: v3([1, 1, 1]) }, uHighTint: { value: v3([1, 1, 1]) },
      uVignette: { value: 0.3 }, uGrain: { value: 0.03 }, uGrainSize: { value: 1.3 }, uAberration: { value: 0.002 },
      uFade: { value: 0 }, uFrame: { value: 0 }, uCaptionAlpha: { value: 1 },
    }));
  }
  apply(g) {
    const u = this.pass.material.uniforms;
    u.uExposure.value = g.exposure;
    u.uBloomStrength.value = g.bloom;
    u.uHalation.value = g.halation;
    u.uStreakStrength.value = g.streak;
    u.uStreakTint.value.set(...g.streakTint);
    u.uPunch.value = g.punch;
    u.uSaturation.value = g.saturation;
    u.uContrast.value = g.contrast;
    u.uLift.value.set(...g.lift);
    u.uGamma.value.set(...g.gamma);
    u.uGain.value.set(...g.gain);
    u.uShadowTint.value.set(...g.shadowTint);
    u.uHighTint.value.set(...g.highTint);
    u.uVignette.value = g.vignette;
    u.uGrain.value = g.grain;
    u.uGrainSize.value = g.grainSize;
    u.uAberration.value = g.aberration;
    u.uFade.value = g.fade;
  }
}
