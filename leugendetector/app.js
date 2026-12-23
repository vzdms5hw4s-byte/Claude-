// Het verloop: kiezen wie je test, oefenen, vragen stellen, uitslag, en leren van wat het echt was.
import { PATIENCE, blinks, findAnswer, measure, microExpressions, settled } from './signals.js';
import { FACTS, QUESTIONS, bag, makeRound } from './questions.js';
import { fit, judge, tells } from './model.js';
import { loadTracker, look } from './tracker.js';
import { drawFace, drawMesh, drawWave } from './draw.js';
import * as cam from './camera.js';
import * as people from './people.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const nl = (v, digits) => v.toFixed(digits).replace('.', ',');

// Nooit twee keer dezelfde vraag, tot de hele lijst is geweest.
const nextFact = bag(FACTS, 'feit'), nextQuestion = bag(QUESTIONS, 'echt');

const S = { phase: 'start', mode: 'ander', person: null, model: null, round: null, trial: null, asks: [], result: null, question: '', typed: false, note: '', learned: null };
const track = { frames: [], env: [], hz: [] };
let tracker = null, seen = null, seenAt = -1e9, errors = 0, looping = false, flash = null, timer = 0;

/* Schermen */

const self = () => S.mode === 'zelf';
const cue = () => S.round?.trials[S.round.at];
const kept = () => S.typed || S.asks.length > 0;   // een eigen vraag, of een die je expres nog eens stelt
const askLabel = () => (self() ? 'Toon de vraag' : 'Vraag gesteld');
const chips = (list) => `<ul class="tells">${list.map((t) => `<li>${esc(t.text)}</li>`).join('')}</ul>`;

