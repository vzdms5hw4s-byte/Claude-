import test from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES, enough, fit, judge, tells } from './model.js';

function random(seed) {
  const u = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed + 0.5) / 2147483648; };
  return () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
}
// Een persoon met vaste verschillen (in standaarddeviaties) tussen gelogen en eerlijk.
const answer = (n, person, lie) => Object.fromEntries(FEATURES.map((f) => [f.id, f.sd * (n() + (lie ? person[f.id] ?? 0 : 0))]));
const training = (n, person, questions) => Array.from({ length: questions }, (_, q) => [true, false].map((lie) => ({ lie, group: `q${q}`, x: answer(n, person, lie) }))).flat();

test('zonder genoeg voorbeelden van beide soorten geen model', () => {
  const n = random(1);
  assert.equal(fit([]), null);
  assert.equal(enough(training(n, {}, 3)), false);
  assert.equal(enough(training(n, {}, 4)), true);
});

test('leert de tekens van een persoon en herkent ze', () => {
  const n = random(2), person = { latency: 2, blink: 1.6, head: -1.6 };
  const m = fit(training(n, person, 12));
  assert.deepEqual(tells(m).slice(0, 3).map((t) => t.text).sort(), ['Antwoordt later', 'Houdt het hoofd stiller', 'Knippert vaker']);
  let right = 0;
  for (let i = 0; i < 200; i++) if (judge(m, [answer(n, person, i % 2 === 0)]).chance > 0.5 === (i % 2 === 0)) right++;
  assert.ok(right > 170, `${right} van 200`);
  assert.equal(m.level, 'sterk');
});

test('iemand zonder verschil: het model belooft niets en zegt meestal twijfel', () => {
  const n = random(3);
  let doubt = 0, strong = 0;
  for (let p = 0; p < 150; p++) {
    const m = fit(training(n, {}, 6));
    if (m.level === 'sterk') strong++;
    for (let i = 0; i < 6; i++) if (judge(m, [answer(n, {}, i % 2 === 0)]).id === 'unsure') doubt++;
  }
  assert.ok(doubt / 900 > 0.8, `${doubt} van 900 twijfel`);
  assert.ok(strong / 150 < 0.08, `${strong} van 150 ten onrechte sterk`);
});

test('de percentages kloppen: bij rond 75% was het ongeveer 3 van de 4 keer een leugen', () => {
  const n = random(4), person = { latency: 0.9, smile: 0.8, pitch: 0.4 };
  let hits = 0, count = 0;
  for (let p = 0; p < 250; p++) {
    const m = fit(training(n, person, 12));
    for (let i = 0; i < 20; i++) { const lie = i % 2 === 0, c = judge(m, [answer(n, person, lie)]).chance; if (c > 0.7 && c < 0.8) { count++; hits += lie; } }
  }
  assert.ok(count > 300 && hits / count > 0.68 && hits / count < 0.86, `${hits} van ${count}`);
});

test('dezelfde vraag vaker stellen maakt het oordeel beter', () => {
  const n = random(5), person = { latency: 0.8, gaze: 0.6 };
  const score = [0, 0];
  for (let p = 0; p < 150; p++) {
    const m = fit(training(n, person, 12));
    for (let i = 0; i < 10; i++) [1, 3].forEach((times, k) => { const lie = i % 2 === 0; if (judge(m, Array.from({ length: times }, () => answer(n, person, lie))).chance > 0.5 === lie) score[k]++; });
  }
  assert.ok(score[1] > score[0] + 60, `${score}`);
});

test('ontbrekende signalen (geen microfoon) breken niets', () => {
  const n = random(6), strip = (x) => ({ ...x, pitch: null });
  const m = fit(training(n, { latency: 2 }, 6).map((s) => ({ ...s, x: strip(s.x) })));
  const r = judge(m, [strip(answer(n, { latency: 2 }, true))]);
  assert.ok(r.chance >= 0.03 && r.chance <= 0.97 && r.signals.every((s) => s.id !== 'pitch'));
});
