// Clave de web: tmz_<id>_<fecha base36>_<secreto>. De ella sale la semilla del mundo falso, así que
// la nube solo guarda su hash y un agente arranca aunque la nube no responda.
import crypto from 'node:crypto';
const RE = /^tmz_([a-z0-9]{10})_([a-z0-9]{6,10})_([A-Za-z0-9]{32,})$/;
export const newKey = (siteId) => `tmz_${siteId}_${Date.now().toString(36)}_${crypto.randomBytes(24).toString('hex')}`;
export function parseKey(key) {
  const m = RE.exec(key || '');
  if (!m) throw new Error('La clave de la web no es válida. Cópiala entera desde el panel.');
  return { siteId: m[1], createdAt: parseInt(m[2], 36), secret: crypto.createHmac('sha256', key).update('tarmaze:seed').digest('hex') };
}
export const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');
