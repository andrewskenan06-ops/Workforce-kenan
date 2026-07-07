import { neon } from '@neondatabase/serverless';
import fs from 'node:fs/promises';
const sql = neon(process.env.DATABASE_URL);
const file = process.argv[2];
if (!file) { console.error('usage: node tools/db/apply-one.mjs <filename>'); process.exit(1); }
const text = await fs.readFile(`lib/db/migrations/${file}`, 'utf8');
const stmts = text.split('\n').filter(l => !l.trim().startsWith('--')).join('\n').split(';').map(s => s.trim()).filter(Boolean);
console.log(`apply ${file} (${stmts.length} stmts)`);
for (const s of stmts) { try { await sql(s); } catch (e) { console.error('FAIL:', s.slice(0,120), '→', e.message); throw e; } }
await sql`INSERT INTO _migrations (filename) VALUES (${file}) ON CONFLICT DO NOTHING`;
console.log('done.');
