// Kleine gedeelde helpers: DOM, instellingen, meldingen, dialogen, artifact-capabilities.
export const $ = (id) => document.getElementById(id);
export const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k in e && k !== 'role' ? (e[k] = v) : e.setAttribute(k, v); e.append(...kids.filter((k) => k != null)); return e; };
export const icon = (id, cls = '') => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + id); if (cls) s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); s.append(u); return s; };
export const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const DEFAULTS = { aspect: '3:4', raw: true, flash: false, look: 'clean', auto: true, grid: true, level: true, wide: true, best: false, mode: 'aim', photoAspect: '9:16' };
const read = () => { try { return JSON.parse(localStorage.getItem('aimbot.settings')) || {}; } catch { return {}; } };
export const settings = { ...DEFAULTS, ...read() };
if (!['3:4', '4:5', '1:1', '9:16'].includes(settings.aspect)) settings.aspect = '3:4';
if (!['3:4', '4:5', '1:1', '9:16'].includes(settings.photoAspect)) settings.photoAspect = '9:16';
if (settings.mode !== 'photo') settings.mode = 'aim';
export const setSetting = (k, v) => { settings[k] = v; try { localStorage.setItem('aimbot.settings', JSON.stringify(settings)); } catch { /* alleen deze sessie */ } };

let tt; export function toast(text, ms = 2600) { const t = $('toast'); t.textContent = text; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), ms); }

/** Dialoog met knoppen; geeft de waarde van de gekozen knop, of null bij annuleren. */
export function ask({ title, text, body, acts }) {
  const d = $('dlg'); if (d.open) d.close(); return new Promise((ok) => {
    let val = null; d.setAttribute('aria-label', title); d.replaceChildren(...[el('h2', { textContent: title }), text ? el('p', { textContent: text }) : null, body || null, el('div', { className: 'acts' }, ...acts.map((a) => el('button', { type: 'button', className: a.cls || '', textContent: a.label, onclick: async () => { if (a.keep) { a.keep(); return; } val = a.value; d.close(); } })))].filter(Boolean));
    d.onclick = (e) => { if (e.target === d) d.close(); }; d.onclose = () => { d.replaceChildren(); ok(val); }; d.showModal();
  });
}

/** claude.use met een grens: in een gewone browser of zonder rechten komt er null uit. */
const caps = {}; export const inClaude = () => !!globalThis.claude?.use;
export const use = (name, ms = 3000) => { caps[name] ??= (async () => { try { return await globalThis.claude?.use?.(name) || null; } catch { return null; } })(); return Promise.race([caps[name], wait(ms).then(() => null)]); };

/** Bestand aan de gebruiker geven. true = aangeboden, false = geannuleerd, null = kan hier niet. */
export async function download(blob, filename) {
  if (inClaude()) { const d = await use('downloads'); if (!d) return null; try { await d.save({ filename, data: blob }); return true; } catch (e) { return e?.code === 'declined' || e?.code === 'rate_limited' ? false : null; } }
  const u = URL.createObjectURL(blob), a = el('a', { href: u, download: filename }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 30000); return true;
}
