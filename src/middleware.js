// Interceptor dentro de una app Node (Express, Connect, Fastify con @fastify/middie o http a pelo).
//   import { honeyai } from 'honeyai';
//   const honey = honeyai({ key, cloud });
//   app.use(honey);                      // lo primero, antes de las rutas
//   // en tu plantilla, antes de </body>:  honey.snippet()
import { Engine, BUSY } from './engine.js';
import { CloudSync } from './sync.js';
import { parseKey } from './key.js';

const MAX = 64 * 1024;
export function honeyai({ key, cloud, trustProxy = 0, delayMs = [80, 400], sync = true, ...rest } = {}) {
  const cloudSync = sync ? new CloudSync({ key, cloud, kind: 'middleware' }) : null;
  const { secret, createdAt } = parseKey(key);
  const engine = new Engine({ secret, createdAt, ...rest }, (e) => cloudSync?.push(e));
  cloudSync?.attach(engine).start();

  const ipOf = (req) => {
    const chain = trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean) : [];
    return chain[Math.max(0, chain.length - trustProxy)] || req.socket.remoteAddress || '';
  };
  const read = (req) => new Promise((ok) => {
    let b = ''; req.setEncoding('utf8');
    req.on('data', (d) => { if (b.length < MAX) b += d; }); req.on('end', () => ok(b)); req.on('error', () => ok(b));
  });
  const send = async (req, res, d, url) => {
    const wait = engine.pace(d.client), out = wait === null ? BUSY : d.out;
    await new Promise((r) => setTimeout(r, (wait || 0) + delayMs[0] + Math.random() * (delayMs[1] - delayMs[0])));
    if (res.destroyed) return;
    res.writeHead(out.status, { ...out.headers, 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : out.body);
    if (wait !== null) engine.served(d, req.method, url);
  };
  const mw = async (req, res, next) => {
    let d, url;
    try {
      url = req.originalUrl || req.url;
      // El cuerpo solo se lee en rutas trampa; en las tuyas se deja intacto para tu app.
      const mine = engine.owns(url.split('?')[0]);
      const body = req.body !== undefined ? (typeof req.body === 'string' ? req.body : JSON.stringify(req.body) ?? '') : mine ? await read(req) : '';
      d = engine.decide({ ip: ipOf(req), method: req.method, url, headers: req.headers, body: body.slice(0, MAX) });
    } catch (e) { console.error('[honeyAI]', e); return next(); }
    if (d.action === 'decoy') return send(req, res, d, url).catch((e) => { console.error('[honeyAI]', e); res.destroy(); });
    if (d.client) res.on('finish', () => { if (res.statusCode === 404) engine.on404(d.client, 'NONE', url); });
    next();
  };
  return Object.assign(mw, { engine, snippet: () => (engine.cfg.enabled ? engine.world.snippet : ''), robots: () => engine.world.robots, close: () => cloudSync?.stop() });
}
export default honeyai;
