// Demo del SaaS en local: nube + dos webs conectadas + un atacante simulado.
//   npm run demo:saas      Panel en http://localhost:7400 (usuario y contraseña salen en esta consola)
import crypto from 'node:crypto';
import { openDb } from '../cloud/db.js';
import { createCloud } from '../cloud/server.js';
import { finalize } from '../src/config.js';
import { createTarmaze } from '../src/proxy.js';
import { CloudSync } from '../src/sync.js';
import { createSite } from './site.js';
import { runAgent } from './agent.js';

const cloud = 'http://localhost:7400', listen = (s, p) => new Promise((ok, ko) => { s.once('error', ko); s.listen(p, '127.0.0.1', ok); });
await listen(createCloud({ db: openDb(':memory:'), publicUrl: cloud }), 7400);
await listen(createSite(), 3000);

const email = 'demo@tarmaze.test', password = process.env.DEMO_PASSWORD || crypto.randomBytes(9).toString('base64url');
let cookie = '';
const post = async (p, body) => { const r = await fetch(cloud + p, { method: 'POST', headers: { 'content-type': 'application/json', origin: cloud, cookie }, body: JSON.stringify(body) }); cookie ||= r.headers.get('set-cookie').split(';')[0]; return r.json(); };
await post('/api/signup', { email, password, org: 'Demo' });
let swap;
for (const [name, domain, port] of [['La Colmena', 'colmena.test', 8080], ['Blog', 'blog.test', 8081]]) {
  const { key } = await post('/api/sites', { name, domain });
  let sync; const cfg = finalize({ upstream: 'http://127.0.0.1:3000', key, cloud, dataDir: 'data/demo-saas' });
  const h = createTarmaze(cfg, (e) => sync.push(e)); sync = new CloudSync({ key, cloud, kind: 'proxy' }).attach(h.engine).start(3000);
  swap ??= h.world.swap;
  await listen(h.server, port); await fetch(`http://127.0.0.1:${port}/`);
}
console.log(`\nPanel       ${cloud}\nUsuario     ${email}\nContraseña  ${password}\n\nWebs protegidas: http://127.0.0.1:8080 y http://127.0.0.1:8081\nEl ataque a La Colmena empieza en 10 segundos. Ctrl+C para salir.`);
setTimeout(async () => { const r = await runAgent('http://127.0.0.1:8080', { maxTurns: 400, pause: 250, swap }); console.log(`Ataque simulado terminado: ${r.turns} turnos, nivel ${r.tier}.`); }, 10_000);
