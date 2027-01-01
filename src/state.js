import { clientKey } from './ip.js';
import { add, copy, decay } from './score.js';

const MAX_CLIENTS = 10_000;
export const estTokens = (bytes) => Math.round(bytes / 3.5); // estimación prudente para JSON/HTML

export class State {
  constructor(cfg, canaries, sink = () => {}) {
    this.cfg = cfg; this.canaries = canaries; this.sink = sink; this.swept = Date.now();
    this.clients = new Map(); this.events = []; this.seq = 0; this.started = Date.now();
    this.totals = { requests: 0, decoys: 0, bytes: 0, canaryHits: 0 };
    this.hour = { at: Date.now(), bytes: 0 };
    this.active = 0; this.callbacks = new Map();
  }

  client(ip) {
    if (Date.now() - this.swept > 60_000) { this.swept = Date.now(); this.sweep(); }
    const key = clientKey(ip);
    let c = this.clients.get(key);
    if (c) this.clients.delete(key);
    else c = {
      key, id: this.canaries.clientId(key), score: 0, weak: 0, strong: 0, scoredAt: Date.now(), bodyPts: 0,
      reasons: new Set(), seen: new Set(), uas: new Set(), missing: new Set(), callbacks: 0, requests: 0, decoys: 0, bytes: 0, depth: 0, canaryHits: 0, linked: new Set(),
      first: Date.now(), last: 0, trappedAt: 0, kind: 'visitante',
    };
    this.clients.set(key, c);  // reinsertar = LRU
    if (this.clients.size > MAX_CLIENTS) this.clients.delete(this.clients.keys().next().value);
    decay(c); c.last = Date.now(); c.requests++; this.totals.requests++;
    return c;
  }
  /** Une dos clientes que comparten algo. */
  link(c, other, how) {
    if (!other || other === c.id || c.linked.has(other) || c.linked.size >= 50) return;
    c.linked.add(other);
    this.event('enlace', c, `mismo operador que ${other} (${how})`);
  }
  callback(c, host) {
    if (!c.seen.has('cb:' + host) && c.callbacks >= 20) return;
    if (!add(c, 60, 'callback ' + host, { id: 'cb:' + host, strong: true })) return;
    c.callbacks++;
    const first = this.callbacks.get(host);
    if (first) this.link(c, first, 'callback ' + host);
    else { if (this.callbacks.size >= 5000) this.callbacks.delete(this.callbacks.keys().next().value); this.callbacks.set(host, c.id); }
  }
  flagged(c) { return c.score >= this.cfg.threshold; }
  classify(c) {
    c.kind = c.canaryHits ? 'agente' : this.flagged(c) ? 'escáner' : c.score >= 20 ? 'sospechoso' : 'visitante';
    if (this.flagged(c) && !c.trappedAt) {
      c.trappedAt = Date.now();
      this.event('marcado', c, [...c.reasons].join(', '));
    }
  }

  event(type, c, detail, extra = {}) {
    const e = { n: ++this.seq, t: new Date().toISOString(), type, ip: c.key, id: c.id, detail: copy(detail, 300), ...extra };
    this.events.push(e);
    if (this.events.length > 500) this.events.shift();
    this.sink(e);
    if (type === 'canary' && this.cfg.webhook) {
      fetch(this.cfg.webhook, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: `honeyAI: canary usado por ${c.key}. ${e.detail}`, event: e }),
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
    }
  }

  canDecoy() {
    if (Date.now() - this.hour.at > 3600_000) this.hour = { at: Date.now(), bytes: 0 };
    return this.active < this.cfg.maxConcurrentDecoys && this.hour.bytes < this.cfg.maxDecoyMBPerHour * 1e6;
  }
  served(c, bytes) {
    c.decoys++; c.bytes += bytes; this.totals.decoys++; this.totals.bytes += bytes; this.hour.bytes += bytes;
  }
  sweep() {
    const limit = Date.now() - this.cfg.clientTtlMin * 60_000;
    for (const [k, c] of this.clients) { if (c.last > limit) break; this.clients.delete(k); }
  }

  snapshot() {
    const list = [...this.clients.values()].filter((c) => c.score >= 20 || c.decoys).sort((a, b) => b.bytes - a.bytes).slice(0, 100);
    return {
      started: this.started, mode: this.cfg.mode, upstream: this.cfg.upstream, usdPerMTok: this.cfg.usdPerMTok,
      totals: {
        ...this.totals, tokens: estTokens(this.totals.bytes),
        trapped: [...this.clients.values()].filter((c) => this.flagged(c)).length,
        agents: [...this.clients.values()].filter((c) => c.kind === 'agente').length,
      },
      clients: list.map((c) => ({
        ip: c.key, id: c.id, kind: c.kind, score: c.score, reasons: [...c.reasons].slice(0, 8), requests: c.requests,
        decoys: c.decoys, tokens: estTokens(c.bytes), depth: c.depth, canaryHits: c.canaryHits, linked: [...c.linked],
        heldMs: c.trappedAt ? c.last - c.trappedAt : 0,
      })),
      events: this.events.slice(-60).reverse(),
    };
  }
}
