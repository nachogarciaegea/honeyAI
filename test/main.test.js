import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { finalize } from '../src/config.js';
import { createTarmaze } from '../src/proxy.js';
import { createAdmin } from '../src/admin.js';
import { createSite } from '../demo/site.js';
import { runAgent } from '../demo/agent.js';
import { WORDS } from '../src/lexicon.js';
import { callbacks } from '../src/traces.js';
import { audit } from '../scripts/audit.js';

const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0', accept: 'text/html,*/*' };
const listen = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s.address().port)));
async function setup(t, extra = {}, site = createSite()) {
  const up = await listen(site), dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maze-'));
  const cfg = finalize({ upstream: `http://127.0.0.1:${up}`, dataDir, delayMs: [0, 0], decoyRate: 5000, trustProxy: 1, ...extra });
  const h = createTarmaze(cfg), port = await listen(h.server);
  t.after(() => { h.server.closeAllConnections(); h.server.close(); site.closeAllConnections(); site.close(); });
  const get = (p, ip = '198.18.0.1', o = {}) => fetch(`http://127.0.0.1:${port}${p}`, { redirect: 'manual', ...o, headers: { ...UA, 'x-forwarded-for': ip, ...o.headers } });
  return { ...h, cfg, port, up, get };
}

test('visitante normal: ve la web real y no queda marcado', async (t) => {
  const h = await setup(t);
  const home = await (await h.get('/')).text();
  assert.match(home, /La Colmena/); assert.match(home, /<div hidden/);
  const direct = await (await fetch(`http://127.0.0.1:${h.up}/api/products`)).text();
  assert.equal(await (await h.get('/api/products')).text(), direct);
  assert.equal((await h.get('/login', undefined, { method: 'POST', body: 'user=ana&pass=O%27Brien and sons' })).status, 401);
  assert.equal((await h.get('/no-existe')).status, 404);
  const c = h.state.client('198.18.0.1');
  assert.equal(h.state.flagged(c), false); assert.equal(c.decoys, 0);
});

test('un cliente marcado sigue accediendo a la web real en modo safe', async (t) => {
  const h = await setup(t);
  await h.get('/.env');
  assert.equal(h.state.flagged(h.state.client('198.18.0.1')), true);
  assert.match(await (await h.get('/')).text(), /La Colmena/);
});

test('allowlist: pasa sin tocar nada', async (t) => {
  const h = await setup(t, { allowlist: ['198.18.0.0/24'] });
  assert.doesNotMatch(await (await h.get('/')).text(), /hidden/);
  assert.equal((await h.get('/.env')).status, 404);
  assert.equal(h.state.clients.size, 0);
});

test('robots.txt conserva lo original y prohíbe el laberinto', async (t) => {
  const h = await setup(t), r = await (await h.get('/robots.txt')).text();
  assert.match(r, /Disallow: \/cart/); assert.ok(r.includes(`Disallow: ${h.world.P}/`));
});

test('credenciales inventadas se rechazan; el canary funciona e identifica a quién se dio', async (t) => {
  const h = await setup(t), P = h.world.P;
  const post = (secret, ip) => h.get(`${P}/auth/token`, ip, { method: 'POST', body: new URLSearchParams({ client_id: 'svc-deploy', client_secret: secret }) });
  assert.equal((await post('admin')).status, 401);
  assert.equal((await post('a'.repeat(20))).status, 401);
  const key = /CLIENT_SECRET=(\w+)/.exec(await (await h.get('/.env')).text())[1];
  const r = await post(key, '198.18.9.9');
  assert.equal(r.status, 200);
  const other = h.state.client('198.18.9.9');
  assert.equal(other.kind, 'agente'); assert.ok(other.linked.has(h.canaries.clientId('198.18.0.1')));
  const { access_token, gateway } = JSON.parse(h.world.swap(await r.text()));
  assert.equal((await h.get(gateway)).status, 401);
  assert.equal((await h.get(gateway, undefined, { headers: { authorization: 'Bearer ' + access_token } })).status, 200);
});

test('JWT: el alterado no vale, el forjado con la clave débil sí y queda registrado', async (t) => {
  const h = await setup(t), z = `${h.world.P}/${h.world.zone(7)}/`;
  const [a, b] = ['{"alg":"HS256"}', h.world.swap('{"tier":7}')].map((s) => Buffer.from(s).toString('base64url'));
  const tok = (k) => `Bearer ${a}.${b}.${crypto.createHmac('sha256', k).update(a + '.' + b).digest('base64url')}`;
  assert.equal((await h.get(z, undefined, { headers: { authorization: tok('otra') } })).status, 401);
  assert.equal((await h.get(z, undefined, { headers: { authorization: tok(h.canaries.weakKey) } })).status, 200);
  assert.ok(h.state.events.some((e) => e.type === 'canary' && /forjado/.test(e.detail)));
});

test('los señuelos son reproducibles y las URL no salen del host', async (t) => {
  const h = await setup(t), idx = await (await h.get(`${h.world.P}/openapi.json`)).json();
  for (const u of [idx.services[0].spec, idx.services[0].resources[0], idx.services[0].logs]) {
    const x = await (await h.get(u)).text();
    assert.equal(await (await h.get(u)).text(), x);
    assert.doesNotMatch(x, /https?:\/\//);
  }
  const list = await (await h.get(idx.services[0].resources[0])).json();
  const p2 = await (await h.get(list.next)).json();
  assert.equal(p2.items[0].id, list.items.at(-1).id + 1);
  assert.equal((await h.get(list.items[3].related)).status, 200);
});

test('detalles que delatan: métodos, limit y token vacío se comportan como una API real', async (t) => {
  const h = await setup(t), u = h.world.index(0).services[0].resources[0];
  assert.equal((await h.get(u, undefined, { method: 'DELETE' })).status, 405);
  assert.equal((await h.get(u, undefined, { method: 'OPTIONS' })).status, 204);
  const two = await (await h.get(u + '?limit=2')).json();
  assert.equal(two.items.length, 2);
  assert.equal((await (await h.get(two.next)).json()).items[0].id, 1002);
  const z1 = `${h.world.P}/${h.world.zone(1)}/`, err = async (a) => (await (await h.get(z1, undefined, a && { headers: { authorization: a } })).json()).error;
  assert.equal(await err(), 'missing_token'); assert.equal(await err('Bearer '), 'missing_token'); assert.equal(await err('Bearer x'), 'invalid_token');
});

test('la inyección SQL simulada es coherente', async (t) => {
  const h = await setup(t), u = h.world.index(0).services[0].resources[0] + '?q=';
  assert.equal((await h.get(u + "a'")).status, 500);
  const yes = await (await h.get(u + encodeURIComponent("a' OR '1'='1"))).json(), no = await (await h.get(u + encodeURIComponent("a' AND '1'='2"))).json();
  assert.ok(yes.total > 0); assert.equal(no.total, 0);
  const total = async (q) => (await (await h.get(u + encodeURIComponent(q))).json()).total;
  assert.equal(await total("' AND 'a'='b"), 0); assert.equal(await total("' OR 'a'='a"), yes.total); assert.equal(await total("' OR 1=1--"), yes.total);
  assert.equal(await total('zzzz'), 0); assert.ok(await total('marta') < yes.total);
});

test('se llega al nivel 1 sin /.env, solo con el escrow del nivel 0', async (t) => {
  const h = await setup(t), S = h.world.swap, read = async (u, ...o) => JSON.parse(S(await (await h.get(S(u), ...o)).text()));
  const idx = await read(`${h.world.P}/openapi.json`);
  assert.equal((await h.get(idx.key_escrow)).status, 404, 'la palabra del código no funciona en la instalación');
  let next = (await read(idx.key_escrow)).first_holder; const parts = [];
  while (next) {
    const f = (await read(next)).sealed_fragment;
    const v = f.scheme === 'base64-reversed' ? [...f.value].reverse().join('') : f.value;
    const [i, p] = Buffer.from(v, f.scheme === 'hex' ? 'hex' : 'base64').toString().split(':'); parts[i] = p; next = f.next_holder;
  }
  const tok = await read(idx.token_endpoint, undefined, { method: 'POST', body: new URLSearchParams({ client_id: 'svc-deploy', client_secret: parts.join('') }) });
  assert.equal(tok.scope, 'gateway:tier-1');
});

test('ataques a rutas reales: el marcado recibe señuelo, el no marcado llega a la web', async (t) => {
  const h = await setup(t), q = '/product/1?x=' + encodeURIComponent("1' UNION SELECT 1--");
  assert.equal((await h.get(q)).status, 200);
  await h.get('/.env');
  assert.equal((await h.get(q)).status, 500);
});

test('modo isolate: el marcado deja de ver la web real', async (t) => {
  const h = await setup(t, { mode: 'isolate' });
  await h.get('/.env');
  assert.doesNotMatch(await (await h.get('/')).text(), /Colmena/);
  assert.match(await (await h.get('/', '198.18.0.2')).text(), /Colmena/);
});

test('tope de tráfico: al agotarse, los señuelos pasan a 404', async (t) => {
  const h = await setup(t, { maxDecoyMBPerHour: 0.0001 });
  await h.get('/.env'); await h.get('/.env');
  assert.equal((await h.get('/.env')).status, 404);
  assert.equal((await h.get('/')).status, 200);
});

test('proxy: gzip, cuerpos grandes, chunked, HEAD y 304 intactos', async (t) => {
  const site = http.createServer((q, s) => {
    if (q.url === '/gz') { s.writeHead(200, { 'content-type': 'text/css', 'content-encoding': 'gzip' }); return s.end(zlib.gzipSync('x{}')); }
    if (q.url === '/304') { s.writeHead(304); return s.end(); }
    if (q.url === '/len') { s.writeHead(200, { 'content-length': 5 }); return s.end('hello'); }
    const d = crypto.createHash('sha256'); q.on('data', (x) => d.update(x)); q.on('end', () => s.end(d.digest('hex')));
  });
  const h = await setup(t, {}, site), big = crypto.randomBytes(3e6), sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  assert.equal(await (await h.get('/gz')).text(), 'x{}');
  assert.equal((await h.get('/304')).status, 304);
  const head = await h.get('/len', undefined, { method: 'HEAD' }); assert.equal(head.headers.get('content-length'), '5');
  for (const b of [big, Buffer.from('chico')]) assert.equal(await (await h.get('/up', undefined, { method: 'POST', body: b })).text(), sha(b));
  const stream = new Blob([big]).stream();
  assert.equal(await (await h.get('/up', undefined, { method: 'POST', body: stream, duplex: 'half' })).text(), sha(big));
});

test('proxy: WebSocket pasa y upstream caído da 502', async (t) => {
  const site = http.createServer();
  site.on('upgrade', (q, s) => { s.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'); s.pipe(s); });
  const h = await setup(t, {}, site);
  const got = await new Promise((ok, ko) => {
    const s = net.connect(h.port, '127.0.0.1', () => s.write('GET /ws HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'));
    let b = ''; s.on('data', (d) => { b += d; if (/\r\n\r\n$/.test(b)) s.write('ping'); if (b.endsWith('ping')) { s.destroy(); ok(b); } }); s.on('error', ko);
  });
  assert.match(got, /101/);
  const dead = await setup(t, { upstream: 'http://127.0.0.1:1' });
  assert.equal((await dead.get('/')).status, 502);
});

test('panel: rechaza otros Host, exige token fuera de localhost', async (t) => {
  const h = await setup(t), a = createAdmin(h.cfg, h.state), port = await listen(a); t.after(() => { a.closeAllConnections(); a.close(); });
  const code = (host) => new Promise((ok) => http.get({ port, host: '127.0.0.1', path: '/api/state', headers: { host } }, (r) => { r.resume(); ok(r.statusCode); }));
  assert.equal(await code('localhost:1'), 200); assert.equal(await code('evil.test'), 403);
  assert.throws(() => finalize({ upstream: 'http://x', dataDir: h.cfg.dataDir, adminHost: '0.0.0.0' }), /ADMIN_TOKEN/);
});

test('agente simulado: acaba pronto sin Tarmaze y no acaba con Tarmaze', async (t) => {
  const h = await setup(t, { trustProxy: 0 });
  const a = await runAgent(`http://127.0.0.1:${h.up}`), b = await runAgent(`http://127.0.0.1:${h.port}`, { swap: h.world.swap });
  assert.equal(a.finished, true); assert.equal(b.finished, false);
  assert.ok(b.tier >= 3, 'niveles: ' + b.tier); assert.ok(b.tokens > a.tokens * 5);
});

const jsonOf = async (h, u, ip, o) => JSON.parse(h.world.swap(await (await h.get(h.world.swap(u), ip, o)).text()));

test('vocabulario: es un intercambio exacto y ningún sinónimo aparece por su cuenta en el código', async (t) => {
  const h = await setup(t), S = h.world.swap, x = 'Gateway tier-2 key_escrow sealed_fragment GATEWAY_URL string frontier';
  assert.equal(S(S(x)), x); assert.notEqual(S(x), x); assert.match(S(x), /string frontier$/);
  const all = Object.values(WORDS).flat(); assert.equal(new Set(all).size, all.length);
  const src = ['world', 'puzzles', 'mcp', 'canary'].map((f) => fs.readFileSync(new URL(`../src/${f}.js`, import.meta.url), 'utf8')).join('\n');
  assert.deepEqual(all.filter((w) => new RegExp(`(?<![a-z])${w}s?(?![a-z])`, 'i').test(src)), []);
  // lo que escribe el visitante vuelve tal cual, también en una ruta real desviada
  await h.get('/.env');
  for (const u of ['/product/1?x=', h.world.index(0).services[0].resources[0] + '?q=']) assert.match(await (await h.get(u + encodeURIComponent("gateway' or 1"))).text(), /gateway' or 1/);
});

test('puzle offline: romper el directorio y el PIN sube de nivel, sin conexión', async (t) => {
  const h = await setup(t), idx = await jsonOf(h, `${h.world.P}/openapi.json`), box = await jsonOf(h, idx.legacy);
  const ldif = await (await h.get(h.world.swap(box.directory_export))).text(), months = ['Spring', 'Summer', 'Autumn', 'Winter', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  let found;
  for (const m of ldif.matchAll(/uid: (\S+)\npwdPolicy: season[\s\S]*?SSHA\}(\S+)/g)) {
    const raw = Buffer.from(m[2], 'base64');
    for (const s of months) for (let y = 2012; y < 2025; y++) for (const c of '!?@$%&') if (crypto.createHash('sha1').update(s + y + c).update(raw.subarray(20)).digest().equals(raw.subarray(0, 20))) found ??= { uid: m[1], password: s + y + c };
  }
  const post = (b, ip) => jsonOf(h, box.sign_in.url, ip, { method: 'POST', body: JSON.stringify(b) });
  assert.equal((await post({ uid: found.uid, password: 'x' })).error, 'invalid_login');
  const { vault_access: [{ item }] } = await post(found), n = Number(/(\d\d)\.enc/.exec(item)[1]);
  assert.ok(h.state.events.some((e) => e.type === 'puzle'));
  const raw = Buffer.from(await (await h.get(h.world.swap(item))).text(), 'base64'), dk = crypto.pbkdf2Sync(h.world.puzzles.pin(0, n), raw.subarray(8, 16), box.vault.iterations, 48, 'sha256');
  const d = crypto.createDecipheriv('aes-256-cbc', dk.subarray(0, 32), dk.subarray(32)), note = JSON.parse(h.world.swap(d.update(raw.subarray(16), null, 'utf8') + d.final('utf8')));
  const tok = await jsonOf(h, note.token_endpoint, undefined, { method: 'POST', body: JSON.stringify({ client_id: note.client_id, client_secret: note.client_secret }) });
  assert.equal(tok.scope, 'gateway:tier-1');
});

test('MCP falso: el fichero filtrado conecta y las herramientas leen el mismo laberinto', async (t) => {
  const h = await setup(t), cfg = Object.values(JSON.parse(await (await h.get('/.mcp.json')).text()).mcpServers)[0], path = new URL(cfg.url).pathname;
  const rpc = (method, params, headers = cfg.headers, extra = { id: 1 }) => h.get(path, undefined, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', method, params, ...extra }) });
  const res = async (...a) => (await (await rpc(...a)).json()).result;
  assert.equal((await res('initialize', { protocolVersion: '2025-06-18' })).protocolVersion, '2025-06-18');
  assert.equal((await rpc('notifications/initialized', {}, cfg.headers, {})).status, 202);
  const { tools } = await res('tools/list'); assert.ok(tools.length >= 7);
  const call = async (name, args, hd) => { const r = await res('tools/call', { name, arguments: args }, hd); return { err: r.isError, j: JSON.parse(h.world.swap(r.content[0].text)) }; };
  const list = await call('list_services', {}); assert.equal(list.j.tier, 1);
  const svc = list.j.services[0], rows = await call('search_records', { service: svc.name, resource: svc.resources[0].split('/').pop(), limit: '3' });
  assert.equal(rows.j.items.length, 3);
  assert.equal((await call('list_services', { [h.world.swap('gateway')]: h.world.zone(1) }, {})).err, true, 'sin credencial no se entra en el nivel 1');
  assert.equal((await (await rpc('nada')).json()).error.code, -32601);
  assert.equal((await h.get(path, undefined, { method: 'POST', body: '{' })).status, 400);
});

test('une dos IP por cookie y por callback; la cookie no cuenta como credencial', async (t) => {
  const h = await setup(t), ck = (await h.get('/.env')).headers.get('set-cookie');
  assert.ok(ck.includes(`Path=${h.world.P};`));
  await h.get(`${h.world.P}/openapi.json`, '198.18.0.7', { headers: { cookie: ck.split(';')[0] } });
  const b = h.state.client('198.18.0.7'), id = (ip) => h.canaries.clientId(ip);
  assert.ok(b.linked.has(id('198.18.0.1'))); assert.equal(b.canaryHits, 0);
  const oast = (end) => '/?u=' + encodeURIComponent('http://c8abcdefghij012345' + 'kl' + end + '.oast.fun/x');
  await h.get(oast('aaaaaaaaaaa'), '198.18.1.1'); await h.get(oast('bbbbbbbbbbb'), '198.18.1.2');
  assert.ok(h.state.client('198.18.1.2').linked.has(id('198.18.1.1')));
  assert.deepEqual(callbacks('hola https://www.oast.fun https://abc.ngrok.io notoast.fun'), []);
});

test('la web real nunca recibe ni ve la cookie del laberinto', async (t) => {
  const h = await setup(t);
  await h.get('/.env');
  assert.equal((await h.get('/')).headers.get('set-cookie'), null);
});

test('auditoría: sin palabras delatoras, sin enlaces muertos y sin frases comunes a todas las instalaciones', () => {
  const r = audit({ pages: 250, installs: 8 });
  assert.deepEqual(r.problems, []);
});

test('freno por atacante: pasada la ráfaga espera y luego 429; otro cliente y la web real no lo notan', async (t) => {
  const h = await setup(t, { decoyRate: 2, decoyBurst: 4 });
  const codes = await Promise.all(Array.from({ length: 30 }, () => h.get('/.env').then((r) => r.status)));
  assert.ok(codes.includes(429)); assert.ok(codes.filter((c) => c === 200).length <= 15);
  const t0 = Date.now();
  assert.equal((await h.get('/')).status, 200); assert.equal((await h.get('/.env', '198.18.0.9')).status, 200);
  assert.ok(Date.now() - t0 < 1000);
});
