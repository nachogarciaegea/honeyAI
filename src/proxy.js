import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { Transform } from 'node:stream';
import { Engine, MAX_INSPECT, BUSY } from './engine.js';
import { fileLog } from './filelog.js';

const HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'];

export function createHoney(cfg, extraSink = () => {}) {
  const log = fileLog(cfg.dataDir);
  const engine = new Engine(cfg, (e) => { log(e); extraSink(e); });
  const { canaries, world, state } = engine;
  const up = cfg.upstreamUrl, secure = up.protocol === 'https:', lib = secure ? https : http;
  const agent = new lib.Agent({ keepAlive: true, maxSockets: 512 });
  const upHost = up.hostname.replace(/^\[|\]$/g, ''), upPort = Number(up.port) || (secure ? 443 : 80);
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
    const drop = String(h.connection || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
    for (const k of [...HOP, ...drop]) delete h[k];
    const peer = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
    h['x-forwarded-for'] = cfg.trustProxy && h['x-forwarded-for'] ? `${h['x-forwarded-for']}, ${peer}` : ip;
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

  function forward(req, res, ip, c, allowed, body) {
    const headers = upstreamHeaders(req, ip);
    const path = req.url.split('?')[0];
    const robots = !allowed && path === '/robots.txt' && req.method === 'GET';
    const wantsHtml = !allowed && cfg.injectHtml && req.method === 'GET' && /text\/html|\*\/\*/.test(req.headers.accept || '*/*');
    // Solo se pide sin comprimir la navegación HTML; el resto de recursos pasa intacto.
    if (robots || (wantsHtml && (!req.headers['sec-fetch-dest'] || req.headers['sec-fetch-dest'] === 'document'))) delete headers['accept-encoding'];
    if (robots) { delete headers['if-none-match']; delete headers['if-modified-since']; }
    if (body) { delete headers['content-length']; headers['content-length'] = body.length; }
    else if (req.headers['transfer-encoding']) headers['transfer-encoding'] = 'chunked';

    const ureq = lib.request({ host: upHost, port: upPort, servername: net.isIP(upHost) ? undefined : upHost, method: req.method, path: req.url, headers, agent }, (ures) => {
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
        res.writeHead(200, h);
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
      ures.on('error', () => res.destroy());
      ures.pipe(res);
    });
    ureq.on('error', () => {
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { 'content-type': 'text/plain' }); res.end('Bad gateway');
    });
    res.on('close', () => { if (!res.writableFinished) ureq.destroy(); });
    if (body) ureq.end(body); else req.pipe(ureq);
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
    catch (e) { console.error('[honeyAI]', e); return forward(req, res, ip, null, true, body); } // ante un fallo nuestro, la web sigue
    if (d.action === 'decoy') return sendDecoy(req, res, d);
    forward(req, res, ip, d.client, !d.client, body);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error('[honeyAI]', e);
      if (!res.headersSent) res.writeHead(500); res.end();
    });
  });
  server.on('upgrade', (req, sock, head) => { // WebSocket: túnel transparente
    const ip = clientIp(req);
    const h = { ...upstreamHeaders(req, ip), connection: 'Upgrade', upgrade: req.headers.upgrade };
    const opts = { host: upHost, port: upPort };
    const u = secure ? tls.connect({ ...opts, servername: net.isIP(upHost) ? undefined : upHost }) : net.connect(opts);
    u.once(secure ? 'secureConnect' : 'connect', () => {
      u.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(h).flatMap(([k, v]) => [].concat(v).map((x) => `${k}: ${x}\r\n`)).join('') + '\r\n');
      if (head.length) u.write(head);
      u.pipe(sock).pipe(u);
    });
    u.on('error', () => sock.destroy()); sock.on('error', () => u.destroy());
    u.on('close', () => sock.destroy()); sock.on('close', () => u.destroy());
  });
  return { server, engine, state, world, canaries };
}
