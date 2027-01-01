// Ajustes que comparten motor, agentes y nube. Sin fs ni red.
import { parseCidr } from './ip.js';

export const SETTINGS = {
  enabled: true,
  mode: 'safe',           // safe: la web real sigue accesible | isolate: el marcado solo ve señuelos
  threshold: 50,          // puntuación a partir de la cual un cliente queda marcado
  ghostRate: 0.12,        // proporción de 404 que un cliente marcado ve como "existe, pide auth"
  injectHtml: true,
  recordsPerPage: 24,
  maxDecoyMBPerHour: 500,
  allowlist: [],
  webhook: '',
};
const num = (min, max) => (v) => typeof v === 'number' && v >= min && v <= max;
const RULES = {
  enabled: (v) => typeof v === 'boolean',
  injectHtml: (v) => typeof v === 'boolean',
  mode: (v) => v === 'safe' || v === 'isolate',
  threshold: num(20, 500), ghostRate: num(0, 1), recordsPerPage: num(1, 100), maxDecoyMBPerHour: num(0, 1e6),
  allowlist: (v) => Array.isArray(v) && v.length <= 500 && v.every((x) => typeof x === 'string' && parseCidr(x)),
  webhook: (v) => v === '' || (typeof v === 'string' && v.length <= 500 && /^https?:\/\/[^\s]+$/.test(v)),
};
/** Devuelve la lista de claves no válidas. Las desconocidas también cuentan. */
export const invalid = (s) => Object.keys(s).filter((k) => !RULES[k] || !RULES[k](s[k]));
export const pickSettings = (s) => Object.fromEntries(Object.keys(SETTINGS).filter((k) => s?.[k] !== undefined && RULES[k](s[k])).map((k) => [k, s[k]]));
