import crypto from 'node:crypto';
import { promisify } from 'node:util';
const scrypt = promisify(crypto.scrypt), N = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DAYS = 14;
export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const newId = () => Array.from(crypto.randomBytes(10), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');

export async function hashPass(p) { const salt = crypto.randomBytes(16); return `${salt.toString('hex')}:${(await scrypt(p, salt, 32, N)).toString('hex')}`; }
export async function checkPass(p, stored) {
  const [s, h] = (stored || `${'00'.repeat(16)}:${'00'.repeat(32)}`).split(':'); // sin usuario se calcula igual: mismo tiempo
  const ok = crypto.timingSafeEqual(await scrypt(p, Buffer.from(s, 'hex'), 32, N), Buffer.from(h, 'hex'));
  return ok && !!stored;
}
export function openSession(db, userId) {
  const tok = crypto.randomBytes(32).toString('base64url');
  db.run('INSERT INTO sessions VALUES (?,?,?)', sha(tok), userId, Date.now() + DAYS * 86400_000);
  return tok;
}
export const readSession = (db, tok) => tok && db.get(`SELECT u.id, u.email, u.org_id, o.name AS org, o.max_sites FROM sessions s JOIN users u ON u.id = s.user_id JOIN orgs o ON o.id = u.org_id WHERE s.hash = ? AND s.expires_at > ?`, sha(tok), Date.now());
export const cookie = (tok, secure) => `tarmaze_session=${tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${tok ? DAYS * 86400 : 0}${secure ? '; Secure' : ''}`;

/** Límite simple en memoria: `max` intentos por ventana. */
export class Limiter {
  constructor(max, ms) { this.max = max; this.ms = ms; this.m = new Map(); }
  hit(k) {
    const now = Date.now(); let e = this.m.get(k);
    if (!e || e.until < now) { if (this.m.size > 20_000) this.m.clear(); this.m.set(k, (e = { n: 0, until: now + this.ms })); }
    return ++e.n <= this.max;
  }
}
