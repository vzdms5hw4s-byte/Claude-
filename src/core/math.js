// Wiskunde-hulpjes: easing, keyframe-tracks en C1-continue camerapaden.
import * as THREE from 'three';
import { smoothNoise1 } from './rng.js';

export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const saturate = (x) => clamp(x, 0, 1);
export const smoothstep = (a, b, x) => { const t = saturate((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const smootherstep = (a, b, x) => { const t = saturate((x - a) / (b - a)); return t * t * t * (t * (t * 6 - 15) + 10); };
export const remap = (x, a, b, c, d) => c + (d - c) * saturate((x - a) / (b - a));
export const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export const ease = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inExpo: (t) => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10)),
  inOutExpo: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2),
  smooth: (t) => t * t * (3 - 2 * t),
  smoother: (t) => t * t * t * (t * (t * 6 - 15) + 10),
};

// Envelop: 0 → 1 (fade in) → 1 → 0 (fade out)
export function envelope(t, start, end, fadeIn = 0.5, fadeOut = 0.5) {
  if (t <= start || t >= end) return 0;
  const a = fadeIn > 0 ? smoothstep(start, start + fadeIn, t) : 1;
  const b = fadeOut > 0 ? 1 - smoothstep(end - fadeOut, end, t) : 1;
  return Math.min(a, b);
}

// Keyframe-track voor getallen of arrays: [[t, waarde, easing?], ...]
export class Track {
  constructor(keys, defaultEase = ease.inOutSine) {
    this.keys = keys;
    this.defaultEase = defaultEase;
  }
  at(t) {
    const k = this.keys;
    if (t <= k[0][0]) return k[0][1];
    if (t >= k[k.length - 1][0]) return k[k.length - 1][1];
    let i = 0;
    while (i < k.length - 2 && t > k[i + 1][0]) i++;
    const [t0, v0] = k[i];
    const [t1, v1, e] = k[i + 1];
    const f = (e || this.defaultEase)((t - t0) / (t1 - t0));
    if (Array.isArray(v0)) return v0.map((v, j) => lerp(v, v1[j], f));
    return lerp(v0, v1, f);
  }
}

// Cubic Hermite-spline met tijdknopen: C1-continu in de tijd (geen snelheidssprongen).
export class Spline3 {
  constructor(keys, { startVel = 'zero', endVel = 'zero' } = {}) {
    // keys: [[t, [x,y,z]], ...]
    this.t = keys.map((k) => k[0]);
    this.p = keys.map((k) => k[1]);
    const n = keys.length;
    this.m = this.p.map((_, i) => {
      if (i === 0) {
        if (startVel === 'zero' || n < 2) return [0, 0, 0];
        return this.p[1].map((v, j) => (v - this.p[0][j]) / (this.t[1] - this.t[0]));
      }
      if (i === n - 1) {
        if (endVel === 'zero') return [0, 0, 0];
        return this.p[i].map((v, j) => (v - this.p[i - 1][j]) / (this.t[i] - this.t[i - 1]));
      }
      return this.p[i + 1].map((v, j) => (v - this.p[i - 1][j]) / (this.t[i + 1] - this.t[i - 1]));
    });
  }
  at(t, out = [0, 0, 0]) {
    const T = this.t, P = this.p, M = this.m, n = T.length;
    if (t <= T[0]) { out[0] = P[0][0] + M[0][0] * (t - T[0]); out[1] = P[0][1] + M[0][1] * (t - T[0]); out[2] = P[0][2] + M[0][2] * (t - T[0]); return out; }
    if (t >= T[n - 1]) { const d = t - T[n - 1]; out[0] = P[n - 1][0] + M[n - 1][0] * d; out[1] = P[n - 1][1] + M[n - 1][1] * d; out[2] = P[n - 1][2] + M[n - 1][2] * d; return out; }
    let i = 0;
    while (i < n - 2 && t > T[i + 1]) i++;
    const h = T[i + 1] - T[i];
    const s = (t - T[i]) / h;
    const s2 = s * s, s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
    for (let j = 0; j < 3; j++) out[j] = h00 * P[i][j] + h10 * h * M[i][j] + h01 * P[i + 1][j] + h11 * h * M[i + 1][j];
    return out;
  }
}

// Camerapad: positie + kijkpunt als splines, fov/roll als tracks, plus subtiele "handheld" drift.
export class CameraPath {
  constructor({ pos, look, fov = [[0, 45]], roll = [[0, 0]], drift = 0, driftSpeed = 0.15, seed = 1, startVel = 'zero', endVel = 'zero' }) {
    this.pos = new Spline3(pos, { startVel, endVel });
    this.look = new Spline3(look, { startVel, endVel });
    this.fov = new Track(fov);
    this.roll = new Track(roll);
    this.drift = drift;
    this.driftSpeed = driftSpeed;
    this.seed = seed;
  }
  sample(t) {
    const p = this.pos.at(t, [0, 0, 0]);
    const l = this.look.at(t, [0, 0, 0]);
    if (this.drift > 0) {
      const s = this.driftSpeed, d = this.drift;
      const dist = Math.hypot(l[0] - p[0], l[1] - p[1], l[2] - p[2]);
      l[0] += smoothNoise1(t * s, this.seed) * d * dist;
      l[1] += smoothNoise1(t * s * 0.9 + 17.3, this.seed + 1) * d * dist;
      l[2] += smoothNoise1(t * s * 1.1 + 41.7, this.seed + 2) * d * dist;
    }
    return { pos: p, look: l, fov: this.fov.at(t), roll: this.roll.at(t) };
  }
}

const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
// Zet een THREE.PerspectiveCamera volgens een pose {pos, look, fov, roll, up?}.
export function applyPose(camera, pose, aspect) {
  camera.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
  _up.set(0, 1, 0);
  if (pose.up) _up.set(pose.up[0], pose.up[1], pose.up[2]);
  if (pose.roll) {
    _fwd.set(pose.look[0] - pose.pos[0], pose.look[1] - pose.pos[1], pose.look[2] - pose.pos[2]).normalize();
    _up.applyAxisAngle(_fwd, pose.roll);
  }
  camera.up.copy(_up);
  camera.lookAt(pose.look[0], pose.look[1], pose.look[2]);
  camera.fov = pose.fov;
  if (aspect) camera.aspect = aspect;
  if (pose.near) camera.near = pose.near;
  if (pose.far) camera.far = pose.far;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

// Blackbody-kleur (CIE-chromaticiteit via Kim et al. 2002 → lineaire sRGB, max-genormaliseerd).
export function blackbodyRGB(T) {
  T = clamp(T, 1000, 40000);
  const Tc = Math.max(T, 1667);
  let x;
  if (Tc <= 4000) x = -0.2661239e9 / Tc ** 3 - 0.2343589e6 / Tc ** 2 + 0.8776956e3 / Tc + 0.17991;
  else x = -3.0258469e9 / Tc ** 3 + 2.1070379e6 / Tc ** 2 + 0.2226347e3 / Tc + 0.24039;
  let y;
  if (Tc <= 2222) y = -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683;
  else if (Tc <= 4000) y = -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867;
  else y = 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  const X = x / y, Y = 1, Z = (1 - x - y) / y;
  let r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  let g = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  let b = 0.0557 * X - 0.204 * Y + 1.057 * Z;
  r = Math.max(r, 0); g = Math.max(g, 0); b = Math.max(b, 0);
  if (T < 1667) { const k = (T - 1000) / 667; g *= 0.6 + 0.4 * k; b *= k * k; }
  const m = Math.max(r, g, b);
  return [r / m, g / m, b / m];
}
