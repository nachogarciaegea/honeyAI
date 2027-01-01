import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';

const page = fs.readFileSync(new URL('./dashboard.html', import.meta.url));
const eq = (a, b) => { const h = (s) => crypto.createHash('sha256').update(s).digest(); return crypto.timingSafeEqual(h(a), h(b)); };

export function createAdmin(cfg, state) {
  return http.createServer((req, res) => {
    if (cfg.adminToken) {
      const pass = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString().split(':').slice(1).join(':');
      if (!eq(pass, cfg.adminToken)) { res.writeHead(401, { 'www-authenticate': 'Basic realm="Tarmaze"' }); return res.end(); }
    } else if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '')) { // anti DNS rebinding
      res.writeHead(403); return res.end();
    }
    if (req.url === '/api/state') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(state.snapshot()));
    }
    if (req.url !== '/') { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'" });
    res.end(page);
  });
}
