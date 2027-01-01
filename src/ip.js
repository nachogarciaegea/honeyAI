// IPs y CIDR sin depender de node:net, para que el motor corra también en el edge.
export function parseIp(s) {
  s = String(s).trim().replace(/^\[|\]$/g, '').replace(/^::ffff:(?=\d+\.)/i, '');
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (v4) {
    const p = v4.slice(1).map(Number);
    return p.some((x) => x > 255) ? null : { bits: 32, v: p.reduce((a, x) => (a << 8n) | BigInt(x), 0n) };
  }
  if (!/^[0-9a-f:]+$/i.test(s) || !s.includes(':') || (s.match(/::/g) || []).length > 1 || s.includes(':::')) return null;
  const [a, b] = s.split('::'), L = a ? a.split(':') : [], R = b ? b.split(':') : [];
  const gap = 8 - L.length - R.length;
  if (b === undefined ? gap !== 0 : gap < 1) return null;
  const g = [...L, ...Array(b === undefined ? 0 : gap).fill('0'), ...R];
  if (g.some((x) => !/^[0-9a-f]{1,4}$/i.test(x))) return null;
  return { bits: 128, v: g.reduce((n, x) => (n << 16n) | BigInt('0x' + x), 0n) };
}
export function parseCidr(s) {
  const [ip, m, extra] = String(s).split('/'), p = parseIp(ip);
  if (!p || extra !== undefined) return null;
  const n = m === undefined ? p.bits : /^\d{1,3}$/.test(m) ? Number(m) : -1;
  if (n < 0 || n > p.bits) return null;
  const sh = BigInt(p.bits - n);
  return { bits: p.bits, sh, v: p.v >> sh };
}
export const inList = (list, ip) => { const p = parseIp(ip); return !!p && list.some((c) => c.bits === p.bits && p.v >> c.sh === c.v); };
/** Una máquina IPv6 suele tener un /64 entero: se agrupa. */
export function clientKey(ip) {
  const p = parseIp(ip);
  if (!p) return 'desconocida';
  if (p.bits === 32) return String(ip).replace(/^::ffff:/i, '');
  const h = (p.v >> 64n).toString(16).padStart(16, '0').match(/.{4}/g).map((x) => x.replace(/^0{1,3}/, ''));
  return h.join(':') + '::/64';
}
