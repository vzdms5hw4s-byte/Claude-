// Van ruwe beelden en geluid naar tien getallen per antwoord. Zonder DOM, dus los te testen.
//
// track = { frames: [{ t, yaw, pitch, gap, width, b }], env: [{ t, rms }], hz: [{ t, hz }] }
//   t in ms, hoeken in graden, gap en width zijn de mondopening en mondbreedte ten opzichte van het gezicht,
//   b zijn de blendshapes van MediaPipe, env is het volume per 10 ms.

const REST = 2200;        // zo lang vóór de vraag kijken we hoe iemand er in rust bij zit
const TAIL = 1300;        // zo lang na het antwoord kijken we door
export const SETTLE = TAIL + 150;
export const PATIENCE = 7000;
const MICRO = [50, 500];  // korter is ruis, langer is een gewone uitdrukking

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);
const quantile = (a, q) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};
const median = (a) => quantile(a, 0.5);
const pair = (b, name) => ((b[`${name}Left`] || 0) + (b[`${name}Right`] || 0)) / 2;
const between = (list, from, to) => list.filter((f) => f.t >= from && f.t <= to);

/* Geluid */

// Een stem op een meter afstand is zacht. De drempel volgt daarom de achtergrond in plaats van een vaste waarde.
export const voiceFloor = (env) => Math.max(0.0015, 3.5 * quantile(env.map((e) => e.rms), 0.2));

// Stukken waarin iemand praat. Na een harde stem ligt de drempel even hoger, anders telt de galm mee.
export function voiceSegments(env, floor = voiceFloor(env)) {
  const out = [];
  let ref = 0, last = null;
  env.forEach((e, i) => {
    const rms = Math.max(e.rms, env[i - 1]?.rms ?? 0, env[i + 1]?.rms ?? 0);
    const dt = last === null ? 10 : e.t - last;
    last = e.t;
    ref = Math.max(rms, ref * 10 ** (-0.003 * dt));   // zakt 6 dB per 100 ms
    if (rms <= Math.max(floor, 0.25 * ref)) return;
    const seg = out.at(-1);
    if (seg && e.t - seg.to < 120) seg.to = e.t; else out.push({ from: e.t, to: e.t });
  });
  return out.filter((s) => s.to - s.from >= 70);
}

// Toonhoogte via autocorrelatie. Geeft 0 terug als er geen duidelijke stem is.
export function pitchOf(buf, rate, floor = 0.003) {
  let energy = 0;
  for (const v of buf) energy += v * v;
  if (Math.sqrt(energy / buf.length) < floor) return 0;
  const lo = Math.floor(rate / 400), hi = Math.floor(rate / 75), n = buf.length - hi;
  if (n < hi) return 0;
  const corr = new Float32Array(hi + 1);
  let best = 0;
  for (let lag = lo; lag <= hi; lag++) {
    let s = 0, e1 = 0, e2 = 0;
    for (let i = 0; i < n; i += 2) { s += buf[i] * buf[i + lag]; e1 += buf[i] ** 2; e2 += buf[i + lag] ** 2; }
    corr[lag] = s / Math.sqrt(e1 * e2 || 1);
    best = Math.max(best, corr[lag]);
  }
  if (best < 0.6) return 0;
  // De eerste top die bijna even hoog is, voorkomt een octaaf te laag.
  for (let lag = lo + 1; lag < hi; lag++) {
    if (corr[lag] > best * 0.92 && corr[lag] >= corr[lag - 1] && corr[lag] >= corr[lag + 1]) return rate / lag;
  }
  return 0;
}

/* Wie praat er, en wanneer */

function mouthShift(frames, from, to) {
  const f = between(frames, from, to);
  if (f.length < 3) return 0;
  const range = (k) => quantile(f.map((x) => x[k]), 0.95) - quantile(f.map((x) => x[k]), 0.05);
  return range('gap') + 0.5 * range('width');
}

// Zonder microfoon geldt een bewegende mond als praten.
function mouthSegments(frames, need) {
  const out = [];
  for (const f of frames) {
    if (mouthShift(frames, f.t - 120, f.t + 120) < need * 0.7) continue;
    const seg = out.at(-1);
    if (seg && f.t - seg.to < 200) seg.to = f.t; else out.push({ from: f.t, to: f.t });
  }
  return out.filter((s) => s.to - s.from >= 100);
}