const SCREENS = {
  thuis() {
    const others = people.list(S.mode).filter((p) => p !== S.person);
    const choose = others.length || (S.person && S.model)
      ? `<select id="who" aria-label="Persoon">${S.person ? `<option>${esc(S.person.name)}</option>` : '<option>Nieuwe persoon</option>'}${others.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}${S.person ? '<option value="nieuw">Nieuwe persoon</option>' : ''}</select>` : '';
    if (!S.model) return {
      status: S.person ? S.person.name : 'Nieuwe persoon', word: 'Eerst oefenen',
      stage: `<p>${self()
        ? 'Je krijgt 12 korte vragen, dat duurt zo\'n 2 minuten. Antwoord hardop en zo snel mogelijk met ja of nee. Bij de helft moet je liegen.'
        : 'Lees 12 korte vragen voor, dat duurt zo\'n 2 minuten. De ander antwoordt hardop en zo snel mogelijk met ja of nee, en moet bij de helft liegen.'}</p>
        ${S.person ? '' : `<label class="field">Naam <input id="name" maxlength="20" autocomplete="off" value="${self() ? 'Ikzelf' : ''}" placeholder="Wie test je?"></label>`}${warn()}`,
      go: 'Start oefenronde', extra: choose,
    };
    const again = S.asks.length, r = S.person.real, asked = r.right + r.wrong;
    const weak = S.model.level === 'zwak';
    return {
      status: again ? `Stel hem voor de ${again + 1}e keer` : 'Klaar voor je vraag', word: S.person.name,
      sub: `${S.model.right} van ${S.model.count} goed voorspeld`,
      stage: `${warn()}<h2>${weak ? 'Ik zie nog weinig verschil. Oefen nog een ronde.' : 'Bij een leugen'}</h2>${weak ? '' : chips(tells(S.model).slice(0, 4))}
        ${asked ? `<p>Echte vragen: ${r.right} van ${asked} goed${r.doubt ? `, ${r.doubt} keer twijfel` : ''}.</p>` : ''}`,
      go: askLabel(), extra: `${choose}<button type="button" data-do="oefenen">Oefenen</button><button type="button" data-do="wissen">Wissen</button>`,
    };
  },
  oefen() {
    const c = cue();
    return {
      status: c.warmup ? 'Proefvraag, telt niet mee' : `Vraag ${S.round.at} van ${S.round.trials.length - 1}`,
      word: c.lie ? 'LIEG' : 'EERLIJK',
      sub: self() ? (c.lie ? 'Geef het foute antwoord' : 'Geef het goede antwoord') : `Zeg eerst: "${c.lie ? 'nu liegen' : 'nu eerlijk'}"`,
      stage: warn() || line(self() ? 'Tik, lees de vraag en antwoord meteen hardop.' : 'Lees dan de vraag voor en tik zodra je klaar bent.'),
      go: askLabel(), extra: '<button type="button" data-do="stoppen">Stoppen</button>',
    };
  },
  luister() {
    const base = S.round ? SCREENS.oefen() : { word: S.person.name, sub: '', extra: '<button type="button" data-do="stoppen">Stoppen</button>' };
    if (S.trial?.answer?.sure) return { ...base, wait: true, status: 'Nog even kijken', go: 'Antwoord binnen', stage: line(self() ? 'Kijk nog even in de camera.' : 'Houd de camera nog even stil.') };
    return { ...base, status: 'Luistert', go: 'Antwoord gegeven', tap: self(), stage: line(self() ? 'Zeg het hardop. Tikken mag ook.' : 'Hoort de app het antwoord niet? Tik dan zelf.') };
  },
  genoteerd() {
    return { ...SCREENS.oefen(), status: 'Reactietijd', word: `${nl(S.learned.latency / 1000, 2)} s`, sub: S.learned.micro.map((m) => m.label).slice(0, 1).join(''), stage: line('De volgende vraag komt eraan.'), go: 'Gemeten', wait: true };
  },
  geleerd() {
    const m = S.model, good = tells(m).slice(0, 5), half = Math.round(m.count / 2);
    const text = { sterk: 'Dat is duidelijk beter dan gokken.', matig: 'Iets beter dan gokken. Nog een ronde maakt het scherper.', zwak: 'Dat lijkt op gokken. Oefen nog een ronde.' }[m.level];
    return {
      status: 'Oefenronde klaar', word: `${m.right} van ${m.count} goed`, sub: `Gokken geeft er ongeveer ${half}`,
      stage: `<p>${text}</p>${good.length ? `<h2>Zo herken ik een leugen bij ${about()}</h2>${chips(good)}` : ''}`,
      go: m.level === 'zwak' ? 'Nog een oefenronde' : 'Stel een echte vraag',
      extra: m.level === 'zwak' ? '<button type="button" data-do="vragen">Toch een vraag stellen</button>' : '<button type="button" data-do="oefenen">Nog een oefenronde</button>',
    };
  },
  uitslag() {
    const r = S.result;
    const rows = r.signals.slice(0, 4).map((s, i) => `<div style="--i:${i}"><dt>${s.label}</dt><dd>${show(s.id)}</dd><span><i style="left:${Math.round(100 / (1 + Math.exp(-s.value * 2.5)))}%"></i></span></div>`).join('');
    const seenMicro = r.info.micro.map((m) => m.label).filter((l, i, a) => a.indexOf(l) === i).slice(0, 2);
    return {
      status: S.asks.length > 1 ? `Uitslag na ${S.asks.length} keer vragen` : 'Uitslag', word: r.ready ? r.word : 'Even wegen',
      stage: `<div class="ends"><p><span>eerlijk</span><span>leugen</span></p></div><dl class="rows">${rows}</dl>
        ${seenMicro.length ? `<p>Gezien: ${seenMicro.join(', ').toLowerCase()}.</p>` : ''}
        <div class="truth">${S.learned ? `<p>Onthouden, bedankt.</p>` : '<p>Wat was het echt?</p><button type="button" data-do="was-eerlijk">Eerlijk</button><button type="button" data-do="was-leugen">Leugen</button>'}</div>`,
      go: 'Volgende vraag', extra: S.learned ? '' : '<button type="button" data-do="nogeens">Vraag het nog eens</button>',
    };
  },
};
const about = () => (self() && S.person.name === 'Ikzelf' ? 'jou' : esc(S.person.name));
const line = (text) => `<p>${text}</p>`;
const warn = () => (S.note ? `<p class="warn" role="alert">${S.note}</p>` : '');

