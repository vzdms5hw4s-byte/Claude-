#!/usr/bin/env node
// Zet de versie met server klaar voor Vercel. Gebruik: node aimbot-camera/tools/vercel.mjs [uitvoermap]   (standaard: out/vercel)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.resolve(process.argv[2] || path.join(app, '../out/vercel')), pub = path.join(out, 'public');
for (const f of ['api', 'lib', 'public', 'middleware.js', 'package.json', 'vercel.json']) fs.rmSync(path.join(out, f), { recursive: true, force: true });
fs.mkdirSync(pub, { recursive: true });
for (const f of ['api', 'lib', 'middleware.js', 'package.json', 'vercel.json']) fs.cpSync(path.join(app, 'server', f), path.join(out, f), { recursive: true });
for (const f of ['style.css', 'js', 'assets']) fs.cpSync(path.join(app, f), path.join(pub, f), { recursive: true });
fs.cpSync(path.join(app, 'server/web'), pub, { recursive: true });
const html = fs.readFileSync(path.join(app, 'index.html'), 'utf8'), online = html.replace('<html lang="en">', '<html lang="en" data-online>'); if (html === online) throw new Error('index.html: <html> niet gevonden');
fs.writeFileSync(path.join(pub, 'index.html'), online); console.log(`${path.relative(process.cwd(), out)}: klaar`);
