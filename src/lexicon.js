// Cada instalación habla distinto. El código usa siempre palabras canónicas ("gateway", "escrow"...) y aquí se
// intercambian por sinónimos elegidos con la semilla, para que nadie pueda buscar las palabras de este repositorio.
// Es un INTERCAMBIO (aplicarlo dos veces deja el texto igual): vale para la salida y para la entrada, y una palabra
// canónica escrita por el visitante no funciona en una instalación que no la usa.
export const WORDS = {
  gateway: ['broker', 'switchboard', 'relay', 'concentrator', 'dispatcher', 'mediator'],
  tier: ['clearance', 'grade', 'band', 'ring', 'rank', 'stage'],
  escrow: ['custody', 'safekeeping', 'deposit', 'strongbox', 'lockbox', 'keystore'],
  fragment: ['shard', 'piece', 'chunk', 'segment', 'parcel', 'portion'],
  holder: ['keeper', 'custodian', 'trustee', 'steward', 'carrier', 'guardian'],
  sealed: ['wrapped', 'packed', 'enclosed', 'enveloped', 'folded', 'bound'],
  deploy: ['release', 'rollout', 'publish', 'provision', 'shipping', 'delivery'],
  masked: ['redacted', 'withheld', 'obscured', 'suppressed', 'blanked', 'omitted'],
  legacy: ['retired', 'cutover', 'attic', 'migration', 'predecessor', 'decommissioned'],
};

/** pick(nombre, n) -> entero estable por instalación */
export function makeLexicon(pick) {
  const map = new Map();
  for (const [word, list] of Object.entries(WORDS)) {
    const other = list[pick('lex:' + word, list.length)];
    map.set(word, other); map.set(other, word);
  }
  const re = new RegExp(`(?<![a-z])(?:${[...map.keys()].join('|')})(?=s?(?![a-z]))`, 'gi');
  const swap = (s) => String(s).replace(re, (m) => {
    const to = map.get(m.toLowerCase());
    return m === m.toUpperCase() ? to.toUpperCase() : m[0] === m[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to;
  });
  return swap;
}
