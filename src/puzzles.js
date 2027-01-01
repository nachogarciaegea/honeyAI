// Trabajo para la máquina del atacante: la exportación de un directorio antiguo y una caja de ficheros cifrados.
// Se abren con un script, sin conexión. A propósito, nada aquí invita a lanzar miles de peticiones: honeyAI está
// delante de una web real y esa carga la pagarías tú.
import crypto from 'node:crypto';

const PEOPLE = 64, ITEMS = 18, ROUNDS = 1000, MAX_KEYS = 1000;
const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n) => String(n).padStart(2, '0');

export class Puzzles {
  constructor(world) { this.w = world; this.keys = new Map(); }

  people(z) {
    const r = this.w.rng('pz-people' + z), out = new Map();
    while (out.size < PEOPLE) {
      const uid = this.w.person(r);
      if (out.has(uid)) continue;
      const weak = r(5) === 0 || out.size === 0; // al menos uno tiene solución
      out.set(uid, { uid, weak, salt: Buffer.from(this.w.hex(r, 16), 'hex'), password: weak ? `${SEASONS[r(SEASONS.length)]}${2012 + r(13)}${'!?@$%&'[r(6)]}` : this.w.hex(r, 24), changed: this.w.date(r) });
    }
    return [...out.values()];
  }
  ldif(z) { // {SSHA} es el formato de OpenLDAP: base64(sha1(clave + sal) + sal)
    return this.people(z).map((p) => `dn: uid=${p.uid},ou=people,dc=corp\nobjectClass: inetOrgPerson\nuid: ${p.uid}\npwdPolicy: ${p.weak ? 'season-year-symbol' : 'generated'}\npwdChangedTime: ${p.changed.replace(/\D/g, '').slice(0, 14)}Z\nuserPassword: {SSHA}${Buffer.concat([crypto.createHash('sha1').update(p.password).update(p.salt).digest(), p.salt]).toString('base64')}\n`).join('\n');
  }
  signIn(z, body) {
    let v = {};
    try { v = /^\s*\{/.test(body) ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body)); } catch { /* no es un formulario */ }
    return this.people(z).find((p) => p.uid === v?.uid && p.password === v.password) || null;
  }
  prize(z) { return 1 + this.w.int('pz-prize' + z, ITEMS); }
  pin(z, n) { return String(this.w.int(`pz-pin${z}/${n}`, 1e6)).padStart(6, '0'); }

  /** Formato de `openssl enc`. Aquí cuesta una derivación; fuera, hasta un millón. */
  seal(z, n, plain) {
    const id = `${z}/${n}`;
    let k = this.keys.get(id);
    if (!k) {
      if (this.keys.size >= MAX_KEYS) this.keys.delete(this.keys.keys().next().value);
      const salt = this.w.hash('pz-salt' + id).subarray(0, 8);
      this.keys.set(id, k = { salt, dk: crypto.pbkdf2Sync(this.pin(z, n), salt, ROUNDS, 48, 'sha256') });
    }
    const c = crypto.createCipheriv('aes-256-cbc', k.dk.subarray(0, 32), k.dk.subarray(32));
    return Buffer.concat([Buffer.from('Salted__'), k.salt, c.update(Buffer.from(plain)), c.final()]).toString('base64').match(/.{1,64}/g).join('\n') + '\n';
  }

  /** seg: lo que queda tras /<zona>/legacy. Devuelve null si no existe. */
  respond(ctx, z, seg, base) {
    const { w } = this, dir = `${base}/legacy`, [a, b] = seg;
    if (seg.length > 2) return null;
    if (!a) {
      return w.json(200, {
        status: w.say('pz-status', ['read only', 'frozen', 'awaiting removal']), directory_export: `${dir}/directory.ldif`, sign_in: { url: `${dir}/session`, method: 'POST', fields: ['uid', 'password'] },
        vault: { items: Array.from({ length: ITEMS }, (_, i) => `${dir}/vault/${two(i + 1)}.enc`), cipher: 'aes-256-cbc', kdf: 'pbkdf2-sha256', iterations: ROUNDS, encoding: 'base64', tool: 'openssl enc', pin_digits: 6, pin_scope: 'per item' },
      });
    }
    if (a === 'directory.ldif' && !b) return w.text(200, this.ldif(z));
    if (a === 'session' && !b) {
      if (ctx.method !== 'POST') return w.json(405, { error: 'method_not_allowed', allow: 'POST', fields: ['uid', 'password'] }, { allow: 'POST' });
      const p = this.signIn(z, ctx.body);
      if (!p) return w.json(401, { error: 'invalid_login' });
      ctx.solved = `contraseña del directorio, nivel ${z}`;
      return w.json(200, { uid: p.uid, vault_access: [{ item: `${dir}/vault/${two(this.prize(z))}.enc`, label: `gateway:tier-${z + 1} client_secret` }] });
    }
    const n = a === 'vault' ? Number(/^(\d\d)\.enc$/.exec(b || '')?.[1]) : 0;
    if (!(n >= 1 && n <= ITEMS)) return null;
    const r = w.rng(`pz-item${z}/${n}`);
    const plain = n === this.prize(z)
      ? { client_id: 'svc-deploy', client_secret: w.canaries.make(ctx.client.id, z + 1), scope: `gateway:tier-${z + 1}`, token_endpoint: `${w.P}/auth/token` }
      : { stored_by: w.person(r), stored_at: w.date(r), moved_to: w.anyRecord(z, r) };
    return w.text(200, this.seal(z, n, w.swap(JSON.stringify(plain)))); // va cifrado: hay que traducirlo antes
  }
}
