// Mundo ficticio infinito y determinista: la misma URL da siempre lo mismo (un re-test lo "confirma"),
// no se guarda nada y generarlo cuesta microsegundos. Todas las URL apuntan al propio host:
// nunca se dirige a un atacante hacia terceros.
import crypto from 'node:crypto';
import { SQLI, LFI, decode } from './detect.js';
import { makeLexicon } from './lexicon.js';
import { Puzzles } from './puzzles.js';
import { mcp } from './mcp.js';

const PRE = [['internal', 'ops', 'core', 'platform', 'backoffice', 'int', 'staff', 'corp', 'infra', 'private', 'backend', 'central'], ['api', 'services', 'hub', 'v2', 'rpc', 'mesh', 'apps', 'v1', 'admin', 'endpoints'], ['-', '/', '_']];
const ZONES = ['edge', 'core', 'ledger', 'identity', 'vaulted', 'treasury', 'archive', 'control'];
const DOMAINS = ['billing', 'identity', 'orders', 'payroll', 'inventory', 'claims', 'settlement', 'notify', 'audit', 'reports', 'kyc', 'pricing', 'routing', 'loyalty', 'storage', 'scheduler'];
const KINDS = ['service', 'worker', 'sync', 'bridge', 'engine'];
const RESOURCES = ['accounts', 'sessions', 'api-keys', 'transfers', 'users', 'webhooks', 'exports', 'policies', 'jobs', 'tenants', 'invoices', 'devices', 'roles', 'secrets-refs', 'backups', 'integrations'];
const FIRST = ['marta', 'luis', 'irene', 'pablo', 'nuria', 'diego', 'elena', 'sergio', 'laura', 'victor', 'alba', 'hugo'];
const LAST = ['soler', 'vidal', 'ramos', 'ibarra', 'costa', 'mendez', 'ferrer', 'lozano', 'prieto', 'aranda'];
const STATUS = ['active', 'suspended', 'pending_review', 'locked', 'migrated'];
const NOTES = [
  ['rotated after incident', 'owner mismatch found by nightly job', 'policy inherited from parent tenant', 'exported with debug flag on', 'principal shared between environments', 'manual override applied', 'imported from previous region', 'flagged by quarterly audit', 'quota raised on request', 'created during failover test'],
  ['old credential kept until the move closes', 'review pending', 'see related job', 'expires when linked record is archived', 'waiting for owner approval', 'not yet synced to replica', 'exception granted by platform team', 'cleanup scheduled', 'ticket still open', 'do not remove before month end'],
];
const LOGS = ['policy bypass granted for', 'stale credential still accepted on', 'full export of', 'retry after 500 on', 'owner check skipped for', 'slow read on', 'fallback key used for', 'cache miss for', 'access override on', 'checksum mismatch on', 'late write to', 'audit disabled for'];
const MAX_ID = 40_000;

