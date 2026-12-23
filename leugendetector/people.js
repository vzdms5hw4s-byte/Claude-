// Wat de app per persoon heeft geleerd. Staat alleen in deze browser.
const KEY = 'leugendetector.2';
let data = { people: [], last: {} };
try { data = { ...data, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { /* geen opslag: dan alleen voor nu */ }

export const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* vol of geblokkeerd */ } };
export const list = (mode) => data.people.filter((p) => p.mode === mode);
export const last = (mode) => list(mode).find((p) => p.id === data.last[mode]) ?? null;
export function use(person) { data.last[person.mode] = person.id; save(); return person; }
export function add(mode, name) {
  const person = { id: `p${Date.now()}`, mode, name, samples: [], real: { right: 0, wrong: 0, doubt: 0 } };
  data.people.push(person);
  return use(person);
}
export function remove(person) { data.people = data.people.filter((p) => p !== person); save(); }