// Zoekt het antwoord: de eerste stem waarbij de mond in beeld meebeweegt. Stemmen van anderen vallen zo af.
// tap = moment van de tik. reading = leestijd als de ander de vraag zelf leest, 0 als hij is voorgelezen.
export function findAnswer(track, tap, { reading = 0, mic = true } = {}) {
  const frames = between(track.frames, tap - REST, Infinity);
  const still = [];
  for (let t = tap - REST; t < tap - 700; t += 250) still.push(mouthShift(frames, t, t + 700));
  const need = clamp(1.6 * median(still), 0.014, 0.05);
  const segs = mic ? voiceSegments(between(track.env, tap - REST, Infinity)) : mouthSegments(frames, need);
  const moves = (s) => !mic || mouthShift(frames, s.from - 250, Math.min(s.from + 450, s.to + 150)) >= need;
  const i = segs.findIndex((s) => s.from >= tap - (reading ? -100 : 500) && moves(s));
  if (i < 0) return null;
  const { from } = segs[i];
  let { to } = segs[i];
  for (const s of segs.slice(i + 1)) { if (s.from - to < 800 && moves(s)) to = s.to; else break; }
  let asked = tap + reading;
  if (!reading && mic && segs[i - 1]?.to > tap - 1000) asked = segs[i - 1].to;
  return { asked: Math.min(asked, from - 150), from, to };
}

/* Gezicht */

export const GROUPS = [
  { id: 'browUp', label: 'Wenkbrauwen omhoog', min: 0.14, speech: 1.2, eyes: false, get: (b) => Math.max(b.browInnerUp || 0, pair(b, 'browOuterUp')) },
  { id: 'browDown', label: 'Korte frons', min: 0.12, speech: 1.2, eyes: true, get: (b) => pair(b, 'browDown') },
  { id: 'eyeWide', label: 'Ogen opengesperd', min: 0.12, speech: 1, eyes: true, get: (b) => pair(b, 'eyeWide') },
  { id: 'nose', label: 'Neus gerimpeld', min: 0.06, speech: 1.5, eyes: false, get: (b) => pair(b, 'noseSneer') },
  { id: 'lips', label: 'Lippen op elkaar', min: 0.16, speech: 1.8, eyes: false, get: (b) => Math.max(pair(b, 'mouthPress'), b.mouthRollLower || 0) },
  { id: 'smirk', label: 'Scheve mondhoek', min: 0.12, speech: 1.6, eyes: false, get: (b) => Math.abs((b.mouthSmileLeft || 0) - (b.mouthSmileRight || 0)) },
];
const UPPER = ['browInnerUp', 'browOuterUpLeft', 'browOuterUpRight', 'browDownLeft', 'browDownRight', 'eyeWideLeft', 'eyeWideRight', 'eyeSquintLeft', 'eyeSquintRight', 'cheekSquintLeft', 'cheekSquintRight', 'noseSneerLeft', 'noseSneerRight'];

// Tijdstippen waarop de ogen dichtgaan, ten opzichte van hoe ver iemand ze normaal open heeft.
export function blinks(frames, rest = median(frames.map((f) => pair(f.b, 'eyeBlink')))) {
  const on = clamp(rest + 0.3, 0.35, 0.75), off = Math.min(on - 0.1, rest + 0.15), out = [];
  let shut = false;
  for (const f of frames) {
    const lid = pair(f.b, 'eyeBlink');
    if (!shut && lid > on) { shut = true; out.push({ from: f.t, to: f.t }); }
    if (shut) { out.at(-1).to = f.t; if (lid < off) shut = false; }
  }
  return out;
}

// Een micro-expressie: een spier die plots aanspant en binnen een halve seconde weer loslaat.
export function microExpressions(frames, shut = [], speaking = () => false) {
  const nearBlink = (t) => shut.some((s) => t > s.from - 80 && t < s.to + 250);
  const found = [];
  for (const g of GROUPS) {
    const hist = [];
    let run = null;
    for (const f of frames) {
      const v = g.get(f.b);
      while (hist.length && f.t - hist[0].t > 1500) hist.shift();
      const values = hist.map((h) => h.v);
      if (hist.length > 8) {
        const base = median(values);
        const noise = median(values.map((x) => Math.abs(x - base))) * 1.48;
        const d = v - base;
        if (!run) {
          const limit = clamp(3.5 * noise, g.min, 2 * g.min) * (speaking(f.t) ? g.speech : 1);
          if (d > limit) run = { from: f.t, limit, base, peak: d, spoiled: g.eyes && nearBlink(f.t) };
        } else {
          const now = v - run.base;
          run.peak = Math.max(run.peak, now);
          if (g.eyes && nearBlink(f.t)) run.spoiled = true;
          if (now < run.limit / 2) {
            const ms = f.t - run.from;
            if (!run.spoiled && ms >= MICRO[0] && ms <= MICRO[1]) found.push({ id: g.id, label: g.label, t: run.from, ms: Math.round(ms) });
            run = null;
          } else if (f.t - run.from > 1500) run = null;   // blijvende uitdrukking, geen micro-expressie
        }
      }
      hist.push({ t: f.t, v });
    }
  }
  return found.sort((a, b) => a.t - b.t);
}

