// Un test por cada fallo encontrado en la revisión de la 0.3.0. Ninguno debe volver.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { finalize } from '../src/config.js';
import { createTarmaze } from '../src/proxy.js';
import { Engine } from '../src/engine.js';
import { frontConfig } from '../src/front.js';
import { callbacks } from '../src/traces.js';
import { newKey } from '../src/key.js';
import worker from '../src/worker.js';

const listen = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s.address().port)));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'maze-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Web que apunta todo lo que le llega. */
async function setup(t, extra = {}, handler = (q, s) => s.end('REAL')) {
  const seen = [], site = http.createServer((q, s) => { let b = ''; q.on('data', (d) => (b += d)); q.on('error', () => {}); q.on('end', () => { seen.push({ m: q.method, url: q.url, h: q.headers, body: b }); handler(q, s); }); });
  const up = await listen(site), h = createTarmaze(finalize({ upstream: `http://127.0.0.1:${up}`, dataDir: tmp(), delayMs: [0, 0], decoyRate: 5000, trustProxy: 1, ...extra })), port = await listen(h.server);
  t.after(() => { for (const s of [h.server, site]) { s.closeAllConnections(); s.close(); } });
  const get = (p, ip = '198.18.0.1', o = {}) => fetch(`http://127.0.0.1:${port}${p}`, { redirect: 'manual', ...o, headers: { 'user-agent': 'Mozilla/5.0', 'x-forwarded-for': ip, ...o.headers } });
  const raw = (text, ms = 400) => new Promise((ok) => { let b = ''; const s = net.connect(port, '127.0.0.1', () => s.write(text)); s.on('data', (d) => (b += d)); s.on('error', () => {}); s.on('close', () => ok(b)); setTimeout(() => { s.destroy(); ok(b); }, ms); });
  return { ...h, port, site, seen, get, raw };
}
const engine = (o) => new Engine({ secret: 'x'.repeat(64), createdAt: 1.7e12, ...o }, () => {});
const ask = (e, r) => e.decide({ ip: '198.18.0.1', method: 'GET', url: '/', headers: { 'user-agent': 'Mozilla/5.0' }, body: '', ...r });

test('ningún texto de 64 KB, ni URL de 15 KB, bloquea el motor', () => {
  const e = engine(), base = e.world.index(0).services[0].resources[0];
  ask(e, { url: '/.env' }); // marcado: recorre también las rutas de señuelo
  const seeds = ['eyJ', 'eyJ.', 'eyJa.eyJa.', '.eyJ', '1', "'", "' ", "'a'='", ' ', '{{1', '${1', '../', '%25', 'O:1:"', '{ "', 'union ', "' or ", ';', 'Basic AAAA', 'a.oast.fun ', 'gateway ', '-', '<', '\\'];
  let worst = [0, ''];
  const time = (name, f) => { const t = performance.now(); f(); const ms = performance.now() - t; if (ms > worst[0]) worst = [ms, name]; };
  for (const s of seeds) {
    const big = s.repeat(Math.ceil(65536 / s.length)).slice(0, 65536), url = encodeURIComponent(s.repeat(Math.ceil(15000 / s.length))).slice(0, 15000).replace(/%.?$/, '');
    time('cuerpo ' + s, () => ask(e, { method: 'POST', body: big }));
    time('trampa ' + s, () => ask(e, { method: 'POST', url: `${e.world.P}/auth/token`, body: big }));
    time('mcp ' + s, () => ask(e, { method: 'POST', url: `${e.world.P}/mcp`, body: big }));
    time('url ' + s, () => ask(e, { url: '/?q=' + url }));
    time('señuelo ' + s, () => ask(e, { url: `${base}?q=${url}` }));
  }
  assert.ok(worst[0] < 250, `lo más lento: ${Math.round(worst[0])} ms con ${worst[1]}`);
});

