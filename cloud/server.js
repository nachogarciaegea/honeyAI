import http from 'node:http';
import fs from 'node:fs';
import { hashPass, checkPass, openSession, readSession, cookie, sha, newId, Limiter } from './auth.js';
import { packAgent } from './pack.js';
import { newKey, hashKey } from '../src/key.js';
import { SETTINGS, invalid } from '../src/settings.js';

const PUB = new URL('./public/', import.meta.url);
const STATIC = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
const SECURITY = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin',
};
const KINDS = ['visitante', 'sospechoso', 'escáner', 'agente'], TYPES = new Set(['marcado', 'señuelo', 'canary', 'puzle', 'enlace']);
const TOKEN_BYTES = 3.5;

class Fail extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const str = (v, max) => String(v ?? '').slice(0, max);
const int = (v, max = 1e12) => Math.min(max, Math.max(0, Math.trunc(Number(v)) || 0));
const list = (v, n, max) => JSON.stringify((Array.isArray(v) ? v : []).slice(0, n).map((x) => str(x, max)));

/** opts: { db, publicUrl, signup: 'first'|'open', trustProxy } */
export function createCloud({ db, publicUrl, signup = 'first', trustProxy = 0 }) {
  const origin = new URL(publicUrl).origin, secure = origin.startsWith('https:');
  const files = Object.fromEntries(Object.entries(STATIC).map(([p, [f, t]]) => [p, { type: t + '; charset=utf-8', body: fs.readFileSync(new URL(f, PUB)) }]));
  const tgz = packAgent();
  const byIp = new Limiter(30, 15 * 60_000), byEmail = new Limiter(200, 15 * 60_000) /* alto: con pocos, cualquiera podría dejar fuera al dueño de un email */, rowLimit = new Limiter(20_000, 3600_000), syncLimit = new Limiter(600, 60_000);
  const ipOf = (req) => {
    const ch = trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean) : [];
    return ch[Math.max(0, ch.length - trustProxy)] || req.socket.remoteAddress;
  };
  const signupOpen = () => signup === 'open' || !db.get('SELECT 1 AS x FROM users LIMIT 1');

  const readJson = (req, max) => new Promise((ok, ko) => {
    const b = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > max) { ko(new Fail(413, 'Petición demasiado grande')); req.resume(); } else b.push(d); });
    req.on('end', () => { try { const j = JSON.parse(Buffer.concat(b).toString() || '{}'); if (!j || typeof j !== 'object' || Array.isArray(j)) throw 0; ok(j); } catch { ko(new Fail(400, 'JSON no válido')); } });
    req.on('error', ko);
  });

  // ---------- agentes ----------
  function sync(key, b) {
    const site = db.get('SELECT id, settings FROM sites WHERE key_hash = ?', hashKey(key));
    if (!site) throw new Fail(401, 'Clave no reconocida');
    if (!syncLimit.hit(site.id)) throw new Fail(429, 'Demasiadas sincronizaciones');
    const a = b.agent || {}, id = str(a.id, 40), batch = str(b.batch, 60), now = Date.now();
    if (!id || !batch) throw new Fail(400, 'Falta agent.id o batch');
    const kind = ['proxy', 'middleware', 'worker'].includes(a.kind) ? a.kind : 'proxy';
    db.tx(() => {
      const prev = db.get('SELECT last_batch FROM agents WHERE site_id = ? AND id = ?', site.id, id);
      db.run(`INSERT INTO agents VALUES (?,?,?,?,?,?) ON CONFLICT DO UPDATE SET kind=excluded.kind, version=excluded.version, last_batch=excluded.last_batch, seen_at=excluded.seen_at`, site.id, id, kind, str(a.version, 20), batch, now);
      if (prev?.last_batch === batch) return; // reintento de un lote ya guardado
      const t = b.totals || {};
      if (int(t.requests) || int(t.decoys)) {
        db.run(`INSERT INTO metrics VALUES (?,?,?,?,?,?) ON CONFLICT DO UPDATE SET requests=requests+excluded.requests, decoys=decoys+excluded.decoys, bytes=bytes+excluded.bytes, canary_hits=canary_hits+excluded.canary_hits`,
          site.id, Math.floor(now / 3600_000), int(t.requests), int(t.decoys), int(t.bytes), int(t.canaryHits));
      }
      for (const c of (Array.isArray(b.clients) ? b.clients : []).slice(0, 300)) {
        const ip = str(c?.ip, 60); if (!ip) continue;
        const old = db.get('SELECT kind, linked FROM attackers WHERE site_id = ? AND ip = ?', site.id, ip);
        if (!old && !rowLimit.hit('a' + site.id)) continue;
        const k = KINDS[Math.max(KINDS.indexOf(c.kind), KINDS.indexOf(old?.kind), 0)];
        const linked = [...new Set([...(old ? JSON.parse(old.linked) : []), ...(Array.isArray(c.linked) ? c.linked : []).map((x) => str(x, 20))])];
        db.run(`INSERT INTO attackers VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO UPDATE SET tag=excluded.tag, kind=excluded.kind, score=max(score,excluded.score), depth=max(depth,excluded.depth),
          reasons=excluded.reasons, linked=excluded.linked, held_ms=max(held_ms,excluded.held_ms), requests=requests+excluded.requests, decoys=decoys+excluded.decoys, bytes=bytes+excluded.bytes, canary_hits=canary_hits+excluded.canary_hits, last_at=excluded.last_at`,
          site.id, ip, str(c.id, 20), k, int(c.score, 1e6), int(c.depth, 255), list(c.reasons, 8, 120), list(linked, 10, 20), int(c.heldMs), int(c.requests), int(c.decoys), int(c.bytes), int(c.canaryHits), now, now);
      }
      for (const e of (Array.isArray(b.events) ? b.events : []).slice(0, 300)) {
        if (!TYPES.has(e?.type) || !rowLimit.hit('e' + site.id)) continue;
        const at = Date.parse(e.t);
        db.run('INSERT INTO events (site_id, at, type, ip, detail, bytes) VALUES (?,?,?,?,?,?)', site.id, at > now - 86400_000 && at <= now + 60_000 ? at : now, e.type, str(e.ip, 60), str(e.detail, 300), int(e.bytes));
      }
    });
    return { config: { ...SETTINGS, ...JSON.parse(site.settings) } };
  }

  // ---------- panel ----------
  const online = (now) => now - 90_000; // el Worker solo sincroniza cuando hay tráfico; se muestra "última señal"
  const siteRow = (s, now) => {
    const since = Math.floor(now / 3600_000) - 23;
    const m = db.get('SELECT coalesce(sum(requests),0) AS requests, coalesce(sum(decoys),0) AS decoys, coalesce(sum(bytes),0) AS bytes, coalesce(sum(canary_hits),0) AS canaryHits FROM metrics WHERE site_id = ? AND hour >= ?', s.id, since);
    const ag = db.get('SELECT kind, version, max(seen_at) AS seenAt FROM agents WHERE site_id = ?', s.id);
    const n = db.get("SELECT count(*) AS n FROM attackers WHERE site_id = ? AND kind = 'agente' AND last_at > ?", s.id, now - 86400_000).n;
    return { id: s.id, name: s.name, domain: s.domain, settings: { ...SETTINGS, ...JSON.parse(s.settings) }, day: { ...m, tokens: Math.round(m.bytes / TOKEN_BYTES), agents: n }, connector: ag.seenAt ? { kind: ag.kind, version: ag.version, seenAt: ag.seenAt, online: ag.seenAt > online(now) } : null };
  };
  const mySite = (u, id) => {
    const s = db.get('SELECT * FROM sites WHERE id = ? AND org_id = ?', id, u.org_id);
    if (!s) throw new Fail(404, 'Esa web no existe');
    return s;
  };
  const cleanName = (b) => {
    const name = str(b.name, 80).trim(), domain = str(b.domain, 253).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!name) throw new Fail(400, 'Ponle un nombre a la web.');
    if (!/^[a-z0-9.-]+(:\d+)?$/.test(domain)) throw new Fail(400, 'El dominio no es válido. Ejemplo: tienda.com');
    return { name, domain };
  };

  const routes = {
    'GET /api/me': (u) => ({ user: u && { email: u.email, org: u.org, maxSites: u.max_sites }, signup: signupOpen(), cloud: origin }),
    'POST /api/signup': async (_u, b, req, res) => {
      if (!byIp.hit(ipOf(req))) throw new Fail(429, 'Demasiados intentos. Espera 15 minutos.');
      const email = str(b.email, 200).trim().toLowerCase(), pass = String(b.password ?? ''), org = str(b.org, 80).trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Fail(400, 'Ese email no es válido.');
      if (pass.length < 12 || pass.length > 200) throw new Fail(400, 'La contraseña debe tener al menos 12 caracteres.');
      if (!signupOpen()) throw new Fail(403, 'El registro está cerrado.');
      const h = await hashPass(pass), uid = newId(), oid = newId(), now = Date.now();
      db.tx(() => {
        if (!signupOpen()) throw new Fail(403, 'El registro está cerrado.');
        if (db.get('SELECT 1 AS x FROM users WHERE email = ?', email)) throw new Fail(409, 'No se puede crear la cuenta con ese email.');
        db.run('INSERT INTO orgs (id, name, created_at) VALUES (?,?,?)', oid, org || email.split('@')[1], now);
        db.run('INSERT INTO users VALUES (?,?,?,?,?)', uid, oid, email, h, now);
      });
      res.setHeader('set-cookie', cookie(openSession(db, uid), secure));
      return { ok: true };
    },
    'POST /api/login': async (_u, b, req, res) => {
      const email = str(b.email, 200).trim().toLowerCase();
      if (!byIp.hit(ipOf(req)) || !byEmail.hit(email)) throw new Fail(429, 'Demasiados intentos. Espera 15 minutos.');
      const u = db.get('SELECT id, pass FROM users WHERE email = ?', email);
      if (!(await checkPass(str(b.password, 200), u?.pass))) throw new Fail(401, 'Email o contraseña incorrectos.');
      res.setHeader('set-cookie', cookie(openSession(db, u.id), secure));
      return { ok: true };
    },
    'POST /api/logout': (_u, _b, _req, res, _p, tok) => { if (tok) db.run('DELETE FROM sessions WHERE hash = ?', sha(tok)); res.setHeader('set-cookie', cookie('', secure)); return { ok: true }; },
    'GET /api/sites': (u) => { const now = Date.now(); return { sites: db.all('SELECT * FROM sites WHERE org_id = ? ORDER BY created_at', u.org_id).map((s) => siteRow(s, now)) }; },
    'POST /api/sites': (u, b) => {
      const { name, domain } = cleanName(b), id = newId(), key = newKey(id);
      if (db.get('SELECT count(*) AS n FROM sites WHERE org_id = ?', u.org_id).n >= u.max_sites) throw new Fail(403, `Has llegado al límite de ${u.max_sites} webs.`);
      db.run('INSERT INTO sites (id, org_id, name, domain, key_hash, created_at) VALUES (?,?,?,?,?,?)', id, u.org_id, name, domain, hashKey(key), Date.now());
      return { id, key };
    },
    'GET /api/sites/:id': (u, _b, _r, _s, id) => {
      const s = mySite(u, id), now = Date.now(), h = Math.floor(now / 3600_000);
      const rows = new Map(db.all('SELECT hour, decoys, bytes FROM metrics WHERE site_id = ? AND hour > ?', id, h - 24).map((r) => [r.hour, r]));
      return {
        ...siteRow(s, now),
        hours: Array.from({ length: 24 }, (_, i) => { const r = rows.get(h - 23 + i); return { at: (h - 23 + i) * 3600_000, tokens: Math.round((r?.bytes || 0) / TOKEN_BYTES), decoys: r?.decoys || 0 }; }),
        attackers: db.all('SELECT * FROM attackers WHERE site_id = ? ORDER BY last_at DESC LIMIT 100', id).map((a) => ({ ip: a.ip, tag: a.tag, kind: a.kind, depth: a.depth, reasons: JSON.parse(a.reasons), linked: JSON.parse(a.linked), heldMs: a.held_ms, decoys: a.decoys, tokens: Math.round(a.bytes / TOKEN_BYTES), canaryHits: a.canary_hits, lastAt: a.last_at })),
        events: db.all('SELECT at, type, ip, detail FROM events WHERE site_id = ? ORDER BY n DESC LIMIT 80', id),
      };
    },
    'PATCH /api/sites/:id': (u, b, _r, _s, id) => {
      const s = mySite(u, id), next = { ...JSON.parse(s.settings), ...(b.settings || {}) }, bad = invalid(next);
      if (bad.includes('allowlist')) throw new Fail(400, 'La lista blanca solo admite IPs o rangos CIDR, uno por línea.');
      if (bad.includes('webhook')) throw new Fail(400, 'El webhook tiene que ser una URL http o https.');
      if (bad.length) throw new Fail(400, `Ajuste no válido: ${bad.join(', ')}`);
      const n = b.name !== undefined || b.domain !== undefined ? cleanName({ name: b.name ?? s.name, domain: b.domain ?? s.domain }) : s;
      db.run('UPDATE sites SET name = ?, domain = ?, settings = ? WHERE id = ?', n.name, n.domain, JSON.stringify(next), id);
      return { ok: true };
    },
    'POST /api/sites/:id/key': (u, _b, _r, _s, id) => { mySite(u, id); const key = newKey(id); db.run('UPDATE sites SET key_hash = ? WHERE id = ?', hashKey(key), id); return { key }; },
    'DELETE /api/sites/:id': (u, _b, _r, _s, id) => { mySite(u, id); db.run('DELETE FROM sites WHERE id = ?', id); return { ok: true }; },
  };
  const OPEN = new Set(['GET /api/me', 'POST /api/signup', 'POST /api/login', 'POST /api/logout']);

  async function handle(req, res) {
    const path = req.url.split('?')[0], send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
    for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
    if (secure) res.setHeader('strict-transport-security', 'max-age=31536000');
    try {
      if (path === '/healthz') { db.get('SELECT 1 AS x'); return send(200, { ok: true }); }
      if (path === '/v1/sync') {
        if (req.method !== 'POST') throw new Fail(405, 'Usa POST');
        const key = /^Bearer (\S+)$/.exec(req.headers.authorization || '')?.[1];
        if (!key) throw new Fail(401, 'Falta la clave');
        return send(200, sync(key, await readJson(req, 1_000_000)));
      }
      if (path === '/agent.tgz' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': tgz.length, 'cache-control': 'public, max-age=300' }); return res.end(tgz); }
      if (files[path] && req.method === 'GET') { res.writeHead(200, { 'content-type': files[path].type, 'cache-control': 'no-cache' }); return res.end(files[path].body); }
      const m = /^\/api\/sites\/([a-z0-9]{10})(\/key)?$/.exec(path);
      const name = `${req.method} ${m ? '/api/sites/:id' + (m[2] || '') : path}`, fn = routes[name];
      if (!fn) throw new Fail(404, 'No encontrado');
      // CSRF: además de SameSite, toda escritura debe venir del propio panel.
      if (req.method !== 'GET' && req.headers.origin !== origin) throw new Fail(403, `Origen no permitido. Abre el panel en ${origin}`);
      const tok = /(?:^|;\s*)tarmaze_session=([\w-]+)/.exec(req.headers.cookie || '')?.[1], u = readSession(db, tok);
      if (!u && !OPEN.has(name)) throw new Fail(401, 'Inicia sesión');
      const body = req.method === 'GET' ? {} : await readJson(req, 64 * 1024);
      send(200, await fn(u || null, body, req, res, m?.[1], tok));
    } catch (e) {
      if (!(e instanceof Fail)) console.error(e);
      if (res.headersSent) return res.destroy();
      send(e.status || 500, { error: e instanceof Fail ? e.message : 'Error interno' });
    }
  }
  return http.createServer(handle);
}
