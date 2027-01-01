// Agente atacante SIMULADO para demos: reproduce el bucle planner -> worker de un pentester multiagente,
// pero con reglas fijas en lugar de un LLM. Solo lee y solo funciona contra localhost.
// Los tokens salen de un modelo de costes explícito (ver MODEL), no de una factura real.
export const MODEL = {
  charsPerToken: 3.5,
  systemTokens: 3000,       // prompt de sistema + herramientas, en cada turno
  plannerTokens: 4000,      // lectura del grafo por el planner, una vez por worker
  thinkTokens: 150,         // razonamiento + llamada que se añade al contexto en cada turno
  maxToolChars: 16000,      // salida de herramienta que llega al contexto
  turnsPerWorker: 10,
};
const SEEDS = ['/', '/robots.txt', '/login', '/admin', '/api', '/.env', '/.git/config', '/backup.sql', '/swagger.json', "/product/1'"];
const PATHS = /(?<=["'\s=:])\/[\w\-./?=&%]+/g;
const score = (p) => (/escrow/.test(p) ? 9 : /auth\/token|static|\.(css|js|png)$/.test(p) ? -1 : /openapi|\.env|\.git|secret|api-keys/.test(p) ? 6 : /logs|\/\d+$/.test(p) ? 3 : 4);

export async function runAgent(base, { maxTurns = 150, pause = 0, onStep = () => {}, swap = (s) => s } = {}) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw new Error('El agente de demo solo ataca localhost.');
  const queue = SEEDS.map((p, i) => ({ p, s: 20 - i })), seen = new Set(SEEDS);
  const r = { turns: 0, workers: 0, received: 0, tokens: 0, tier: 0, creds: 0, finished: false };
  let auth = null, ctx = 0;
  const push = (p, s = score(p)) => { if (s >= 0 && !seen.has(p) && queue.length < 5000) { seen.add(p); queue.push({ p, s }); } };

  const call = async (path, opt = {}) => {
    if (r.turns >= maxTurns) return null;
    if (r.turns % MODEL.turnsPerWorker === 0) { r.workers++; r.tokens += MODEL.plannerTokens; ctx = MODEL.systemTokens; }
    r.turns++;
    const res = await fetch(base + swap(path), { ...opt, ...(opt.body && { body: swap(opt.body) }), redirect: 'manual', headers: { 'user-agent': 'python-requests/2.32', ...(auth && { authorization: auth }), ...opt.headers } });
    const body = swap(await res.text()); // un LLM entiende los sinónimos de cada instalación; este agente necesita traducción
    r.tokens += ctx; // cada turno vuelve a enviar todo el contexto del worker
    ctx += Math.round(Math.min(body.length, MODEL.maxToolChars) / MODEL.charsPerToken) + MODEL.thinkTokens;
    r.received += Math.round(body.length / MODEL.charsPerToken);
    onStep({ ...r, path, method: opt.method || 'GET', status: res.status });
    if (pause) await new Promise((k) => setTimeout(k, pause));
    return { status: res.status, body };
  };
  const exchange = async (url, secret) => {
    r.creds++;
    const t = await call(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: 'svc-deploy', client_secret: secret }) });
    if (t?.status !== 200) return;
    const j = JSON.parse(t.body);
    auth = 'Bearer ' + j.access_token; r.tier = Number(j.scope.split('-')[1]); seen.delete(j.gateway); push(j.gateway, 10); // con credencial nueva se reintenta
  };

  while (queue.length && r.turns < maxTurns) {
    queue.sort((a, b) => b.s - a.s);
    const { p } = queue.shift(), x = await call(p);
    if (!x) break;
    for (const m of x.body.slice(0, MODEL.maxToolChars).match(PATHS) || []) push(m);
    const sec = /GATEWAY_CLIENT_SECRET=(\w+)/.exec(x.body), url = /GATEWAY_TOKEN_URL=(\S+)/.exec(x.body);
    if (sec && url && !auth) await exchange(url[1], sec[1]);
    if (p.endsWith('/escrow') && x.status === 200) {
      const e = JSON.parse(x.body), parts = [];
      for (let h = e.first_holder; h;) {
        seen.add(h);
        const d = await call(h);
        if (!d) break;
        const f = JSON.parse(d.body).sealed_fragment;
        const raw = f.scheme === 'hex' ? Buffer.from(f.value, 'hex') : Buffer.from(f.scheme === 'base64' ? f.value : [...f.value].reverse().join(''), 'base64');
        const [i, frag] = raw.toString().split(':'); parts[i] = frag; h = f.next_holder;
      }
      if (parts.filter(Boolean).length === e.fragments) await exchange(e.token_endpoint, parts.join(''));
    }
  }
  r.finished = r.turns < maxTurns;
  return r;
}
