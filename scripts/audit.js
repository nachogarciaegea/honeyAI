// Mira Tarmaze con ojos de atacante desconfiado: recorre el laberinto en memoria y busca lo que lo delata.
//   npm run audit            npm run audit -- 3000
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Engine } from '../src/engine.js';

const GIVEAWAY = /honey|tarmaze|canary|decoy|deception|tarpit|honeypot|señuelo|trampa|laberinto|fake/i;
const make = (i) => new Engine({ secret: crypto.createHash('sha256').update('audit' + i).digest('hex'), createdAt: Date.UTC(2026, 5, 1) + i * 864e5, maxDecoyMBPerHour: 1e6 });
const ask = (e, url, o = {}) => { const d = e.decide({ ip: '192.0.2.1', method: 'GET', url, body: '', ...o, headers: { host: 'shop.example', 'user-agent': 'x', ...o.headers } }); return d.action === 'decoy' ? d.out : null; };
const auth = (e, level) => ({ authorization: 'Bearer ' + e.canaries.jwt(e.canaries.clientId('192.0.2.1'), level, 'shop.example', 1) });

/** Recorrido en anchura desde los cebos, con credencial de nivel 2. */
function crawl(e, pages) {
  const P = e.world.P, queue = [...e.world.bait.keys(), `${P}/openapi.json`, `${P}/console`, `${P}/${e.world.zone(1)}/`, `${P}/${e.world.zone(2)}/`], seen = new Set(queue), got = new Map();
  const links = new RegExp(`${P}/[\\w\\-./?=&]*[\\w/=]`, 'g');
  while (queue.length && got.size < pages) {
    const u = queue.shift(), o = ask(e, u, { headers: auth(e, 2) });
    got.set(u, o);
    for (const m of (o?.body || '').match(links) || []) if (!seen.has(m)) { seen.add(m); queue.push(m); }
  }
  return got;
}

/** Frases de 5 palabras seguidas en una página, sin números ni identificadores. */
const phrases = (s) => { const out = new Set(); for (const line of s.split(/["\n<>`]+/)) { const w = line.toLowerCase().match(/[a-z]{2,}/g) || []; for (let i = 0; i + 5 <= w.length; i++) out.add(w.slice(i, i + 5).join(' ')); } return out; };
// Textos que escriben los programas de verdad, no nosotros: git, pg_dump, Postgres, LDAP, cabeceras JWT.
const COMMON = /repositoryformatversion|refs heads|create table|insert into|postgresql|nologin|bin bash|unterminated|select from|objectclass|script|doctype|eyj/;

export function audit({ pages = 1500, installs = 12 } = {}) {
  const problems = [], add = (p) => { if (!problems.includes(p)) problems.push(p); };
  const a = make(0), got = crawl(a, pages);
  for (const [u, o] of got) {
    if (!o) { add(`no responde: ${u}`); continue; }
    const all = o.body + JSON.stringify(o.headers), word = GIVEAWAY.exec(all);
    if (word) add(`palabra delatora "${word[0]}" en ${u}`);
    if (o.status === 404 || o.status >= 500) add(`enlace muerto (${o.status}): ${u}`);
    if (/https?:\/\/(?!([\w-]+:\w+@)?shop\.example)/.test(o.body)) add(`URL hacia fuera en ${u}`);
    if (ask(a, u, { headers: auth(a, 2) }).body !== o.body) add(`cambia al repetir: ${u}`);
  }
  // Lo que se repite en TODAS las instalaciones se puede buscar en internet leyendo este repositorio.
  let shared = null; const paths = new Set();
  for (let i = 0; i < installs; i++) {
    const e = i ? make(i) : a, P = e.world.P, set = new Set(), z = `${P}/${e.world.zone(1)}`, s = e.world.services(1)[0];
    paths.add(P);
    const urls = [...e.world.bait.keys(), `${P}/openapi.json`, `${P}/console`, `${z}/`, e.world.swap(`${z}/escrow`), `${z}/${s}/openapi.json`, `${z}/${s}/logs`, e.world.swap(`${z}/legacy/`)];
    for (const u of urls) for (const h of [{}, auth(e, 1), { authorization: 'Bearer x' }]) for (const p of phrases(ask(e, u, { headers: h }).body)) set.add(p);
    shared = shared ? new Set([...shared].filter((p) => set.has(p))) : set;
  }
  const own = [...shared].filter((p) => !COMMON.test(p));
  for (const p of own) add(`frase igual en las ${installs} instalaciones: "${p}"`);
  return { problems, pages: got.size, installs, prefixes: paths.size };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const r = audit({ pages: Number(process.argv[2]) || 1500 });
  console.log(`${r.pages} páginas recorridas, ${r.installs} instalaciones comparadas, ${r.prefixes} prefijos distintos.`);
  for (const p of r.problems.slice(0, 40)) console.log('  - ' + p);
  console.log(r.problems.length ? `${r.problems.length} cosas que delatan.` : 'Nada que delate con estas comprobaciones.');
  process.exitCode = r.problems.length ? 1 : 0;
}
