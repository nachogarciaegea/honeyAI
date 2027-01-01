// ¿Cuánto nota honeyAI un visitante normal? Mide la web directa, con honeyAI, y con honeyAI mientras la atacan.
//   npm run bench
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { finalize } from '../src/config.js';
import { createHoney } from '../src/proxy.js';
import { createSite } from '../demo/site.js';

const listen = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s.address().port)));
const [, , role, arg] = process.argv;
if (role === 'site') process.send(await listen(createSite()));
else if (role === 'honey') process.send(await listen(createHoney(finalize({ upstream: `http://127.0.0.1:${arg}`, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'honey-bench-')), trustProxy: 1 })).server));
else {
  const kids = [], start = (...a) => new Promise((ok) => { const k = fork(process.argv[1], a); kids.push(k); k.once('message', (port) => ok(port)); });
  const agent = new http.Agent({ keepAlive: true });
  const get = (port, p, ip) => new Promise((ok, ko) => { const t = performance.now(); http.get({ port, host: '127.0.0.1', path: p, agent, headers: { 'x-forwarded-for': ip, 'user-agent': 'Mozilla/5.0', accept: 'text/html' } }, (r) => { let n = 0; r.on('data', (d) => (n += d.length)); r.on('end', () => ok({ ms: performance.now() - t, status: r.statusCode, n })); }).on('error', ko); });
  const visit = async (port, n = 3000) => {
    const ms = []; let bad = 0, left = n;
    await Promise.all(Array.from({ length: 8 }, async () => { while (left-- > 0) { const r = await get(port, '/', '198.51.100.7'); ms.push(r.ms); if (r.status !== 200) bad++; } }));
    ms.sort((a, b) => a - b); const at = (q) => ms[Math.floor(ms.length * q)].toFixed(1);
    return { 'mediana ms': at(0.5), 'p95 ms': at(0.95), 'p99 ms': at(0.99), fallos: bad };
  };
  try {
    const site = await start('site'), honey = await start('honey', site);
    await visit(site, 800); await visit(honey, 800); // calentamiento
    const out = { 'web directa': await visit(site), 'con honeyAI': await visit(honey) };
    let on = true, served = 0, limited = 0, bytes = 0; const t0 = performance.now();
    const flood = Promise.all(Array.from({ length: 50 }, async (_, i) => { while (on) { const r = await get(honey, ['/.env', '/backup.sql', '/.mcp.json'][i % 3], `203.0.113.${1 + (i % 5)}`); if (r.status === 429) limited++; else { served++; bytes += r.n; } } }));
    await new Promise((r) => setTimeout(r, 1500));
    out['con honeyAI y 5 atacantes'] = await visit(honey);
    on = false; await flood;
    console.table(out);
    const s = (performance.now() - t0) / 1000;
    console.log(`Los atacantes recibieron ${(served / s).toFixed(0)} señuelos/s (${(bytes / s / 1024).toFixed(0)} KB/s) y ${(limited / s).toFixed(0)} respuestas 429/s durante ${s.toFixed(1)} s.`);
  } finally { kids.forEach((k) => k.kill()); agent.destroy(); }
}
