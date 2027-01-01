import path from 'node:path';
import { openDb } from './db.js';
import { createCloud } from './server.js';
import { hashPass } from './auth.js';

const env = process.env, port = Number(env.PORT || 7400);
const db = openDb(path.join(env.DATA_DIR || 'data/cloud', 'honeyai.db'));

if (process.argv[2] === 'reset-password') { // node cloud/index.js reset-password ana@x.com   (contraseña en NEW_PASSWORD)
  const email = String(process.argv[3] || '').toLowerCase(), pass = env.NEW_PASSWORD || '';
  const u = db.get('SELECT id FROM users WHERE email = ?', email);
  if (!u || pass.length < 12) { console.error('Uso: NEW_PASSWORD="12 caracteres o más" node cloud/index.js reset-password email-existente'); process.exit(1); }
  db.run('UPDATE users SET pass = ? WHERE id = ?', await hashPass(pass), u.id); db.run('DELETE FROM sessions WHERE user_id = ?', u.id);
  console.log('Contraseña cambiada y sesiones cerradas.'); process.exit(0);
}

const publicUrl = env.PUBLIC_URL || `http://localhost:${port}`;
const server = createCloud({ db, publicUrl, signup: env.SIGNUP === 'open' ? 'open' : 'first', trustProxy: Number(env.TRUST_PROXY || 0) });
server.listen(port, env.HOST || '127.0.0.1', () => console.log(`honeyAI Cloud en ${publicUrl}`));
db.prune(); setInterval(() => { try { db.prune(); } catch (e) { console.error(e); } }, 3600_000).unref();
for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => { server.closeAllConnections(); server.close(() => { db.close(); process.exit(0); }); });