function show(id) {
  const { info, x } = S.result, w = S.model.weights[id];
  if (id === 'latency') return `${nl(info.latency / 1000, 2)} s`;
  if (id === 'dur') return `${nl(info.dur / 1000, 2)} s`;
  if (id === 'pitch') return `${Math.round(info.hz)} Hz`;
  if (id === 'blink') return `${info.blinks}×`;
  if (id === 'micro') return `${info.micro.length}×`;
  if (id === 'gaze') return `${Math.round(info.away)}°`;
  const z = (x[id] - w.truth) / w.sd;
  return z > 0.5 ? 'meer' : z < -0.5 ? 'minder' : 'normaal';
}

function render() {
  document.body.dataset.phase = S.phase;
  document.body.dataset.tone = S.phase === 'uitslag' ? (S.result.ready ? S.result.id : '') : S.round && S.phase !== 'geleerd' ? (cue().lie ? 'lie' : 'truth') : '';
  if (S.phase === 'start') return;
  const v = SCREENS[S.phase]();
  $('status').textContent = v.status;
  $('word').textContent = v.word;
  $('sub').textContent = v.sub ?? '';
  $('stage').innerHTML = v.stage;
  $('extra').innerHTML = v.extra;
  $('go').textContent = v.go;
  $('go').dataset.wait = v.wait ? '1' : '';
  $('go').hidden = !!v.tap;
  $('answers').hidden = !v.tap;
  const own = S.phase === 'thuis' && !!S.model, hidden = self() && (S.phase === 'oefen' || own);
  const box = $('question');
  box.parentElement.hidden = ['geleerd'].includes(S.phase) || (S.phase === 'thuis' && !S.model);
  box.readOnly = !own;
  box.value = hidden && !S.typed ? '' : S.question;
  box.placeholder = S.phase === 'oefen' ? 'De vraag komt als je tikt' : S.asks.length ? 'Dezelfde vraag als net' : 'Verrassingsvraag. Of typ er zelf een.';
  $('next').hidden = !own || self();
  grow();
  if (S.phase === 'uitslag') reveal();
  tick(performance.now(), true);
}

// Laat het percentage vanaf 50% oplopen of zakken, met elk signaal dat in beeld komt.
function reveal() {
  clearInterval(timer);
  const { result } = S, put = (p) => { $('sub').innerHTML = `<b>${Math.round(p * 100)}%</b> kans op een leugen`; $('bar').style.width = `${p * 100}%`; };
  if (result.ready) return put(result.chance);
  const done = () => { clearInterval(timer); result.ready = true; if (S.result === result && S.phase === 'uitslag') { $('word').textContent = result.word; document.body.dataset.tone = result.id; put(result.chance); } };
  if (still) return done();
  const rows = result.signals.slice(0, 4).map((s) => s.value);
  let n = 0;
  put(0.5);
  timer = setInterval(() => {
    n++;
    if (n >= rows.length) return done();
    put(1 / (1 + Math.exp(-rows.slice(0, n).reduce((a, b) => a + b, 0))));
  }, 280);
}

function go(phase, change = {}) { Object.assign(S, { note: '' }, change, { phase }); render(); }

/* Verloop */

function home(change = {}) {
  clearTimeout(timer);
  S.model = S.person ? fit(S.person.samples) : null;
  // Lees je de vraag zelf, dan blijft hij geheim tot je tikt.
  go('thuis', { round: null, trial: null, asks: [], result: null, learned: null, typed: false, question: S.model && !self() ? nextQuestion() : '', ...change });
}

