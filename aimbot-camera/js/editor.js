// Fotobewerking: Looks, Adjust, Effects, Frames, met ongedaan maken en niet-destructief opslaan.
import { ADJUST, EFFECTS, FRAMES, LOOKS, Develop, canDevelop, fromLook, used, toBlob } from './develop.js';
import * as store from './store.js';
import { $, el, icon, canvas, clamp, settings, toast, ask } from './ui.js';

let E = null, done = () => {}; const TABS = [['looks', 'Looks'], ['adjust', 'Adjust'], ['effects', 'Effects'], ['frames', 'Frames']], LISTS = { adjust: ADJUST, effects: EFFECTS };
const copy = (e) => ({ ...e, adjust: { ...e.adjust }, effects: { ...e.effects } }), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const cover = (src, w, h) => { const c = canvas(w, h), k = Math.max(w / src.width, h / src.height), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, (w - src.width * k) / 2, (h - src.height * k) / 2, src.width * k, src.height * k); return c; };

/** shot: {img, raw, label, wide?, rec?}. Met rec bewerk je een bewaarde foto, anders een nieuwe. */
export function openEditor(shot, onDone) {
  done = onDone; E?.dev.free(); E?.mini.free(); const rec = shot.rec || null, first = rec ? copy(rec.edit) : fromLook('original');
  E = { ...shot, rec, isNew: !rec, dev: new Develop(shot.img), mini: new Develop(cover(shot.img, 148, 194)), hist: [first], i: 0, tab: 'looks', key: { adjust: 'exposure', effects: 'grain' }, amount: false, busy: false };
  if (!rec && settings.look !== 'original' && canDevelop()) { E.hist.push(fromLook(settings.look)); E.i = 1; } E.cur = copy(E.hist[E.i]);
  if (!rec) { E.orig = toBlob(shot.img, shot.raw ? 'image/png' : 'image/jpeg', .96); E.orig.catch(() => {}); } if (!canDevelop()) toast('This browser can’t apply looks. Your photo is saved as shot.');
  $('eRaw').hidden = !shot.raw; $('eSave').disabled = $('eDel').disabled = false; panel(true); paint();
}
export function relayout() { if (E) paint(); }

let raf = 0; const paint = (orig = false) => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (!E) return; const box = $('eWrap').parentNode, cs = getComputedStyle(box), bw = box.clientWidth - parseFloat(cs.paddingLeft) * 2, bh = box.clientHeight - 2; if (bw < 20 || bh < 20) return; const v = $('eView'), d = Math.min(devicePixelRatio || 1, 3); const plain = { ...fromLook('original'), frame: E.cur.frame }; E.dev.render(orig ? plain : E.cur, Math.min(E.img.width, Math.ceil(bw * d)), v); const k = Math.min(bw / v.width, bh / v.height); v.style.width = v.width * k + 'px'; v.style.height = v.height * k + 'px'; }); };
function commit() { if (same(E.cur, E.hist[E.i])) return; E.hist.length = E.i + 1; E.hist.push(copy(E.cur)); if (E.hist.length > 60) E.hist.shift(); E.i = E.hist.length - 1; bars(); }
function step(n) { const j = E.i + n; if (j < 0 || j >= E.hist.length) return; E.i = j; E.cur = copy(E.hist[j]); panel(true); paint(); }

