const $ = (i) => document.getElementById(i), el = (t, p = {}, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e; };
const api = async (method, path, body) => { const r = await fetch('/api/admin/' + path, { method, ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) }); if (r.status === 401 && path !== 'login') show(false); if (!r.ok) throw Object.assign(new Error(path), { status: r.status }); return r.json(); };
const show = (ok) => { $('main').hidden = !ok; $('login').hidden = ok; if (!ok) $('pass').focus(); };
const when = (t) => new Date(t).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), clock = (t) => new Date(t).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
const land = (c) => { try { return c ? new Intl.DisplayNames('nl', { type: 'region' }).of(c) : ''; } catch { return c; } };
const src = (p) => `/api/admin/photo?${new URLSearchParams({ user: p.user, id: p.id, v: p.v })}`;

async function load() {
  $('reload').disabled = true;
  try {
    const d = await api('GET', 'data'); show(true); $('err').hidden = true;
    $('people').replaceChildren(...d.users.map((u) => { const last = Math.max(0, ...d.visits.filter((v) => v.user === u).map((v) => v.last)), on = d.now - last < 360e3; return el('li', { className: on ? 'on' : '' }, el('i'), el('b', { textContent: u }), el('span', { className: 'mute', textContent: on ? 'Nu online' : last ? `Laatst ${when(last)}` : 'Nog niet geweest' })); }));
    $('visits').replaceChildren(...d.visits.sort((a, b) => b.last - a.last).map((v) => el('tr', {}, ...[v.user, when(v.at) + (v.last - v.at > 60e3 ? ` – ${clock(v.last)}` : ''), v.device, v.ip, [v.city, land(v.country)].filter(Boolean).join(', ') || 'Onbekend'].map((t) => el('td', { textContent: t })))));
    $('table').hidden = $('clear').hidden = !d.visits.length; $('noVisits').hidden = !!d.visits.length;
    $('photos').replaceChildren(...d.photos.reverse().map((p) => el('button', { type: 'button', onclick: () => open(p) }, el('img', { src: src(p), loading: 'lazy', alt: `Foto van ${p.user}, ${when(p.at)}` }), el('span', { textContent: `${p.user} · ${when(p.at)}` }))));
    $('noPhotos').hidden = !!d.photos.length; $('nPhotos').textContent = d.photos.length || '';
  } catch (e) { if (e.status !== 401) { $('main').hidden = false; $('err').hidden = false; } } finally { $('reload').disabled = false; }
}
function confirm(text, label, fn, ...top) {
  const b = el('button', { className: 'red', textContent: label, onclick: async () => { b.disabled = true; try { await fn(); $('dlg').close(); load(); } catch { b.disabled = false; b.textContent = 'Mislukt, probeer opnieuw'; } } });
  $('dlg').replaceChildren(...top, el('p', { textContent: text }), el('div', {}, b, el('button', { textContent: 'Sluiten', onclick: () => $('dlg').close() }))); $('dlg').showModal();
}
const open = (p) => confirm(`${p.user} · ${when(p.at)}`, 'Verwijder foto', () => api('DELETE', `photo?${new URLSearchParams({ user: p.user, id: p.id })}`), el('img', { src: src(p), alt: `Foto van ${p.user}` }));

$('dlg').onclick = (e) => { if (e.target === $('dlg')) $('dlg').close(); };
$('clear').onclick = () => confirm('Alle bezoeken wissen? Dit kun je niet terugdraaien.', 'Wis bezoeken', () => api('DELETE', 'visits'));
$('reload').onclick = load; $('out').onclick = async () => { await api('POST', 'logout').catch(() => {}); location.reload(); };
$('login').onsubmit = async (e) => { e.preventDefault(); $('msg').textContent = ''; try { await api('POST', 'login', { pass: $('pass').value }); $('pass').value = ''; load(); } catch (x) { $('msg').textContent = x.status === 401 ? 'Wachtwoord klopt niet.' : x.status === 429 ? 'Te vaak geprobeerd. Wacht 10 minuten.' : 'Geen verbinding. Probeer het opnieuw.'; } };
setInterval(() => { if (!document.hidden && !$('main').hidden && !$('dlg').open) load(); }, 60e3); load();
