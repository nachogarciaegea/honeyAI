import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { SETTINGS, invalid } from './settings.js';
import { parseKey } from './key.js';

const DEFAULTS = {
  ...SETTINGS,
  key: '',                // clave de la web en la nube; vacía = funciona en solitario
  cloud: '',              // URL de la nube
  upstream: '',
  trapsOnly: false,       // tu servidor web solo manda aquí las rutas trampa; no hace falta upstream
  host: '0.0.0.0',
  port: 8080,
  adminHost: '127.0.0.1',
  adminPort: 7340,
  adminToken: '',
  dataDir: 'data',
  trustProxy: 0,          // nº de proxies de confianza delante (Cloudflare/Caddy/nginx = 1)
  preserveHost: null,     // null = automático
  delayMs: [80, 400],
  maxConcurrentDecoys: 200,
  clientTtlMin: 120,
  usdPerMTok: 3,          // solo para el panel; pon el precio de entrada del modelo que quieras estimar
  extraCanaries: {},
};

const ENV = {
  UPSTREAM: 'upstream', HOST: 'host', PORT: 'port', ADMIN_HOST: 'adminHost', ADMIN_PORT: 'adminPort',
  ADMIN_TOKEN: 'adminToken', DATA_DIR: 'dataDir', TRUST_PROXY: 'trustProxy', MODE: 'mode', TRAPS_ONLY: 'trapsOnly', WEBHOOK: 'webhook', TARMAZE_KEY: 'key', TARMAZE_CLOUD: 'cloud',
};
const NUMERIC = new Set(['port', 'adminPort', 'trustProxy']);

export function loadConfig(overrides = {}, file = process.env.TARMAZE_CONFIG || 'config.json') {
  const fromFile = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const fromEnv = {};
  for (const [k, key] of Object.entries(ENV)) {
    if (process.env[k]) fromEnv[key] = NUMERIC.has(key) ? Number(process.env[k]) : key === 'trapsOnly' ? /^(1|true)$/i.test(process.env[k]) : process.env[k];
  }
  return finalize({ ...DEFAULTS, ...fromFile, ...fromEnv, ...overrides });
}

export function finalize(c) {
  const cfg = { ...DEFAULTS, ...c };
  if (!cfg.upstream && !cfg.trapsOnly) throw new Error('Di qué web proteges (http://127.0.0.1:3000) o usa --traps, el modo solo trampas.');
  if (cfg.trapsOnly) cfg.upstream = '';
  cfg.upstreamUrl = cfg.upstream ? new URL(cfg.upstream) : null;
  const bad = invalid(Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, cfg[k]])));
  if (bad.length) throw new Error(`Ajustes no válidos: ${bad.join(', ')}`);
  const loopback = ['127.0.0.1', '::1', 'localhost'].includes(cfg.adminHost);
  if (!loopback && !cfg.adminToken) {
    throw new Error('El panel escucha fuera de localhost: define ADMIN_TOKEN.');
  }
  if (cfg.preserveHost === null && cfg.upstreamUrl) {
    const h = cfg.upstreamUrl.hostname;
    cfg.preserveHost = !h.includes('.') || h.startsWith('[') || net.isIP(h) !== 0;
  }
  // Semilla por instalación: cada despliegue tiene rutas y datos distintos, sin huella común.
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  if (cfg.key) { const { secret, createdAt } = parseKey(cfg.key); return Object.assign(cfg, { secret, createdAt }); }
  const seedFile = path.join(cfg.dataDir, 'seed.json');
  if (!fs.existsSync(seedFile)) {
    fs.writeFileSync(seedFile, JSON.stringify({
      secret: crypto.randomBytes(32).toString('hex'), createdAt: Date.now(),
    }), { mode: 0o600 });
  }
  Object.assign(cfg, JSON.parse(fs.readFileSync(seedFile, 'utf8')));
  return cfg;
}
