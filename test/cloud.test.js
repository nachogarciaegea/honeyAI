import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../cloud/db.js';
import { createCloud } from '../cloud/server.js';
import { CloudSync, cloudUrl } from '../src/sync.js';
import { Engine } from '../src/engine.js';
import { finalize } from '../src/config.js';
import { createTarmaze } from '../src/proxy.js';
import { tarmaze } from '../src/middleware.js';
import { parseKey } from '../src/key.js';
import { parseCidr, inList, clientKey } from '../src/ip.js';
import { createSite } from '../demo/site.js';

const listen = (s, p = 0) => new Promise((ok) => s.listen(p, '127.0.0.1', () => ok(s.address().port)));
async function cloud(t, signup = 'open') {
  const db = openDb(':memory:'), tmp = http.createServer(), port = await listen(tmp); await new Promise((r) => tmp.close(r));
  const url = `http://127.0.0.1:${port}`, s = createCloud({ db, publicUrl: url, signup }); await listen(s, port);
  t.after(() => { s.closeAllConnections(); s.close(); db.close(); });
  const as = () => { let cookie = ''; return async (method, p, body, h = {}) => {
    const r = await fetch(url + p, { method, headers: { 'content-type': 'application/json', origin: url, cookie, ...h }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
    const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
    return { status: r.status, ...(await r.json()) };
  }; };
  const user = async (email) => { const a = as(); assert.equal((await a('POST', '/api/signup', { email, password: 'una-clave-larga-1', org: 'X' })).status, 200); return a; };
  return { db, url, as, user };
}
const engineOf = (key) => new Engine({ ...parseKey(key) });

test('cuentas: registro, login, salida, sesión caducada y registro cerrado', async (t) => {
  const c = await cloud(t, 'first'), a = await c.user('ana@x.com'), b = c.as();
  assert.equal((await a('GET', '/api/me')).user.email, 'ana@x.com');
  assert.equal((await b('POST', '/api/signup', { email: 'b@x.com', password: 'una-clave-larga-1' })).status, 403);
  assert.equal((await b('POST', '/api/login', { email: 'ana@x.com', password: 'mal' })).status, 401);
  assert.equal((await b('POST', '/api/login', { email: 'nadie@x.com', password: 'mal' })).status, 401);
  assert.equal((await b('GET', '/api/sites')).status, 401);
  assert.equal((await b('POST', '/api/login', { email: 'ANA@x.com', password: 'una-clave-larga-1' })).status, 200);
  await b('POST', '/api/logout'); assert.equal((await b('GET', '/api/sites')).status, 401);
  c.db.run('UPDATE sessions SET expires_at = 1'); assert.equal((await a('GET', '/api/sites')).status, 401);
  assert.doesNotMatch(JSON.stringify(c.db.all('SELECT * FROM users')), /una-clave/);
});

test('CSRF: una escritura desde otro origen se rechaza', async (t) => {
  const c = await cloud(t), a = await c.user('ana@x.com');
  for (const origin of ['https://evil.test', 'null']) assert.equal((await a('POST', '/api/sites', { name: 'x', domain: 'x.com' }, { origin })).status, 403);
});

test('aislamiento: un cliente no ve ni toca las webs de otro', async (t) => {
  const c = await cloud(t), a = await c.user('ana@x.com'), b = await c.user('bea@x.com');
  const s = await a('POST', '/api/sites', { name: 'Tienda', domain: 'https://Tienda.com/inicio' });
  assert.equal((await a('GET', '/api/sites')).sites[0].domain, 'tienda.com');
  assert.equal((await b('GET', '/api/sites')).sites.length, 0);
  for (const [m, p] of [['GET', ''], ['PATCH', ''], ['DELETE', ''], ['POST', '/key']]) assert.equal((await b(m, `/api/sites/${s.id}${p}`)).status, 404, m + p);
  assert.equal((await a('GET', `/api/sites/${s.id}`)).status, 200);
});

test('ajustes: se validan y las claves no se guardan en claro', async (t) => {
  const c = await cloud(t), a = await c.user('ana@x.com'), s = await a('POST', '/api/sites', { name: 'T', domain: 't.com' });
  const patch = (settings) => a('PATCH', `/api/sites/${s.id}`, { settings });
  for (const bad of [{ mode: 'x' }, { threshold: 1 }, { allowlist: ['nope'] }, { webhook: 'file:///etc' }, { secret: 'x' }]) assert.equal((await patch(bad)).status, 400);
  assert.equal((await patch({ mode: 'isolate', allowlist: ['10.0.0.0/8', '2001:db8::/32'] })).status, 200);
  assert.ok(!JSON.stringify(c.db.all('SELECT * FROM sites')).includes(s.key));
});

test('sincronización: suma, no duplica reintentos, aísla por clave y rota', async (t) => {
  const c = await cloud(t), a = await c.user('ana@x.com'), s = await a('POST', '/api/sites', { name: 'T', domain: 't.com' });
  const e = engineOf(s.key), sync = new CloudSync({ key: s.key, cloud: c.url, kind: 'proxy' }).attach(e); e.state.sink = (x) => sync.push(x);
  const hit = (url, h = {}) => { const d = e.decide({ ip: '198.18.0.1', method: 'GET', url, headers: { host: 't.com', ...h } }); if (d.action === 'decoy') e.served(d, 'GET', url); return d; };
  await a('PATCH', `/api/sites/${s.id}`, { settings: { threshold: 77 } });
  const key = /CLIENT_SECRET=(\w+)/.exec(hit('/.env').out.body)[1]; hit('/', { 'x-api-key': key });
  // La nube guarda el lote pero la respuesta se pierde: el reintento no debe contar doble.
  const real = sync.fetch; sync.fetch = async (...x) => { await real(...x); throw new Error('corte'); };
  assert.equal(await sync.flush(), false); sync.fetch = real;
  assert.equal(await sync.flush(), true); assert.equal(e.cfg.threshold, 77);
  hit('/.env'); await sync.flush();
  const d = await a('GET', `/api/sites/${s.id}`);
  assert.equal(d.day.requests, 3); assert.equal(d.day.decoys, 2); assert.equal(d.day.agents, 1); assert.equal(d.day.canaryHits, 1);
  assert.equal(d.attackers[0].kind, 'agente'); assert.equal(d.attackers[0].decoys, 2);
  assert.equal(d.events.filter((x) => x.type === 'canary').length, 1); assert.equal(d.connector.online, true);
  const k2 = (await a('POST', `/api/sites/${s.id}/key`)).key;
  assert.equal(await sync.flush(), false); assert.notEqual(k2, s.key);
});

test('nube: datos basura del agente no rompen nada', async (t) => {
  const c = await cloud(t), a = await c.user('ana@x.com'), s = await a('POST', '/api/sites', { name: 'T', domain: 't.com' });
  const send = (b) => fetch(c.url + '/v1/sync', { method: 'POST', headers: { authorization: 'Bearer ' + s.key }, body: typeof b === 'string' ? b : JSON.stringify(b) }).then((r) => r.status);
  assert.equal(await send('{'), 400); assert.equal(await send({}), 400); assert.equal(await send('x'.repeat(1_100_000)), 413);
  assert.equal(await send({ batch: '1', agent: { id: 'a', kind: '<b>' }, totals: { requests: -5, decoys: 'x' }, clients: [null, { ip: '1.1.1.1', kind: 'root', reasons: 'no', bytes: 1e99 }], events: [null, { type: 'x' }, { type: 'canary', detail: { a: 1 }, t: 'nunca' }] }), 200);
  assert.equal((await a('GET', `/api/sites/${s.id}`)).attackers[0].kind, 'visitante');
});

test('nube caída: el agente protege igual y exige https fuera de local', async (t) => {
  const site = createSite(), up = await listen(site), key = `tmz_abcdefghij_${Date.now().toString(36)}_${'a'.repeat(48)}`;
  const cfg = finalize({ upstream: `http://127.0.0.1:${up}`, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'maze-')), delayMs: [0, 0], key, cloud: 'http://127.0.0.1:1' });
  const h = createTarmaze(cfg), port = await listen(h.server), sync = new CloudSync({ key, cloud: cfg.cloud, kind: 'proxy' }).attach(h.engine);
  t.after(() => { h.server.closeAllConnections(); h.server.close(); site.closeAllConnections(); site.close(); });
  assert.equal(await sync.flush(), false);
  assert.match(await (await fetch(`http://127.0.0.1:${port}/`)).text(), /La Colmena/);
  assert.match(await (await fetch(`http://127.0.0.1:${port}/.env`)).text(), /CLIENT_SECRET/);
  h.engine.apply({ enabled: false }); assert.equal((await fetch(`http://127.0.0.1:${port}/.env`)).status, 404);
  assert.throws(() => cloudUrl('http://nube.com'), /https/);
});

