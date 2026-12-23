// Meetlogica zonder DOM: van gezichtswaarden per frame naar signalen en een score.
// De score is een spelregel, geen bewijs: gedrag zegt niet betrouwbaar of iemand liegt.

export const CALIBRATION_MS = 3000;
export const MEASURE_MS = 10000;

const MICRO_MIN = 50;   // korter is ruis
const MICRO_MAX = 500;  // langer is een gewone uitdrukking
const AWAY_DEG = 13;    // zoveel graden naast je ruststand telt als wegkijken

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const median = (a) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : 0;
};
const spread = (a) => {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(mean(a.map((v) => (v - m) ** 2)));
};

// Elke groep is een spierbeweging uit de blendshapes van MediaPipe.
// speech: hoeveel strenger de drempel wordt terwijl iemand praat.
const pair = (b, name) => (b[`${name}Left`] + b[`${name}Right`]) / 2 || 0;
export const GROUPS = [
  { id: 'browUp', label: 'Wenkbrauwen omhoog', min: 0.14, speech: 1.2, eyes: false, get: (b) => Math.max(b.browInnerUp || 0, pair(b, 'browOuterUp')) },
  { id: 'browDown', label: 'Korte frons', min: 0.12, speech: 1.2, eyes: true, get: (b) => pair(b, 'browDown') },
  { id: 'eyeWide', label: 'Ogen opengesperd', min: 0.12, speech: 1, eyes: true, get: (b) => pair(b, 'eyeWide') },
  { id: 'nose', label: 'Neus gerimpeld', min: 0.06, speech: 1.5, eyes: false, get: (b) => pair(b, 'noseSneer') },
  { id: 'lips', label: 'Lippen op elkaar', min: 0.16, speech: 1.8, eyes: false, get: (b) => Math.max(pair(b, 'mouthPress'), b.mouthRollLower || 0) },
  { id: 'smirk', label: 'Scheve mondhoek', min: 0.12, speech: 1.6, eyes: false, get: (b) => Math.abs((b.mouthSmileLeft || 0) - (b.mouthSmileRight || 0)) },
];

export class Analyser {
  constructor() {
    this.rest = null;
    this.idle = [];
    this.resetTracks();
    this.clearMeasure();
  }

  resetTracks() {
    this.tracks = GROUPS.map(() => ({ hist: [], start: null, peak: 0 }));
    this.blinking = false;
    this.lastBlink = -1e9;
    this.last = null;
  }

  clearMeasure() {
    this.m = { ms: 0, away: 0, awayCount: 0, isAway: false, blinks: 0, head: [], pitch: [], events: [] };
  }

  get ready() { return !!this.rest; }

  get idleSpan() { return this.idle.length ? this.idle.at(-1).t - this.idle[0].t : 0; }

  get calibration() {
    return this.rest ? 1 : clamp(this.idleSpan / CALIBRATION_MS);
  }

  recalibrate() { this.rest = null; this.idle = []; this.resetTracks(); }

  start() {
    this.clearMeasure();
    this.resetTracks();
  }

  // f: { t, shapes, yaw, pitch, speaking, hz }, hoeken in graden, hz = 0 zonder stem
  push(f, measuring) {
    const b = f.shapes;
    const gx = f.yaw + 30 * ((b.eyeLookOutLeft || 0) + (b.eyeLookInRight || 0) - (b.eyeLookInLeft || 0) - (b.eyeLookOutRight || 0)) / 2;
    const gy = f.pitch + 25 * (pair(b, 'eyeLookDown') - pair(b, 'eyeLookUp'));
    const values = GROUPS.map((g) => g.get(b));
    const dt = this.last ? f.t - this.last.t : 0;
    const gap = dt > 400;
    if (gap) this.resetTracks();
    const speed = this.last && dt > 0 && !gap ? Math.hypot(f.yaw - this.last.yaw, f.pitch - this.last.pitch) / (dt / 1000) : 0;

    // Knipperen
    const lid = pair(b, 'eyeBlink');
    let blink = false;
    if (!this.blinking && lid > 0.4) { this.blinking = true; blink = true; }
    if (this.blinking) { this.lastBlink = f.t; if (lid < 0.25) this.blinking = false; }

    if (!measuring) {
      this.idle.push({ t: f.t, gx, gy, speed, values });
      while (this.idle.length && f.t - this.idle[0].t > 6000) this.idle.shift();
      if (this.idleSpan >= CALIBRATION_MS) this.updateRest();
    } else if (this.rest) {
      const m = this.m;
      const step = gap ? 0 : dt;
      m.ms += step;
      if (blink) m.blinks++;
      const eyesShut = f.t - this.lastBlink < 150;
      if (!eyesShut) {
        const away = Math.hypot(gx - this.rest.gx, gy - this.rest.gy) > AWAY_DEG;
        if (away && !m.isAway) m.awayCount++;
        m.isAway = away;
      }
      if (m.isAway) m.away += step;
      m.head.push(speed);
      if (f.hz) m.pitch.push(12 * Math.log2(f.hz / 100));
    }

    const found = this.detectMicro(f, values);
    if (measuring && this.rest) for (const e of found) this.m.events.push({ ...e, at: this.m.ms });
    this.last = f;
    return { micro: measuring ? found : [], blink };
  }

