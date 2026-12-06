#!/usr/bin/env node
// Procedurele soundtrack voor "Van Oerknal tot Aarde".
// Alles wordt hier gesynthetiseerd met een vaste seed: geen samples of opnames van derden.
// Elke run geeft bit-voor-bit dezelfde WAV (48 kHz, 16-bit stereo, 180 s).
//
// Lagen:  pad (gedetunede zaagtanden + 4-polig filter), sub-bas, glasklanken, een terugkerend motief,
//         bellen/sterretjes, ruisbedden (plasma, nevelwind, accretieschijf, zonnewind)
//         en geluidseffecten op de gebeurtenissen in beeld (oerknal, ontbranding, supernova, lens, flits).
//         Daarna galm (feedback-delay-netwerk), hoogdoorlaat, limiter, normalisatie en dither.
//
// Gebruik: node tools/audio/generate.mjs [--out pad/naar.wav] [--stats]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const argVal = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const OUT = path.resolve(ROOT, argVal('--out') ?? 'assets/audio/soundtrack.wav');

const SR = 48000;
const DUR = 180;
const N = SR * DUR;
const SEED = 1380;
const CR = 64; // control rate (samples per blok)
const NC = Math.ceil(N / CR) + 2;
const TAU = Math.PI * 2;
const T0 = Date.now();