function speed(frames, get) {
  const out = [];
  for (let i = 1; i < frames.length; i++) {
    const dt = (frames[i].t - frames[i - 1].t) / 1000;
    if (dt > 0 && dt < 0.25) out.push(get(frames[i], frames[i - 1]) / dt);
  }
  return mean(out);
}

/* Alles samen */

// Geeft { x, info } voor het leermodel, of { problem } als er te weinig te zien was.
export function measure(track, tap, answer) {
  const end = answer.to + TAIL;
  const rest = between(track.frames, tap - REST, tap), during = between(track.frames, answer.asked, end);
  const seen = [answer.asked, ...during.map((f) => f.t), end];
  let missing = 0;
  for (let i = 1; i < seen.length; i++) if (seen[i] - seen[i - 1] > 250) missing += seen[i] - seen[i - 1];
  if (rest.length < 8 || during.length < 12 || missing > 0.25 * (end - answer.asked)) return { problem: 'face' };

  const all = between(track.frames, tap - REST, end);
  const lidRest = median(rest.map((f) => pair(f.b, 'eyeBlink')));
  const shut = blinks(all, lidRest);
  const open = (t) => !shut.some((s) => t > s.from - 80 && t < s.to + 120);
  const speaking = (t) => t > answer.from - 100 && t < answer.to + 120;
  const quiet = during.filter((f) => !speaking(f.t));   // buiten het praten, want "nee" trekt je mond ook breed
  const sec = (end - answer.asked) / 1000;

  const look = (f) => [
    f.yaw + 15 * ((f.b.eyeLookOutLeft || 0) + (f.b.eyeLookInRight || 0) - (f.b.eyeLookInLeft || 0) - (f.b.eyeLookOutRight || 0)),
    f.pitch + 25 * (pair(f.b, 'eyeLookDown') - pair(f.b, 'eyeLookUp')),
  ];
  const calm = rest.filter((f) => open(f.t)).map(look);
  const cx = median(calm.map((p) => p[0])), cy = median(calm.map((p) => p[1]));
  const away = mean(during.filter((f) => open(f.t)).map((f) => { const [x, y] = look(f); return Math.hypot(x - cx, y - cy); }));

  const micro = microExpressions(all, shut, speaking).filter((m) => m.t >= answer.asked);
  const count = shut.filter((s) => s.from >= answer.asked).length;
  const turn = (a, b) => Math.hypot(a.yaw - b.yaw, a.pitch - b.pitch);
  const strain = (a, b) => (open(a.t) ? UPPER.reduce((s, k) => s + Math.abs((a.b[k] || 0) - (b.b[k] || 0)), 0) : 0);
  const smile = (f) => pair(f.b, 'mouthSmile'), press = GROUPS.find((g) => g.id === 'lips').get;
  const tones = track.hz.filter((h) => h.hz && h.t >= answer.from && h.t <= answer.to + 40).map((h) => 12 * Math.log2(h.hz / 100));

  const latency = answer.from - answer.asked, dur = Math.max(80, answer.to - answer.from);
  return {
    x: {
      latency: Math.log(latency / 1000),
      dur: Math.log(dur / 1000),
      pitch: tones.length >= 3 ? median(tones) : null,
      blink: count / sec,
      gaze: Math.log(1 + away),
      micro: Math.min(5, micro.length),
      face: Math.log(0.1 + speed(during, strain)),
      smile: quiet.length > 5 ? mean(quiet.map(smile)) - mean(rest.map(smile)) : null,
      lips: quiet.length > 5 ? mean(quiet.map((f) => press(f.b))) - mean(rest.map((f) => press(f.b))) : null,
      head: Math.log((1 + speed(during, turn)) / (1 + speed(rest, turn))),
    },
    info: { latency, dur, blinks: count, away, micro, hz: tones.length >= 3 ? 100 * 2 ** (median(tones) / 12) : 0 },
  };
}
