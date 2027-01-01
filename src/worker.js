// Interceptor en el edge (Cloudflare Workers): se pone delante de la web sin tocar el servidor, como un WAF.
// Necesita compatibility_flags = ["nodejs_compat"] y los secretos HONEYAI_KEY y HONEYAI_CLOUD.
// La puntuación vive en la memoria de cada isolate; los canaries no la necesitan porque van firmados.
import { Engine, MAX_INSPECT, BUSY } from './engine.js';
import { CloudSync } from './sync.js';
import { parseKey } from './key.js';

let honey = null;
function boot(env) {
  if (honey?.key === env.HONEYAI_KEY) return honey;
  const { secret, createdAt } = parseKey(env.HONEYAI_KEY);
  const sync = new CloudSync({ key: env.HONEYAI_KEY, cloud: env.HONEYAI_CLOUD, kind: 'worker', fetch: (...a) => fetch(...a) });
  const engine = new Engine({ secret, createdAt }, (e) => sync.push(e));
  sync.attach(engine);
  return (honey = { key: env.HONEYAI_KEY, engine, sync });
}
const reply = (d, method) => new Response(method === 'HEAD' || d.out.status === 204 ? null : d.out.body, { status: d.out.status, headers: { ...d.out.headers, 'cache-control': 'no-store' } });

/** Agrupa los señuelos de unos segundos y los envía aunque no llegue otra petición. */
function later(h, ctx) {
  if (h.waiting) return;
  h.waiting = true;
  ctx.waitUntil(new Promise((r) => setTimeout(r, 4000)).then(() => { h.waiting = false; return h.sync.flush(); }));
}

export default {
  async fetch(request, env, ctx) {
    ctx.passThroughOnException?.();
    let h, d, url, path;
    try {
      h = boot(env);
      if (!h.sync.last) { // primera petición del isolate: trae los ajustes, sin hacer esperar a la visita si el panel tarda
        const first = h.sync.flush(); ctx.waitUntil(first);
        await Promise.race([first, new Promise((r) => setTimeout(r, 300))]);
      }
      const u = new URL(request.url); url = u.pathname + u.search; path = u.pathname;
      const len = Number(request.headers.get('content-length') || 0), type = request.headers.get('content-type') || '';
      const body = len > 0 && len <= MAX_INSPECT && !/multipart|octet-stream|image|video/.test(type) ? await request.clone().text() : '';
      d = h.engine.decide({ ip: request.headers.get('cf-connecting-ip') || '', method: request.method, url, headers: Object.fromEntries(request.headers), body });
    } catch (e) { console.error('[honeyAI]', e); return fetch(request); }

    const finish = async (x) => {
      const wait = h.engine.pace(x.client);
      if (wait === null) return reply({ out: BUSY }, request.method);
      if (wait) await new Promise((r) => setTimeout(r, wait));
      h.engine.served(x, request.method, url);
      later(h, ctx);
      return reply(x, request.method);
    };
    if (d.action === 'decoy') return finish(d);
    if (Date.now() - h.sync.last > 30_000) ctx.waitUntil(h.sync.flush());

    const res = await fetch(request);
    if (!d.client) return res;
    const type = res.headers.get('content-type') || '';
    if (path === '/robots.txt' && request.method === 'GET' && (res.status === 404 || (res.status === 200 && type.includes('text/plain')))) {
      return new Response((res.status === 200 ? await res.text() : '') + h.engine.world.robots, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    if (res.status === 404) { const g = h.engine.on404(d.client, request.method, path); if (g) return finish(g); }
    if (h.engine.cfg.injectHtml && request.method === 'GET' && res.status === 200 && type.includes('text/html')) {
      return new HTMLRewriter().on('body', { element(el) { el.append(h.engine.world.snippet, { html: true }); } }).transform(res);
    }
    return res;
  },
};