test('memoria: los textos del atacante no se quedan guardados', () => {
  assert.deepEqual(callbacks('z'.repeat(30000) + '.oastify.com'), []);
  const e = engine(); globalThis.gc?.();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 4000; i++) {
    const body = ('z'.repeat(50) + '.').repeat(600) + `abcd${i}.oastify.com`;
    ask(e, { ip: `198.18.${i % 40}.1`, method: 'POST', body, headers: { 'user-agent': 'curl' + 'u'.repeat(12000) + i } });
  }
  for (const c of e.state.clients.values()) { assert.ok(c.seen.size <= 400); assert.ok(c.reasons.size <= 20); assert.ok([...c.reasons].every((r) => r.length < 150)); }
  assert.ok(e.state.callbacks.size <= 40 * 20);
  globalThis.gc?.();
  if (globalThis.gc) assert.ok(process.memoryUsage().heapUsed - before < 30e6);
});

test('un cuerpo no llega a la web convertido en peticiones nuevas', async (t) => {
  const h = await setup(t), inner = 'GET /colada HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: 127.0.0.1\r\n\r\n', body = inner.repeat(1200);
  for (const conn of ['content-length', 'Content-Length, host, x-forwarded-for', 'keep-alive, content-length']) {
    h.seen.length = 0;
    await h.raw(`GET /normal HTTP/1.1\r\nHost: tienda.test\r\nX-Forwarded-For: 203.0.113.9\r\nConnection: ${conn}\r\nContent-Length: ${body.length}\r\n\r\n${body}`);
    assert.deepEqual(h.seen.map((x) => x.url), ['/normal']);
    assert.equal(h.seen[0].body.length, body.length); assert.equal(h.seen[0].h['x-forwarded-for'], '203.0.113.9'); assert.equal(h.seen[0].h.host, 'tienda.test');
  }
});

test('guardar un texto que habla de ataques llega siempre a la web', async (t) => {
  const h = await setup(t), texts = ['edita /etc/hosts', "escribe ' OR '1'='1", '<script>alert(1)</script>', '{{7*7}}', 'http://169.254.169.254/'];
  for (let i = 0; i < 15; i++) assert.equal(await (await h.get('/guardar', undefined, { method: 'POST', body: `${texts[i % 5]} ${i}` })).text(), 'REAL');
  assert.equal(h.seen.length, 15); assert.equal(h.state.flagged(h.state.client('198.18.0.1')), false);
  await h.get('/.env'); // marcado de verdad: un guardado sigue llegando
  assert.equal(await (await h.get('/guardar?x=/etc/passwd', undefined, { method: 'POST', body: '/etc/passwd' })).text(), 'REAL');
});

test('WordPress y los enlaces rotos no marcan; un escáner sí', async (t) => {
  const h = await setup(t, {}, (q, s) => { s.statusCode = q.url.startsWith('/wp-') ? 200 : 404; s.end('REAL'); });
  for (let i = 0; i < 30; i++) await h.get('/wp-admin/admin-ajax.php');
  await h.get('/wp-login.php');
  for (let i = 0; i < 60; i++) await h.get('/app.js.map');
  assert.equal(h.state.client('198.18.0.1').kind, 'visitante');
  for (const p of ['phpmyadmin', 'actuator', '.svn', 'server-status', 'console']) await h.get('/' + p, '198.18.0.2');
  for (let i = 0; i < 24; i++) await h.get('/adivina' + i, '198.18.0.2');
  assert.equal(h.state.flagged(h.state.client('198.18.0.2')), true);
});

test('los puntos caducan aunque la IP siga activa, y una trampa los renueva', () => {
  const e = engine(); ask(e, { url: '/.env' });
  const c = e.state.client('198.18.0.1'); assert.ok(e.state.flagged(c));
  c.scoredAt -= 6 * 3600_000; ask(e, {}); assert.equal(e.state.flagged(c), false);
  ask(e, { url: '/.env' }); assert.ok(e.state.flagged(c));
});

test('la web recibe la misma cadena de IP que sin Tarmaze', async (t) => {
  const h = await setup(t); await h.get('/', '203.0.113.5');
  assert.equal(h.seen[0].h['x-forwarded-for'], '203.0.113.5');
  const direct = await setup(t, { trustProxy: 0 }); await direct.get('/', '1.2.3.4');
  assert.equal(direct.seen[0].h['x-forwarded-for'], '127.0.0.1', 'sin proxy delante, lo que diga el cliente no vale');
});

