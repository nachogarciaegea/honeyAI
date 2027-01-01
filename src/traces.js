import { copy } from './score.js';

// Dominios de callback fuera de banda (OAST) que el visitante escribe en sus payloads. Dos IP que usan el mismo
// son el mismo operador. Solo se leen: nunca se consultan ni se contacta con ellas.
// Solo servicios que existen para pentest; un túnel de desarrollo (ngrok y similares) puede ser de un usuario legítimo.
const OAST = ['oast.fun', 'oast.live', 'oast.me', 'oast.online', 'oast.pro', 'oast.site', 'interact.sh', 'oastify.com', 'burpcollaborator.net', 'dnslog.cn', 'ceye.io'];
const MAX_TEXT = 32_768, MAX_FOUND = 5;

export function callbacks(text) {
  const t = text.slice(0, MAX_TEXT).toLowerCase(), found = new Set();
  if (!OAST.some((d) => t.includes(d))) return []; // lo normal: sale aquí
  for (const name of t.split(/[^a-z0-9.-]+/)) {
    const domain = OAST.find((d) => name.endsWith('.' + d));
    if (!domain || found.size >= MAX_FOUND) continue;
    const own = name.slice(0, -domain.length - 1).split('.').pop(); // la etiqueta pegada al dominio es la del operador
    if (own.length < 4 || own.length > 63) continue; // www, app... y lo que no cabe en un nombre DNS
    // En Interactsh los 20 primeros caracteres son el cliente y el resto cambia en cada payload.
    found.add(copy(`${/^(oast|interact)\./.test(domain) ? own.slice(0, 20) : own}.${domain}`, 100));
  }
  return [...found];
}
