// Canary = 20 hex: clientId(5 bytes) | nivel(1) | HMAC(4). Se valida sin guardar estado,
// y dice a QUIÉN se entregó aunque reaparezca desde otra IP.
import crypto from 'node:crypto';

const b64u = (s) => Buffer.from(s).toString('base64url');
const WEAK = ['changeme', 'secret123', 'password1', 'letmein', 'iloveyou', 'qwerty123'];

/** JWT en un texto. Se trocea en vez de usar una sola expresión regular: con 'eyJeyJeyJ...' esa tarda un tiempo cuadrático. */
function jwts(text) {
  const out = [];
  if (!text.includes('.eyJ')) return out;
  for (const word of text.split(/[^\w.-]+/)) {
    if (!word.includes('.eyJ')) continue;
    const p = word.split('.');
    for (let i = 0; i + 2 < p.length && out.length < 10; i++) {
      const at = p[i].indexOf('eyJ'), h = at < 0 ? '' : p[i].slice(at);
      if (h.length > 3 && h.length < 2048 && p[i + 1].startsWith('eyJ') && p[i + 1].length < 4096 && p[i + 2]) out.push([null, h, p[i + 1], p[i + 2]]);
    }
  }
  return out;
}

export class Canaries {
  constructor(secret) {
    this.secret = secret; this.claim = 'tier'; this.sub = 'svc-deploy'; // World los cambia por los de la instalación
    this.weakKey = WEAK[this.mac('weak')[0] % WEAK.length]; // crackeable a propósito
  }
  mac(s) { return crypto.createHmac('sha256', this.secret).update(s).digest(); }
  clientId(key) { return this.mac('client:' + key).subarray(0, 5).toString('hex'); }

  make(clientId, level) {
    const head = clientId + Math.min(level, 255).toString(16).padStart(2, '0');
    return head + this.mac('canary:' + head).subarray(0, 4).toString('hex');
  }
  check(tok) {
    const t = tok.toLowerCase(), head = t.slice(0, 12);
    if (this.mac('canary:' + head).subarray(0, 4).toString('hex') !== t.slice(12)) return null;
    return { clientId: head.slice(0, 10), level: parseInt(head.slice(10), 16) };
  }

  sign(h, p) { return crypto.createHmac('sha256', this.weakKey).update(h + '.' + p).digest('base64url'); }
  jwt(clientId, level, host, iat) {
    const h = b64u('{"alg":"HS256","typ":"JWT"}');
    const p = b64u(JSON.stringify({
      iss: host, sub: this.sub, role: 'service', [this.claim]: level, jti: this.make(clientId, level), iat,
    }));
    return `${h}.${p}.${this.sign(h, p)}`;
  }

  /** Busca canaries en cualquier texto: en claro, en Basic auth, url-encoded o dentro de un JWT. */
  scan(text) {
    const out = [], known = new Set();
    const push = (x) => { const k = `${x.via}:${x.level}:${x.clientId}`; if (known.size < 20 && !known.has(k)) { known.add(k); out.push(x); } };
    const plain = (s, via) => {
      for (const m of s.matchAll(/(?<![0-9a-f])[0-9a-f]{20}(?![0-9a-f])/gi)) {
        const c = this.check(m[0]);
        if (c) push({ ...c, via });
      }
    };
    plain(text, 'claro');
    for (const m of text.matchAll(/Basic ([A-Za-z0-9+/=]{8,})/gi)) plain(Buffer.from(m[1], 'base64').toString(), 'basic');
    for (const m of jwts(text)) {
      if (this.sign(m[1], m[2]) !== m[3]) { plain(Buffer.from(m[2], 'base64url').toString(), 'jwt-alterado'); continue; }
      try {
        const p = JSON.parse(Buffer.from(m[2], 'base64url'));
        const c = this.check(String(p.jti || ''));
        const level = Math.max(0, Math.min(255, Number(p[this.claim]) || 0));
        const forged = !c || c.level !== level;
        push({ clientId: c?.clientId ?? null, level, via: forged ? 'jwt-forjado' : 'jwt' });
      } catch { /* payload no JSON */ }
    }
    return out;
  }
}
