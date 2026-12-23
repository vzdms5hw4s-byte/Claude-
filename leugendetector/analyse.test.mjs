// node --test leugendetector/analyse.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Analyser, pitchOf, verdict } from './analyse.js';

const calm = { eyeBlinkLeft: 0.05, eyeBlinkRight: 0.05 };
const DT = 1000 / 30;

// Speelt een rustige ijking af en daarna een meting van `ms`, met per moment andere waarden.
function run(ms, at = () => ({})) {
  const a = new Analyser();
  let t = 0;
  for (; t < 3200; t += DT) a.push({ t, shapes: calm, yaw: 0, pitch: 0, speaking: false, hz: 0 }, false);
  assert.ok(a.ready, 'ijking klaar na 3 seconden');
  a.start();
  const t0 = t;
  for (; t - t0 < ms; t += DT) {
    const { shapes = {}, ...rest } = at(t - t0);
    a.push({ t, yaw: 0, pitch: 0, speaking: false, hz: 0, ...rest, shapes: { ...calm, ...shapes } }, true);
  }
  return a;
}
const during = (t, from, len) => t >= from && t < from + len;

test('korte wenkbrauwflits telt als micro-expressie', () => {
  const a = run(5000, (t) => ({ shapes: { browInnerUp: during(t, 2000, 200) ? 0.5 : 0 } }));
  assert.deepEqual(a.m.events.map((e) => e.id), ['browUp']);
});

test('lang opgetrokken wenkbrauwen tellen niet', () => {
  const a = run(5000, (t) => ({ shapes: { browInnerUp: during(t, 2000, 1200) ? 0.5 : 0 } }));
  assert.equal(a.m.events.length, 0);
});

test('frons tijdens een knipper telt niet', () => {
  const a = run(5000, (t) => {
    const on = during(t, 2000, 160);
    return { shapes: { browDownLeft: on ? 0.4 : 0, browDownRight: on ? 0.4 : 0, eyeBlinkLeft: on ? 0.9 : 0, eyeBlinkRight: on ? 0.9 : 0 } };
  });
  assert.equal(a.m.events.length, 0);
  assert.equal(a.m.blinks, 1);
});

test('wegkijken wordt geteld en duurt even lang als gespeeld', () => {
  const a = run(6000, (t) => ({ yaw: during(t, 2000, 1000) || during(t, 4000, 1000) ? 25 : 0 }));
  assert.equal(a.m.awayCount, 2);
  assert.ok(Math.abs(a.m.away - 2000) < 150, `${a.m.away}`);
});

test('stilzitten geeft waarheid, onrustig gedrag geeft leugen', () => {
  assert.equal(verdict(run(10000).score()).id, 'truth');
  const busy = run(10000, (t) => ({
    yaw: Math.floor(t / 900) % 2 ? 22 : 0,
    shapes: { browInnerUp: t % 1900 < 200 ? 0.5 : 0, eyeBlinkLeft: t % 1100 < 130 ? 0.9 : 0, eyeBlinkRight: t % 1100 < 130 ? 0.9 : 0 },
  }));
  assert.equal(verdict(busy.score()).id, 'lie');
});

test('zonder stem telt stem niet mee', () => {
  const s = run(4000).signals().find((x) => x.id === 'voice');
  assert.equal(s.weight, 0);
  assert.equal(s.text, 'niet gehoord');
});

test('toonhoogte klopt, stilte en ruis geven 0', () => {
  const rate = 48000;
  const tone = Float32Array.from({ length: 2048 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 180 * i) / rate) + 0.1 * Math.sin((2 * Math.PI * 360 * i) / rate));
  assert.ok(Math.abs(pitchOf(tone, rate).hz - 180) < 4);
  assert.equal(pitchOf(new Float32Array(2048), rate).hz, 0);
  let seed = 1;
  const noise = Float32Array.from({ length: 2048 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.4);
  assert.equal(pitchOf(noise, rate).hz, 0);
});

test('rusthouding blijft staan na een meting, tot er weer 3 seconden rust is', () => {
  const a = run(5000);
  const t = a.last.t;
  a.push({ t: t + DT, shapes: calm, yaw: 40, pitch: 0, speaking: false, hz: 0 }, false);
  assert.equal(a.rest.gx, 0);
  for (let i = 2; i < 200; i++) a.push({ t: t + i * DT, shapes: calm, yaw: 40, pitch: 0, speaking: false, hz: 0 }, false);
  assert.equal(a.rest.gx, 40);
});
