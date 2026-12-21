// Ondertekende sessie: {r: rol, u: naam, e: verloopt}. De rol zit erin, dus een gebruikerssessie opent het dashboard niet.
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const key = (secret) => { if (!secret) throw new Error('SESSION_SECRET ontbreekt'); return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']); };
export async function makeToken(r, u, days, secret, now = Date.now()) { const p = b64(enc.encode(JSON.stringify({ r, u, e: now + days * 864e5 }))); return `${p}.${b64(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(p)))}`; }
export async function readToken(t, role, secret, now = Date.now()) {
  const k = await key(secret); try { const [p, s] = String(t || '').split('.'); if (!p || !s || !await crypto.subtle.verify('HMAC', k, unb64(s), enc.encode(p))) return null; const d = JSON.parse(dec.decode(unb64(p))); return d.r === role && d.e > now ? d : null; } catch { return null; }
}
export const cookie = (req, name) => (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(name + '='))?.slice(name.length + 1) || '';
