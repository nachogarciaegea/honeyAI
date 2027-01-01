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

export function inspect(client, req, body) {
  const url = decode(req.url), hits = [];
  const ua = req.headers['user-agent'] || '';
  const once = (id, pts, why) => { if (!client.seen.has(id)) { client.seen.add(id); hits.push([pts, why]); } };

  if (!ua) once('noua', 15, 'sin User-Agent');
  for (const [re, pts, why] of TOOLS) if (re.test(ua)) { once('ua:' + why, pts, `${why}: ${ua.slice(0, 40)}`); break; }
  const text = url + '\n' + (body ? decode(body) : '');
  const attack = SQLI.test(text) ? 'sqli' : LFI.test(text) ? 'lfi' : OTHER.find(([, re]) => re.test(text))?.[0] ?? null;
  if (attack) hits.push([25, `payload ${attack}`]);
  if (PROBE.test(url)) hits.push([12, 'sondeo de ruta sensible']);
  if (ua && client.uas.size < 20 && !client.uas.has(ua)) {
    client.uas.add(ua);
    if (client.uas.size === 4) once('uas', 10, 'varias herramientas desde la misma IP');
  }
  for (const [pts, why] of hits) { client.score += pts; client.reasons.add(why); }
  return attack;
}

export function note404(client) {
  client.n404++;
  if (client.n404 % 12 === 0) { client.score += 15; client.reasons.add('ráfaga de 404'); }
}
