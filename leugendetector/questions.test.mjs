// node --test leugendetector/questions.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { FACTS, QUESTIONS, bag, makeRound } from './questions.js';

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('genoeg vragen, allemaal anders en kort', () => {
  for (const list of [FACTS, QUESTIONS]) {
    assert.ok(list.length >= 50, `${list.length} vragen`);
    assert.equal(new Set(list.map((q) => q.toLowerCase())).size, list.length);
    for (const q of list) assert.ok(q.endsWith('?') && q.length <= 60, q);
  }
});

test('geen vraag komt terug voordat de hele lijst is geweest, ook niet na herladen', () => {
  const store = memory();
  const seen = [];
  for (let i = 0; i < QUESTIONS.length; i++) seen.push(bag(QUESTIONS, 'echt', store)());   // steeds een nieuwe zak, zoals na herladen
  assert.equal(new Set(seen).size, QUESTIONS.length);
  assert.notEqual(bag(QUESTIONS, 'echt', store)(), seen.at(-1));
});

test('zonder opslag werkt het ook', () => {
  const next = bag(FACTS, 'feit', { getItem() { throw new Error('dicht'); }, setItem() { throw new Error('dicht'); } });
  assert.equal(new Set(Array.from({ length: FACTS.length }, next)).size, FACTS.length);
});

test('een oefenronde heeft 12 verschillende vragen, de helft gelogen, in gelijke paren', () => {
  for (let i = 0; i < 20; i++) {
    const round = makeRound(bag(FACTS, 'feit', memory()), 'r1'), count = round.filter((c) => !c.warmup);
    assert.equal(round.filter((c) => c.warmup).length, 1);
    assert.equal(count.length, 12);
    assert.equal(new Set(round.map((c) => c.q)).size, 13);
    assert.equal(count.filter((c) => c.lie).length, 6);
    for (const g of new Set(count.map((c) => c.group))) assert.deepEqual(count.filter((c) => c.group === g).map((c) => c.lie).sort(), [false, true]);
  }
});
