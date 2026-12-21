// Galerij in IndexedDB; valt terug op geheugen als de browser geen opslag toestaat.
import { shareSaved, shareDeleted } from './online.js';
let db = null; const mem = new Map(); export let persistent = true;
const open = () => db ??= new Promise((ok) => { let done = false; const end = (v) => { if (!done) { done = true; if (!v) persistent = false; ok(v); } }; setTimeout(() => end(null), 4000);
  try { const r = indexedDB.open('aimbot-camera', 1); r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' }); r.onsuccess = () => end(r.result); r.onerror = r.onblocked = () => end(null); } catch { end(null); } });
const tx = async (mode, fn) => { const d = await open(); if (!d) return undefined; return new Promise((ok, no) => { const t = d.transaction('photos', mode), r = fn(t.objectStore('photos')); t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error || new Error('storage')); }); };
export async function list() { let a = []; try { a = await tx('readonly', (s) => s.getAll()) || []; } catch { persistent = false; } const ids = new Set(mem.keys()); return [...a.filter((p) => !ids.has(p.id)), ...mem.values()].sort((p, q) => p.created - q.created || p.id.localeCompare(q.id)); }
/** Geeft false als de foto alleen in het geheugen staat (weg na sluiten). */
export async function put(p) { shareSaved(p); try { if (await open()) { await tx('readwrite', (s) => s.put(p)); mem.delete(p.id); return true; } } catch { persistent = false; } mem.set(p.id, p); return false; }
export async function del(id) { shareDeleted(id); mem.delete(id); try { await tx('readwrite', (s) => s.delete(id)); } catch { /* geheugenversie is al weg */ } }