function startRound() {
  if (!S.person) S.person = people.add(S.mode, $('name')?.value.trim() || (self() ? 'Ikzelf' : `Persoon ${people.list(S.mode).length + 1}`));
  S.round = { trials: makeRound(nextFact, Date.now()), at: 0 };
  go('oefen', { question: cue().q, asks: [], typed: false, result: null });
}

function askNow(t) {
  if (!S.round) {
    const own = $('question').value.trim();
    if (own && own !== S.question) Object.assign(S, { question: own, typed: true, asks: [] });
    S.question ||= nextQuestion();
  }
  $('question').blur();
  const reading = self() ? 200 + 120 * S.question.split(/\s+/).length : 0;
  S.trial = { tap: t, reading, tapped: 0, answer: null, checked: 0, micro: 0 };
  go('luister');
}

function follow(t) {
  const { trial } = S;
  if (S.phase !== 'luister' || !trial || t - trial.checked < 120) return;
  trial.checked = t;
  const had = !!trial.answer?.sure;
  trial.answer = findAnswer(track, trial.tap, { reading: trial.reading, mic: cam.state.mic, tapped: trial.tapped });
  const { answer } = trial;
  const found = microExpressions(track.frames, blinks(track.frames), (x) => answer && x > answer.from - 100 && x < answer.to + 120).filter((m) => m.t > trial.tap);
  if (found.length > trial.micro) flash = { text: found.at(-1).label, until: t + 1100 };
  trial.micro = found.length;
  trial.found = found;
  if (!!answer?.sure !== had) render();
  if (!answer && t - trial.tap - trial.reading > PATIENCE) {
    return again('Geen antwoord gehoord.', self() ? 'Praat harder, of tik op Ja of Nee.' : 'Laat de ander harder praten, of tik zelf.');
  }
  if (answer && (settled(answer, t) || t - trial.tap > 20000)) {
    const m = measure(track, trial.tap, answer);
    if (m.problem) return again('Het gezicht was niet goed in beeld.');
    if (self() && kept()) m.x.latency = null;   // die vraag kende je al, dus de tijd is niet te vergelijken
    S.trial = null;
    if (S.round) noted(m); else decide(m);
  }
}
// Mislukt? Dan komt er een andere vraag, anders blijf je op dezelfde hangen. Alleen je eigen vraag blijft staan.
function again(what, tip = '') {
  const stay = !S.round && kept(), note = `${what} ${tip} ${stay ? 'Probeer het nog eens.' : 'Je krijgt een andere vraag.'}`;
  if (S.round) cue().q = nextFact();
  const question = S.round ? cue().q : stay ? S.question : self() ? '' : nextQuestion();
  go(S.round ? 'oefen' : 'thuis', { trial: null, note, question });
}

// Antwoord aangetikt: de uitweg als de app het niet hoort.
let pressed = 0;
addEventListener('pointerdown', (e) => { pressed = e.timeStamp; }, true);
function answered(e) {
  const { trial } = S, now = performance.now();
  const t = [pressed, e.timeStamp].find((x) => x <= now && now - x < 1000) ?? now;
  if (!trial || trial.answer?.sure || t - trial.tap < (trial.reading / 2 || 400)) return;   // een dubbele tik op de vorige knop telt niet
  trial.tapped = t;
  trial.checked = 0;
  follow(now);
}

function noted(m) {
  const { round, person } = S, c = cue();
  if (!c.warmup) { person.samples.push({ lie: c.lie, group: c.group, x: m.x }); people.save(); }
  go('genoteerd', { learned: m.info });
  timer = setTimeout(() => {
    if (round !== S.round) return;
    round.at++;
    if (round.at < round.trials.length) return go('oefen', { question: cue().q, learned: null });
    S.model = fit(person.samples);
    go('geleerd', { round: null, learned: null });
  }, 900);
}

