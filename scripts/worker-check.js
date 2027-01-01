// Comprueba el interceptor en el entorno local de Cloudflare (workerd). Descarga wrangler con npx; no despliega nada.
//   npm run test:worker
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { newKey, parseKey } from '../src/key.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-worker-')), key = newKey('abcdefghij'), port = 8796, base = `http://127.0.0.1:${port}`;
fs.writeFileSync(path.join(dir, '.dev.vars'), `HONEYAI_KEY=${key}\nHONEYAI_CLOUD=http://127.0.0.1:1\n`);
fs.writeFileSync(path.join(dir, 'wrangler.json'), JSON.stringify({ name: 'check', main: fileURLToPath(new URL('../src/worker.js', import.meta.url)).replaceAll('\\', '/'), compatibility_date: '2026-10-01', compatibility_flags: ['nodejs_compat'] }));
const win = process.platform === 'win32';
const child = spawn(`npx -y wrangler@4 dev --port ${port} --ip 127.0.0.1`, { cwd: dir, shell: true, detached: !win, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });
let log = ''; for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (log += d));
const w = new Engine(parseKey(key)).world, z = `${w.P}/${w.zone(0)}`, rpc = (name) => ({ method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }) });
let bad = 0;
try {
  for (let i = 0; ; i++) { try { await fetch(base + '/.env', { signal: AbortSignal.timeout(5000) }); break; } catch (e) { if (i > 80) throw e; await new Promise((r) => setTimeout(r, 1000)); } }
  for (const [name, url, want, o] of [
    ['cebo', '/.env', /CLIENT_SECRET=/], ['mcp filtrado', '/.mcp.json', /Bearer eyJ/], ['índice', `${w.P}/openapi.json`, /services/],
    ['directorio', w.swap(`${z}/legacy/directory.ldif`), /SSHA/], ['cifrado', w.swap(`${z}/legacy/vault/03.enc`), /^U2FsdGVk/], ['herramienta mcp', `${w.P}/mcp`, /"isError":false/, rpc('list_services')],
  ]) {
    const r = await fetch(base + url, { ...o, signal: AbortSignal.timeout(10000) }).then((x) => x.text()).catch((e) => String(e)), ok = want.test(r);
    console.log(`${ok ? 'bien ' : 'FALLO'} ${name}`); if (!ok) { bad++; console.log(r.slice(0, 300)); }
  }
} catch (e) { bad++; console.log(String(e), log.slice(-2000)); } finally {
  if (win) execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }); else process.kill(-child.pid);
  await new Promise((r) => setTimeout(r, 1000)); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows tarda en soltarlo */ }
}
process.exit(bad ? 1 : 0);
