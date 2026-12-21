#!/usr/bin/env node
// Bouwt de versleutelde versie voor GitHub Pages: inlogpagina + app.bin.
// Gebruik: AIMBOT_USER=… AIMBOT_PASS=… node aimbot-camera/tools/lock.mjs [uitvoermap]   (standaard: docs)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.resolve(process.argv[2] || path.join(app, '../docs'));
const { AIMBOT_USER: user, AIMBOT_PASS: pass } = process.env; if (!user?.trim() || !pass?.trim()) { console.error('Zet AIMBOT_USER en AIMBOT_PASS.'); process.exit(1); }
const list = (d, re) => fs.readdirSync(path.join(app, d)).filter((f) => re.test(f)).sort().map((f) => `${d}/${f}`);
const names = ['index.html', 'style.css', ...list('js', /\.js$/), ...list('assets', /\.jpg$/), ...list('assets/fonts', /\.woff2$/)], files = names.map((n) => [n, fs.readFileSync(path.join(app, n))]);

// De inlogpagina herkent alleen deze schrijfwijzen; liever hier stoppen dan een kapotte app plaatsen.
for (const [n, data] of files) {
  if (!/\.(js|css)$/.test(n)) continue; const s = data.toString(); if (/import\(|import\.meta/.test(s)) throw new Error(`${n}: dynamische import wordt niet ondersteund`);
  for (const [, q] of s.matchAll(/^(?:import|export)\b[^;]*?from\s+(['"][^'"]+['"])/gm)) if (!names.includes(`js/${/^'\.\/(.+)'$/.exec(q)?.[1]}`)) throw new Error(`${n}: onbekende import ${q}`);
  for (const [m] of s.matchAll(/assets\/[\w./-]+/g)) if (!names.includes(m)) throw new Error(`${n}: ${m} ontbreekt`);
}

const head = Buffer.from(JSON.stringify(files.map(([n, d]) => [n, d.length]))), size = Buffer.alloc(4); size.writeUInt32BE(head.length);
const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12), key = crypto.pbkdf2Sync(`${user.trim().toLowerCase()}\n${pass.trim()}`.normalize('NFC'), salt, 1e6, 32, 'sha256'), c = crypto.createCipheriv('aes-256-gcm', key, iv);
const body = Buffer.concat([c.update(Buffer.concat([size, head, ...files.map(([, d]) => d)])), c.final(), c.getAuthTag()]);
fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, 'app.bin'), Buffer.concat([salt, iv, body])); fs.copyFileSync(path.join(app, 'lock/index.html'), path.join(out, 'index.html')); fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`${path.relative(process.cwd(), out) || '.'}: ${files.length} bestanden versleuteld (${(body.length / 1e6).toFixed(1)} MB)`);
