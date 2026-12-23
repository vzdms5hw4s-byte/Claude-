// Leert per persoon het verschil tussen eerlijke en gelogen antwoorden.
//
// Per signaal schatten we hoe ver "eerlijk" en "gelogen" bij deze persoon uit elkaar liggen, en trekken
// dat naar een voorzichtige beginschatting toe. Met weinig antwoorden telt de beginschatting zwaar,
// met meer antwoorden de persoon zelf. De percentages worden geijkt op antwoorden die het model niet zag.

// prior: verwacht verschil in standaarddeviaties. Alleen reactietijd is in onderzoek een sterk signaal
// (Suchotzki e.a. 2017), een hogere stem een zwak signaal (DePaulo e.a. 2003). De rest moet blijken.
// sd: gewone spreiding tussen antwoorden van één persoon, als houvast bij weinig metingen.
export const FEATURES = [
  { id: 'latency', label: 'Reactietijd', prior: 0.6, sd: 0.3, more: 'Antwoordt later', less: 'Antwoordt sneller' },
  { id: 'dur', label: 'Antwoordduur', prior: 0, sd: 0.35, more: 'Praat langer', less: 'Antwoordt korter' },
  { id: 'pitch', label: 'Stemhoogte', prior: 0.15, sd: 1.5, more: 'Stem gaat omhoog', less: 'Stem gaat omlaag' },
  { id: 'blink', label: 'Knipperen', prior: 0, sd: 0.3, more: 'Knippert vaker', less: 'Knippert minder' },
  { id: 'gaze', label: 'Wegkijken', prior: 0, sd: 0.45, more: 'Kijkt vaker weg', less: 'Kijkt strakker vooruit' },
  { id: 'micro', label: 'Micro-expressies', prior: 0.1, sd: 0.9, more: 'Meer micro-expressies', less: 'Minder micro-expressies' },
  { id: 'face', label: 'Mimiek', prior: 0, sd: 0.4, more: 'Gezicht beweegt meer', less: 'Gezicht verstrakt' },
  { id: 'smile', label: 'Lachen', prior: 0, sd: 0.12, more: 'Lacht meer', less: 'Lacht minder' },
  { id: 'lips', label: 'Lippen persen', prior: 0.1, sd: 0.1, more: 'Perst de lippen op elkaar', less: 'Ontspant de lippen' },
  { id: 'head', label: 'Hoofdbeweging', prior: 0, sd: 0.45, more: 'Beweegt het hoofd meer', less: 'Houdt het hoofd stiller' },
];

export const OPTIONS = { tau: 0.4, cut: 0.12, scale: 0.75, scaleSd: 0.35, sdWeight: 4 };

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const sum = (a) => a.reduce((s, v) => s + v, 0);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const sigmoid = (v) => 1 / (1 + Math.exp(-v));
const has = (v) => typeof v === 'number' && Number.isFinite(v);

// samples: [{ lie: true|false, group, x: { latency: ..., ... } }]
function weigh(samples, o) {
  const out = {};
  for (const f of FEATURES) {
    const lie = samples.filter((s) => s.lie && has(s.x[f.id])).map((s) => s.x[f.id]);
    const truth = samples.filter((s) => !s.lie && has(s.x[f.id])).map((s) => s.x[f.id]);
    if (lie.length < 2 || truth.length < 2) continue;
    const m1 = mean(lie), m0 = mean(truth), n = lie.length + truth.length;
    const ss = sum(lie.map((v) => (v - m1) ** 2)) + sum(truth.map((v) => (v - m0) ** 2));
    const sd = Math.sqrt((o.sdWeight * f.sd ** 2 + ss) / (o.sdWeight + n - 2));
    const seen = (m1 - m0) / sd, unsure = 1 / lie.length + 1 / truth.length;
    const raw = (f.prior / o.tau ** 2 + seen / unsure) / (1 / o.tau ** 2 + 1 / unsure);
    const d = Math.sign(raw) * Math.max(0, Math.abs(raw) - o.cut);   // kleine verschillen zijn meestal toeval
    out[f.id] = { d, sd, mid: (m1 + m0) / 2, truth: m0, lie: m1 };
  }
  return out;
}