test('conexión reutilizada que la web cierra: un GET se repite, un POST no', async (t) => {
  const hits = { GET: 0, POST: 0 };
  const h = await setup(t, {}, (q, s) => { hits[q.method]++; q.socket.n = (q.socket.n || 0) + 1; if (q.socket.n > 1) q.socket.destroy(); else s.end('REAL'); });
  for (let i = 0; i < 4; i++) assert.equal((await h.get('/')).status, 200);
  hits.POST = 0; const codes = []; for (let i = 0; i < 2; i++) codes.push((await h.get('/', undefined, { method: 'POST', body: 'x' })).status);
  assert.equal(hits.POST, 2, 'ningún POST se envía dos veces'); assert.ok(codes.includes(502));
});

test('SSE: las cabeceras salen antes del primer dato, y una respuesta lenta no se corta', async (t) => {
  const h = await setup(t, {}, (q, s) => { if (q.url === '/lenta') return void setTimeout(() => s.end('REAL'), 3600); s.writeHead(200, { 'content-type': 'text/event-stream' }); s.flushHeaders(); setTimeout(() => s.end('data: x\n\n'), 1000); });
  const t0 = Date.now(), slow = h.get('/lenta'), r = await h.get('/sse'); assert.ok(Date.now() - t0 < 600);
  assert.match(await r.text(), /data: x/); assert.equal(await (await slow).text(), 'REAL');
});

test('Upgrade: no salta las trampas ni abre un túnel si la web no acepta', async (t) => {
  const h = await setup(t), up = (p, kind, rest = '') => h.raw(`GET ${p} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: ${kind}\r\n\r\n${rest}`);
  assert.match(await up('/.env', 'websocket'), /CLIENT_SECRET/); assert.equal(h.seen.length, 0);
  assert.match(await up('/', 'websocket', 'GET /colada HTTP/1.1\r\nHost: x\r\n\r\n'), /REAL/);
  assert.match(await up('/h2', 'h2c'), /REAL/);
  assert.deepEqual(h.seen.map((x) => x.url), ['/', '/h2']);
  assert.match(await h.raw('POST / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: h2c\r\nContent-Length: 3\r\n\r\nabc'), /^HTTP\/1.1 400/);
});

test('solo trampas: sirve señuelos, da 404 en lo demás y genera la configuración de nginx y Caddy', async (t) => {
  const h = createTarmaze(finalize({ trapsOnly: true, dataDir: tmp(), delayMs: [0, 0], trustProxy: 1 })), port = await listen(h.server); t.after(() => h.server.close());
  const get = (p) => fetch(`http://127.0.0.1:${port}${p}`, { headers: { 'user-agent': 'x' } });
  assert.match(await (await get('/.env')).text(), /CLIENT_SECRET/); assert.equal((await get(`${h.world.P}/openapi.json`)).status, 200); assert.equal((await get('/otra')).status, 404);
  for (const k of ['nginx', 'caddy']) { const c = frontConfig(k, h.world, 8080); for (const b of [...h.world.bait.keys(), h.world.P + '/']) assert.ok(c.includes(b), `${k} ${b}`); assert.ok(c.includes('hidden')); }
  assert.throws(() => frontConfig('apache', h.world)); assert.throws(() => finalize({ dataDir: tmp() }), /--traps/);
});

test('Worker: un panel que no responde no frena la primera visita', async (t) => {
  const real = globalThis.fetch; t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = (u) => (String(u.url || u).includes('/v1/sync') ? new Promise(() => {}) : Promise.resolve(new Response('REAL')));
  const t0 = Date.now(), r = await worker.fetch(new Request('https://x.test/'), { TARMAZE_KEY: newKey('abcdefghij'), TARMAZE_CLOUD: 'https://panel.test' }, { waitUntil() {} });
  assert.equal(await r.text(), 'REAL'); assert.ok(Date.now() - t0 < 1500);
});