test('middleware: señuelos en sus rutas y cuerpo intacto en las de la app', async (t) => {
  const key = `tmz_abcdefghij_${Date.now().toString(36)}_${'b'.repeat(48)}`, mw = tarmaze({ key, sync: false, delayMs: [0, 0] });
  const s = http.createServer((q, r) => mw(q, r, () => { let b = ''; q.on('data', (d) => (b += d)); q.on('end', () => r.end('app:' + b)); })), port = await listen(s); t.after(() => { s.closeAllConnections(); s.close(); });
  const get = (p, o) => fetch(`http://127.0.0.1:${port}${p}`, o).then((r) => r.text());
  assert.equal(await get('/x', { method: 'POST', body: 'hola' }), 'app:hola');
  const secret = /CLIENT_SECRET=(\w+)/.exec(await get('/.env'))[1], P = mw.engine.world.P;
  assert.match(await get(`${P}/auth/token`, { method: 'POST', body: JSON.stringify({ client_id: 'svc-deploy', client_secret: secret }) }), /access_token/);
  assert.ok(mw.snippet().includes(P));
});

test('IPs: CIDR v4 y v6, mapeadas y agrupación /64', () => {
  const l = ['10.0.0.0/8', '2001:db8::/32', '1.2.3.4'].map(parseCidr);
  for (const ip of ['10.9.9.9', '::ffff:10.1.1.1', '2001:db8:1::5', '1.2.3.4']) assert.ok(inList(l, ip), ip);
  for (const ip of ['11.0.0.1', '2001:db9::1', '1.2.3.5', 'x', '']) assert.ok(!inList(l, ip), ip);
  for (const bad of ['1.2.3.4/33', '1.2.3', '300.1.1.1', ':::', '1::2::3', '::/129', '1.1.1.1/8/8']) assert.equal(parseCidr(bad), null, bad);
  assert.equal(clientKey('2001:db8:0:1::a'), clientKey('2001:db8:0:1:ffff::b')); assert.equal(clientKey('::ffff:1.2.3.4'), '1.2.3.4');
});