function parts(weights, x) {
  return FEATURES.filter((f) => weights[f.id] && has(x[f.id])).map((f) => {
    const w = weights[f.id];
    return { id: f.id, value: w.d * clamp((x[f.id] - w.mid) / w.sd, -2.5, 2.5) };
  });
}
const total = (weights, x) => sum(parts(weights, x).map((p) => p.value));

// Voorspelt elk antwoord met een model dat dit antwoord en zijn tegenhanger nooit heeft gezien.
function holdOut(samples, o) {
  const groups = [...new Set(samples.map((s) => s.group))];
  return groups.flatMap((g) => {
    const w = weigh(samples.filter((s) => s.group !== g), o);
    return samples.filter((s) => s.group === g).map((s) => ({ lie: s.lie, value: total(w, s.x) }));
  });
}

function calibrate(tests, o) {
  let best = 0, top = -Infinity;
  for (let k = 0; k <= 1.5; k += 0.05) {
    const fit = sum(tests.map((t) => Math.log(sigmoid((t.lie ? 1 : -1) * k * t.value)))) - (k - o.scale) ** 2 / (2 * o.scaleSd ** 2);
    if (fit > top) { top = fit; best = k; }
  }
  return best;
}

export const enough = (samples) => samples.filter((s) => s.lie).length >= 4 && samples.filter((s) => !s.lie).length >= 4;

export function fit(samples, options = {}) {
  if (!enough(samples)) return null;
  const o = { ...OPTIONS, ...options };
  const weights = weigh(samples, o), tests = holdOut(samples, o);
  const right = tests.filter((t) => t.value !== 0 && t.value > 0 === t.lie).length;
  const how = level(right, tests.length);
  // Zag het model weinig verschil, dan houdt het zich in en zegt het vaker "twijfel".
  const scale = calibrate(tests, o) * { sterk: 1, matig: 0.8, zwak: 0.6 }[how];
  return { weights, scale, right, count: tests.length, level: how };
}

// Hoe groot is de kans dat puur gokken dit ook haalt?
function level(right, n) {
  let p = 0, c = 1;
  for (let k = 0; k <= n; k++) { if (k >= right) p += c; c = (c * (n - k)) / (k + 1); }
  p /= 2 ** n;
  return p < 0.05 ? 'sterk' : p < 0.2 ? 'matig' : 'zwak';
}

// asks: de metingen van één vraag, die vaker gesteld mag zijn. Herhalingen lijken op elkaar en tellen iets minder.
export function judge(model, asks) {
  const each = asks.map((x) => parts(model.weights, x));
  const strength = model.scale * (1 + 0.8 * (asks.length - 1)) / asks.length;
  const signals = FEATURES.map((f) => ({
    ...f, value: strength * sum(each.map((ps) => ps.find((p) => p.id === f.id)?.value ?? 0)),
  })).filter((s) => s.value !== 0).sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const chance = clamp(sigmoid(sum(signals.map((s) => s.value))), 0.03, 0.97);
  return { chance, signals, ...word(chance) };
}

export function word(chance) {
  if (chance >= 0.6) return { id: 'lie', word: 'LEUGEN' };
  if (chance <= 0.4) return { id: 'truth', word: 'WAARHEID' };
  return { id: 'unsure', word: 'TWIJFEL' };
}

// Waaraan je bij deze persoon een leugen herkent, sterkste eerst.
export function tells(model) {
  return FEATURES.filter((f) => Math.abs(model.weights[f.id]?.d ?? 0) >= 0.2)
    .sort((a, b) => Math.abs(model.weights[b.id].d) - Math.abs(model.weights[a.id].d))
    .map((f) => ({ id: f.id, text: model.weights[f.id].d > 0 ? f.more : f.less, weight: model.weights[f.id] }));
}
