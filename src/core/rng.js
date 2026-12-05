// Deterministische random-generatoren. Alles in de film is afgeleid van SEED.
import { SEED } from './config.js';

export function hash32(x) {
  x = x >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15; x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function sceneSeed(name) {
  return hash32(SEED ^ hashString(name));
}

// sfc32: snel, goede statistiek, 128 bit state.
export class RNG {
  constructor(seed = SEED) {
    this.a = hash32(seed ^ 0x9e3779b9);
    this.b = hash32(seed + 0x6a09e667);
    this.c = hash32(seed ^ 0xbb67ae85);
    this.d = hash32(seed + 0x3c6ef372);
    for (let i = 0; i < 12; i++) this.u32();
    this._gauss = null;
  }
  u32() {
    let { a, b, c, d } = this;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    this.a = a; this.b = b; this.c = c; this.d = d;
    return t >>> 0;
  }
  next() { return this.u32() / 4294967296; }
  range(lo, hi) { return lo + (hi - lo) * this.next(); }
  int(n) { return Math.floor(this.next() * n); }
  chance(p) { return this.next() < p; }
  sign() { return this.next() < 0.5 ? -1 : 1; }
  normal() {
    if (this._gauss !== null) { const g = this._gauss; this._gauss = null; return g; }
    let u = 0, v = 0;
    while (u <= 1e-12) u = this.next();
    v = this.next();
    const r = Math.sqrt(-2 * Math.log(u));
    this._gauss = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  }
  onSphere(out = [0, 0, 0]) {
    const z = this.range(-1, 1);
    const a = this.range(0, Math.PI * 2);
    const s = Math.sqrt(1 - z * z);
    out[0] = s * Math.cos(a); out[1] = s * Math.sin(a); out[2] = z;
    return out;
  }
  inSphere(out = [0, 0, 0]) {
    this.onSphere(out);
    const r = Math.cbrt(this.next());
    out[0] *= r; out[1] *= r; out[2] *= r;
    return out;
  }
  // Exponentiële verdeling met schaal s
  exp(s = 1) { return -Math.log(1 - this.next() * 0.999999) * s; }
  // Machtwet tussen lo en hi met exponent k (p(x) ~ x^k)
  powerLaw(lo, hi, k) {
    const u = this.next();
    if (Math.abs(k + 1) < 1e-6) return lo * Math.pow(hi / lo, u);
    const a = Math.pow(lo, k + 1), b = Math.pow(hi, k + 1);
    return Math.pow(a + (b - a) * u, 1 / (k + 1));
  }
}

// Gladde 1D-ruis (value noise met quintic interpolatie) voor camerabewegingen.
export function smoothNoise1(x, seed = 0) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const a = hash32(i * 374761393 + seed * 668265263) / 4294967296;
  const b = hash32((i + 1) * 374761393 + seed * 668265263) / 4294967296;
  return (a + (b - a) * u) * 2 - 1;
}
