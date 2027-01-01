import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Transform } from 'node:stream';
import { Engine, MAX_INSPECT, BUSY } from './engine.js';
import { fileLog } from './filelog.js';

const HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect'];
// Un cliente puede nombrar cabeceras en Connection para que se quiten. Estas no: sin content-length, el cuerpo
// llegaría a la web como si fueran peticiones nuevas.
const KEEP = /^(content-length|host|cookie|authorization|x-forwarded-.*|x-real-ip|forwarded|cf-.*)$/;

export function createTarmaze(cfg, extraSink = () => {}) {
  const log = fileLog(cfg.dataDir);
  const engine = new Engine(cfg, (e) => { log(e); extraSink(e); });
  const { canaries, world, state } = engine;
  const up = cfg.upstreamUrl, secure = up?.protocol === 'https:', lib = secure ? https : http; // sin upstream = solo trampas
  // Las conexiones ociosas se cierran antes de que lo haga la web (Node espera 5 s; nginx, 75).
  const agent = new lib.Agent({ keepAlive: true, maxSockets: 512, timeout: 3000 });
  const upHost = up?.hostname.replace(/^\[|\]$/g, '');
  const target = up && { host: upHost, port: Number(up.port) || (secure ? 443 : 80), servername: net.isIP(upHost) ? undefined : upHost };
  let serverHeader = null; // se copia de la web real para que los señuelos no desentonen

  const clientIp = (req) => {
    let ip = req.socket.remoteAddress || '0.0.0.0';
    if (cfg.trustProxy > 0) {
      const chain = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
      const v = chain[Math.max(0, chain.length - cfg.trustProxy)];
      if (v && net.isIP(v)) ip = v;
    }
    return ip.replace(/^::ffff:/, '');
  };
  const upstreamHeaders = (req, ip) => {
    const h = { ...req.headers };
    const drop = String(h.connection || '').toLowerCase().split(',').map((s) => s.trim()).filter((k) => k && !KEEP.test(k));
    for (const k of [...HOP, ...drop]) delete h[k];
    // Con un proxy delante, la cadena ya acaba en el visitante: se deja igual para que la web vea lo mismo que sin Tarmaze.
    if (!cfg.trustProxy || !h['x-forwarded-for']) h['x-forwarded-for'] = ip;
    if (!cfg.trustProxy || !h['x-forwarded-proto']) h['x-forwarded-proto'] = 'http';
    if (!cfg.trustProxy || !h['x-forwarded-host']) h['x-forwarded-host'] = req.headers.host || '';
    if (!cfg.preserveHost) h.host = up.host;
    return h;
  };

  async function sendDecoy(req, res, d) {
    const wait = engine.pace(d.client), out = wait === null ? BUSY : d.out;
    state.active++;
    try {
      const [a, b] = cfg.delayMs;
      await new Promise((r) => setTimeout(r, (wait || 0) + a + Math.random() * Math.max(0, b - a)));
      if (res.destroyed) return;
      const body = Buffer.from(out.body);
      const headers = { ...out.headers, 'cache-control': 'no-store' };
      if (out.status !== 204) headers['content-length'] = body.length;
      if (serverHeader) headers.server = serverHeader;
      res.writeHead(out.status, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
      if (wait !== null) engine.served(d, req.method, req.url);
    } finally { state.active--; }
  }

  const hasStream = (req) => req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0;
  function forward(req, res, ip, c, allowed, body, again = false) {
    if (!up) { res.writeHead(404, { 'content-type': 'text/plain' }); return void res.end('Not found'); }
    const headers = upstreamHeaders(req, ip);
    const path = req.url.split('?')[0];
    const robots = !allowed && path === '/robots.txt' && req.method === 'GET';
    const wantsHtml = !allowed && cfg.injectHtml && req.method === 'GET' && /text\/html|\*\/\*/.test(req.headers.accept || '*/*');
    // Solo se pide sin comprimir la navegación HTML; el resto de recursos pasa intacto.
    if (robots || (wantsHtml && (!req.headers['sec-fetch-dest'] || req.headers['sec-fetch-dest'] === 'document'))) delete headers['accept-encoding'];
    if (robots) { delete headers['if-none-match']; delete headers['if-modified-since']; }
    if (body) { delete headers['content-length']; headers['content-length'] = body.length; }
    else if (req.headers['transfer-encoding']) headers['transfer-encoding'] = 'chunked';

    const ureq = lib.request({ ...target, method: req.method, path: req.url, headers, agent: again ? false : agent }, (ures) => {
      const h = { ...ures.headers };
      for (const k of HOP) delete h[k];
      if (h.server) serverHeader = h.server;
      if (!cfg.preserveHost && h.location?.startsWith(up.origin)) h.location = h.location.slice(up.origin.length) || '/';

      if (ures.statusCode === 404 && !allowed) {
        const d = engine.on404(c, req.method, path);
        if (d) { ures.resume(); return void sendDecoy(req, res, d); }
      }
      if (robots && (ures.statusCode === 200 || ures.statusCode === 404) && !h['content-encoding']) {
        const keep = ures.statusCode === 200 && /text\/plain/.test(h['content-type'] || '');
        const chunks = [];
        ures.on('data', (d) => { if (keep) chunks.push(d); });
        ures.on('end', () => {
          const out = Buffer.from(Buffer.concat(chunks).toString() + world.robots);
          for (const k of ['etag', 'last-modified', 'content-md5']) delete h[k];
          res.writeHead(200, { ...h, 'content-type': 'text/plain; charset=utf-8', 'content-length': out.length }); res.end(out);
        });
        ures.on('error', () => res.destroy());
        return;
      }
      if (wantsHtml && ures.statusCode === 200 && /text\/html/.test(h['content-type'] || '') && !h['content-encoding']) {
        delete h['content-length']; delete h['content-md5']; delete h['accept-ranges'];
        res.writeHead(200, h); res.flushHeaders();
        // Se añade al final del stream: no se acumula la página ni se rompe el SSR progresivo.
        let full = null;
        const add = new Transform({
          transform(d, _e, cb) { full ??= /<!doctype html|<html/i.test(d.subarray(0, 1024).toString('latin1')); cb(null, d); },
          flush(cb) { cb(null, full ? world.snippet : undefined); },
        });
        ures.on('error', () => res.destroy());
        return void ures.pipe(add).pipe(res);
      }
      res.writeHead(ures.statusCode, h);
      if (!h['content-length']) res.flushHeaders(); // SSE: las cabeceras salen ya, sin esperar al primer dato
      ures.on('error', () => res.destroy());
      ures.pipe(res);
    });
    ureq.on('error', () => {
      if (res.headersSent) return res.destroy();
      // La web cerró una conexión que se iba a reutilizar. Una lectura se puede repetir sin riesgo; un POST, no.
      if (ureq.reusedSocket && !again && !res.destroyed && !hasStream(req) && (req.method === 'GET' || req.method === 'HEAD')) return forward(req, res, ip, c, allowed, body, true);
      res.writeHead(502, { 'content-type': 'text/plain' }); res.end('Bad gateway');
    });
    res.on('close', () => { if (!res.writableFinished) ureq.destroy(); });
    if (body) ureq.end(body); else if (hasStream(req)) req.pipe(ureq); else ureq.end();
  }

  const readBody = (req) => new Promise((ok, ko) => {
    const chunks = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n <= MAX_INSPECT) chunks.push(d); });
    req.on('end', () => ok(Buffer.concat(chunks))); req.on('error', ko);
  });

  async function handle(req, res) {
    const ip = clientIp(req);
    if (engine.exempt(ip)) return forward(req, res, ip, null, true);
    const len = Number(req.headers['content-length'] || 0);
    // Cuerpos pequeños se inspeccionan; los grandes o en streaming pasan directos a la web.
    const body = engine.owns(req.url.split('?')[0]) || (len > 0 && len <= MAX_INSPECT) ? await readBody(req) : null;
    const text = body?.length && !/multipart|octet-stream|image|video/.test(req.headers['content-type'] || '') ? body.toString('utf8') : '';
    let d;
    try { d = engine.decide({ ip, method: req.method, url: req.url, headers: req.headers, body: text }); }
    catch (e) { console.error('[Tarmaze]', e); return forward(req, res, ip, null, true, body); } // ante un fallo nuestro, la web sigue
    if (d.action === 'decoy') return sendDecoy(req, res, d);
    forward(req, res, ip, d.client, !d.client, body);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error('[Tarmaze]', e);
      if (!res.headersSent) res.writeHead(500); res.end();
    });
  });
  // Respuesta HTTP normal sobre una conexión que pedía Upgrade.
  const plainResponse = (req, sock) => {
    const res = new http.ServerResponse(req);
    res.shouldKeepAlive = false; res.assignSocket(sock);
    res.on('finish', () => { res.detachSocket(sock); sock.end(); });
    return res;
  };
  server.on('upgrade', (req, sock, head) => {
    sock.on('error', () => sock.destroy());
    const ip = clientIp(req), res = () => plainResponse(req, sock);
    const hasBody = req.headers['transfer-encoding'] || Number(req.headers['content-length']) > 0;
    if (hasBody) return void sock.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    let d = { action: 'pass', client: null };
    try { d = engine.decide({ ip, method: req.method, url: req.url, headers: req.headers, body: '' }); } catch (e) { console.error('[Tarmaze]', e); }
    if (d.action === 'decoy') return void sendDecoy(req, res(), d).catch(() => sock.destroy());
    if (!up || String(req.headers.upgrade).toLowerCase() !== 'websocket') return forward(req, res(), ip, d.client, !d.client, null); // h2c y otros: petición normal
    // El túnel solo se abre si la web responde 101. Si no, quedaría una vía sin vigilar hasta ella.
    const ureq = lib.request({ ...target, method: req.method, path: req.url, agent: false, headers: { ...upstreamHeaders(req, ip), connection: 'Upgrade', upgrade: 'websocket' } });
    ureq.on('upgrade', (ures, u, uhead) => {
      const raw = []; for (let i = 0; i < ures.rawHeaders.length; i += 2) raw.push(`${ures.rawHeaders[i]}: ${ures.rawHeaders[i + 1]}\r\n`);
      sock.write(`HTTP/1.1 101 ${ures.statusMessage || 'Switching Protocols'}\r\n${raw.join('')}\r\n`);
      if (uhead.length) sock.write(uhead);
      if (head.length) u.write(head);
      u.setTimeout(0); sock.setTimeout(0); u.pipe(sock).pipe(u);
      u.on('error', () => sock.destroy()); u.on('close', () => sock.destroy()); sock.on('close', () => u.destroy());
    });
    ureq.on('response', (ures) => { const h = { ...ures.headers }; for (const k of HOP) delete h[k]; const r = res(); r.writeHead(ures.statusCode, h); ures.on('error', () => sock.destroy()); ures.pipe(r); });
    ureq.on('error', () => { if (!sock.destroyed) sock.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); });
    sock.on('close', () => ureq.destroy());
    ureq.end();
  });
  return { server, engine, state, world, canaries };
}
