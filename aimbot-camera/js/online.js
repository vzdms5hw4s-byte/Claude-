// Alleen in de versie met server (<html data-online>): bezoek melden en foto's delen als de gebruiker dat zelf aanzet.
import { $, el, icon, canvas, ask, toast } from './ui.js';

const on = 'online' in document.documentElement.dataset, BEAT = 300e3; let user = '', last = 0;
const read = (k) => { try { return JSON.parse(localStorage.getItem(`aimbot.${k}.${user}`)); } catch { return null; } }, write = (k, v) => { try { localStorage.setItem(`aimbot.${k}.${user}`, JSON.stringify(v)); } catch { /* alleen deze sessie */ } };
let sharing = false; const sent = () => new Set(read('sent') || []);
const call = async (method, url, body) => { const r = await fetch(url, { method, body }); if (r.status === 401) location.replace('/login'); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); };
const badge = () => { $('sharing').hidden = !sharing; };

async function beat() { if (document.hidden || Date.now() - last < BEAT - 5e3) return; last = Date.now(); try { const r = await call('POST', '/api/visit'); if (user !== r.user) { user = r.user; sharing = read('share') === true; badge(); } } catch (e) { last = 0; console.warn(e.message); } }
export function initOnline() {
  if (!on) return; $('finder').append(el('div', { id: 'sharing', hidden: true, textContent: 'Sharing on' })); beat(); setInterval(beat, BEAT); document.addEventListener('visibilitychange', beat);
}

const small = async (blob) => { const b = await createImageBitmap(blob), k = Math.min(1, 1600 / Math.max(b.width, b.height)), c = canvas(b.width * k, b.height * k); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height); b.close(); return { w: c.width, h: c.height, blob: await new Promise((ok, no) => c.toBlob((x) => x ? ok(x) : no(new Error('encode')), 'image/jpeg', .82)) }; };
export async function shareSaved(p) {
  if (!on || !sharing || p.kind === 'wide') return;
  try { const s = await small(p.out); await call('POST', `/api/photo?${new URLSearchParams({ id: p.id, at: p.created, w: s.w, h: s.h })}`, s.blob); write('sent', [...sent().add(p.id)]); } catch (e) { console.warn(e.message); toast('Saved here, but sharing didn’t work.'); }
}
export async function shareDeleted(id) {
  if (!on) return; const ids = sent(); if (!ids.has(id)) return;
  try { await call('DELETE', `/api/photo?id=${encodeURIComponent(id)}`); ids.delete(id); write('sent', [...ids]); } catch (e) { console.warn(e.message); toast('Deleted here, but the shared copy is still there.', 4200); }
}

/** Extra regels in het menu: delen aan/uit en uitloggen. */
export function onlineMenu(close) {
  if (!on || !user) return [];
  const share = el('button', { type: 'button', className: 't', role: 'menuitemcheckbox', 'aria-checked': sharing }, icon('share'), 'Share photos', el('i', { className: 'sw' }));
  share.onclick = async () => { close(); if (!sharing && !await ask({ title: 'Share your new photos?', text: 'Every photo you save from now on is also sent to the owner’s dashboard. You can turn this off at any time. Delete a photo here and the shared copy goes too.', acts: [{ label: 'Share new photos', value: true, cls: 'yellow' }, { label: 'Not now', value: false }] })) return; sharing = !sharing; write('share', sharing); badge(); toast(sharing ? 'New photos are now shared' : 'Sharing is off'); };
  const out = el('button', { type: 'button', className: 't', role: 'menuitem', onclick: async () => { close(); try { await call('POST', '/api/logout'); location.replace('/login'); } catch { toast('Logging out didn’t work. Try again.'); } } }, icon('back'), `Log out ${user}`);
  return [el('hr'), share, out];
}
