// Motor de decisión. Recibe una petición normalizada y dice: dejar pasar o servir señuelo.
// No sabe nada de sockets, ficheros ni nubes: lo usan el proxy, el middleware y el Worker.
import { Canaries } from './canary.js';
import { World } from './world.js';
import { State } from './state.js';
import { inspect, note404 } from './detect.js';
import { decode } from './detect.js';
import { callbacks } from './traces.js';
import { parseCidr, inList } from './ip.js';
import { add } from './score.js';
import { SETTINGS, pickSettings } from './settings.js';

export const MAX_INSPECT = 64 * 1024;
const NOT_FOUND = { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not found' };
export const BUSY = { status: 429, headers: { 'content-type': 'application/json; charset=utf-8', 'retry-after': '5' }, body: '{"error":"rate_limited"}' };
const PASS = Object.freeze({ action: 'pass', client: null });

export class Engine {
  constructor(cfg, sink) {
    this.cfg = Object.assign(cfg, { ...SETTINGS, maxConcurrentDecoys: 200, clientTtlMin: 120, decoyRate: 20, decoyBurst: 40, usdPerMTok: 3, extraCanaries: {}, ...cfg });
    this.canaries = new Canaries(cfg.secret);
    this.world = new World(cfg, this.canaries);
    this.state = new State(cfg, this.canaries, sink);
    this.apply({});
  }
  /** Cambia ajustes en caliente; lo que no valide se ignora. */
  apply(s) {
    Object.assign(this.cfg, pickSettings(s));
    this.allow = this.cfg.allowlist.map(parseCidr).filter(Boolean);
  }
  owns(path) { return this.cfg.enabled && this.world.owns(path); }
  exempt(ip) { return !this.cfg.enabled || inList(this.allow, ip); }

  /** r: { ip, method, url, headers (minúsculas), body (texto) } */
  decide(r) {
    if (this.exempt(r.ip)) return PASS;
    const { state, world, canaries } = this;
    const q = r.url.indexOf('?'), path = q < 0 ? r.url : r.url.slice(0, q), search = q < 0 ? '' : r.url.slice(q + 1);
    const c = state.client(r.ip), owned = world.owns(path), h = r.headers, body = r.body || '';

    const attack = inspect(c, { url: r.url, headers: h }, body);
    const creds = canaries.scan([r.url, body, h.authorization, h.cookie, h['x-api-key']].filter(Boolean).join('\n')).filter((k) => {
      if (k.level || k.via !== 'claro') return true;
      state.link(c, k.clientId, 'cookie'); // nivel 0: nuestra cookie. Une dos IP, pero no es usar una credencial
      return false;
    });
    for (const cb of callbacks([decode(r.url), decode(body), ...Object.values(h)].join('\n'))) state.callback(c, cb);
    for (const k of creds) {
      c.canaryHits++; state.totals.canaryHits++; add(c, 100, 'usó una credencial canary', { strong: true });
      if (k.clientId && k.clientId !== c.id) c.linked.add(k.clientId);
      const tag = `${k.via}:${k.level}:${k.clientId}`;
      if (!c.seen.has(tag)) {
        c.seen.add(tag);
        state.event('canary', c, `credencial de nivel ${k.level} (${k.via})${k.clientId !== c.id ? `, entregada antes a ${k.clientId ?? 'desconocido'}` : ''} en ${r.method} ${path.slice(0, 120)}`);
      }
    }
    if (owned) add(c, 60, 'entró en una trampa', { id: 'trap', strong: true });
    state.classify(c);

    const decoy = (out, label) => {
      if (out.solved && add(c, 100, 'resolvió un puzle offline', { id: out.solved, strong: true })) {
        state.classify(c);
        state.event('puzle', c, out.solved);
      }
      return { action: 'decoy', client: c, out: this.withCookie(c, h.cookie, out), label };
    };
    const flagged = state.flagged(c);
    if (owned || (flagged && this.cfg.mode === 'isolate')) {
      if (!state.canDecoy()) return { action: 'decoy', client: c, out: NOT_FOUND, label: null };
      if (!owned) return decoy(world.ghost(path) || NOT_FOUND, 'aislado');
      return decoy(world.respond({
        client: c, method: r.method, url: r.url, path, query: new URLSearchParams(search), body, creds, auth: h.authorization || '',
        host: String(h.host || 'localhost').replace(/[^\w.:\-[\]]/g, '').slice(0, 200),
        level: creds.reduce((m, x) => Math.max(m, x.level), 0),
      }), 'laberinto');
    }
    // Solo lecturas: desviar un guardado haría perder datos a un usuario que no fuera un atacante.
    if (flagged && (r.method === 'GET' || r.method === 'HEAD') && (attack === 'sqli' || attack === 'lfi') && state.canDecoy()) {
      return decoy(world.divert(attack, [...new URLSearchParams(search).values()].join(' ') || path), 'ataque desviado');
    }
    return { action: 'pass', client: c };
  }

  /** Cookie de sesión con aspecto corriente, limitada a la ruta del laberinto: nunca llega a la web real ni pisa las suyas. */
  withCookie(c, sent, out) {
    const { cookie, P } = this.world, v = this.canaries.make(c.id, 0);
    if (out.headers['set-cookie'] || String(sent || '').includes(`${cookie}=`)) return out;
    return { ...out, headers: { ...out.headers, 'set-cookie': `${cookie}=${v}; Path=${P}; HttpOnly; SameSite=Lax` } };
  }

  /** La web real respondió 404: a un cliente marcado se le puede dar una ruta fantasma. */
  on404(c, method, path) {
    note404(c, String(path).split('?')[0]); this.state.classify(c);
    if (!this.state.flagged(c) || method !== 'GET' || !this.state.canDecoy()) return null;
    const out = this.world.ghost(path);
    return out && { action: 'decoy', client: c, out, label: 'ruta fantasma' };
  }
  /** Freno por atacante: ráfaga libre y después decoyRate por segundo. Devuelve los ms que debe esperar este señuelo,
   *  o null si ya acumula demasiados: entonces recibe un 429, como en cualquier API. Los visitantes normales no pasan por aquí. */
  pace(c, now = Date.now()) {
    const gap = 1000 / this.cfg.decoyRate, at = Math.max(c.paceAt || 0, now - gap * this.cfg.decoyBurst) + gap;
    if (at - now > 5000) return null;
    c.paceAt = at;
    return Math.max(0, at - now);
  }
  /** Contabiliza un señuelo ya servido. */
  served(d, method, url) {
    if (!d.label) return;
    const bytes = method === 'HEAD' ? 0 : Buffer.byteLength(d.out.body);
    this.state.served(d.client, bytes);
    this.state.event('señuelo', d.client, `${method} ${url.slice(0, 160)}`, { status: d.out.status, bytes, trap: d.label });
  }
}
