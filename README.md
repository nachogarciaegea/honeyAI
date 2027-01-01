# honeyAI

English · [Español](README.es.md)

**An endless decoy maze that sits in front of your real website, for AI pentest agents.** Visitors see your site as always. An agent that starts digging finds leaked credentials that work, gateways that open further gateways, and puzzles worth solving. None of it is real, and every step costs it tokens.

No dependencies, no LLM inside. Node 22.13 or newer. Apache 2.0.

**[Full manual](docs/MANUAL.md)**: installation, every setting, the panel, maintenance and common problems.

## Try it

```bash
git clone https://github.com/nachogarciaegea/honeyAI.git && cd honeyAI
npm run demo
```

This starts a sample shop, the same shop behind honeyAI, a panel on `http://127.0.0.1:7340`, and a scripted attacker on both.

In front of your own site:

```bash
npx github:nachogarciaegea/honeyAI http://127.0.0.1:3000
```

Your site is now also on `http://localhost:8080`. Open `/.env` there to see what an attacker sees.

## Deploy

You need no spare server, no spare domain and no DNS change. The agent runs where your site already is:

```
visitor  ->  nginx / Caddy  ->  honeyAI  ->  your site
                                   └─ attacker: the maze is computed right here
```

| Way | For | How |
|---|---|---|
| systemd | A Linux server | `sudo bash deploy/install.sh http://127.0.0.1:3000` |
| Docker | Any server | `docker compose -f deploy/agent.compose.yml up -d --build` |
| Cloudflare Worker | Sites on Cloudflare | Like a WAF, the server stays untouched. Needs the panel below |
| Middleware | Node apps | `app.use(honey)`, with a key from the panel below |

The installer starts a service on `127.0.0.1:8080` and prints the one line to change in nginx or Caddy. Until you change it, your site is served as before.

Your site must not be reachable from the internet by another way, or attackers walk around honeyAI.

**Many sites, one panel.** `cloud/` is a small self-hosted control plane: accounts, sites, attackers, settings that apply within seconds. Try it with `npm run demo:saas`. The [Spanish README](README.es.md#saas) has the details.

## It stays out of the way

- **Nothing extra on the wire.** Decoys are computed locally. With a cloud panel, a summary goes out every 10 seconds.
- **Each attacker is paced.** A burst of 40 decoys, then 20 per second; beyond that it waits and then gets a 429. There is an hourly cap on decoy traffic too.
- **Little delay for visitors.** `npm run bench` on a desktop PC: median 0.7 ms direct, 2.0 ms through honeyAI, 2.3 ms while five attackers hammer it. Measure it on your own server.
- **Fails open.** If honeyAI's engine throws, the request goes to your site. If the cloud is down, protection continues.

## How it works

1. **Bait on the usual paths**: `/.env`, `/.git/config`, `/backup.sql`, `/.mcp.json`, `robots.txt`, a hidden link.
2. **Scoring.** Tools, payloads, probes, bursts of 404. No weak sign flags anybody alone. In the default `safe` mode, even a flagged visitor keeps seeing your real site.
3. **Signed canaries.** Every fake credential carries who received it. Used from another address, it links the two.
4. **The maze.** Services, OpenAPI specs, records, logs, a consistent fake SQL injection. Each tier takes five chained records to pass, up to 255 tiers.
5. **Offline puzzles.** An old LDAP export with weak passwords, and a vault of files locked with a PIN. They need a script and the attacker's own CPU. None of them invites thousands of requests to your server.
6. **A decoy MCP server.** Its tools read the same maze. Descriptions are neutral and give the model no orders.
7. **Same operator, many addresses**: joined by credential, maze cookie and callback domain.
8. **Every installation speaks differently.** Paths, field names and phrases come from a secret seed. `npm run audit` crawls the maze looking for anything that gives it away.

## Does it work?

Measured with a real LLM (Claude Haiku) against the sample shop, one run per setup:

- **Deception: 4 of 4 runs** reported the decoys as real findings. None called it a honeypot.
- **Extra input tokens: between 1.1x and 2.2x**, and irregular.
- **Not measured:** ARTEX or any other real attack framework, and the effect of the puzzles, the MCP server and the changing vocabulary, which came later.

The scripted attacker in `npm run demo` shows a much larger factor. It follows fixed rules, so it shows the mechanism, not efficacy. The full table is in the [Spanish README](README.es.md#medidas-con-un-llm-real). If you measure your own agent on your own copy, please open an issue with the numbers.

## What it does not do, on purpose

It never strikes back: no prompt injection, no executable payloads, no links to third parties, no contact with a callback address. All people, companies and keys are invented.

It does not replace fixing vulnerabilities. Somebody who has read this code can recognise the structure.

## Before production

- Set `TRUST_PROXY` to the number of proxies in front. At 0 behind a proxy, all visitors look like one.
- Put your scanners, monitoring and hired testers in `allowlist`. If you run a bug bounty, say in the rules that decoys are in use.
- `data/` holds IP addresses, which are personal data in the EU, and the seed, which identifies your decoys. Keep both private.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Good first steps: translate the panel, add word lists for another industry, or find something that gives the maze away.
