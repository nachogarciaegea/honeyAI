#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.js';
import { createTarmaze } from './proxy.js';
import { createAdmin } from './admin.js';
import { CloudSync } from './sync.js';
import { pickSettings } from './settings.js';
import { Canaries } from './canary.js';
import { World } from './world.js';
import { frontConfig } from './front.js';

try {
  // tarmaze http://127.0.0.1:3000 | tarmaze --traps | tarmaze config nginx|caddy
  const arg = process.argv[2];
  if (arg === 'config') {
    const c = loadConfig({ trapsOnly: true });
    console.log(frontConfig(process.argv[3], new World(c, new Canaries(c.secret)), c.port));
    process.exit(0);
  }
  const cfg = loadConfig(arg === '--traps' ? { trapsOnly: true } : arg ? { upstream: arg, trapsOnly: false } : {});
  let sync = null;
  if (cfg.key) {
    if (!cfg.cloud) throw new Error('Falta TARMAZE_CLOUD: la URL de tu panel Tarmaze.');
    const cache = path.join(cfg.dataDir, 'cloud-settings.json'); // últimos ajustes, por si la nube no responde al arrancar
    try { Object.assign(cfg, pickSettings(JSON.parse(fs.readFileSync(cache, 'utf8')))); } catch { /* primer arranque */ }
    let prev = '';
    sync = new CloudSync({ key: cfg.key, cloud: cfg.cloud, kind: 'proxy', onConfig: (s) => { const j = JSON.stringify(s); if (j !== prev) { prev = j; fs.writeFile(cache, j, () => {}); } } });
  }
  const maze = createTarmaze(cfg, (e) => sync?.push(e));
  sync?.attach(maze.engine).start();
  maze.server.listen(cfg.port, cfg.host, () => console.log(`Tarmaze  http://${cfg.host}:${cfg.port}  ->  ${cfg.upstream || 'solo trampas'}`));
  const admin = createAdmin(cfg, maze.state);
  admin.on('error', (e) => console.error(`Panel local no disponible: ${e.message}`));
  admin.listen(cfg.adminPort, cfg.adminHost, () => console.log(`Panel local  http://${cfg.adminHost}:${cfg.adminPort}`));
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, async () => { // termina lo que esté en curso antes de salir
    const closed = new Promise((ok) => maze.server.close(ok));
    maze.server.closeIdleConnections();
    await Promise.race([closed, new Promise((ok) => setTimeout(ok, 8000))]);
    await sync?.stop(); process.exit(0);
  });
} catch (e) { console.error(e.message); process.exit(1); }
