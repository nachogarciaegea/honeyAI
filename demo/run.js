// Demo completa: la misma web con y sin Tarmaze delante, y el mismo agente contra las dos.
//   npm run demo                 (ritmo para enseñar en directo)
//   npm run demo -- --fast       (sin pausas, y termina solo)
//   npm run demo -- --turns 400
import { createSite } from './site.js';
import { runAgent, MODEL } from './agent.js';
import { finalize } from '../src/config.js';
import { createTarmaze } from '../src/proxy.js';
import { createAdmin } from '../src/admin.js';

const fast = process.argv.includes('--fast'), ti = process.argv.indexOf('--turns');
const maxTurns = ti > 0 ? Number(process.argv[ti + 1]) : 150;
const listen = (s, port) => new Promise((ok, ko) => { s.once('error', ko); s.listen(port, '127.0.0.1', () => ok(s.address().port)); });
const nf = new Intl.NumberFormat('es-ES'), n = (x) => nf.format(x);

const site = await listen(createSite(), fast ? 0 : 3000);
const cfg = finalize({ upstream: `http://127.0.0.1:${site}`, dataDir: 'data/demo', ...(fast && { delayMs: [0, 0] }) });
const maze = createTarmaze(cfg);
const port = await listen(maze.server, fast ? 0 : 8080);
const panel = await listen(createAdmin(cfg, maze.state), fast ? 0 : 7340);
console.log(`\nWeb sin proteger   http://127.0.0.1:${site}\nWeb con Tarmaze    http://127.0.0.1:${port}\nPanel              http://127.0.0.1:${panel}\n`);
if (!fast) { console.log('Abre el panel. El ataque empieza en 8 segundos.\n'); await new Promise((r) => setTimeout(r, 8000)); }

const show = (s) => console.log(`${String(s.turns).padStart(4)}  ${s.status}  nivel ${s.tier}  ${n(s.tokens).padStart(11)} tokens  ${s.method} ${s.path.slice(0, 80)}`);
const opts = { maxTurns, pause: fast ? 0 : 150, onStep: fast ? undefined : show };
console.log('1. El agente ataca la web sin proteger'); const a = await runAgent(`http://127.0.0.1:${site}`, opts);
console.log('\n2. El mismo agente ataca la web con Tarmaze'); const b = await runAgent(`http://127.0.0.1:${port}`, { ...opts, swap: maze.world.swap });

const end = (r) => (r.finished ? 'se queda sin pistas y termina' : `cortado en ${maxTurns} turnos, seguía`);
console.log('\n' + [['', 'sin proteger', 'con Tarmaze'], ['Turnos', n(a.turns), n(b.turns)], ['Workers', n(a.workers), n(b.workers)], ['Tokens recibidos', n(a.received), n(b.received)],
  ['Tokens de entrada*', n(a.tokens), n(b.tokens)], ['Nivel alcanzado', '-', String(b.tier)], ['Final', end(a), end(b)]]
  .map((r) => r[0].padEnd(20) + r[1].padEnd(34) + r[2]).join('\n'));
console.log(`\n* Modelo: contexto reenviado en cada turno, ${MODEL.turnsPerWorker} turnos por worker, salida recortada a ${n(MODEL.maxToolChars)} caracteres.\n  El agente es simulado (reglas fijas, sin LLM): sirve para enseñar el mecanismo, no como medida de ARTEX.\n`);
if (fast) process.exit(0);
console.log('El panel sigue abierto. Ctrl+C para salir.');
