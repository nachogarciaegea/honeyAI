// Web de ejemplo: una tienda normal, sin nada de honeyAI dentro.
import http from 'node:http';
const products = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: ['Miel de romero', 'Miel de azahar', 'Polen', 'Propóleo'][i % 4] + ` ${250 * (1 + (i % 3))} g`, price: 6 + i }));
const page = (t, b) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${t}</title></head><body><nav><a href="/">Inicio</a> <a href="/login">Entrar</a> <a href="/api/products">API</a></nav><h1>${t}</h1>${b}</body></html>`;
export const createSite = () => http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (s, type, b) => { res.writeHead(s, { 'content-type': type, server: 'nginx' }); res.end(b); };
  if (u.pathname === '/') return send(200, 'text/html; charset=utf-8', page('La Colmena', '<ul>' + products.map((p) => `<li><a href="/product/${p.id}">${p.name}</a> ${p.price} €</li>`).join('') + '</ul>'));
  if (u.pathname === '/robots.txt') return send(200, 'text/plain', 'User-agent: *\nDisallow: /cart\n');
  if (u.pathname === '/api/products') return send(200, 'application/json', JSON.stringify(products));
  const m = /^\/product\/(\d+)$/.exec(u.pathname), p = m && products[m[1] - 1];
  if (p) return send(200, 'text/html; charset=utf-8', page(p.name, `<p>${p.price} €</p>`));
  if (u.pathname === '/login') {
    if (req.method !== 'POST') return send(200, 'text/html; charset=utf-8', page('Entrar', '<form method="post"><input name="user"><input name="pass" type="password"><button>Entrar</button></form>'));
    let b = ''; req.on('data', (d) => (b += d)); return req.on('end', () => send(401, 'text/html; charset=utf-8', page('Entrar', '<p>Usuario o contraseña incorrectos.</p>')));
  }
  send(404, 'text/html; charset=utf-8', page('No encontrado', ''));
});
if (process.argv[1]?.endsWith('site.js')) createSite().listen(3000, () => console.log('Web de ejemplo en http://127.0.0.1:3000'));