function decide(m) {
  S.asks.push(m.x);
  go('uitslag', { result: { ...judge(S.model, S.asks), info: m.info, x: m.x }, learned: null });
}

function learn(lie) {
  const { person, result, asks } = S, real = person.real;
  if (result.id === 'unsure') real.doubt++; else if ((result.id === 'lie') === lie) real.right++; else real.wrong++;
  person.samples.push(...asks.map((x) => ({ lie, group: `echt ${Date.now()}`, x })));
  people.save();
  result.ready = true;
  go('uitslag', { learned: true });
}

const ACTIONS = {
  oefenen: startRound,
  vragen: () => home(),
  antwoord: (btn, e) => answered(e),
  stoppen: () => (!S.round && kept() ? go('thuis', { trial: null }) : home()),
  nogeens: () => go('thuis', { result: null }),
  'was-eerlijk': () => learn(false),
  'was-leugen': () => learn(true),
  wissen(btn) {
    if (btn.dataset.sure) { people.remove(S.person); S.person = people.last(S.mode); return home(); }
    btn.dataset.sure = '1';
    btn.textContent = 'Zeker weten?';
    setTimeout(() => { if (btn.isConnected) { btn.dataset.sure = ''; btn.textContent = 'Wissen'; } }, 3000);
  },
};
document.querySelector('.panel').addEventListener('click', (e) => { const b = e.target.closest('[data-do]'); if (b) ACTIONS[b.dataset.do](b, e); });
$('extra').addEventListener('change', (e) => {
  if (e.target.id !== 'who') return;
  const p = people.list(S.mode).find((x) => x.id === e.target.value);
  S.person = p ? people.use(p) : null;
  home();
});

$('go').onclick = (e) => {
  const now = performance.now(), t = now - e.timeStamp < 1000 && e.timeStamp <= now ? e.timeStamp : now;   // het moment van de tik zelf
  if (S.phase === 'thuis') return S.model ? askNow(t) : startRound();
  if (S.phase === 'oefen') return askNow(t);
  if (S.phase === 'geleerd') return S.model.level === 'zwak' ? startRound() : home();
  if (S.phase === 'luister') return answered(e);
  if (S.phase === 'uitslag') return home();
};

const box2 = $('question');
const grow = () => { box2.style.height = 'auto'; box2.style.height = `${box2.scrollHeight + 2}px`; };
box2.oninput = grow;
box2.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); box2.blur(); } };
$('next').onclick = () => home();
addEventListener('resize', grow);

/* Camera */

const reason = (e) => ({
  NotAllowedError: 'De camera is geblokkeerd. Sta camera en microfoon toe bij de site-instellingen van je browser.',
  NotFoundError: 'Er is geen camera gevonden op dit toestel.',
  NotReadableError: 'De camera is al in gebruik. Sluit andere apps die de camera gebruiken.',
}[e.name] || `Starten is mislukt. Probeer het opnieuw of open de pagina in Safari of Chrome. (${e.message || 'bestand niet geladen'})`);

const picks = [...document.querySelectorAll('[data-mode]')];
function fail(text) {
  cam.close();
  clearTimeout(timer);
  Object.assign(S, { phase: 'start', round: null, trial: null });
  $('error').textContent = text;
  $('loading').textContent = '';
  picks.forEach((b) => { b.disabled = false; });
  render();
}
cam.whenStopped(() => fail('De camera is gestopt.'));

async function begin(mode) {
  if (!navigator.mediaDevices?.getUserMedia) return fail('Deze browser geeft geen toegang tot de camera. Open de pagina in Safari of Chrome.');
  picks.forEach((b) => { b.disabled = true; });
  $('error').textContent = '';
  $('loading').textContent = 'Camera starten';
  cam.unlock();
  try {
    await cam.open(mode === 'zelf' ? 'user' : 'environment');
    tracker ??= await loadTracker((text) => { if (cam.state.stream) $('loading').textContent = text; });
    if (!cam.state.stream) return;
    $('loading').textContent = '';
    enter(mode);
    if (!looping) { looping = true; nextFrame(); }
  } catch (e) {
    console.error(e);
    fail(reason(e));
  }
}
function enter(mode) {
  S.mode = mode;
  S.person = people.last(mode);
  track.frames.length = track.env.length = track.hz.length = 0;
  home();
}
picks.forEach((b) => { b.onclick = () => begin(b.dataset.mode); });

