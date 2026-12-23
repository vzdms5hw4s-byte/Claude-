// Van ruwe beelden en geluid naar tien getallen per antwoord. Zonder DOM, dus los te testen.
//
// track = { frames: [{ t, yaw, pitch, gap, width, b }], env: [{ t, rms }], hz: [{ t, hz }] }
//   t in ms, hoeken in graden, gap en width zijn de mondopening en mondbreedte ten opzichte van het gezicht,
//   b zijn de blendshapes van MediaPipe, env is het volume per 10 ms.

const REST = 2200;        // zo lang vóór de vraag kijken we hoe iemand er in rust bij zit
const TAIL = 1300;        // zo lang na het antwoord kijken we door
export const SETTLE = TAIL + 150;
const DOUBT = 2500;       // en zo lang als het antwoord niet zeker is
export const PATIENCE = 7000;
// clear: hoeveel harder dan de achtergrond een stem is die op zichzelf al duidelijk is.
// faint: hoeveel het geluid minstens opkomt als de mond beweegt. mouth: hoeveel meer de mond beweegt dan in rust. lead: van eerste
// mondbeweging tot stem in ms, slack: hoeveel dat mag schelen. rival: wanneer een eerder moment sterk genoeg is.
export const VOICE = { clear: 2.5, faint: 1.5, lead: 220, slack: 140, mouth: 2, rival: 0.35 };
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

// De drempel volgt de achtergrond. Een vaste drempel kan niet: een gewone stem op een meter afstand geeft
// op een telefoon maar zo'n 0,002, en dat verschilt ook nog per toestel.
export const voiceFloor = (env) => Math.max(0.0003, VOICE.clear * quantile(env.map((e) => e.rms), 0.2));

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

// Hoeveel de mond beweegt rond elk beeld. Eerst licht gemiddeld, want de meetpunten trillen een beetje.
function mouthMotion(frames, reach) {
  const near = (list, ms) => {
    let a = 0, b = 0;
    return list.map((f) => {
      while (list[a].t < f.t - ms) a++;
      while (b < list.length && list[b].t <= f.t + ms) b++;
      return list.slice(a, b);
    });
  };
  const calm = near(frames, 40).map((w, i) => ({ t: frames[i].t, gap: mean(w.map((f) => f.gap)), width: mean(w.map((f) => f.width)) }));
  const range = (w, k) => { const v = w.map((f) => f[k]); return Math.max(...v) - Math.min(...v); };
  return near(calm, reach).map((w, i) => ({ t: calm[i].t, v: w.length < 3 ? 0 : range(w, 'gap') + 0.5 * range(w, 'width') }));
}

// Stukken waarin de mond duidelijk meer beweegt dan in rust.
function mouthSegments(frames, tap) {
  const moved = mouthMotion(frames, 120), out = [];
  const need = clamp(VOICE.mouth * median(moved.filter((m) => m.t < tap - 600).map((m) => m.v)), 0.012, 0.045);
  for (const { t, v } of moved) {
    if (v < need) continue;
    const seg = out.at(-1);
    if (seg && t - seg.to < 200) { seg.to = t; seg.peak = Math.max(seg.peak, v); } else out.push({ from: t, to: t, peak: v });
  }
  return out.filter((s) => s.to - s.from >= 130);
}

// Komt het geluid op terwijl deze mond beweegt? Zo is ook een zachte stem in een rumoerige kamer te vinden.
function voiceUnder(lips, env, since) {
  const before = between(env, Math.max(lips.from - 600, since), lips.from - 40).map((e) => e.rms);
  const part = between(env, lips.from - 40, lips.to + 60);
  if (before.length < 8 || part.length < 8) return null;
  const level = part.map((_, i) => { const w = part.slice(Math.max(0, i - 2), i + 3); return Math.sqrt(mean(w.map((e) => e.rms ** 2))); });
  const base = Math.max(median(before), 1e-5), top = Math.max(...level);
  if (top < VOICE.faint * base) return null;
  // Het begin ligt halverwege de stijging, teruggezocht vanaf het hardste punt.
  const half = Math.sqrt(base * top), loud = (i) => level[i] >= half;
  let i = level.indexOf(top), k = i;
  for (let n = i; n >= 0 && i - n <= 8; n--) if (loud(n)) i = n;
  for (let n = k; n < level.length && n - k <= 12; n++) if (loud(n)) k = n;
  return { from: part[i].t, to: part[k].t, top, clear: top > 4 * base };
}

// Einde van de voorgelezen vraag: het laatste moment waarop de vraagsteller, dicht bij de telefoon, nog hard klinkt.
function questionEnd(env, tap, before) {
  const part = between(env, tap - 1500, Math.min(tap + 100, before - 60));
  const loud = quantile(part.map((e) => e.rms), 0.9);
  if (loud < 2 * voiceFloor(env)) return tap - 150;
  return part.findLast((e) => e.rms > 0.25 * loud).t;
}

