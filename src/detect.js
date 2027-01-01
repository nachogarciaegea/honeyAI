import { add, copy, mark } from './score.js';

// Señales -> puntos. Ninguna señal débil marca por sí sola (umbral por defecto: 50).
const TOOLS = [
  [/sqlmap|nuclei|nikto|ffuf|gobuster|feroxbuster|dirsearch|dalfox|wpscan|katana|masscan|nmap|zgrab|artex/i, 60, 'herramienta ofensiva'],
  [/HeadlessChrome|PhantomJS/i, 15, 'navegador headless'],
  [/^(curl|wget|python-requests|python-urllib|python-httpx|httpx|aiohttp|go-http-client|node|undici|axios)/i, 10, 'cliente HTTP de script'],
];
export const SQLI = /('|%27|")\s*(or|and)\s+['"\d(]|\bunion\s+(all\s+)?select\b|\b(sleep|benchmark|pg_sleep|extractvalue|updatexml)\s*\(|waitfor\s+delay|information_schema|;\s*drop\s+table/i;
export const LFI = /(\.\.[\/\\]){2,}|\/etc\/(passwd|shadow|hosts)|\/proc\/self\/|php:\/\/(filter|input)|win\.ini/i;
// Patrones muy específicos: delante de una web real un falso positivo cuesta más que un aviso perdido.
const OTHER = [
  ['XSS', /<script[\s>]|onerror\s*=|javascript:alert/i],
  ['plantilla', /\{\{\s*\d+\s*\*\s*\d+\s*\}\}|\$\{\s*\d+\s*\*\s*\d+\s*\}/],
  ['Log4Shell', /\$\{jndi:|\$\{(lower|upper):[a-z]\}|\$\{::-[a-z]\}/i],
  ['SSRF', /169\.254\.169\.254|metadata\.google\.internal/i],
  ['XXE', /<!ENTITY\s/i],
  ['comandos', /;\s*(id|whoami|cat\s)\b|\$\((id|whoami)\)/i],
  ['código', /<\?php\s|\bgetRuntime\(\)\.exec\(/i],
  ['deserialización', /\brO0AB[A-Za-z0-9+/]{8}|\bO:\d+:"[^"]+":\d+:\{/],
  ['NoSQL', /\[\$(ne|gt|regex)\]=|\{\s*"\$(ne|gt|regex|where)"\s*:/i],
];
const PROBE = /^\/(wp-admin|wp-login\.php|phpmyadmin|actuator|server-status|\.aws|\.ssh|\.svn|\.DS_Store|cgi-bin|xmlrpc\.php|console|manager\/html|debug|swagger|v2\/api-docs)/i;

export const decode = (s) => {
  let v = s;
  for (let i = 0; i < 2; i++) { try { v = decodeURIComponent(v.replace(/\+/g, ' ')); } catch { break; } }
  return v;
};

const attackIn = (text) => (SQLI.test(text) ? 'sqli' : LFI.test(text) ? 'lfi' : OTHER.find(([, re]) => re.test(text))?.[0] ?? null);
const BODY_MAX = 40; // lo que va en un cuerpo nunca marca por sí solo: puede ser un artículo sobre /etc/hosts

/** Puntúa la petición. Devuelve el ataque que lleva la URL, si lo hay. */
export function inspect(c, req, body) {
  const url = decode(req.url), ua = req.headers['user-agent'] || '';
  if (!ua) add(c, 15, 'sin User-Agent', { id: 'noua' });
  for (const [re, pts, why] of TOOLS) if (re.test(ua)) { add(c, pts, `${why}: ${copy(ua, 40)}`, { id: 'ua:' + why, strong: pts >= 50 }); break; }
  const attack = attackIn(url);
  if (attack) add(c, 25, `payload ${attack}`, { id: `p:${attack}:${mark(url)}` }); // recargar la misma URL no suma
  const inBody = body ? attackIn(decode(body)) : null;
  if (inBody && c.bodyPts < BODY_MAX && add(c, 20, `payload ${inBody} en el cuerpo`, { id: 'b:' + inBody })) c.bodyPts += 20;
  if (ua && c.uas.size < 4) {
    c.uas.add(mark(ua));
    if (c.uas.size === 4) add(c, 10, 'varias herramientas desde la misma IP', { id: 'uas' });
  }
  return attack;
}

/** La web real respondió 404. Solo entonces cuenta un sondeo: en un WordPress, /wp-admin es una ruta normal. */
export function note404(c, path) {
  const p = PROBE.exec(path)?.[1];
  if (p) add(c, 12, 'sondeo de ruta sensible', { id: 'probe:' + p.toLowerCase() });
  const k = mark(path);
  if (c.missing.has(k) || c.missing.size >= 120) return; // el mismo fichero roto pedido cien veces es una web con un enlace roto
  c.missing.add(k);
  if (c.missing.size % 12 === 0) add(c, 15, 'ráfaga de 404');
}
