// Sincronización con la nube: sube eventos y contadores, baja ajustes. Si la nube cae, la web y los
// señuelos siguen igual: los datos esperan en memoria (con tope) y se reenvían sin duplicarse.
import crypto from 'node:crypto';
import { pickSettings } from './settings.js';

export const VERSION = '0.4.0';
const MAX_PENDING = 2000, BATCH = 300, COUNTERS = ['requests', 'decoys', 'bytes', 'canaryHits'];

export function cloudUrl(u) {
  const x = new URL(u);
  if (x.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(x.hostname)) throw new Error('La URL de la nube tiene que ser https.');
  return x.origin;
}
const delta = (now, sent) => {
  const d = {}; let any = false;
  for (const k of COUNTERS) { d[k] = now[k] - (sent[k] || 0); any ||= d[k] > 0; sent[k] = now[k]; }
  return any ? d : null;
};

export class CloudSync {
  constructor({ key, cloud, kind, onConfig = () => {}, fetch: f = globalThis.fetch }) {
    this.key = key; this.url = cloudUrl(cloud) + '/v1/sync'; this.kind = kind; this.onConfig = onConfig; this.fetch = f;
    this.agent = crypto.randomBytes(6).toString('hex');
    this.pending = []; this.dropped = 0; this.sent = {}; this.inflight = null; this.busy = null; this.last = 0; this.ok = null;
  }
  attach(engine) { this.engine = engine; return this; }
  push(e) {
    this.pending.push(e);
    if (this.pending.length > MAX_PENDING) { this.pending.shift(); this.dropped++; }
  }
  build() {
    const { state } = this.engine, clients = [];
    for (const c of state.clients.values()) {
      if (clients.length >= BATCH) break;
      if (c.score < 20 && !c.decoys) continue;
      const d = delta(c, (c.sent ??= {}));
      if (d) clients.push({ ip: c.key, id: c.id, kind: c.kind, score: c.score, depth: c.depth, reasons: [...c.reasons].slice(0, 8), linked: [...c.linked].slice(0, 10), heldMs: c.trappedAt ? c.last - c.trappedAt : 0, ...d });
    }
    return JSON.stringify({
      batch: crypto.randomUUID(), agent: { id: this.agent, kind: this.kind, version: VERSION },
      totals: delta(state.totals, this.sent) || {}, clients, events: this.pending.splice(0, BATCH).map(({ n, ...e }) => e),
    });
  }
  /** Nunca lanza. Devuelve true si la nube respondió bien. */
  flush() { return (this.busy ??= this.run().finally(() => { this.busy = null; })); }
  async run() {
    this.last = Date.now();
    this.inflight ??= this.build();
    try {
      const r = await (0, this.fetch)(this.url, {
        method: 'POST', body: this.inflight, signal: AbortSignal.timeout(8000), redirect: 'manual', // una redirección nunca se sigue con la clave; 'error' no existe en Workers
       
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.key}` },
      });
      if (r.status === 400 || r.status === 413) this.inflight = null; // lote irrecuperable: no bloquear la cola
      if (!r.ok) throw new Error(r.status === 401 ? 'clave rechazada: revisa TARMAZE_KEY' : `HTTP ${r.status}`);
      this.inflight = null;
      const cfg = pickSettings((await r.json()).config || {});
      this.engine.apply(cfg); this.onConfig(cfg);
      if (this.ok !== true) console.log('[Tarmaze] conectado con la nube');
      return (this.ok = true);
    } catch (e) {
      if (this.ok !== false) console.error(`[Tarmaze] sin conexión con la nube (${e.message}). La protección sigue activa.`);
      return (this.ok = false);
    }
  }
  start(ms = 10_000) { this.flush(); this.timer = setInterval(() => this.flush(), ms); this.timer.unref(); return this; }
  stop() { clearInterval(this.timer); return this.flush(); }
}