// ------------------------------------------------------------------ hulpfuncties
function rng(seed) {
  let a = (seed * 0x9e3779b1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const panL = (p) => Math.cos(((clamp(p, -1, 1) + 1) * Math.PI) / 4);
const panR = (p) => Math.sin(((clamp(p, -1, 1) + 1) * Math.PI) / 4);

// Sleutelpunten → functie van t (smoothstep tussen punten; constant buiten het bereik)
function keys(k) {
  return (t) => {
    if (t <= k[0][0]) return k[0][1];
    for (let i = 1; i < k.length; i++) {
      if (t <= k[i][0]) {
        const [ta, va] = k[i - 1], [tb, vb] = k[i];
        const x = (t - ta) / (tb - ta);
        return va + (vb - va) * x * x * (3 - 2 * x);
      }
    }
    return k[k.length - 1][1];
  };
}
// Functie → control-rate tabel; lin(i) interpoleert per sample
function ctl(fn) { const a = new Float32Array(NC); for (let j = 0; j < NC; j++) a[j] = fn((j * CR) / SR); return a; }
function lin(a, i) { const j = i >> 6, f = (i & 63) / 64; return a[j] + (a[j + 1] - a[j]) * f; }

// Zavalishin/TPT state-variable filter (stabiel bij snelle modulatie)
class SVF {
  constructor() { this.ic1 = 0; this.ic2 = 0; this.set(1000, 0.707); }
  set(fc, q) {
    const g = Math.tan((Math.PI * clamp(fc, 5, SR * 0.45)) / SR);
    this.k = 1 / q; this.a1 = 1 / (1 + g * (g + this.k)); this.a2 = g * this.a1; this.a3 = g * this.a2;
  }
  run(v0) { // geeft low terug; band/high via velden
    const v3 = v0 - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1; this.ic2 = 2 * v2 - this.ic2;
    this.band = v1; this.high = v0 - this.k * v1 - v2;
    return v2;
  }
}

// Bussen: droog en galm-send
const dryL = new Float32Array(N), dryR = new Float32Array(N);
const sendL = new Float32Array(N), sendR = new Float32Array(N);
function put(i, l, r, send) { dryL[i] += l; dryR[i] += r; sendL[i] += l * send; sendR[i] += r * send; }
const idx = (t) => clamp(Math.round(t * SR), 0, N);

// ------------------------------------------------------------------ harmonie
// Elk akkoord: starttijd, crossfade (s), baspartij (sub) en pad-stemmen. Grondtoon D.
const CHORDS = [
  { t: 1.5, xf: 0.2, bass: [26, 38], pad: [50, 57, 62, 69] },          // 1 · oerknal: open kwint op D
  { t: 8.0, bass: [26, 38], pad: [50, 57, 62, 64, 65] },               //   Dm(add9): heet plasma
  { t: 13.0, bass: [34], pad: [50, 53, 57, 62, 65] },                  //   Bbmaj7: eerste atoomkernen
  { t: 17.5, bass: [36], pad: [48, 55, 60, 62, 64] },                  //   Cadd9
  { t: 21.5, bass: [29, 41], pad: [53, 57, 60, 64, 69] },              // 2 · Fmaj7: het heelal wordt doorzichtig
  { t: 27.0, bass: [26], pad: [50, 53, 57, 60, 64] },                  //   Dm9: achtergrondstraling
  { t: 31.5, bass: [34], pad: [50, 53, 58, 62, 65] },                  //   Bb
  { t: 35.0, bass: [31], pad: [50, 55, 58, 62] },                      //   Gm: donkere tijdperken
  { t: 42.3, xf: 1.2, bass: [27, 39], pad: [51, 58, 62, 65, 69] },     // 3 · Ebmaj7#11: eerste sterren
  { t: 49.0, bass: [36], pad: [48, 55, 62, 64, 67] },                  //   Cadd9: kosmisch web
  { t: 55.0, bass: [29], pad: [53, 57, 60, 64, 69] },                  //   Fmaj7
  { t: 60.0, bass: [34], pad: [50, 53, 57, 62, 65] },                  // 4 · Bbmaj7: Melkweg
  { t: 67.0, bass: [29], pad: [53, 57, 60, 65, 69] },                  //   F
  { t: 73.0, bass: [31], pad: [50, 55, 58, 62, 69] },                  //   Gm9
  { t: 79.0, bass: [33], pad: [50, 52, 57, 62, 64] },                  //   Asus4
  { t: 82.5, bass: [33], pad: [49, 52, 57, 61, 64] },                  //   A
  { t: 85.5, bass: [26], pad: [50, 57, 62, 64, 65] },                  // 5 · Dm(add9): nevel
  { t: 92.0, bass: [34], pad: [53, 58, 60, 62, 64] },                  //   Bb lydisch
  { t: 98.0, bass: [36], pad: [48, 55, 60, 62, 67] },                  //   Csus2
  { t: 102.0, bass: [33], pad: [48, 52, 57, 60, 64] },                 //   Am
  { t: 105.5, bass: [26], pad: [50, 53, 57, 61] },                     // 6 · Dm(maj7): rode superreus
  { t: 109.0, bass: [37], pad: [49, 52, 55, 58] },                     //   C#dim7: spanning
  { t: 113.6, xf: 0.1, bass: [26, 38], pad: [50, 57, 62, 69, 74] },    //   explosie: open kwint
  { t: 117.5, bass: [34], pad: [50, 53, 58, 62, 65] },                 //   Bb: sterrenstof
  { t: 121.0, bass: [29], pad: [53, 57, 60, 65, 67] },                 //   Fadd9
  { t: 125.0, bass: [26], pad: [45, 50, 53, 57] },                     // 7 · Dm laag: zwart gat
  { t: 131.0, bass: [27], pad: [46, 51, 55, 58] },                     //   Eb (frygisch)
  { t: 136.0, bass: [34], pad: [46, 53, 57, 62, 64] },                 //   Bbmaj7#11: lens
  { t: 142.0, bass: [33], pad: [45, 50, 52, 57, 64] },                 //   Asus4
  { t: 146.0, bass: [33], pad: [45, 49, 52, 57, 64] },                 //   A
  { t: 150.0, xf: 0.25, bass: [26, 38], pad: [50, 54, 57, 62, 66, 69] }, // 8 · D groot: de zon
  { t: 157.6, bass: [35], pad: [50, 54, 59, 62, 66] },                 //   Bm: Jupiter
  { t: 163.1, bass: [31], pad: [50, 55, 59, 62, 66] },                 //   Gmaj7: Saturnus
  { t: 168.7, bass: [33], pad: [49, 52, 57, 61, 64] },                 //   A: de aarde
  { t: 172.5, bass: [26, 38], pad: [50, 54, 57, 62, 64, 66, 69] },     //   Dadd9
  { t: 176.0, bass: [26, 38], pad: [50, 54, 57, 62, 64, 66, 69, 74] }, // 9 · eindtitel
];
const W = CHORDS.map((c, i) => {
  const nx = CHORDS[i + 1];
  const x0 = c.xf ?? 3, x1 = nx ? nx.xf ?? 3 : 0;
  return ctl((t) => smooth(c.t - x0 / 2, c.t + x0 / 2 + 1e-6, t) * (nx ? 1 - smooth(nx.t - x1 / 2, nx.t + x1 / 2 + 1e-6, t) : 1));
});
function pitchEnvs(pick) {
  const map = new Map();
  CHORDS.forEach((c, ci) => {
    for (const p of new Set(pick(c))) {
      let e = map.get(p);
      if (!e) { e = new Float32Array(NC); map.set(p, e); }
      const w = W[ci];
      for (let j = 0; j < NC; j++) e[j] += w[j];
    }
  });
  return map;
}
function chordAt(t) {
  let best = CHORDS[0], bw = -1;
  const j = Math.floor((t * SR) / CR);
  CHORDS.forEach((c, i) => { if (W[i][j] > bw) { bw = W[i][j]; best = c; } });
  return best;
}
function activeRange(env, thr = 1e-4) {
  let a = -1, b = -1;
  for (let j = 0; j < NC; j++) if (env[j] > thr) { if (a < 0) a = j; b = j; }
  return a < 0 ? null : [Math.max(0, (a - 1) * CR), Math.min(N, (b + 2) * CR)];
}

// Niveaus en filter (de "regie" van de muziek)
const PAD_LVL = ctl(keys([[0, 0], [1.5, 0], [1.56, 0.55], [3, 0.8], [12, 0.75], [20, 0.7], [27, 0.75], [34, 0.55], [40, 0.4], [42.2, 0.36],
  [43.6, 0.85], [60, 0.8], [85, 0.75], [105, 0.6], [112.3, 0.66], [112.75, 0], [113.6, 0], [113.66, 1], [118, 0.8], [125, 0.6], [140, 0.66],
  [149.6, 0.75], [150.05, 1], [160, 0.85], [175, 0.85], [176.6, 1], [178, 0.85], [180, 0]]));
const PAD_FC = ctl(keys([[0, 200], [1.5, 200], [1.55, 6000], [3, 2600], [8, 1800], [13, 1500], [17, 1300], [21, 1500], [24, 2600], [30, 2200],
  [34, 900], [40, 600], [42.3, 700], [43.6, 2800], [50, 2200], [60, 2000], [70, 2800], [80, 2400], [85, 1800], [95, 2600], [105, 900],
  [110, 1300], [112.7, 2200], [112.8, 300], [113.6, 300], [113.65, 7000], [116, 3000], [124, 1800], [126, 450], [138, 700], [146, 1500],
  [149.8, 2200], [150.02, 6000], [153, 3200], [165, 2800], [172, 3400], [180, 2500]]));
const SUB_LVL = ctl(keys([[0, 0], [1.5, 0], [1.56, 1], [5, 0.7], [15, 0.6], [22, 0.5], [34, 0.6], [40, 0.5], [42.3, 0.65], [60, 0.6], [85, 0.5],
  [105, 0.7], [112.6, 0.8], [112.75, 0], [113.6, 0], [113.63, 1], [120, 0.7], [125, 0.9], [150, 0.8], [175, 0.75], [178, 0.6], [180, 0]]));
const GLASS_LVL = ctl(keys([[0, 0], [20, 0], [23, 0.3], [27, 0.3], [30, 0.15], [34, 0], [42.3, 0], [44, 0.5], [55, 0.4], [60, 0.3], [75, 0.4],
  [85, 0.3], [95, 0.5], [105, 0], [117, 0], [120, 0.3], [125, 0], [136, 0], [140, 0.25], [150, 0.3], [160, 0.45], [170, 0.5], [178, 0.4], [180, 0]]));

// ------------------------------------------------------------------ pad
function renderPad() {
  const pL = new Float32Array(N), pR = new Float32Array(N);
  const envs = pitchEnvs((c) => c.pad);
  for (const [p, env] of envs) {
    const range = activeRange(env); if (!range) continue;
    const r = rng(SEED + p * 17);
    const f = mtof(p);
    const det = [-8 - 3 * r(), 1 * (r() - 0.5), 8 + 3 * r()]; // cent
    const ph = det.map(() => r());
    const dRate = det.map(() => 0.05 + 0.15 * r()), dPh = det.map(() => r() * TAU);
    const pan0 = (r() - 0.5) * 0.5;
    const pans = [-0.75 + pan0, pan0, 0.75 + pan0];
    const amp = 0.075 * (1 - 0.012 * Math.abs(p - 57));
    const tremR = 0.06 + 0.08 * r(), tremP = r() * TAU;
    const inc = [0, 0, 0];
    let sinPh = r();
    for (let i = range[0]; i < range[1]; i++) {
      if ((i & 63) === 0) {
        const t = i / SR;
        for (let k = 0; k < 3; k++) inc[k] = (f * Math.pow(2, (det[k] + 3 * Math.sin(TAU * dRate[k] * t + dPh[k])) / 1200)) / SR;
      }
      const e = lin(env, i);
      if (e < 1e-5) continue;
      const t = i / SR;
      const g = amp * e * (1 + 0.12 * Math.sin(TAU * tremR * t + tremP));
      let l = 0, rr = 0;
      for (let k = 0; k < 3; k++) {
        let x = ph[k] + inc[k]; if (x >= 1) x -= 1; ph[k] = x;
        const dt = inc[k];
        let s = 2 * x - 1;
        if (x < dt) { const u = x / dt; s -= u + u - u * u - 1; } else if (x > 1 - dt) { const u = (x - 1) / dt; s -= u * u + u + u + 1; }
        l += s * panL(pans[k]); rr += s * panR(pans[k]);
      }
      sinPh += inc[1]; if (sinPh >= 1) sinPh -= 1;
      const sn = 0.9 * Math.sin(TAU * sinPh);
      pL[i] += g * (l + sn); pR[i] += g * (rr + sn);
    }
  }
  // 4-polig laagdoorlaatfilter (2× SVF) met helderheidscurve, daarna naar de bussen
  const a = [new SVF(), new SVF()], b = [new SVF(), new SVF()];
  for (let i = 0; i < N; i++) {
    if ((i & 63) === 0) { const fc = lin(PAD_FC, i); for (const s of [...a, ...b]) s.set(fc, 0.62); }
    const lv = lin(PAD_LVL, i);
    if (lv < 1e-5 && pL[i] === 0) { a[0].run(0); a[1].run(0); b[0].run(0); b[1].run(0); continue; }
    const l = a[1].run(a[0].run(pL[i])) * lv, r = b[1].run(b[0].run(pR[i])) * lv;
    put(i, l, r, 0.55);
  }
}

// ------------------------------------------------------------------ sub-bas (diep, mono)
function renderBass() {
  const envs = pitchEnvs((c) => c.bass);
  for (const [p, env] of envs) {
    const range = activeRange(env); if (!range) continue;
    const f = mtof(p);
    const amp = (p < 30 ? 0.3 : p < 36 ? 0.26 : 0.18);
    let ph = 0;
    for (let i = range[0]; i < range[1]; i++) {
      const e = lin(env, i) * lin(SUB_LVL, i);
      ph += f / SR; if (ph >= 1) ph -= 1;
      if (e < 1e-5) continue;
      const t = i / SR;
      const x = Math.sin(TAU * ph) + 0.32 * Math.sin(2 * TAU * ph + 0.3) + 0.1 * Math.sin(3 * TAU * ph + 1.1);
      const s = Math.tanh(1.3 * x) * amp * e * (1 + 0.08 * Math.sin(TAU * 0.07 * t));
      put(i, s, s, 0.04);
    }
  }
}

// ------------------------------------------------------------------ glasklanken (hoge sinussen boven het akkoord)
function renderGlass() {
  const envs = pitchEnvs((c) => c.pad.slice(-2).map((p) => p + 12));
  for (const [p, env] of envs) {
    const range = activeRange(env); if (!range) continue;
    const r = rng(SEED * 3 + p);
    const f = mtof(p), amp = 0.03;
    const tr = 0.18 + 0.25 * r(), tp = r() * TAU, pan = (r() - 0.5) * 1.4;
    let ph = r(), ph2 = r();
    for (let i = range[0]; i < range[1]; i++) {
      ph += f / SR; if (ph >= 1) ph -= 1;
      ph2 += (f * 2.0018) / SR; if (ph2 >= 1) ph2 -= 1;
      const e = lin(env, i) * lin(GLASS_LVL, i);
      if (e < 1e-5) continue;
      const t = i / SR;
      const s = amp * e * (0.55 + 0.45 * Math.sin(TAU * tr * t + tp)) * (Math.sin(TAU * ph) + 0.25 * Math.sin(TAU * ph2));
      put(i, s * panL(pan), s * panR(pan), 0.85);
    }
  }
}

// ------------------------------------------------------------------ motief (zachte hoorn) — vier noten: grondtoon, kwint, secunde, terts
function renderMotif(t0, base, durs, intervals, level, pan = 0.15) {
  const notes = []; let t = t0;
  intervals.forEach((iv, k) => { notes.push({ t, f: mtof(base + iv), d: durs[k] }); t += durs[k]; });
  const end = t, rel = 2.2;
  const i0 = idx(t0), i1 = idx(end + rel);
  const harm = [1, 0.5, 0.28, 0.14, 0.07, 0.035];
  let ph = 0, f = notes[0].f, n = 0;
  for (let i = i0; i < i1; i++) {
    const tt = i / SR;
    while (n < notes.length - 1 && tt >= notes[n + 1].t) n++;
    f += (notes[n].f - f) * (1 - Math.exp(-1 / (0.07 * SR))); // portamento
    const sinceNote = tt - notes[n].t;
    const vib = 1 + 0.0028 * smooth(0.5, 1.4, sinceNote) * Math.sin(TAU * 4.8 * tt);
    ph += (f * vib) / SR; if (ph >= 1) ph -= 1;
    const att = smooth(0, 0.6, tt - t0);
    const rl = 1 - smooth(end - 0.4, end + rel, tt);
    const art = 1 - 0.3 * Math.exp(-sinceNote / 0.12) * (n > 0 ? 1 : 0);
    const swell = 0.85 + 0.15 * smooth(0, notes[n].d, sinceNote);
    let s = 0;
    for (let h = 0; h < harm.length; h++) s += harm[h] * Math.sin(TAU * (h + 1) * ph);
    s *= level * att * rl * art * swell;
    put(i, s * panL(pan), s * panR(pan), 0.75);
  }
}

// ------------------------------------------------------------------ bel (inharmonische partialen)
function bell(t0, m, amp, decay, pan, send = 0.7) {
  const f = mtof(m);
  const parts = [[1, 1, 1], [2.0, 0.32, 0.7], [2.76, 0.42, 0.5], [4.07, 0.18, 0.36], [5.4, 0.13, 0.26], [6.8, 0.06, 0.2]];
  const i0 = idx(t0), i1 = Math.min(N, i0 + Math.round(decay * 6 * SR));
  const phs = parts.map(() => 0);
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR;
    let s = 0;
    for (let k = 0; k < parts.length; k++) {
      const [ratio, a, dk] = parts[k];
      if (f * ratio > 16000) continue;
      phs[k] += (f * ratio) / SR;
      s += a * Math.exp(-t / (decay * dk)) * Math.sin(TAU * phs[k]);
    }
    s *= amp * (1 - Math.exp(-t / 0.004));
    put(i, s * panL(pan), s * panR(pan), send);
  }
}

// ------------------------------------------------------------------ gefilterde ruis (bedden, wind, whooshes)
function noise(t0, t1, o) {
  const { seed = 1, color = 'white', mode = 'lp', q = 0.707, poles = 2, fc = () => 1000, gain = () => 1, pan = () => 0, width = 1, send = 0.35, fq } = o;
  const r = rng(SEED + seed * 7919);
  const i0 = idx(t0), i1 = idx(t1);
  const fl = [new SVF(), new SVF()], fr = [new SVF(), new SVF()];
  const st = [[0, 0, 0, 0], [0, 0, 0, 0]];
  const col = (c, w) => {
    const s = st[c];
    if (color === 'pink') {
      s[0] = 0.99765 * s[0] + w * 0.099046; s[1] = 0.963 * s[1] + w * 0.2965164; s[2] = 0.57 * s[2] + w * 1.0526913;
      return (s[0] + s[1] + s[2] + w * 0.1848) * 0.22;
    }
    if (color === 'brown') { s[0] = (s[0] + 0.02 * w) / 1.02; return s[0] * 3.5; }
    return w;
  };
  const pick = (f) => (mode === 'lp' ? f.run.bind(f) : mode === 'bp' ? (x) => (f.run(x), f.band) : (x) => (f.run(x), f.high));
  const L1 = pick(fl[0]), L2 = pick(fl[1]), R1 = pick(fr[0]), R2 = pick(fr[1]);
  let g0 = 0, g1 = 0, p = 0;
  for (let i = i0; i < i1; i++) {
    if (((i - i0) & 63) === 0) {
      const t = i / SR;
      const c = fc(t), qq = fq ? fq(t) : q;
      for (const f of [...fl, ...fr]) f.set(c, qq);
      g0 = gain(t); g1 = gain(t + CR / SR); p = pan(t);
    }
    const g = g0 + (g1 - g0) * (((i - i0) & 63) / 64);
    let a = col(0, r() * 2 - 1), b = col(1, r() * 2 - 1);
    a = L1(a); b = R1(b);
    if (poles > 2) { a = L2(a); b = R2(b); }
    const m = 0.5 * (a + b), s = 0.5 * (a - b) * width;
    const l = (m + s) * g, rr = (m - s) * g;
    put(i, l * panL(p) * 1.41, rr * panR(p) * 1.41, send);
  }
}

// ------------------------------------------------------------------ inslag: sub-drop + ruisburst + klik
function boom(t0, o) {
  const { amp = 1, f0 = 110, f1 = 28, ftau = 0.35, tau = 3.5, nAmp = 0.6, nTau = 1.5, fc0 = 12000, fc1 = 150, fcTau = 0.25,
    send = 0.6, drive = 2, len = 9, seed = 1, click = 0.5, width = 0.8 } = o;
  const r = rng(SEED + seed * 104729);
  const i0 = idx(t0), i1 = Math.min(N, i0 + len * SR);
  const fl = new SVF(), fr = new SVF();
  let ph = 0;
  const td = Math.tanh(drive);
  for (let i = i0; i < i1; i++) {
    const t = (i - i0) / SR;
    if (((i - i0) & 31) === 0) { const fc = fc1 + (fc0 - fc1) * Math.exp(-t / fcTau); fl.set(fc, 0.6); fr.set(fc, 0.6); }
    const f = f1 + (f0 - f1) * Math.exp(-t / ftau);
    ph += f / SR;
    const tail = 1 - smooth(len * 0.55, len, t); // staart zacht laten uitsterven (geen klik aan het eind)
    const env = (1 - Math.exp(-t / 0.003)) * Math.exp(-t / tau) * tail;
    const sub = (Math.tanh(drive * Math.sin(TAU * ph)) / td) * env;
    const ne = (1 - Math.exp(-t / 0.0015)) * Math.exp(-t / nTau) * nAmp * tail;
    const a = fl.run(r() * 2 - 1), b = fr.run(r() * 2 - 1);
    const m = 0.5 * (a + b), s = 0.5 * (a - b) * width;
    const ck = click * Math.exp(-t / 0.006) * (r() * 2 - 1);
    const l = amp * (sub + ne * (m + s) * 1.6 + ck), rr = amp * (sub + ne * (m - s) * 1.6 + ck);
    put(i, l, rr, send);
  }
}

// Toon met functie voor frequentie en amplitude
function tone(t0, t1, o) {
  const { f = () => 100, amp = () => 1, pan = () => 0, send = 0.3, harm = [1], drive = 0, fade = 0.04 } = o;
  const i0 = idx(t0), i1 = idx(t1);
  let ph = 0, fr = f(t0), a0 = amp(t0), a1 = a0, p = 0;
  for (let i = i0; i < i1; i++) {
    if (((i - i0) & 63) === 0) { const t = i / SR; fr = f(t); a0 = amp(t); a1 = amp(t + CR / SR); p = pan(t); }
    const a = (a0 + (a1 - a0) * (((i - i0) & 63) / 64)) * Math.min(1, (i1 - i) / (fade * SR));
    ph += fr / SR; if (ph >= 1) ph -= 1;
    let s = 0;
    for (let h = 0; h < harm.length; h++) s += harm[h] * Math.sin(TAU * (h + 1) * ph);
    if (drive) s = Math.tanh(drive * s) / Math.tanh(drive);
    s *= a;
    put(i, s * panL(p), s * panR(p), send);
  }
}

// Knetters: korte, hoge tikjes en sputters (nucleosynthese, puin, zonnevlammen)
function crackles(t0, t1, rate, amp, seed, { fmin = 1800, fmax = 9000, send = 0.5 } = {}) {
  const r = rng(SEED + seed * 31337);
  let t = t0;
  while (true) {
    t += -Math.log(1 - r()) / Math.max(1e-3, rate(t));
    if (t >= t1) break;
    const f = fmin * Math.pow(fmax / fmin, r()), d = 0.002 + 0.012 * r(), a = amp(t) * (0.3 + 0.7 * r() * r()), p = (r() - 0.5) * 1.8;
    const i0 = idx(t), n = Math.round(d * 8 * SR);
    let ph = r();
    for (let i = i0; i < Math.min(N, i0 + n); i++) {
      const u = (i - i0) / SR;
      ph += f / SR;
      const s = a * Math.exp(-u / d) * (0.6 * Math.sin(TAU * ph) + 0.4 * (r() * 2 - 1));
      put(i, s * panL(p), s * panR(p), send);
    }
  }
}

// Omgekeerde zwelling (zuigend geluid naar een inslag toe)
function swell(t0, t1, amp, seed, { fc0 = 800, fc1 = 9000, pow = 3 } = {}) {
  noise(t0, t1 + 0.01, {
    seed, color: 'pink', mode: 'bp', q: 0.8, width: 1, send: 0.45,
    fc: (t) => fc0 * Math.pow(fc1 / fc0, clamp((t - t0) / (t1 - t0), 0, 1)),
    gain: (t) => amp * Math.pow(clamp((t - t0) / (t1 - t0), 0, 1), pow) * (t < t1 ? 1 : 0),
  });
}
// Whoosh: bandruis met sweep, belvormige amplitude en panning
function whoosh(t0, dur, amp, seed, { f0 = 400, f1 = 3000, p0 = -0.8, p1 = 0.8, q = 1.2, send = 0.4 } = {}) {
  noise(t0, t0 + dur, {
    seed, color: 'pink', mode: 'bp', q, width: 0.5, send,
    fc: (t) => f0 * Math.pow(f1 / f0, smooth(t0, t0 + dur, t)),
    gain: (t) => { const x = (t - t0) / dur; return amp * Math.pow(Math.sin(Math.PI * clamp(x, 0, 1)), 2); },
    pan: (t) => p0 + (p1 - p0) * smooth(t0, t0 + dur, t),
  });
}

// ------------------------------------------------------------------ partituur
console.log('soundtrack: pad, bas en glas…');
renderPad();
renderBass();
renderGlass();

console.log('soundtrack: motief en bellen…');
// Terugkerend motief: D–A–E–F (mineur); bij de aarde opgelost naar F# (majeur)
renderMotif(62.6, 62, [2.2, 2.0, 1.6, 4.2], [0, 7, 2, 3], 0.055);
renderMotif(88.6, 74, [2.0, 1.9, 1.5, 4.0], [0, 7, 2, 3], 0.04, -0.2);
renderMotif(118.4, 62, [2.4, 2.2, 1.8, 3.6], [0, 7, 2, 3], 0.05);
renderMotif(170.8, 62, [2.1, 2.0, 1.6, 3.4], [0, 7, 2, 4], 0.065);

// Bellen/sterretjes: Poisson-gebeurtenissen met toonhoogte uit het huidige akkoord
const BELLS = [
  { t0: 42.3, t1: 60, rate: 1.1, amp: 0.05, dec: [1.6, 4], oct: [12, 24] },   // sterren ontbranden
  { t0: 60, t1: 85, rate: 0.5, amp: 0.035, dec: [2, 5], oct: [12, 24] },      // Melkweg
  { t0: 86, t1: 105, rate: 0.7, amp: 0.035, dec: [1.5, 4], oct: [12, 24] },   // nevel
  { t0: 119, t1: 125, rate: 0.6, amp: 0.03, dec: [2, 4], oct: [12, 24] },     // sterrenstof
  { t0: 136, t1: 148, rate: 0.35, amp: 0.025, dec: [2, 5], oct: [24] },       // lens: ijle glinsteringen
  { t0: 151, t1: 157, rate: 0.35, amp: 0.03, dec: [2, 4], oct: [12, 24] },    // zon
  { t0: 157.6, t1: 163, rate: 0.45, amp: 0.03, dec: [2, 4], oct: [12] },      // Jupiter (lager)
  { t0: 163.1, t1: 168.7, rate: 1.8, amp: 0.022, dec: [1.2, 2.5], oct: [24] }, // Saturnus: ringglinstering
  { t0: 168.7, t1: 179, rate: 0.55, amp: 0.03, dec: [2, 5], oct: [12, 24] },  // aarde en eindtitel
];
{
  const r = rng(SEED + 99);
  for (const b of BELLS) {
    let t = b.t0;
    while (true) {
      t += -Math.log(1 - r()) / b.rate;
      if (t >= b.t1) break;
      const c = chordAt(t);
      const m = c.pad[Math.floor(r() * c.pad.length)] + b.oct[Math.floor(r() * b.oct.length)];
      const fade = smooth(b.t0, b.t0 + 1.5, t) * (1 - smooth(b.t1 - 1.5, b.t1, t));
      bell(t, Math.min(m, 98), b.amp * (0.4 + 0.6 * r()) * fade, b.dec[0] + (b.dec[1] - b.dec[0]) * r(), (r() - 0.5) * 1.6);
    }
  }
  // Eerste ster: een helder akkoord van bellen
  for (const [k, m] of [74, 81, 86, 89].entries()) bell(42.32 + 0.045 * k, m, 0.07, 4.5, (k - 1.5) * 0.4, 0.8);
}

console.log('soundtrack: ruisbedden…');
// 1 · plasma na de oerknal: brommend en ruisend, koelt af
noise(1.45, 23, { seed: 1, color: 'brown', mode: 'lp', poles: 4, fc: keys([[1.5, 1400], [3, 600], [10, 300], [20, 160]]),
  gain: keys([[1.45, 0], [1.55, 1.1], [4, 0.6], [12, 0.45], [17, 0.4], [21.5, 0.15], [23, 0]]), send: 0.3 });
noise(1.45, 9, { seed: 2, color: 'pink', mode: 'hp', fc: () => 3500, gain: keys([[1.45, 0], [1.55, 0.35], [3, 0.08], [8, 0.02], [9, 0]]), send: 0.6 });
// 2 · de mist trekt op (recombinatie): de ruis zakt weg; daarna stille donkere tijdperken met ijle wind
noise(20, 27, { seed: 3, color: 'pink', mode: 'bp', q: 0.9, fc: keys([[20, 500], [26, 2500]]), gain: keys([[20, 0.1], [23, 0.18], [27, 0]]), send: 0.6 });
noise(32, 45, { seed: 4, color: 'pink', mode: 'bp', q: 2.2, fc: (t) => 260 + 120 * Math.sin(t * 0.7), gain: keys([[32, 0], [36, 0.1], [41, 0.09], [45, 0]]), send: 0.7 });
// 3 · kosmisch web: zacht ruisen
noise(46, 62, { seed: 5, color: 'pink', mode: 'bp', q: 1.2, fc: (t) => 700 + 300 * Math.sin(t * 0.37), gain: keys([[46, 0], [50, 0.07], [58, 0.06], [62, 0]]), send: 0.7 });
// 4 · Melkweg: brede, draaiende luchtlaag
noise(59, 86, { seed: 6, color: 'pink', mode: 'bp', q: 1.0, fc: (t) => 900 + 400 * Math.sin(t * 0.23), gain: keys([[59, 0], [64, 0.07], [82, 0.07], [86, 0]]),
  pan: (t) => 0.6 * Math.sin(t * 0.31), send: 0.7 });
// 5 · nevelvlucht: wind die aanzwelt en weer gaat liggen
noise(84, 106, { seed: 7, color: 'pink', mode: 'bp', poles: 2, fq: (t) => 0.8 + 0.4 * Math.sin(t * 0.9),
  fc: (t) => 450 + 350 * Math.sin(t * 0.53) + 200 * Math.sin(t * 1.7), gain: (t) => keys([[84, 0], [87, 0.16], [95, 0.22], [103, 0.16], [106, 0]])(t) * (0.75 + 0.25 * Math.sin(t * 1.1)),
  pan: (t) => 0.5 * Math.sin(t * 0.41), send: 0.55 });
// 6 · rode superreus: pulserend gerommel dat versnelt naar de ineenstorting
{
  const pul = (t) => { const u = clamp((t - 105) / 7.75, 0, 1); return 0.55 + 0.45 * Math.sin(TAU * (0.45 * (t - 105) + 0.9 * u * u * (t - 105))); };
  noise(104.5, 112.76, { seed: 8, color: 'brown', mode: 'lp', poles: 4, fc: keys([[105, 180], [112.7, 420]]),
    gain: (t) => keys([[104.5, 0], [106.5, 0.45], [111, 0.7], [112.7, 0.9], [112.75, 0]])(t) * pul(t), send: 0.25 });
}
// explosie: gerommel van de schokgolf en puin
noise(113.6, 128, { seed: 9, color: 'brown', mode: 'lp', poles: 4, fc: (t) => 180 + 2600 * Math.exp(-(t - 113.6) / 1.2),
  gain: keys([[113.6, 0], [113.62, 1.3], [115, 0.9], [119, 0.45], [124, 0.2], [128, 0]]), send: 0.35 });
noise(113.6, 122, { seed: 10, color: 'pink', mode: 'bp', q: 0.7, fc: (t) => 600 + 5000 * Math.exp(-(t - 113.6) / 0.9),
  gain: keys([[113.6, 0], [113.63, 0.5], [114.5, 0.25], [118, 0.08], [122, 0]]), send: 0.6 });
// 7 · zwart gat: brullende accretieschijf met Doppler-zwaai (omlooptijd 3,2 s), dichterbij steeds luider
{
  const P = 3.2;
  const dop = (t) => Math.sin((TAU * (t - 125)) / P);
  noise(124, 151, { seed: 11, color: 'pink', mode: 'bp', q: 1.6, poles: 4, fc: (t) => 330 * (1 + 0.28 * dop(t)),
    gain: (t) => keys([[124, 0], [128, 0.2], [138, 0.36], [148, 0.55], [150, 0.3], [151, 0]])(t) * (1 + 0.55 * dop(t)),
    pan: (t) => 0.65 * Math.sin((TAU * (t - 125)) / P + 0.6), send: 0.4 });
  noise(124, 151, { seed: 12, color: 'brown', mode: 'lp', poles: 4, fc: () => 90,
    gain: keys([[124, 0], [130, 0.6], [148, 0.9], [150, 0.4], [151, 0]]), send: 0.1 });
}
// 8 · zon: zonnewind en lage gloed; korte whooshes bij de shotwissels
noise(149.9, 159, { seed: 13, color: 'brown', mode: 'lp', poles: 2, fc: (t) => 220 + 80 * Math.sin(t * 1.3),
  gain: keys([[149.9, 0], [150.4, 0.5], [154, 0.35], [157, 0.3], [159, 0]]), send: 0.3 });
noise(156, 172, { seed: 14, color: 'pink', mode: 'bp', q: 1.3, fc: (t) => 1200 + 500 * Math.sin(t * 0.6), gain: keys([[156, 0], [159, 0.05], [170, 0.05], [172, 0]]),
  pan: (t) => 0.5 * Math.sin(t * 0.5), send: 0.8 });

console.log('soundtrack: geluidseffecten…');
// --- 1 · de oerknal
// speldenprik: een stijgende, zuigende toon naar de flits
tone(0.3, 1.5, { f: (t) => 180 * Math.pow(12, smooth(0.3, 1.5, t) ** 1.6), amp: (t) => 0.12 * Math.pow(smooth(0.3, 1.48, t), 3) * (t < 1.485 ? 1 : 0),
  harm: [1, 0.3, 0.12], send: 0.5 });
swell(0.35, 1.49, 0.5, 21, { fc0: 600, fc1: 9000, pow: 4 });
// de knal
boom(1.5, { amp: 0.75, f0: 140, f1: 24, ftau: 0.45, tau: 4.5, nAmp: 0.8, nTau: 1.6, fc0: 14000, fc1: 140, fcTau: 0.35, send: 0.75, drive: 2.5, len: 12, seed: 1, click: 0.7 });
boom(1.5, { amp: 0.4, f0: 60, f1: 30, ftau: 1.5, tau: 7, nAmp: 0, send: 0.2, drive: 1.2, len: 14, seed: 2, click: 0 });
// inflatie: ruis die naar buiten wegvliegt
whoosh(1.55, 2.4, 0.5, 22, { f0: 6000, f1: 300, p0: 0, p1: 0, q: 0.7, send: 0.7 });
whoosh(1.7, 2.6, 0.25, 23, { f0: 4000, f1: 500, p0: -0.2, p1: -0.95, q: 1.0 });
whoosh(1.75, 2.7, 0.25, 24, { f0: 4200, f1: 520, p0: 0.2, p1: 0.95, q: 1.0 });
// eerste atoomkernen: knetterende vonken
crackles(12.6, 18.6, keys([[12.6, 2], [14, 30], [17, 30], [18.6, 2]]), keys([[12.6, 0.02], [14, 0.06], [17.5, 0.05], [18.6, 0]]), 1);
// --- 2 · recombinatie: een opwaartse luchtige zwelling als de mist optrekt; zachte zwaai tijdens de CMB-scan
whoosh(21.5, 5.5, 0.18, 25, { f0: 700, f1: 6000, p0: -0.3, p1: 0.3, q: 0.9, send: 0.8 });
bell(26.2, 81, 0.045, 5, -0.2, 0.9); bell(26.35, 88, 0.03, 5, 0.3, 0.9);
noise(28.6, 32, { seed: 26, color: 'pink', mode: 'bp', q: 3, fc: (t) => 1500 + 2500 * smooth(28.8, 31.6, t),
  gain: (t) => 0.12 * Math.sin(Math.PI * clamp((t - 28.6) / 3.4, 0, 1)) ** 2, pan: (t) => -1.15 + 2.3 * smooth(28.8, 31.6, t), send: 0.6 });
// --- 3 · eerste ster: zuigende aanloop, zachte inslag
swell(40.6, 42.3, 0.28, 27, { fc0: 500, fc1: 7000, pow: 3 });
boom(42.3, { amp: 0.42, f0: 90, f1: 38, ftau: 0.3, tau: 1.8, nAmp: 0.35, nTau: 0.7, fc0: 6000, fc1: 300, fcTau: 0.3, send: 0.8, drive: 1.5, len: 7, seed: 3, click: 0.15 });
// --- overgangen 2→3, 3→4, 4→5: zachte whooshes
whoosh(58.6, 3.0, 0.16, 28, { f0: 300, f1: 2500, p0: -0.6, p1: 0.6 });
boom(60.0, { amp: 0.22, f0: 70, f1: 34, ftau: 0.5, tau: 2.5, nAmp: 0.15, nTau: 1.0, fc0: 3000, fc1: 200, send: 0.7, drive: 1.2, len: 7, seed: 4, click: 0 });
whoosh(83.6, 3.2, 0.2, 29, { f0: 2500, f1: 400, p0: 0.7, p1: -0.5 });
// nevel: windvlagen langs de camera
for (const [k, t] of [89.2, 93.8, 97.5, 101.6].entries()) whoosh(t, 2.4, 0.12, 30 + k, { f0: 300, f1: 1800, p0: k % 2 ? 0.8 : -0.8, p1: k % 2 ? -0.8 : 0.8, q: 1.4 });
// --- 6 · supernova
// ineenstorting: stijgende spanning, dan het zuigen naar binnen
tone(108.5, 112.76, { f: (t) => 55 * Math.pow(4, smooth(108.5, 112.75, t) ** 1.8), amp: (t) => 0.1 * smooth(108.5, 112.6, t) ** 2 * (t < 112.745 ? 1 : 0),
  harm: [1, 0.5, 0.33, 0.25, 0.2], drive: 1.5, send: 0.4 });
swell(111.2, 112.75, 0.45, 31, { fc0: 300, fc1: 8000, pow: 4 });
// terugkaatsing van de kern: harde, droge doffe klap; dan een korte, bijna stille ademhaling
boom(112.75, { amp: 0.7, f0: 160, f1: 40, ftau: 0.06, tau: 0.32, nAmp: 0.3, nTau: 0.08, fc0: 5000, fc1: 400, fcTau: 0.05, send: 0.3, drive: 3, len: 2, seed: 5, click: 0.4 });
tone(112.8, 113.62, { f: (t) => 2200 + 1800 * smooth(112.8, 113.6, t), amp: (t) => 0.018 * smooth(112.8, 113.5, t) * (t < 113.595 ? 1 : 0), harm: [1], send: 0.7 });
// doorbraak van de schokgolf: de grootste klap na de oerknal
boom(113.6, { amp: 0.75, f0: 120, f1: 26, ftau: 0.5, tau: 5, nAmp: 0.9, nTau: 2.0, fc0: 16000, fc1: 200, fcTau: 0.5, send: 0.8, drive: 2.8, len: 14, seed: 6, click: 0.8 });
boom(113.6, { amp: 0.45, f0: 50, f1: 29, ftau: 2, tau: 8, nAmp: 0, send: 0.2, drive: 1.3, len: 16, seed: 7, click: 0 });
whoosh(113.65, 3.6, 0.4, 32, { f0: 5000, f1: 250, p0: -0.1, p1: -0.9, q: 0.8, send: 0.7 });
whoosh(113.7, 3.8, 0.4, 33, { f0: 5200, f1: 260, p0: 0.1, p1: 0.9, q: 0.8, send: 0.7 });
crackles(113.8, 123, keys([[113.8, 40], [116, 20], [123, 2]]), keys([[113.8, 0.08], [116, 0.05], [123, 0]]), 2, { fmin: 800, fmax: 7000 });
// --- 7 · lensovergang naar het zwarte gat: zwaartekracht trekt de toon omlaag
swell(123.4, 125.0, 0.22, 34, { fc0: 400, fc1: 5000, pow: 3 });
tone(124.6, 134, { f: (t) => 30 + 120 * Math.exp(-(t - 124.6) / 0.9), amp: (t) => 0.32 * smooth(124.6, 124.9, t) * Math.exp(-Math.max(0, t - 125) / 1.8),
  harm: [1, 0.25, 0.1], drive: 1.6, send: 0.5 });
// zwaartekrachtspulsen: diepe, trage hartslag die nadert
for (let t = 127.4, k = 0; t < 149; t += 2.6, k++) {
  const a = 0.18 + 0.22 * smooth(127, 148, t);
  boom(t, { amp: a, f0: 62, f1: 36, ftau: 0.08, tau: 0.42, nAmp: 0, send: 0.25, drive: 1.6, len: 2, seed: 40 + k, click: 0 });
  boom(t + 0.3, { amp: a * 0.6, f0: 58, f1: 34, ftau: 0.08, tau: 0.35, nAmp: 0, send: 0.25, drive: 1.6, len: 2, seed: 80 + k, click: 0 });
}
// --- 8 · flits naar het zonnestelsel
swell(148.3, 150.0, 0.55, 35, { fc0: 500, fc1: 11000, pow: 4 });
boom(150.0, { amp: 0.5, f0: 100, f1: 34, ftau: 0.35, tau: 3.2, nAmp: 0.55, nTau: 1.2, fc0: 15000, fc1: 400, fcTau: 0.4, send: 0.85, drive: 2, len: 10, seed: 8, click: 0.4 });
for (const [k, m] of [86, 90, 93, 98].entries()) bell(150.02 + 0.06 * k, m, 0.05, 4, (k - 1.5) * 0.5, 0.9);
crackles(151, 157.5, () => 3, () => 0.025, 3, { fmin: 600, fmax: 4000, send: 0.4 });
// shotwissels: Jupiter, Saturnus, aarde
whoosh(156.6, 2.0, 0.14, 36, { f0: 400, f1: 2500, p0: -0.7, p1: 0.7 });
whoosh(162.1, 2.0, 0.14, 37, { f0: 400, f1: 2500, p0: 0.7, p1: -0.7 });
whoosh(167.7, 2.0, 0.14, 38, { f0: 400, f1: 2500, p0: -0.7, p1: 0.7 });
// --- 9 · eindtitel: zachte, diepe klap onder het slotakkoord
boom(175.8, { amp: 0.35, f0: 70, f1: 33, ftau: 0.6, tau: 3, nAmp: 0.1, nTau: 1.0, fc0: 2500, fc1: 200, send: 0.8, drive: 1.2, len: 5, seed: 9, click: 0 });

// ------------------------------------------------------------------ galm: feedback-delay-netwerk (8 lijnen, Householder)
console.log('soundtrack: galm…');
function reverb(inL, inR, { rt60 = 6.5, damp = 0.35, pre = 0.035, gain = 0.5 } = {}) {
  const outL = new Float32Array(N), outR = new Float32Array(N);
  const LEN = [1559, 1871, 2153, 2477, 2791, 3109, 3457, 3797];
  const lines = LEN.map((n) => new Float32Array(n)), pos = LEN.map(() => 0), lp = LEN.map(() => 0);
  const g = LEN.map((n) => Math.pow(10, (-3 * n) / (rt60 * SR)));
  const AP = [[142, 0.62], [107, 0.62], [379, 0.6], [277, 0.6]];
  const apL = AP.map(([n]) => ({ b: new Float32Array(n), p: 0 })), apR = AP.map(([n]) => ({ b: new Float32Array(n), p: 0 }));
  const PD = Math.round(pre * SR);
  const ap = (st, gn, x) => { const d = st.b[st.p]; const y = -gn * x + d; st.b[st.p] = x + gn * y; st.p = (st.p + 1) % st.b.length; return y; };
  const a = 1 - damp;
  const v = new Float64Array(8);
  for (let i = 0; i < N; i++) {
    let xl = i >= PD ? inL[i - PD] : 0, xr = i >= PD ? inR[i - PD] : 0;
    for (let k = 0; k < 4; k++) { xl = ap(apL[k], AP[k][1], xl); xr = ap(apR[k], AP[k][1], xr); }
    let sum = 0;
    for (let k = 0; k < 8; k++) {
      const d = lines[k][pos[k]] * g[k];
      lp[k] += a * (d - lp[k]);
      v[k] = lp[k]; sum += lp[k];
    }
    sum *= 0.25;
    let ol = 0, or = 0;
    for (let k = 0; k < 8; k++) {
      const y = v[k] - sum;
      const inj = k & 1 ? xr : xl;
      lines[k][pos[k]] = y + inj * (k & 2 ? -1 : 1) * 0.5;
      if (++pos[k] >= LEN[k]) pos[k] = 0;
      if (k & 1) or += v[k] * (k & 4 ? -1 : 1); else ol += v[k] * (k & 4 ? -1 : 1);
    }
    outL[i] = ol * gain; outR[i] = or * gain;
  }
  return [outL, outR];
}
const [wetL, wetR] = reverb(sendL, sendR, { rt60: 6.5, damp: 0.38, pre: 0.035, gain: 0.42 });

// ------------------------------------------------------------------ master
console.log('soundtrack: master…');
const L = new Float32Array(N), R = new Float32Array(N);
{
  // hoogdoorlaat 18 Hz (2× SVF high) tegen DC en onhoorbare subsonische energie
  const h = [new SVF(), new SVF(), new SVF(), new SVF()];
  for (const f of h) f.set(18, 0.707);
  for (let i = 0; i < N; i++) {
    let l = dryL[i] + wetL[i], r = dryR[i] + wetR[i];
    h[0].run(l); l = h[0].high; h[1].run(l); l = h[1].high;
    h[2].run(r); r = h[2].high; h[3].run(r); r = h[3].high;
    L[i] = l; R[i] = r;
  }
}
if (argv.includes('--stats')) {
  const rows = [];
  for (let s = 0; s < DUR; s += 4) {
    let pk = 0, e = 0;
    for (let i = s * SR; i < (s + 4) * SR; i++) { pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i])); e += L[i] * L[i] + R[i] * R[i]; }
    rows.push(`pre ${String(s).padStart(3)}s rms ${(10 * Math.log10(e / (8 * SR) + 1e-12)).toFixed(1)}  piek ${(20 * Math.log10(pk)).toFixed(1)}`);
  }
  console.log(rows.join('\n'));
}
// limiter met vooruitkijken (blokken van 64 samples), daarna zachte verzadiging en normalisatie
{
  const G = 0.56; // mixniveau: de omgeving blijft ruim onder de drempel, alleen de grote klappen raken de limiter
  for (let i = 0; i < N; i++) { L[i] *= G; R[i] *= G; }
  const TH = 0.85, B = 64, nb = Math.ceil(N / B);
  const tg = new Float32Array(nb);
  for (let b = 0; b < nb; b++) {
    let pk = 1e-9;
    for (let i = b * B; i < Math.min(N, (b + 1) * B); i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
    tg[b] = Math.min(1, TH / pk);
  }
  const gb = new Float32Array(nb);
  let gcur = 1;
  const rel = Math.exp(-B / (0.25 * SR));
  for (let b = 0; b < nb; b++) {
    let m = 1;
    for (let k = 0; k < 4 && b + k < nb; k++) m = Math.min(m, tg[b + k]); // ~5 ms vooruit
    gcur = m < gcur ? m : m + (gcur - m) * rel;
    gb[b] = gcur;
  }
  for (let i = 0; i < N; i++) {
    const b = Math.floor(i / B), f = (i % B) / B;
    const g = gb[b] + ((b + 1 < nb ? gb[b + 1] : gb[b]) - gb[b]) * f;
    L[i] = Math.tanh(L[i] * g); R[i] = Math.tanh(R[i] * g);
  }
  let pk = 0;
  for (let i = 0; i < N; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  const norm = 0.891 / pk; // −1 dBFS
  const fadeIn = 0.01 * SR, fadeOut = 0.8 * SR;
  for (let i = 0; i < N; i++) {
    const fo = i > N - fadeOut ? (N - i) / fadeOut : 1, fi = i < fadeIn ? i / fadeIn : 1;
    L[i] *= norm * fo * fi; R[i] *= norm * fo * fi;
  }
}

// ------------------------------------------------------------------ WAV schrijven (16-bit, TPDF-dither)
{
  const r = rng(SEED + 5);
  const buf = Buffer.alloc(44 + N * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(N * 4, 40);
  for (let i = 0; i < N; i++) {
    const dl = (r() - r()) / 32768, dr = (r() - r()) / 32768;
    buf.writeInt16LE(Math.round(clamp(L[i] + dl, -1, 1) * 32767), 44 + i * 4);
    buf.writeInt16LE(Math.round(clamp(R[i] + dr, -1, 1) * 32767), 46 + i * 4);
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, buf);
}

if (argv.includes('--stats')) {
  // RMS (dBFS) per 2 s — handig om de dynamiek van de film te controleren
  const rows = [];
  for (let s = 0; s < DUR; s += 2) {
    let e = 0, pk = 0;
    for (let i = s * SR; i < (s + 2) * SR; i++) { e += L[i] * L[i] + R[i] * R[i]; pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i])); }
    const db = 10 * Math.log10(e / (4 * SR) + 1e-12);
    rows.push(`${String(s).padStart(3)}s ${db.toFixed(1).padStart(6)} dB  piek ${(20 * Math.log10(pk + 1e-12)).toFixed(1).padStart(6)}  ${'#'.repeat(Math.max(0, Math.round((db + 60) / 1.5)))}`);
  }
  console.log(rows.join('\n'));
}
console.log(`soundtrack klaar in ${((Date.now() - T0) / 1000).toFixed(1)} s → ${path.relative(ROOT, OUT)}`);
