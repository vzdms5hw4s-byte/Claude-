// node --test leugendetector/signals.test.mjs leugendetector/model.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { blinks, findAnswer, measure, microExpressions, pitchOf, voiceSegments } from './signals.js';

const near = (a, b, tol, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} hoort ongeveer ${b} te zijn`);
const during = (t, from, len) => t >= from && t < from + len;
let seed = 5;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);

// Eén vraag als tijdlijn. voices: [van, duur, volume], mouth: wanneer de mond in beeld beweegt.
function scene({ voices = [], mouth = [], shapes = () => ({}), yaw = () => 0, until = 6000, skip = () => false }) {
  const frames = [], env = [], hz = [];
  for (let t = -3000; t < until; t += 10) {
    const v = voices.find(([a, len]) => during(t, a, len));
    const tail = voices.map(([a, len, vol]) => (t >= a + len ? vol * 10 ** (-(t - a - len) * 0.0075) : 0));   // galm
    env.push({ t, rms: Math.max(0.0012 + 0.0004 * noise(), v ? v[2] * (0.8 + 0.4 * Math.abs(Math.sin(t / 40))) : 0, ...tail) });
  }
  for (let t = -3000; t < until; t += 33.3) {
    if (skip(t)) continue;
    const talk = mouth.some(([a, len]) => during(t, a, len));
    frames.push({ t, yaw: yaw(t) + noise() * 0.4, pitch: noise() * 0.4, gap: 0.01 + noise() * 0.003 + (talk ? 0.04 * Math.abs(Math.sin(t / 60)) : 0), width: 0.35 + noise() * 0.004, b: { eyeBlinkLeft: 0.08, eyeBlinkRight: 0.08, ...shapes(t) } });
    const v = voices.find(([a, len]) => during(t, a + 40, len - 40));
    if (v) hz.push({ t, hz: v[3] ?? 200 });
  }
  return { frames, env, hz };
}

test('meet de tijd tussen het eind van de vraag en het begin van het antwoord', () => {
  // De vraagsteller praat hard tot -150, tikt op 0, de ander antwoordt zachter vanaf 550.
  const s = scene({ voices: [[-1700, 1550, 0.12, 110], [550, 350, 0.02, 220]], mouth: [[500, 400]] });
  const a = findAnswer(s, 0);
  near(a.from, 550, 30, 'begin');
  near(a.to, 900, 150, 'eind');   // de galm telt steeds even lang mee
  near(a.asked, -150, 140, 'einde vraag');
  near(measure(s, 0, a).info.hz, 220, 3, 'toon');
});

test('een ander die praat terwijl de mond in beeld stil is, telt niet als antwoord', () => {
  const s = scene({ voices: [[-1500, 1400, 0.1], [400, 500, 0.1], [1800, 300, 0.03]], mouth: [[1750, 380]] });
  near(findAnswer(s, 0).from, 1800, 30);
  assert.equal(findAnswer(scene({ voices: [[400, 500, 0.1]] }), 0), null);
});

test('antwoord vóór de tik wordt ook gevonden', () => {
  const s = scene({ voices: [[-1900, 1450, 0.1], [-120, 300, 0.03]], mouth: [[-170, 350]] });
  near(findAnswer(s, 0).from, -120, 30);
});

test('zelf lezen: de leestijd gaat eraf', () => {
  const s = scene({ voices: [[1500, 300, 0.05]], mouth: [[1450, 380]] });
  const a = findAnswer(s, 0, { reading: 700 });
  near(a.asked, 700, 1);
  near(a.from, 1500, 30);
});

test('zonder microfoon telt het begin van de mondbeweging', () => {
  const s = { ...scene({ mouth: [[800, 400]] }), env: [], hz: [] };
  near(findAnswer(s, 0, { mic: false }).from, 800, 150);
});

test('een aarzelend antwoord in twee stukken is één antwoord', () => {
  const s = scene({ voices: [[500, 300, 0.05], [1300, 400, 0.05]], mouth: [[450, 1300]] });
  near(findAnswer(s, 0).to, 1700, 150);
});

test('gezicht uit beeld geeft een melding in plaats van een meting', () => {
  const s = scene({ voices: [[500, 300, 0.05]], mouth: [[450, 380]], skip: (t) => during(t, 900, 1000) });
  assert.equal(measure(s, 0, findAnswer(s, 0)).problem, 'face');
});

test('knipperen, wegkijken en lachen komen in de juiste richting terug', () => {
  const base = { voices: [[600, 300, 0.05]], mouth: [[550, 380]] };
  const calm = scene(base);
  const busy = scene({ ...base, yaw: (t) => (during(t, 100, 1500) ? 18 : 0), shapes: (t) => {
    const lid = during(t, 1000, 140) || during(t, 1600, 140) ? 0.8 : 0.08, smile = t > 200 ? 0.5 : 0;
    return { eyeBlinkLeft: lid, eyeBlinkRight: lid, mouthSmileLeft: smile, mouthSmileRight: smile };
  } });
  const a = measure(calm, 0, findAnswer(calm, 0)), b = measure(busy, 0, findAnswer(busy, 0));
  assert.equal(a.info.blinks, 0);
  assert.equal(b.info.blinks, 2);
  assert.ok(a.info.away < 1 && b.info.away > 8);
  assert.ok(b.x.smile > 0.3 && Math.abs(a.x.smile) < 0.02);
  assert.equal(a.info.micro.length, 0);
});

test('micro-expressie: kort wel, lang niet, tijdens een knipper niet', () => {
  const run = (shapes) => { const s = scene({ shapes }); return microExpressions(s.frames, blinks(s.frames)).map((m) => m.id); };
  assert.deepEqual(run((t) => ({ browInnerUp: during(t, 1000, 200) ? 0.5 : 0 })), ['browUp']);
  assert.deepEqual(run((t) => ({ browInnerUp: during(t, 1000, 1200) ? 0.5 : 0 })), []);
  assert.deepEqual(run((t) => { const on = during(t, 1000, 160); return { browDownLeft: on ? 0.4 : 0, browDownRight: on ? 0.4 : 0, eyeBlinkLeft: on ? 0.9 : 0, eyeBlinkRight: on ? 0.9 : 0 }; }), []);
});

test('half dichte ogen zijn geen knipper', () => {
  const lid = (v) => ({ eyeBlinkLeft: v, eyeBlinkRight: v });
  assert.equal(blinks(scene({ shapes: () => lid(0.42) }).frames).length, 0);
  assert.equal(blinks(scene({ shapes: (t) => lid(during(t, 500, 130) ? 0.85 : 0.42) }).frames).length, 1);
});

test('stem in stilte en in geroezemoes', () => {
  const quiet = scene({ voices: [[500, 400, 0.01]] }).env;
  assert.equal(voiceSegments(quiet).length, 1);
  const cafe = quiet.map((e) => ({ t: e.t, rms: Math.hypot(e.rms, 0.008 + 0.003 * noise()) }));
  assert.equal(voiceSegments(cafe).length, 0, 'even hard als de achtergrond is geen stem');
});

test('toonhoogte klopt, stilte en ruis geven 0', () => {
  const rate = 48000, wave = (f) => Float32Array.from({ length: 2048 }, (_, i) => 0.05 * Math.sin((2 * Math.PI * f * i) / rate) + 0.02 * Math.sin((4 * Math.PI * f * i) / rate));
  for (const f of [95, 180, 260, 340]) near(pitchOf(wave(f), rate), f, f * 0.02);
  assert.equal(pitchOf(new Float32Array(2048), rate), 0);
  assert.equal(pitchOf(Float32Array.from({ length: 2048 }, () => noise() * 0.4), rate), 0);
});

test('een zachte stem en een zachte microfoon worden gehoord', () => {
  // Gemeten in de app: stem 0,0031 tegen achtergrond 0,0012. Daarop bleef dezelfde vraag terugkomen.
  near(findAnswer(scene({ voices: [[900, 350, 0.0031]], mouth: [[800, 500]] }), 0, { reading: 300 }).from, 900, 60);
  const s = scene({ voices: [[900, 350, 0.02]], mouth: [[800, 500]] });
  s.env.forEach((e) => { e.rms /= 12; });
  near(findAnswer(s, 0, { reading: 300 }).from, 900, 40);
});

test('in een rumoerige kamer wijst de mond de stem aan', () => {
  const s = scene({ voices: [[900, 350, 0.035]], mouth: [[800, 500]] });
  s.env.forEach((e) => { e.rms = Math.hypot(e.rms, 0.018 * (1 + 0.4 * Math.sin(e.t / 190)) + 0.004 * noise()); });
  const a = findAnswer(s, 0, { reading: 300 });
  near(a.from, 900, 130);
  assert.equal(a.by, 'voice');
});

test('alleen een bewegende mond is genoeg zonder microfoon, maar niet met', () => {
  const s = scene({ mouth: [[800, 450]] });
  const a = findAnswer(s, 0, { reading: 300, mic: false });
  assert.equal(a.by, 'mouth');
  near(a.from, 900, 130);
  assert.equal(findAnswer(s, 0, { reading: 300 }), null, 'een glimlach is geen antwoord');
});

test('een tik telt als antwoord, maar een stem gaat voor', () => {
  const stil = findAnswer(scene({}), 0, { reading: 300, tapped: 1000 });
  assert.deepEqual([stil.by, stil.from], ['tap', 1000]);
  const s = scene({ voices: [[900, 350, 0.05]], mouth: [[800, 500]] });
  assert.equal(findAnswer(s, 0, { reading: 300, tapped: 1100 }).by, 'voice');
  assert.equal(measure(scene({}), 0, stil).x.dur, null, 'van een tik is de lengte niet te meten');
});
