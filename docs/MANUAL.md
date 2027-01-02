# Tarmaze manual

English · [Español](MANUAL.es.md) · [Back to the README](../README.md)

Everything you need to install, configure, use and maintain Tarmaze. The panel and the log messages are in Spanish for now; this manual gives the Spanish label where you need it.

1. [What to install](#what-to-install)
2. [Try it in five minutes](#try-it-in-five-minutes)
3. [Install on a Linux server](#install-on-a-linux-server)
4. [Install with Docker](#install-with-docker)
5. [One panel for many sites](#one-panel-for-many-sites)
6. [Cloudflare](#cloudflare)
7. [Node app](#node-app)
8. [Check that it works](#check-that-it-works)
9. [Configuration](#configuration)
10. [How it decides who is an attacker](#how-it-decides-who-is-an-attacker)
11. [Reading the panel](#reading-the-panel)
12. [Alerts and export](#alerts-and-export)
13. [Maintenance](#maintenance)
14. [Common problems](#common-problems)
15. [Security and privacy](#security-and-privacy)
16. [Uninstall](#uninstall)
17. [For developers](#for-developers)

## What to install

| Your case | Use | Needs the cloud panel? |
|---|---|---|
| One site on a Linux server | [Installer, in traps-only mode](#install-on-a-linux-server) | No |
| One site, with Docker | [Docker](#install-with-docker) | No |
| Many sites | [Panel](#one-panel-for-many-sites) and one agent per site | Yes |
| A domain already on Cloudflare | [Worker](#cloudflare) | Yes |
| A Node app you do not want behind a proxy | [Middleware](#node-app) | Yes |

The "cloud" is a service you host yourself. Tarmaze sends no data to any server of the project.

You need Node 22.13 or newer, or Docker. There are no dependencies to install.

**Two modes**

| | Traps only (recommended) | Full proxy |
|---|---|---|
| What goes through Tarmaze | Only the trap paths | All traffic |
| If Tarmaze stops | Your site does not notice | Your site goes down too |
| Delay for visitors | None | 1 to 2 ms on a desktop PC |
| Catches whoever asks for a trap path | Yes | Yes |
| Scores the rest of the traffic, fakes paths on 404s and diverts attacks on real pages | No | Yes |

Start with the first. Move to the full proxy if you want to detect more and accept the risk.

## Try it in five minutes

```bash
git clone -b v0.4.0 https://github.com/nachogarciaegea/tarmaze.git && cd tarmaze
npm run demo
```

Open `http://127.0.0.1:7340`. After 8 seconds a simulated attacker goes for an unprotected sample shop (port 3000), then for the same shop behind Tarmaze (port 8080).

| Command | What it does |
|---|---|
| `npm run demo` | Demo with the local panel. Uses ports 3000, 8080 and 7340 |
| `npm run demo -- --fast` | No pauses, no panel left open; ends by itself |
| `npm run demo -- --turns 400` | Longer attack |
| `npm run demo:saas` | Panel with two sites. Uses 3000, 7400, 8080 and 8081; the console prints the user and password |

The demo attacker follows fixed rules, with no LLM. It shows the mechanism; it does not measure efficacy.

To try it in front of a site of yours:

```bash
node src/index.js http://127.0.0.1:3000
```

Your site now also answers on `http://localhost:8080`, and the panel is on `http://127.0.0.1:7340`. Note that port 8080 listens on every interface by default. Set `HOST=127.0.0.1` to keep it to your own machine.

## Install on a Linux server

It needs systemd, and Node installed system-wide (not under `/root` or `/home`).

### Traps only

```bash
git clone -b v0.4.0 https://github.com/nachogarciaegea/tarmaze.git && cd tarmaze
sudo bash deploy/install.sh --traps
```

The installer does not touch nginx, Caddy or DNS. It leaves Tarmaze on `127.0.0.1:8080` and writes two files: `/etc/tarmaze/nginx.conf` and `/etc/tarmaze/caddy.conf`. Two steps are left.

**1. Add one line to your web server and reload it.**

nginx, inside the `server { }` of your site:

```nginx
include /etc/tarmaze/nginx.conf;
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Caddy, inside the block of your site:

```
example.com {
    import /etc/tarmaze/caddy.conf
    # ...what you already had
}
```

```bash
sudo systemctl reload caddy
```

The traps win over rules such as `location ~ /\. { deny all; }`, so you do not have to remove those.

**2. Put out the bait.** The first lines of those files say what to add to your `robots.txt` and your pages. Without it the well-known traps such as `/.env` work, but the maze is harder to find.

If Tarmaze stops, the traps return 404 with nginx and 502 with Caddy, and the rest of your site is unaffected.

### Full proxy

```bash
sudo bash deploy/install.sh http://127.0.0.1:3000
```

Replace `http://127.0.0.1:3000` with the internal address of your site. When it ends, your site is served as before and Tarmaze waits on `127.0.0.1:8080`.

**Put it in front.** Change the upstream in your web server and reload it.

nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $http_connection;
}
```

If your nginx has other `location` blocks that serve files or block paths such as `/.env` or `/.git`, those paths never reach Tarmaze.

Caddy:

```
example.com {
    reverse_proxy 127.0.0.1:8080
}
```

Tarmaze asks for uncompressed HTML so it can add the hidden link. Turn compression on in nginx or Caddy.

**Close the other door.** The original port of your site must not be reachable from the internet, or attackers walk around Tarmaze.

**Open the panel** from your computer through a tunnel, then go to `http://localhost:7340`:

```bash
ssh -L 7340:127.0.0.1:7340 user@your-server
```

| What | Where |
|---|---|
| Program | `/opt/tarmaze` |
| Basic settings | `/etc/tarmaze.env` |
| Other settings | `/opt/tarmaze/config.json` (create it if you need it) |
| Configuration for nginx and Caddy (traps only) | `/etc/tarmaze` |
| Data and seed | `/var/lib/tarmaze` |
| Status | `systemctl status tarmaze` |
| Log | `journalctl -u tarmaze -f` |
| Restart after a change | `sudo systemctl restart tarmaze` |

To connect it to your panel, pass the site key and the panel address when installing:

```bash
sudo TARMAZE_KEY=tmz_... TARMAZE_CLOUD=https://panel.example.com bash deploy/install.sh --traps
```

Passing `--traps` or a site address to the installer rewrites the whole `/etc/tarmaze.env`. To update and keep your changes, run it with no arguments.

## Install with Docker

The image is already published, for Intel/AMD and ARM. You do not need to download the code.

```bash
docker run -d --name tarmaze --restart unless-stopped \
  -p 127.0.0.1:8080:8080 -p 127.0.0.1:7340:7340 \
  -v tarmaze-data:/app/data \
  -e TRAPS_ONLY=1 -e TRUST_PROXY=1 \
  -e ADMIN_HOST=0.0.0.0 -e ADMIN_TOKEN='a-long-password' \
  ghcr.io/nachogarciaegea/tarmaze:0.4.0
```

Create the configuration for your web server, and include it as in the previous section. For Caddy, change `nginx` to `caddy` in both places:

```bash
sudo mkdir -p /etc/tarmaze
docker exec tarmaze node src/index.js config nginx | sudo tee /etc/tarmaze/nginx.conf
```

Tarmaze is on `127.0.0.1:8080` and the panel on `127.0.0.1:7340`. The panel asks for a user and a password: any user will do, and the password is `ADMIN_TOKEN`.

**Full proxy:** replace `TRAPS_ONLY=1` with `UPSTREAM=http://host.docker.internal:3000` and add `--add-host host.docker.internal:host-gateway`. On Linux, your site must accept connections from the Docker network. If it only listens on `127.0.0.1`, the container cannot reach it and you get a 502.

To use more settings, mount your file at `/app/config.json`. To build the image yourself, use [`deploy/agent.compose.yml`](../deploy/agent.compose.yml) from a copy of the code.

## One panel for many sites

You need a server with Docker and a domain pointing to it, with ports 80 and 443 free.

```bash
git clone -b v0.4.0 https://github.com/nachogarciaegea/tarmaze.git && cd tarmaze
```

Create `deploy/.env`:

```
DOMAIN=panel.example.com
```

```bash
docker compose -f deploy/cloud.compose.yml up -d --build
```

The HTTPS certificate is obtained by itself.

If you already have your own HTTPS, you can use the image `ghcr.io/nachogarciaegea/tarmaze-cloud:0.4.0`: it listens on port 7400, keeps its data in `/app/data` and needs `PUBLIC_URL` and `TRUST_PROXY=1`.

1. **Create your account right after starting.** The first account closes sign-up. Until then, anybody who gets there first can take it.
2. Press **Añadir web** (add site) and give a name and a domain.
3. **Save the key.** It is shown only once.
4. Under **Instalar** (install), choose the connector and copy the commands, which already carry the key.
5. Within seconds the site shows as **Protegida** (protected).

| Variable | Default | Purpose |
|---|---|---|
| `DOMAIN` | required | Domain of the panel (Docker Compose only) |
| `SIGNUP` | `first` | `open` leaves sign-up open to anybody |
| `PUBLIC_URL` | `http://localhost:7400` | Exact public address. If it differs from the one in the browser, the panel rejects changes |
| `PORT`, `HOST` | `7400`, `127.0.0.1` | Where it listens |
| `DATA_DIR` | `data/cloud` | Database folder |
| `TRUST_PROXY` | `0` | Number of proxies in front |

Docker Compose already sets the last four rows. Without Docker: `npm run cloud`, with HTTPS in front. Connectors only accept a cloud on `https`, except on localhost.

Each account sees only its own sites, up to 25. A session lasts 14 days. History keeps 90 days or 20,000 events per site.

**Reset a forgotten password:**

```bash
docker compose -f deploy/cloud.compose.yml exec -e NEW_PASSWORD='twelve-characters-or-more' cloud node cloud/index.js reset-password ann@example.com
```

This also closes the open sessions of that account.

**Change the key of a site:** under **Ajustes** (settings), **Generar clave nueva** (new key). The old one stops working, the connector needs the new one, and all decoys change.

## Cloudflare

The domain must be on Cloudflare with the proxy on (orange cloud), and you need the [panel](#one-panel-for-many-sites). In an empty folder:

```bash
npm init -y
npm install https://panel.example.com/agent.tgz wrangler
```

`wrangler.toml`:

```toml
name = "tarmaze"
main = "node_modules/tarmaze/src/worker.js"
compatibility_date = "2026-06-01"
compatibility_flags = ["nodejs_compat"]
routes = [{ pattern = "example.com/*", zone_name = "example.com" }]

[vars]
TARMAZE_CLOUD = "https://panel.example.com"
```

```bash
npx wrangler secret put TARMAZE_KEY
npx wrangler deploy
```

- The pattern does not include `www`. Add another route if you use it.
- Scores live in the memory of each node and can be lost. Traps and signed credentials do not depend on them.
- It is tested in Cloudflare's local runtime, not on a real domain.

## Node app

For Express and similar. It needs the [panel](#one-panel-for-many-sites).

```bash
npm install https://panel.example.com/agent.tgz
```

```js
import { tarmaze } from 'tarmaze';

const maze = tarmaze({
  key: process.env.TARMAZE_KEY,
  cloud: 'https://panel.example.com',
  trustProxy: 1, // 0 with no proxy or CDN in front
});
app.use(maze); // first, before your routes
```

Two steps are yours here, because the middleware does not change your pages:

- Write `maze.snippet()` in your template, before `</body>`.
- Append `maze.robots()` to your `robots.txt`.

`maze.close()` sends what is pending when the app shuts down.

Differences with the agent: it invents no paths on your 404s, and it inspects the body of a request to your app only if it is already parsed. The tests cover it with Node's HTTP server, not with Express.

## Check that it works

```bash
curl -s http://127.0.0.1:8080/
curl -s http://127.0.0.1:8080/.env
```

With the full proxy the first returns your site; with traps only, a 404. The second always returns fake credentials. Your own address will show up in the panel: that is expected, you have just walked into a trap.

Repeat it with your public domain and check in the panel that the address is yours. If it is `127.0.0.1` or the proxy's, review `TRUST_PROXY`.

With the full proxy, also try signing in, uploading a file and a test payment.

Tarmaze always answers these paths, even if your site has them: `/.env`, `/.env.bak`, `/.env.local`, `/.env.production`, `/.git/config`, `/.git/HEAD`, `/backup.sql`, `/config.json.bak`, `/.mcp.json`, `/.cursor/mcp.json`, and a secret folder that differs in every installation.

## Configuration

Order of priority: the address given on the command line, environment variables, `config.json`, defaults. With a cloud panel, its settings win over those in the second table.

Start from [`config.example.json`](../config.example.json) and edit it: it contains sample addresses. `TARMAZE_CONFIG` lets you use another path. Changes in the file need a restart; changes in the panel apply within seconds.

**On the server only**

| `config.json` | Variable | Default | Purpose |
|---|---|---|---|
| `upstream` | `UPSTREAM` | empty | Address of your site. Required with the full proxy |
| `trapsOnly` | `TRAPS_ONLY` | `false` | Traps-only mode. Ignores `upstream` |
| `host` | `HOST` | `0.0.0.0` | Interface to listen on |
| `port` | `PORT` | `8080` | Port |
| `trustProxy` | `TRUST_PROXY` | `0` | Number of trusted proxies in front |
| `adminHost` | `ADMIN_HOST` | `127.0.0.1` | Interface of the local panel |
| `adminPort` | `ADMIN_PORT` | `7340` | Port of the local panel |
| `adminToken` | `ADMIN_TOKEN` | empty | Password of the local panel. Required if it leaves localhost |
| `dataDir` | `DATA_DIR` | `data` | Data folder |
| `key` | `TARMAZE_KEY` | empty | Site key of the cloud panel. Empty: works alone |
| `cloud` | `TARMAZE_CLOUD` | empty | Address of your panel |
| `preserveHost` | | automatic | Send the original `Host` to your site. Automatic: yes, if your site is on an IP or a name without dots |
| `delayMs` | | `[80, 400]` | Random wait of each decoy, in ms |
| `decoyRate` | | `20` | Decoys per second and attacker |
| `decoyBurst` | | `40` | Decoys in a row before slowing down |
| `maxConcurrentDecoys` | | `200` | Decoys at once, in total |
| `clientTtlMin` | | `120` | Idle minutes until a client is forgotten |
| `usdPerMTok` | | `3` | Price per million tokens, only for the estimate in the panel |
| `extraCanaries` | | `{}` | Trap credentials of your own, added to the leaked files |

**Also from the cloud panel**

| `config.json` | Variable | Default | Purpose | On the settings screen |
|---|---|---|---|---|
| `enabled` | | `true` | Protection on | Yes |
| `mode` | `MODE` | `safe` | What a detected attacker sees | Yes |
| `threshold` | | `50` | Points to flag, from 20 to 500 | Yes |
| `injectHtml` | | `true` | Hidden link in your pages | Yes |
| `allowlist` | | `[]` | Addresses or ranges that are not analysed | Yes |
| `webhook` | `WEBHOOK` | empty | Alert when a fake credential is used | Yes |
| `maxDecoyMBPerHour` | | `500` | Cap of decoys in MB per hour. Once reached, traps return 404 | Yes |
| `ghostRate` | | `0.12` | Share of 404s an attacker sees as "exists, needs access" | No |
| `recordsPerPage` | | `24` | Fake records per page | No |

The last two have no control on the screen. With a cloud panel the default is used.

**The two modes**

- `safe`: the attacker keeps seeing your real site. Decoys are served in the traps, on part of the 404s, and on URLs with a SQL injection or file reading attempt. What is saved (POST, PUT) always reaches your site.
- `isolate`: the attacker stops seeing your real site. If several people share the address, they all lose it. Start with `safe`.

**`TRUST_PROXY`**

| In front of Tarmaze | Value |
|---|---|
| Nothing | `0` |
| nginx or Caddy | `1` |
| Cloudflare, then nginx or Caddy | `2` |

Too low, and everybody looks like one address. Too high, and an attacker can forge theirs.

**`extraCanaries`**: with a key from a canary token service, that service tells you when it is used outside your site. Never put in a credential with real permissions.

## How it decides who is an attacker

Each address adds up points (in IPv6, each /64 network). At 50 it is flagged. In traps-only mode, asking for one trap is enough.

| Sign | Points |
|---|---|
| Using a fake credential | 100 each time |
| Solving a puzzle | 100 |
| Entering a trap | 60 |
| Offensive tool in the User-Agent (sqlmap, nuclei, ffuf...) | 60 |
| Callback domain (Interactsh, Burp Collaborator...) | 60 |
| Attack in the URL: SQL, file reading, XSS, SSRF, Log4Shell... | 25 for each different URL |
| Attack in the request body | 20 per type, 40 at most |
| No User-Agent | 15 |
| Headless browser | 15 |
| Every 12 different paths that return 404 | 15 |
| Probing a sensitive path your site does not have (`/wp-admin`, `/actuator`...) | 12 per path |
| Script client (curl, python-requests...) | 10 |
| Four different User-Agents from one address | 10 |

Points fade even while the address stays active. Signs worth 60 or more halve every 6 hours; the others, every 30 minutes.

**One broken link, or a text that talks about attacks, flags nobody.** Repeating the same weak sign adds nothing.

| Type in the panel | Meaning |
|---|---|
| `visitante` | Visitor: under 20 points |
| `sospechoso` | Suspect: 20 points or more, below the threshold |
| `escáner` | Scanner: reached the threshold |
| `agente` | Agent: used a fake credential, so it read and understood the content. It can be an AI or a person |

**Not inspected:** bodies over 64 KB or streamed, binary files and what travels through an open WebSocket. They go to your site untouched.

**If it flags somebody it should not**, add their address to `allowlist`. It also wears off with time, after 120 idle minutes or on restart.

## Reading the panel

- **Tokens servidos** (tokens served): an estimate, bytes divided by 3.5, for a single read. An agent usually spends more, because it resends its context every turn.
- **Nivel** (tier): how far into the maze it got, from 0 to 255.
- **Retenido** (held): time between being flagged and its last request.
- **Mismo operador que** (same operator as): another address that shares a credential, the maze cookie or a callback domain.

| Event | What happened |
|---|---|
| `marcado` | Passed the threshold |
| `señuelo` | Received fake content |
| `canary` | Used a fake credential. The most reliable alert |
| `puzle` | Solved a puzzle |
| `enlace` | Was joined with another address |

The local panel lives in memory and starts from zero on restart. The event file is kept.

**What to do about a `canary`:** that address is really attacking. Look in the logs of your site for what else it requested, review those points, and decide whether to block it in your firewall. Once blocked, it stops spending tokens and may come back from another address.

## Alerts and export

**Webhook.** A POST goes out the first time an attacker uses each credential:

```json
{
  "text": "Tarmaze: canary usado por 203.0.113.7. credencial de nivel 1 (claro) en GET /...",
  "event": { "n": 42, "t": "2027-01-02T10:00:00.000Z", "type": "canary", "ip": "203.0.113.7", "id": "a1b2c3d4e5", "detail": "..." }
}
```

It leaves from your server, without retries.

**Event file.** `events.jsonl`, in the data folder, holds one event per line and suits a SIEM. At 50 MB it becomes `events.jsonl.1`, replacing the previous one.

**JSON of the local panel:**

```bash
curl -s http://127.0.0.1:7340/api/state
```

With `ADMIN_TOKEN`, add `-u admin:YOUR_TOKEN`.

**Health of the cloud:** `https://panel.example.com/healthz` answers `{"ok":true}`.

## Maintenance

**Update.** Versions are listed on [GitHub](https://github.com/nachogarciaegea/tarmaze/releases). Read the notes before replacing `vX.Y.Z` with the new one.

| Installation | How |
|---|---|
| systemd | `git fetch --tags && git checkout vX.Y.Z && sudo bash deploy/install.sh` |
| Docker | `docker rm -f tarmaze`, then the same `docker run` with the new version number; the data stays in the volume |
| Panel | `git fetch --tags && git checkout vX.Y.Z`, then the same `docker compose ... up -d --build`. Update it before the agents: they are downloaded from it |
| Agent installed from the panel | Remove the container and repeat the `docker run`; the data stays in the volume |
| Cloudflare and middleware | Repeat `npm install https://panel.example.com/agent.tgz` and deploy |

Coming from 0.3.0, the points and the `X-Forwarded-For` header your site sees are different: read the [changelog](../CHANGELOG.md).

Decoys do not change on update while you keep the seed or the key, unless the new version changes the maze.

**Back up the agent.** Working alone, keep `seed.json`. If it is lost, the decoys change and credentials already handed out are no longer recognised. With a cloud panel, keep the key.

**Back up the panel.** It is not automatic. It can be done while running:

```bash
docker compose -f deploy/cloud.compose.yml exec cloud node -e "new (require('node:sqlite').DatabaseSync)('/app/data/tarmaze.db').exec(\"VACUUM INTO '/app/data/copy.db'\")"
docker compose -f deploy/cloud.compose.yml cp cloud:/app/data/copy.db ./copy.db
docker compose -f deploy/cloud.compose.yml exec cloud rm /app/data/copy.db
```

To restore, stop the service, replace `tarmaze.db` with the copy, delete `tarmaze.db-wal` and `tarmaze.db-shm`, and start it.

## Common problems

| What you see | Likely cause | Fix |
|---|---|---|
| `Bad gateway` (502) | Tarmaze cannot reach your site | Review `UPSTREAM`. With Docker, use `host.docker.internal` and check that the site accepts connections from outside `127.0.0.1` |
| Every visitor has the same address | `TRUST_PROXY` is too low | Set it to the number of proxies in front |
| The whole site fails when Tarmaze stops | You use the full proxy | Point your web server back at the original address, or move to traps only |
| Redirects or links to an internal address | Your site does not receive its domain | Pass `Host` in nginx and set `preserveHost` to `true` |
| Endless redirect to HTTPS | The original protocol is missing | Pass `X-Forwarded-Proto` in nginx |
| `/.env` returns your own 404 or 403 | Another rule or a CDN answers first | Review the nginx `location` blocks and the WAF |
| Decoys return 404 | The hourly cap was reached, or too many at once | Wait or raise `maxDecoyMBPerHour` |
| `429 rate_limited` inside the maze | The pacing of each attacker | Expected |
| `El panel escucha fuera de localhost` | The password is missing | Set `ADMIN_TOKEN` |
| 403 on the local panel | You use a name that is not localhost | Use the SSH tunnel, or set `ADMIN_TOKEN` |
| `clave rechazada` (key rejected) | Old or truncated key | Copy it whole or create another |
| `sin conexión con la nube` (no connection to the cloud) | The panel does not answer | Protection goes on; data is sent when it returns. Up to 2,000 events are kept |
| `Origen no permitido` in the panel | `PUBLIC_URL` differs from the address in the browser | Correct it |
| `EADDRINUSE` | The port is taken | Change `PORT` or close the other program |

To find out whether a problem comes from Tarmaze, remove its line from nginx or Caddy, or point them back at your site. It is immediate and no data is lost. With a cloud panel you can also switch off **Protección activa**.

## Security and privacy

- It does not replace fixing vulnerabilities.
- It never strikes back: it gives the model no orders, hands out no executable code and sends nobody to third parties.
- **Never expose the local panel to the internet.**
- Keep the seed and the keys private: they identify your decoys.
- Addresses, paths and User-Agents of suspicious clients are stored. IP addresses are personal data in the EU: say so in your privacy policy and decide how long to keep them. Paths include the URL parameters.
- The cloud does not receive request bodies.
- Put your scanners, monitoring and hired testers in the allowlist.
- If you run a bug bounty, say in the rules that decoys are in use.
- With a caching CDN in front, exclude the trap paths.

To report a security problem, read [SECURITY.md](../SECURITY.md).

## Uninstall

1. Remove the Tarmaze line from nginx or Caddy (with the full proxy, point them back at the original address) and reload it. Remove the bait too.
2. Stop Tarmaze:

| Installation | Command |
|---|---|
| systemd | `sudo bash deploy/install.sh --uninstall` |
| Docker | `docker rm -f tarmaze` |
| Panel | `docker compose -f deploy/cloud.compose.yml down` |
| Cloudflare | `npx wrangler delete` |
| Middleware | Remove `app.use(maze)`, `maze.snippet()` and `maze.robots()` |

Data is kept. With systemd it stays in `/var/lib/tarmaze`, `/opt/tarmaze`, `/etc/tarmaze` and `/etc/tarmaze.env`. With Docker it stays in the `tarmaze-data` volume; for the panel, `down -v` also deletes the data and cannot be undone.

## For developers

| Folder | Content |
|---|---|
| `src/` | Engine and the three connectors |
| `cloud/` | Cloud server and panel |
| `deploy/` | Installer and Docker |
| `demo/` | Sample shop and simulated attacker |
| `scripts/` | Audit, benchmark and Worker check |

| File in `src/` | What it does |
|---|---|
| `engine.js` | Decides whether a request passes or gets a decoy |
| `detect.js`, `traces.js` | Signs of attack and callback domains |
| `world.js`, `puzzles.js`, `mcp.js` | Maze, puzzles and decoy MCP server |
| `lexicon.js` | Vocabulary of each installation |
| `canary.js` | Signed credentials |
| `state.js` | Clients, points and events |
| `score.js` | Points and how they fade |
| `proxy.js`, `middleware.js`, `worker.js` | The three connectors |
| `front.js` | nginx and Caddy configuration for traps only |
| `sync.js` | Connection with the cloud |

| Command | What it checks |
|---|---|
| `npm test` | Tests |
| `npm run audit` | Looks for anything that gives the maze away |
| `npm run bench` | Delay a visitor notices |
| `npm run test:worker` | The Worker in Cloudflare's local runtime |
| `bash scripts/front-check.sh nginx` | Traps only with a real nginx or Caddy (Linux and Docker) |

The rules for contributing are in [CONTRIBUTING.md](../CONTRIBUTING.md).
