// Puntos de cada cliente. Hay dos clases de señal:
//  - débil (una URL rara, un 404): se olvida pronto y una misma cosa repetida no vuelve a sumar;
//  - fuerte (una trampa, una credencial falsa): dura horas.
// Las dos caducan aunque la IP siga activa, porque detrás de una IP puede haber una oficina entera.
const HALF = { weak: 30 * 60_000, strong: 6 * 3600_000 }, MAX = { weak: 200, strong: 400 }, MAX_SEEN = 400, MAX_REASONS = 20;

/** Copia corta de un texto ajeno. slice() a secas deja viva en memoria la cadena original entera. */
export const copy = (s, max) => Buffer.from(String(s).slice(0, max)).toString();
/** Huella de 32 bits, para recordar lo ya visto sin guardarlo. */
export const mark = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

/** Suma puntos. Con id, la misma señal cuenta una vez; si es fuerte y se repite, la mantiene viva. */
export function add(c, pts, why, { strong = false, id } = {}) {
  const k = strong ? 'strong' : 'weak', known = id !== undefined && c.seen.has(id);
  if (known) { if (!strong) return false; c.strong = Math.max(c.strong, pts); }
  else {
    if (id !== undefined) { if (c.seen.size >= MAX_SEEN) return false; c.seen.add(id); }
    c[k] = Math.min(MAX[k], c[k] + pts);
  }
  if (c.reasons.size < MAX_REASONS) c.reasons.add(why);
  c.score = Math.round(c.weak + c.strong);
  return !known;
}
export function decay(c, now = Date.now()) {
  const dt = now - c.scoredAt;
  if (dt < 60_000) return;
  c.scoredAt = now;
  for (const k of ['weak', 'strong']) c[k] *= 2 ** (-dt / HALF[k]);
  c.score = Math.round(c.weak + c.strong);
}