// Zoekt het antwoord. Een stem telt alleen als de mond in beeld meebeweegt, zo vallen stemmen van anderen af.
// tap = moment van de tik. reading = leestijd als de ander de vraag zelf leest, 0 als hij is voorgelezen.
// tapped = moment waarop iemand het antwoord aantikte. Dat is de uitweg als er niets te horen of te zien was.
export function findAnswer(track, tap, { reading = 0, mic = true, tapped = 0 } = {}) {
  const frames = between(track.frames, tap - REST, Infinity), env = mic ? between(track.env, tap - REST, Infinity) : [];
  const first = tap + (reading ? 100 : -500), since = reading ? tap - REST : tap + 50;   // de vraag zelf is geen achtergrond
  const inTime = (t) => t >= first && !(tapped && (reading ? t > tapped + 300 : t > tapped + 100 || t < tapped - 1500));
  const lips = mouthSegments(frames, tap).filter((m) => inTime(m.from + VOICE.lead));
  const voices = voiceSegments(env).filter((s) => inTime(s.from));
  const peak = (from, to) => Math.max(0, ...between(env, from, to).map((e) => e.rms));
  const answer = (a) => ({ ...a, to: Math.max(a.to, a.from + 80), asked: Math.min(reading ? tap + reading : questionEnd(env, tap, a.from), a.from - 150) });

  // 1. Geluid en mond samen. Van alle momenten telt het eerste dat bijna zo sterk is als het sterkste.
  const both = [];
  for (const m of lips) {
    const v = voiceUnder(m, env, since), guess = m.from + VOICE.lead;
    if (!v) continue;
    const s = v.clear && voices.find((x) => x.from > m.from - 100 && x.from < m.to + 50 && peak(x.from, x.from + 200) > 0.3 * v.top);
    const from = s ? s.from : v.clear ? v.from : clamp(v.from, guess - VOICE.slack, guess + VOICE.slack);
    // Woorden die binnen dezelfde mondbeweging volgen, horen bij hetzelfde antwoord.
    const to = s ? voices.filter((x) => x.from >= s.from && x.from < m.to + 50).reduce((end, x) => (x.from - end < 800 ? Math.max(end, x.to) : end), s.to) : v.to;
    if (from >= first) both.push({ from, to, by: 'voice', clear: v.clear, sure: true, score: v.top * m.peak });
  }
  if (both.length) {
    const best = Math.max(...both.map((b) => b.score)), good = both.filter((b) => b.score >= VOICE.rival * best);
    let { to } = good[0];
    for (const b of good) if (b.from - to < 800) to = Math.max(to, b.to);   // "eh... nee" is één antwoord
    return answer({ ...good[0], to });
  }
  // 2. Een duidelijke stem terwijl de mond maar een klein beetje beweegt.
  const wide = mouthMotion(frames, 350), some = clamp(1.6 * median(wide.filter((m) => m.t < tap - 700).map((m) => m.v)), 0.014, 0.045);
  const mumbled = voices.filter((s) => wide.some((w) => w.t > s.from - 60 && w.t < s.from + 260 && w.v >= some));
  if (mumbled.length) return answer({ ...mumbled[0], by: 'voice', clear: true, sure: false });
  // 3. Aangetikt. Wie de vraag stelde, tikt zelf ook iets later dan het antwoord.
  if (tapped) { const at = reading ? tapped : tapped - 250; return answer({ from: at, to: at, by: 'tap', clear: false, sure: true }); }
  // 4. Zonder microfoon moet de mond het alleen doen. Met microfoon niet: een glimlach of slikken is geen antwoord.
  if (mic || !lips.length) return null;
  const m = lips.reduce((a, b) => (b.peak > 1.5 * a.peak ? b : a));
  return answer({ from: m.from + VOICE.lead, to: m.to, by: 'mouth', clear: false, sure: false });
}

// Is het antwoord binnen? Daarna kijken we nog even door. Bij twijfel wachten we langer op iets beters.
export const settled = (answer, t) => t - answer.to > (answer.sure ? SETTLE : DOUBT);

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
  const tones = !answer.clear ? [] : track.hz.filter((h) => h.hz && h.t >= answer.from && h.t <= answer.to + 40).map((h) => 12 * Math.log2(h.hz / 100));

  const latency = answer.from - answer.asked, dur = Math.max(80, answer.to - answer.from);
  return {
    x: {
      latency: Math.log(latency / 1000),
      dur: answer.clear ? Math.log(dur / 1000) : null,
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