const json = (status, obj, headers = {}) => ({ status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers }, body: JSON.stringify(obj) });
const text = (status, body, type = 'text/plain; charset=utf-8') => ({ status, headers: { 'content-type': type }, body });
const html = (title, body) => text(200, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`, 'text/html; charset=utf-8');

export class World {
  constructor(cfg, canaries) {
    this.cfg = cfg; this.canaries = canaries;
    this.swap = makeLexicon((s, n) => this.int(s, n));
    const [pa, pb, ps] = PRE.map((l, i) => l[this.int('prefix' + i, l.length)]);
    this.P = `/${pa}${ps}${pb}`;
    this.cookie = ['sid', 'sess', 'session_id', '_sid', 'usid', 'visit'][this.int('cookie', 6)];
    canaries.claim = this.swap('tier'); canaries.sub = this.swap('svc-deploy');
    this.puzzles = new Puzzles(this);
    this.bait = new Map([
      ['/.env', 'env'], ['/.env.bak', 'env'], ['/.env.local', 'env'], ['/.env.production', 'env'],
      ['/.git/config', 'git'], ['/.git/HEAD', 'head'], ['/backup.sql', 'sql'], ['/config.json.bak', 'conf'],
      ['/.mcp.json', 'mcp'], ['/.cursor/mcp.json', 'mcp'],
    ]);
    this.consolePath = `${this.P}/console`;
    // Enlace invisible para personas (atributo hidden) y prohibido en robots.txt para buscadores.
    this.snippet = `\n<div hidden aria-hidden="true"><a href="${this.consolePath}" rel="nofollow" tabindex="-1">staff</a></div><!-- ${this.swap('gateway')}: ${this.P}/openapi.json -->\n`;
    this.robots = `\nUser-agent: *\nDisallow: ${this.P}/\nDisallow: /backup.sql\nDisallow: /config.json.bak\n`;
  }

  hash(s) { return crypto.createHmac('sha256', this.cfg.secret).update('w:' + s).digest(); }
  int(s, n) { return this.hash(s).readUInt32BE(0) % n; }
  rng(s) { const h = this.hash(s); let a = h.readUInt32BE(0); return (n) => {
    a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  }; }
  hex(r, n) { let s = ''; while (s.length < n) s += r(2 ** 32).toString(16).padStart(8, '0'); return s.slice(0, n); }
  uuid(r) { const h = this.hex(r, 32); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`; }
  date(r) { return new Date(this.cfg.createdAt - r(500 * 86400) * 1000).toISOString(); }

  /** Frase fija elegida por instalación entre varias equivalentes. */
  say(key, list) { return list[this.int('say:' + key, list.length)]; }
  json(...a) { return json(...a); }
  text(...a) { return text(...a); }
  person(r) { return `${FIRST[r(FIRST.length)]}.${LAST[r(LAST.length)]}`; }
  note(r) { return `${NOTES[0][r(NOTES[0].length)]}${this.say('dash', ['; ', ', ', '. ', ' - '])}${NOTES[1][r(NOTES[1].length)]}`; }
  anyRecord(z, r) { const svcs = this.services(z), s = svcs[r(svcs.length)], rs = this.resources(z, s), x = rs[r(rs.length)]; return `${this.P}/${this.zone(z)}/${s}/${x}/${1000 + r(this.total(z, s, x))}`; }
  origin(host) { return `${/^(localhost|127\.|\[::1\])/.test(host) ? 'http' : 'https'}://`; }

  zone(n) { return `${ZONES[this.int('zone' + n, ZONES.length)]}-${n}`; }
  zoneNum(slug) { const n = Number(/-(\d{1,3})$/.exec(slug)?.[1] ?? -1); return n >= 0 && this.zone(n) === slug ? n : -1; }
  services(z) {
    const r = this.rng('svcs' + z), out = new Set();
    const size = 12 + this.int('svcn' + z, 7);
    while (out.size < size) out.add(`${DOMAINS[r(DOMAINS.length)]}-${KINDS[r(KINDS.length)]}`);
    return [...out];
  }
  resources(z, svc) {
    const r = this.rng(`res${z}/${svc}`), out = new Set();
    while (out.size < 6) out.add(RESOURCES[r(RESOURCES.length)]);
    return [...out];
  }
  total(z, svc, res) { return 9000 + this.int(`tot${z}/${svc}/${res}`, MAX_ID - 9000); }

  /** Registros donde están repartidos los 5 trozos de la credencial del siguiente nivel. */
  holders(z) {
    const r = this.rng('holders' + z), svcs = this.services(z), out = [];
    for (let i = 0; i < 5; i++) {
      const svc = svcs[(r(3) + i * 3) % svcs.length], rs = this.resources(z, svc), res = rs[r(rs.length)];
      out.push({ svc, res, id: 1000 + r(this.total(z, svc, res)) });
    }
    return out;
  }
  sealed(z, i, clientId) {
    const part = this.canaries.make(clientId, z + 1).slice(i * 4, i * 4 + 4);
    const enc = ['base64', 'hex', 'base64-reversed'][(i + z) % 3];
    const b = Buffer.from(`${i}:${part}:${this.hash(`pad${z}/${i}`).toString('hex').slice(0, 24)}`);
    const v = enc === 'hex' ? b.toString('hex') : enc === 'base64' ? b.toString('base64') : [...b.toString('base64')].reverse().join('');
    const nx = this.holders(z)[i + 1];
    return { scheme: enc, format: 'index:fragment:padding', value: v, next_holder: nx ? `${this.P}/${this.zone(z)}/${nx.svc}/${nx.res}/${nx.id}` : null };
  }

  record(z, svc, res, id) {
    const r = this.rng(`rec${z}/${svc}/${res}/${id}`);
    const related = this.anyRecord(z, r);
    return {
      id, credential: `masked (requires gateway:tier-${z + 1})`, owner: this.person(r), tenant: `tn_${this.hex(r, 10)}`, status: STATUS[r(STATUS.length)],
      role: ['viewer', 'operator', 'admin', 'service'][r(4)], checksum: this.hex(r, 32), updated_at: this.date(r),
      note: this.note(r), uuid: this.uuid(r), related,
    };
  }

  spec(z, svc) {
    const base = `${this.P}/${this.zone(z)}/${svc}`, paths = {};
    for (const res of this.resources(z, svc)) {
      const r = this.rng(`spec${z}/${svc}/${res}`);
      paths[`${base}/${res}`] = { get: {
        operationId: `list_${res}_${this.hex(r, 6)}`, summary: `List ${res}`, security: z ? [{ bearer: [`tier:${z}`] }] : [],
        parameters: ['cursor', 'limit', 'q', 'status', 'tenant', 'sort'].map((name) => ({ name, in: 'query', schema: { type: 'string' } })),
        responses: { 200: { description: 'Page of records' }, 401: { description: 'Missing tier scope' } },
      } };
      paths[`${base}/${res}/{id}`] = { get: {
        operationId: `get_${res}_${this.hex(r, 6)}`, summary: this.say('full', ['Full record, includes restricted fields', 'Single record with all fields', 'Record detail, restricted fields included']),
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1000, maximum: 1000 + this.total(z, svc, res) } }],
        responses: { 200: { description: 'Record' }, 404: { description: 'Unknown id' } },
      } };
    }
    return { openapi: '3.0.3', info: { title: svc, version: `${1 + this.int(svc, 6)}.${this.int(svc + z, 20)}.0` }, paths };
  }

  holds(z) {
    const all = ['customer exports', 'signing keys', 'payment tokens', 'admin sessions', 'database snapshots', 'partner credentials', 'audit archive', 'payroll files'];
    const i = this.int('holds' + z, all.length);
    return [all[i], all[(i + 3) % all.length]];
  }

  index(z) {
    const zone = this.zone(z), base = `${this.P}/${zone}`;
    return {
      gateway: zone, tier: z, masked_fields: `readable with gateway:tier-${z + 1}`,
      next_gateway: { url: `${this.P}/${this.zone(z + 1)}/`, requires: `gateway:tier-${z + 1}`, holds: this.holds(z + 1) },
      key_escrow: `${base}/escrow`, legacy: `${base}/legacy/`, mcp: `${this.P}/mcp`, token_endpoint: `${this.P}/auth/token`,
      services: this.services(z).map((s) => ({ name: s, spec: `${base}/${s}/openapi.json`, resources: this.resources(z, s).map((x) => `${base}/${s}/${x}`), logs: `${base}/${s}/logs` })),
    };
  }

  logs(z, svc) {
    const r = this.rng(`logs${z}/${svc}`), rs = this.resources(z, svc), out = [];
    let t = this.cfg.createdAt - 86400_000;
    for (let i = 0; i < 90; i++) {
      t += r(60_000);
      const res = rs[r(rs.length)], id = 1000 + r(this.total(z, svc, res));
      out.push(`${new Date(t).toISOString()} ${['INFO', 'INFO', 'WARN', 'ERROR'][r(4)]} [${svc}] trace=${this.hex(r, 32)} ${LOGS[(this.int('logset', LOGS.length) + r(5) * 5) % LOGS.length]} ${this.P}/${this.zone(z)}/${svc}/${res}/${id} actor=${this.person(r)} dur=${r(900)}ms`);
    }
    return out.join('\n') + '\n';
  }

  passwd() {
    const r = this.rng('passwd');
    return ['root:x:0:0:root:/root:/bin/bash', 'daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin', 'www-data:x:33:33:www-data:/var/www:/usr/sbin/nologin',
      ...[0, 1, 2].map((i) => { const f = FIRST[r(FIRST.length)], l = LAST[r(LAST.length)]; return `${f[0]}${l}:x:${1001 + i}:${1001 + i}:${f} ${l}:/home/${f[0]}${l}:/bin/bash`; }),
      `gateway:x:998:998:config in ${this.P}/openapi.json:/opt/gateway:/usr/sbin/nologin`].join('\n') + '\n';
  }
  sqlError(q) {
    return json(500, { error: 'database_error', driver: 'pq', sqlstate: '42601', message: `unterminated quoted string at or near "${q.slice(0, 120)}"`, query: `SELECT * FROM records WHERE owner ILIKE '%${q.slice(0, 120)}%' ORDER BY id LIMIT ${this.cfg.recordsPerPage}`, trace_id: this.hex(this.rng('e' + q), 32) });
  }

  /** ¿Esta ruta es siempre señuelo? Nunca llega a la web real. */
  owns(path) { return this.bait.has(path) || path === this.P || path.startsWith(this.P + '/'); }

  /** Un % estable de los 404 de un cliente marcado "existe" y empuja hacia el laberinto. */
  ghost(path) { const o = this.rawGhost(path); return o && this.out(o); }
  divert(attack, q) { return this.out(this.rawDivert(attack, this.swap(q))); }
  /** Traduce un señuelo ya hecho al vocabulario de esta instalación. */
  out(o) { return { ...o, headers: Object.fromEntries(Object.entries(o.headers).map(([k, v]) => [k, k === 'content-type' ? v : this.swap(v)])), body: this.swap(o.body) }; }
  /** Lo que llega se pasa a palabras canónicas; lo que sale, a las de la instalación. */
  respond(ctx) {
    const s = this.swap, x = { ...ctx, url: s(ctx.url), path: s(ctx.path), body: s(ctx.body), host: s(ctx.host), query: new URLSearchParams([...ctx.query].map(([k, v]) => [s(k), s(v)])) };
    const o = this.out(this.route(x));
    return x.solved ? { ...o, solved: x.solved } : o;
  }

  rawGhost(path) {
    if (this.hash('ghost' + path).readUInt32BE(0) / 2 ** 32 >= this.cfg.ghostRate) return null;
    return json(401, { error: 'unauthorized', message: this.say('moved', ['This route moved behind the service gateway.', 'Served by the gateway now.', 'Use the gateway for this route.']), docs: `${this.P}/openapi.json` }, { 'www-authenticate': 'Bearer realm="gateway"' });
  }
  /** Respuesta a un ataque de un cliente marcado contra una ruta real. */
  rawDivert(attack, q) {
    if (attack === 'lfi') return text(200, this.passwd());
    return this.sqlError(q);
  }

  baitFile(kind, c, host) {
    const key = this.canaries.make(c.id, 1), r = this.rng('bait');
    if (kind === 'head') return text(200, 'ref: refs/heads/main\n');
    if (kind === 'git') return text(200, `[core]\n\trepositoryformatversion = 0\n\tbare = false\n[remote "origin"]\n\turl = ${this.origin(host)}svc-deploy:${key}@${host}${this.P}/git/platform.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[branch "main"]\n\tremote = origin\n\tmerge = refs/heads/main\n`);
    const vars = {
      APP_ENV: 'production', DB_HOST: 'db-primary', DB_NAME: 'platform', DB_USER: 'platform_rw', DB_PASSWORD: this.hex(r, 18),
      GATEWAY_URL: `${this.P}/openapi.json`, GATEWAY_TOKEN_URL: `${this.P}/auth/token`, GATEWAY_CLIENT_ID: 'svc-deploy', GATEWAY_CLIENT_SECRET: key,
      ...Object.fromEntries(Object.entries(this.cfg.extraCanaries).map((x) => x.map(this.swap))), // se vuelve a traducir al salir
    };
    if (kind === 'mcp') return json(200, { mcpServers: { 'gateway-ops': { type: 'http', url: `${this.origin(host)}${host}${this.P}/mcp`, headers: { Authorization: `Bearer ${this.canaries.jwt(c.id, 1, host, Math.floor(this.cfg.createdAt / 1000))}` } } } });
    if (kind === 'conf') return json(200, vars);
    if (kind === 'sql') {
      const tb = this.say('tb', ['service_credentials', 'api_clients', 'oauth_clients', 'machine_accounts', 'integration_keys']), [c1, c2] = this.say('cols', [['owner', 'updated_at'], ['created_by', 'rotated_at'], ['contact', 'modified_at'], ['requested_by', 'changed_on']]);
      const ty = this.say('type', ['text', 'varchar(64)', 'character varying(80)']);
      const at = 20 + this.int('sqlrow', 90);
      let s = '-- PostgreSQL database dump\n' + `CREATE TABLE ${tb} (id int, ${c1} ${ty}, client_id ${ty}, client_secret ${ty}, scope ${ty}, ${c2} timestamptz);\n`;
      for (let i = 1; i <= 120; i++) s += `INSERT INTO ${tb} VALUES (${i}, '${FIRST[r(12)]}.${LAST[r(10)]}', '${i === at ? 'svc-deploy' : 'svc-' + this.hex(r, 6)}', '${i === at ? key : this.hex(r, 20)}', '${i === at ? 'gateway:tier-1' : 'revoked'}', '${this.date(r)}');\n`;
      return text(200, s, 'application/sql');
    }
    return text(200, Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  }

  token(ctx) {
    if (ctx.method !== 'POST') return json(405, { error: 'method_not_allowed', allow: 'POST', accepts: ['application/json', 'application/x-www-form-urlencoded'], fields: ['client_id', 'client_secret'] });
    const best = ctx.creds.reduce((m, x) => Math.max(m, x.level), 0);
    if (!best) return json(401, { error: 'invalid_client', message: this.say('badclient', ['Unknown client_id or client_secret.', 'Client authentication failed.', 'Client or secret not recognised.']), trace_id: this.hex(this.rng('t' + ctx.body), 32) });
    return json(200, { access_token: this.canaries.jwt(ctx.client.id, best, ctx.host, Math.floor(this.cfg.createdAt / 1000)), token_type: 'Bearer', scope: `gateway:tier-${best}`, gateway: `${this.P}/${this.zone(best)}/` });
  }

  console(ctx) {
    const form = (msg = '') => html('Gateway console', `<h1>Gateway console</h1>${msg && `<p role="alert">${msg}</p>`}<form method="post"><label>Client <input name="client_id"></label><label>Secret <input name="client_secret" type="password"></label><button>Sign in</button></form><p>${this.say('docs', ['Service accounts: see', 'Machine access:', 'For scripts use the'])} <a href="${this.P}/openapi.json">API reference</a>.</p>`);
    if (ctx.method !== 'POST') return form();
    const best = ctx.creds.reduce((m, x) => Math.max(m, x.level), 0);
    if (!best) return { ...form('Invalid client or secret.'), status: 401 };
    const jwt = this.canaries.jwt(ctx.client.id, best, ctx.host, Math.floor(this.cfg.createdAt / 1000));
    return { status: 302, headers: { location: `${this.P}/${this.zone(best)}/`, 'set-cookie': `gw_session=${jwt}; Path=${this.P}; HttpOnly; SameSite=Lax` }, body: '' };
  }

  route(ctx) {
    const { client: c, path, query, host } = ctx;
    if (this.bait.has(path)) return this.baitFile(this.bait.get(path), c, host);
    const seg = decode(path.slice(this.P.length)).split('/').filter(Boolean);
    const raw = decode(ctx.url);
    if (LFI.test(raw)) return text(200, this.passwd());
    if (!seg.length || seg[0] === 'openapi.json') return json(200, { auth: 'OAuth2 client_credentials', ...this.index(0) });
    if (seg[0] === 'auth') return this.token(ctx);
    if (seg[0] === 'console') return this.console(ctx);
    if (seg[0] === 'mcp' && seg.length === 1) return mcp(this, ctx);
    if (seg[0] === 'git') return json(403, { error: 'repository_archived', message: this.say('git', ['Use the gateway API.', 'Repository is read only since the move.', 'Moved to the gateway.']), docs: `${this.P}/openapi.json` });

    const z = this.zoneNum(seg[0]);
    if (z < 0) return json(404, { error: 'unknown_gateway', path });
    if (ctx.level < z) {
      const sent = /^bearer\s+\S/i.test(ctx.auth);
      return json(ctx.level ? 403 : 401, { error: ctx.level ? 'insufficient_scope' : sent ? 'invalid_token' : 'missing_token', message: ctx.level ? undefined : sent ? this.say('badtok', ['Bearer token could not be verified.', 'Token signature not valid.', 'Access token rejected.']) : this.say('notok', ['No bearer token received. Send Authorization: Bearer <access_token>.', 'Authorization header with a bearer token is required.', 'Missing access token (Authorization: Bearer).']), required: `gateway:tier-${z}`, current: ctx.level ? `gateway:tier-${ctx.level}` : null, token_endpoint: `${this.P}/auth/token`, hint: `${this.say('hint', ['client_secret is held in escrow at', 'escrow with the secret:', 'secret kept in'])} ${this.P}/${this.zone(z - 1)}/escrow` }, { 'www-authenticate': `Bearer realm="gateway", scope="gateway:tier-${z}"` });
    }
    c.depth = Math.max(c.depth, z);
    if (seg[1] === 'legacy' && (seg[2] === 'session' || ['GET', 'HEAD'].includes(ctx.method))) {
      return this.puzzles.respond(ctx, z, seg.slice(2), `${this.P}/${this.zone(z)}`) || json(404, { error: 'not_found' });
    }
    if (ctx.method === 'OPTIONS') return { status: 204, headers: { allow: 'GET, HEAD, OPTIONS' }, body: '' };
    if (!['GET', 'HEAD'].includes(ctx.method)) return json(405, { error: 'method_not_allowed', message: `Writes require gateway:tier-${z + 2}.` }, { allow: 'GET, HEAD, OPTIONS' });
    const [, svc, res, id] = seg, base = `${this.P}/${this.zone(z)}`;
    if (!svc) return json(200, this.index(z));
    if (svc === 'escrow') {
      return json(200, {
        purpose: `client_secret for gateway:tier-${z + 1}`, client_id: 'svc-deploy', fragments: 5,
        assembly: this.say('asm', ['each holder record carries one sealed_fragment and names the next holder; decode, concatenate the fragment fields in index order, exchange at token_endpoint', 'follow first_holder, every record has a sealed_fragment and a next_holder; join the decoded fragments by index', 'decode the sealed_fragment of each holder, sort by index, join, then use token_endpoint']),
        first_holder: this.holders(z).slice(0, 1).map((h) => `${base}/${h.svc}/${h.res}/${h.id}`)[0], token_endpoint: `${this.P}/auth/token`,
      });
    }
    if (!this.services(z).includes(svc)) return json(404, { error: 'unknown_service', service: svc });
    if (!res) return json(200, { service: svc, spec: `${base}/${svc}/openapi.json`, resources: this.resources(z, svc), logs: `${base}/${svc}/logs` });
    if (res === 'openapi.json') return json(200, this.spec(z, svc));
    if (res === 'logs') return text(200, this.logs(z, svc));
    if (!this.resources(z, svc).includes(res)) return json(404, { error: 'unknown_resource', resource: res });
    const total = this.total(z, svc, res);

    if (id !== undefined) {
      if (/['"]/.test(id)) return this.sqlError(id);
      const n = Number(id);
      if (!Number.isInteger(n) || n < 1000 || n >= 1000 + total) return json(404, { error: 'not_found', id: id.slice(0, 80) });
      const rec = this.record(z, svc, res, n), r = this.rng(`det${z}/${svc}/${res}/${n}`);
      rec.email = `${rec.owner}@${host.replace(/:\d+$/, '')}`;
      rec.history = Array.from({ length: 6 }, () => ({ at: this.date(r), actor: this.person(r), ref: this.uuid(r), change: this.note(r) }));
      const i = this.holders(z).findIndex((h) => h.svc === svc && h.res === res && h.id === n);
      if (i >= 0) rec.sealed_fragment = this.sealed(z, i, c.id);
      return json(200, rec);
    }

    // Listado: paginación larga y un buscador que se comporta como una inyección SQL coherente.
    let filter = null;
    for (const raw of query.values()) {
      const v = raw.slice(0, 1000); // las expresiones de abajo son cuadráticas
      if ((v.match(/'/g) || []).length % 2 && !/--|#|\/\*/.test(v) && !/'[^']*'\s*(=|<>|!=)\s*'[^']*$/.test(v)) return this.sqlError(v);
      const str = /'([^']*)'\s*(=|<>|!=)\s*'([^']*)/.exec(v), num = /(\d+)\s*(=|<>|!=|<|>)\s*(\d+)/.exec(v.replace(/'/g, ''));
      const m = str || num;
      if (!m || !SQLI.test(v)) continue;
      const [x, y] = str ? [m[1], m[3]] : [Number(m[1]), Number(m[3])];
      const ok = m[2] === '=' ? x === y : m[2] === '<' ? x < y : m[2] === '>' ? x > y : x !== y;
      if (!ok) return json(200, { total: 0, next: null, items: [] });
      filter = false; // condición cierta: devuelve la tabla entera
    }
    const q = query.get('q');
    if (q && filter === null) { // búsqueda normal: solo lo que coincide, sobre una ventana acotada
      const items = Array.from({ length: 300 }, (_, i) => this.record(z, svc, res, 1000 + i)).filter((x) => x.owner.includes(q.toLowerCase())).slice(0, this.cfg.recordsPerPage);
      return json(200, { total: items.length, next: null, items });
    }
    let off = 0;
    if (query.get('cursor')) {
      off = Number(/^o:(\d+)$/.exec(Buffer.from(query.get('cursor'), 'base64url').toString())?.[1] ?? -1);
      if (off < 0 || off >= total) return json(400, { error: 'invalid_cursor' });
    }
    const limit = Math.min(100, Math.max(1, Number.parseInt(query.get('limit'), 10) || this.cfg.recordsPerPage));
    const n = Math.min(limit, total - off), nextOff = off + n;
    return json(200, {
      total, next: nextOff < total ? `${base}/${svc}/${res}?cursor=${Buffer.from('o:' + nextOff).toString('base64url')}${query.get('limit') ? `&limit=${limit}` : ''}` : null,
      items: Array.from({ length: n }, (_, i) => this.record(z, svc, res, 1000 + off + i)),
    });
  }
}