function bars() {
  $('eUndo').disabled = E.i === 0; $('eRedo').disabled = E.i >= E.hist.length - 1; const dot = { looks: false, adjust: used(E.cur.adjust), effects: used(E.cur.effects), frames: E.cur.frame !== 'none' }, t = $('tabs');
  if (!t.children.length) { t.append(...TABS.map(([id, name]) => el('button', { type: 'button', role: 'tab', id: 'tab-' + id, 'aria-controls': 'panel', textContent: name, onclick: () => { E.tab = id; E.amount = false; panel(true); } }))); t.onkeydown = (e) => { const n = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!n) return; const i = (TABS.findIndex((q) => q[0] === E.tab) + n + 4) % 4; t.children[i].click(); t.children[i].focus(); }; }
  [...t.children].forEach((b, i) => { const id = TABS[i][0]; b.setAttribute('aria-selected', id === E.tab); b.tabIndex = id === E.tab ? 0 : -1; b.classList.toggle('dot', dot[id]); });
}
function panel(jump = false) {
  bars(); const p = $('panel'); p.setAttribute('role', 'tabpanel'); p.setAttribute('aria-labelledby', 'tab-' + E.tab);
  if (E.tab === 'looks' && E.amount) { p.replaceChildren(el('div', { className: 'chips' }, el('button', { type: 'button', className: 'on', textContent: 'Done', onclick: () => { E.amount = false; panel(true); } })), slider('Look strength', 0, 100, E.cur.amount, 100, (v) => { E.cur.amount = v; })); return; }
  if (E.tab === 'looks' || E.tab === 'frames') {
    const looks = E.tab === 'looks', list = looks ? LOOKS.map((l) => [l.id, l.name]) : FRAMES, sel = looks ? E.cur.look : E.cur.frame; const row = el('div', { className: 'row' }, ...list.map(([id, name]) => {
      const c = canvas(148, 194), g = c.getContext('2d'), r = E.mini.render(looks ? { ...fromLook(id), frame: 'none' } : { ...E.cur, frame: id }, 148); if (looks) g.drawImage(r, 0, 0, 148, 194); else { g.fillStyle = '#1b1b1e'; g.fillRect(0, 0, 148, 194); const k = Math.min(148 / r.width, 194 / r.height); g.drawImage(r, (148 - r.width * k) / 2, (194 - r.height * k) / 2, r.width * k, r.height * k); }
      const on = id === sel, tune = looks && on && id !== 'original'; if (tune) { g.fillStyle = '#0a0a0c80'; g.fillRect(0, 0, 148, 194); }
      return el('button', { type: 'button', className: on ? 'on' : '', 'aria-pressed': on, 'aria-label': tune ? `${name}, change strength` : name, onclick: () => { if (tune) { E.amount = true; panel(); return; } if (on) return; if (looks) E.cur = fromLook(id); else E.cur.frame = id; commit(); panel(); paint(); } }, c, tune ? icon('sliders') : null, looks ? name : name.toUpperCase()); }));
    const old = p.querySelector('.row')?.scrollLeft || 0; p.replaceChildren(row); const s = row.querySelector('.on'); const to = s ? s.offsetLeft - (row.clientWidth - s.offsetWidth) / 2 : 0; if (jump) row.scrollLeft = to; else { row.scrollLeft = old; row.scrollTo({ left: to, behavior: 'smooth' }); } return;
  }
  const list = LISTS[E.tab], cur = E.cur[E.tab], k = E.key[E.tab], [, name, min] = list.find((q) => q[0] === k); const old = p.querySelector('.chips')?.scrollLeft || 0;
  const chips = el('div', { className: 'chips' }, ...list.map(([id, n]) => { const b = el('button', { type: 'button', className: id === k ? 'on' : '', 'aria-pressed': id === k, onclick: () => { E.key[E.tab] = id; panel(); } }, n); if (cur[id]) b.append(el('b', { textContent: cur[id] })); return b; }));
  p.replaceChildren(chips, slider(name, min, 100, cur[k] || 0, 0, (v) => { if (v) cur[k] = v; else delete cur[k]; const b = chips.querySelector('.on'); b.querySelector('b')?.remove(); if (v) b.append(el('b', { textContent: v })); })); if (jump) { const s = chips.querySelector('.on'); chips.scrollLeft = s.offsetLeft - 60; } else chips.scrollLeft = old;
}
function slider(name, min, max, value, zero, set) {
  const out = el('output', { textContent: value }), r = el('input', { type: 'range', id: 'eRange', min, max, step: 1, 'aria-label': name }); r.value = value;
  const look = () => { const f = (v) => (v - min) / (max - min) * 100, a = f(+r.value), z = min < 0 ? f(0) : 0; r.style.setProperty('--a', Math.min(a, z) + '%'); r.style.setProperty('--b', Math.max(a, z) + '%'); out.textContent = r.value; }; look();
  r.oninput = () => { let v = +r.value; if (min < 0 && Math.abs(v) < 3) { v = 0; r.value = 0; } set(v); look(); paint(); bars(); }; r.onchange = commit;
  return el('div', { className: 'slide' }, el('span', { textContent: name }), out, r, el('button', { type: 'button', className: 'ico', 'aria-label': `Reset ${name}`, onclick: () => { r.value = zero; set(zero); look(); paint(); commit(); bars(); } }, icon('redo2')));
}

async function save() {
  if (!E || E.busy) return; const e = E; e.busy = true; $('eSave').disabled = $('eDel').disabled = true;
  try {
    const out = e.dev.render(e.cur, e.img.width), now = Date.now(), blob = await toBlob(out), thumb = cover(out, 132, 132).toDataURL('image/jpeg', .8); let kept = true;
    const rec = { ...(e.rec || { id: now.toString(36) + Math.random().toString(36).slice(2, 6), created: now, raw: e.raw, label: e.label, kind: 'shot', orig: await e.orig }), out: blob, thumb, edit: copy(e.cur), w: out.width, h: out.height };
    if (e.isNew && e.wide && settings.wide) { const wb = await toBlob(e.wide, 'image/jpeg', .92); kept = await store.put({ id: rec.id + '-w', created: rec.created - 1, raw: false, label: e.label, kind: 'wide', orig: wb, out: wb, thumb: cover(e.wide, 132, 132).toDataURL('image/jpeg', .8), edit: fromLook('original'), w: e.wide.width, h: e.wide.height }); }
    kept = await store.put(rec) && kept; close({ saved: rec.id }); if (!kept) toast('Saved for this visit only. Download it to keep it.', 4200);
  } catch (err) { console.warn('save', err); toast('Saving didn’t work. Try again.'); e.busy = false; $('eSave').disabled = $('eDel').disabled = false; }
}
async function remove() {
  if (!E || E.busy) return; const e = E; if (await ask({ title: 'Delete this photo?', text: e.isNew ? 'It hasn’t been saved yet.' : 'You can’t get it back.', acts: [{ label: 'Delete photo', value: true, cls: 'red' }, { label: 'Keep it', value: false }] }) && E === e) { if (!e.isNew) await store.del(e.rec.id); close({ deleted: true }); }
}
function close(r) { const e = E; E = null; e.dev.free(); e.mini.free(); done(r); }

export function initEditor() {
  $('eUndo').onclick = () => step(-1); $('eRedo').onclick = () => step(1); $('eSave').onclick = save; $('eDel').onclick = remove; const v = $('eView'); v.onpointerdown = (e) => { if (E && e.isPrimary) paint(true); }; for (const t of ['pointerup', 'pointercancel', 'pointerleave']) v.addEventListener(t, () => E && paint()); v.oncontextmenu = (e) => e.preventDefault();
  addEventListener('keydown', (e) => { if (!E || $('dlg').open || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return; e.preventDefault(); step(e.shiftKey ? 1 : -1); }); new ResizeObserver(relayout).observe($('eWrap').parentNode);
}