  updateRest() {
    const i = this.idle;
    this.rest = {
      gx: median(i.map((s) => s.gx)),
      gy: median(i.map((s) => s.gy)),
      speed: median(i.map((s) => s.speed)),
      noise: GROUPS.map((_, k) => spread(i.map((s) => s.values[k]))),
    };
  }

  // Een micro-expressie: snel omhoog, en binnen een halve seconde weer terug.
  detectMicro(f, values) {
    const out = [];
    const nearBlink = f.t - this.lastBlink < 250;
    GROUPS.forEach((g, k) => {
      const tr = this.tracks[k];
      const v = values[k];
      const base = median(tr.hist.map((h) => h.v));
      const warm = tr.hist.length > 8;
      tr.hist.push({ t: f.t, v });
      while (f.t - tr.hist[0].t > 1800) tr.hist.shift();
      if (!warm) return;
      const noise = this.rest ? this.rest.noise[k] : 0;
      const limit = clamp(3 * noise, g.min, g.min * 2) * (f.speaking ? g.speech : 1);
      const d = v - base;
      if (tr.start === null) {
        if (d > limit && !(g.eyes && nearBlink)) { tr.start = f.t; tr.peak = d; tr.limit = limit; tr.spoiled = false; }
        return;
      }
      tr.peak = Math.max(tr.peak, d);
      if (g.eyes && nearBlink) tr.spoiled = true;
      if (d < tr.limit / 2) {
        const ms = f.t - tr.start;
        if (!tr.spoiled && ms >= MICRO_MIN && ms <= MICRO_MAX) out.push({ id: g.id, label: g.label, ms: Math.round(ms), peak: tr.peak });
        tr.start = null;
      }
    });
    return out;
  }

  // Elk signaal: level 0 (rustig) tot 1 (sterk afwijkend), plus een leesbare uitkomst.
  signals() {
    const m = this.m;
    const sec = Math.max(m.ms / 1000, 3);
    const awayPart = m.away / (sec * 1000);
    const perMin = (m.blinks / sec) * 60;
    const speed = m.head.length ? mean(m.head) : 0;
    const restSpeed = this.rest ? this.rest.speed : 0;
    const voiced = m.pitch.length >= 15;
    const wobble = spread(m.pitch);
    const times = (n) => `${n}×`;
    return [
      { id: 'micro', label: 'Micro-expressies', weight: 0.35, level: 1 - Math.exp(-m.events.length / 2.5), text: times(m.events.length) },
      { id: 'gaze', label: 'Wegkijken', weight: 0.2, level: clamp(awayPart / 0.4), text: times(m.awayCount) },
      { id: 'blink', label: 'Knipperen', weight: 0.15, level: clamp((perMin - 15) / 35), text: times(m.blinks) },
      { id: 'head', label: 'Hoofdbeweging', weight: 0.15, level: clamp((speed - restSpeed - 6) / 30), text: speed - restSpeed < 14 ? 'rustig' : speed - restSpeed < 26 ? 'onrustig' : 'druk' },
      { id: 'voice', label: 'Stem', weight: voiced ? 0.15 : 0, level: voiced ? clamp((wobble - 1.5) / 4) : 0, text: !voiced ? 'niet gehoord' : wobble < 3 ? 'vlak' : wobble < 4.5 ? 'wisselend' : 'schommelt' },
    ];
  }

  score(signals = this.signals()) {
    const total = signals.reduce((s, x) => s + x.weight, 0);
    const avg = signals.reduce((s, x) => s + x.weight * x.level, 0) / total;
    return 1 / (1 + Math.exp(-(avg - 0.4) * 7.5));
  }
}

export function verdict(score) {
  if (score >= 0.55) return { id: 'lie', word: 'LEUGEN' };
  if (score <= 0.45) return { id: 'truth', word: 'WAARHEID' };
  return { id: 'unsure', word: 'TWIJFEL' };
}

// Toonhoogte via autocorrelatie. Geeft 0 terug als er geen duidelijke stem is.
export function pitchOf(buf, rate) {
  let rms = 0;
  for (const v of buf) rms += v * v;
  rms = Math.sqrt(rms / buf.length);
  if (rms < 0.012) return { rms, hz: 0 };
  const lo = Math.floor(rate / 350), hi = Math.floor(rate / 75);
  const n = buf.length - hi;
  if (n < hi) return { rms, hz: 0 };
  const corr = new Float32Array(hi + 1);
  let best = 0;
  for (let lag = lo; lag <= hi; lag++) {
    let s = 0, e1 = 0, e2 = 0;
    for (let i = 0; i < n; i += 2) { s += buf[i] * buf[i + lag]; e1 += buf[i] ** 2; e2 += buf[i + lag] ** 2; }
    corr[lag] = s / Math.sqrt(e1 * e2 || 1);
    best = Math.max(best, corr[lag]);
  }
  if (best < 0.6) return { rms, hz: 0 };
  // De eerste top die bijna even hoog is, voorkomt een octaaf te laag.
  for (let lag = lo + 1; lag < hi; lag++) {
    if (corr[lag] > best * 0.92 && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) return { rms, hz: rate / lag };
  }
  return { rms, hz: 0 };
}
