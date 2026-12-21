// Zonder geldige login ga je naar de inlogpagina.
import { cookie, readToken } from './lib/token.js';
export const config = { matcher: ['/', '/index', '/index.html'] };
export default async function middleware(req) {
  if (await readToken(cookie(req, 'aim'), 'user', process.env.SESSION_SECRET)) return;
  return new Response(null, { status: 302, headers: { Location: new URL('/login', req.url).href, 'Cache-Control': 'no-store' } });
}