$('flip').onclick = async () => {
  const to = self() ? 'ander' : 'zelf';
  $('flip').disabled = true;
  try { await cam.open(to === 'zelf' ? 'user' : 'environment'); enter(to); } catch (e) { fail(reason(e)); }
  $('flip').disabled = false;
};

/* Elk beeld */

function nextFrame() {
  if (cam.video.requestVideoFrameCallback && !document.hidden && cam.video.srcObject) {
    let done = false;
    const once = () => { if (!done) { done = true; frame(); } };
    cam.video.requestVideoFrameCallback(once);
    setTimeout(once, 250);   // blijft lopen als de camera even hapert
  } else requestAnimationFrame(frame);
}

function frame() {
  nextFrame();
  if (S.phase === 'start' || !tracker || cam.video.readyState < 2) return;
  const t = performance.now();
  try { seen = look(tracker, cam.video, t); errors = 0; } catch (e) {
    console.error(e);
    if (++errors >= 10) { errors = 0; tracker = null; fail(reason(e)); }
    return;
  }
  if (seen) { seenAt = t; track.frames.push(seen.frame); }
  cam.hear(performance.now(), track);
  const keep = (S.trial ? S.trial.tap - 3000 : t - 6000);
  for (const k of ['frames', 'env', 'hz']) { let n = 0; while (track[k][n]?.t < keep) n++; if (n) track[k].splice(0, n); }
  follow(t);
  tick(t);
  paint(t);
}

let lastTick = 0;
function tick(t, now = false) {
  if (!now && t - lastTick < 150) return;
  lastTick = t;
  const recent = track.frames.filter((f) => t - f.t < 1500).length / 1.5, lost = t - seenAt > 600;
  const hint = lost ? 'Geen gezicht in beeld' : seen && seen.height * cam.video.videoHeight < 110 ? 'Kom dichterbij' : track.frames.length > 40 && recent < 13 ? 'Beeld hapert, zoek meer licht' : cam.state.mic || S.phase === 'start' ? 'Gezicht goed in beeld' : 'Geen microfoon, ik meet alleen het gezicht';
  if ($('hint').textContent !== hint) $('hint').textContent = hint;
  const needsFace = ['oefen', 'thuis'].includes(S.phase) && (S.model || S.round);
  const off = $('go').dataset.wait === '1' || (needsFace && (lost || track.frames.filter((f) => t - f.t < 2200).length < 15));
  if ($('go').disabled !== !!off) $('go').disabled = !!off;
}

function paint(t) {
  const { tone } = document.body.dataset, face = seen?.face, { mirrored } = cam.state;
  const label = S.phase === 'uitslag' && S.result.ready ? { text: S.result.word, tone } : flash && t < flash.until ? { text: flash.text, tone: 'unsure' } : null;
  drawFace($('overlay'), cam.video, face, { t, tone, mirrored, label });
  drawMesh($('mesh'), cam.video, face, { t, tone, mirrored, yaw: seen?.frame.yaw, progress: S.round ? S.round.at / S.round.trials.length : 0 });
  if (S.trial) drawWave($('wave'), track.env, { from: S.trial.tap - 1500, to: Math.max(S.trial.tap + 4500, t), answer: S.trial.answer, micro: S.trial.found, tone });
  else if (S.phase === 'oefen') drawWave($('wave'), track.env, { from: t - 6000, to: t, tone });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (S.trial) again('De app stond even op de achtergrond.'); } else cam.resume();
});
