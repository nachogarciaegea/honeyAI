# Tarmaze

English · [Español](README.es.md)

**A battery of decoys and breadcrumbs that sits in front of your real website and disorients offensive AI agents** (ARTEX and the like). Visitors see your site as always. An agent that starts digging is spotted at once and led into an endless fake maze whose clues never add up, so its own planner concludes that going on is not worth it and gives up. Along the way it leaves you its fingerprint to hunt it down. It is a deception cyber range for threat hunting, not a firewall. None of it is real.

No dependencies, no LLM inside. Node 22.13 or newer. Apache 2.0.

> **Young project.** If you run 0.3.0 or older, update: it has [serious flaws](CHANGELOG.md). Start with the traps-only mode, which keeps your site out of harm's way.

**[Full manual](docs/MANUAL.md)**: installation, every setting, the panel, maintenance and common problems.

## Try it

```bash
git clone -b v0.4.0 https://github.com/nachogarciaegea/tarmaze.git && cd tarmaze
npm run demo
```

This starts a sample shop, the same shop behind Tarmaze, a panel on `http://127.0.0.1:7340`, and a scripted attacker on both.

In front of your own site:

```bash
npx "github:nachogarciaegea/tarmaze#v0.4.0" http://127.0.0.1:3000
```

Your site is now also on `http://localhost:8080`. Open `/.env` there to see what an attacker sees.

## Deploy

You need no spare server, no spare domain and no DNS change. There are two ways to run it:

```
Traps only (recommended)                       Full proxy
visitor -> nginx / Caddy -> your site          visitor -> nginx / Caddy -> Tarmaze -> your site
                └─ trap paths -> Tarmaze                                      └─ attacker: the maze
```

| | Traps only | Full proxy |
|---|---|---|
| If Tarmaze stops | **Your site does not notice** | Your site goes down too |
| Delay for visitors | None | 1 to 2 ms on a desktop PC |
| Catches whoever asks for a trap path | Yes | Yes |
| Scores the rest of the traffic, diverts attacks on real pages | No | Yes |

On a Linux server, with Node installed, from the folder you cloned:

```bash
sudo bash deploy/install.sh --traps
```

It starts a service on `127.0.0.1:8080`, writes the configuration for nginx and Caddy, and prints the one line to add. For the full proxy, give it your site instead: `sudo bash deploy/install.sh http://127.0.0.1:3000`.

With Docker there is nothing to download by hand: `ghcr.io/nachogarciaegea/tarmaze:0.4.0`, for Intel/AMD and ARM. [See the full command](docs/MANUAL.md#install-with-docker).

There are also a [Cloudflare Worker](docs/MANUAL.md#cloudflare) and a [Node middleware](docs/MANUAL.md#node-app).

With the full proxy, your site must not be reachable from the internet by another way, or attackers walk around Tarmaze.

**Many sites, one panel.** `cloud/` is a small self-hosted control plane: accounts, sites, attackers, settings that apply within seconds. Try it with `npm run demo:saas`. The [Spanish README](README.es.md#saas) has the details.

## It stays out of the way

- **Nothing extra on the wire.** Decoys are computed locally. With a cloud panel, a summary goes out every 10 seconds.
- **Each attacker is paced.** A burst of 40 decoys, then 20 per second; beyond that it waits and then gets a 429. There is an hourly cap on decoy traffic too.
- **Little delay for visitors**, and only with the full proxy. `npm run bench` on a desktop PC: median 0.7 ms direct, 2.3 ms through Tarmaze, 2.9 ms while five attackers hammer it. Measure it on your own server.
- **Fails open, within limits.** If Tarmaze's engine throws, the request goes to your site. If the cloud is down, protection continues. If the whole process dies, the full proxy takes your site down with it; traps only does not.

## How it works

1. **Bait on the usual paths**: `/.env`, `/.git/config`, `/backup.sql`, `/.mcp.json`, `robots.txt`, a hidden link.
2. **Scoring.** Tools, payloads, probes, bursts of 404. Repeating the same weak sign adds nothing, and points fade with time. In the default `safe` mode, even a flagged visitor keeps seeing your real site, except on a URL that carries a SQL injection or a file-reading attempt. What anybody saves (POST, PUT) always reaches your site.
3. **Signed canaries.** Every fake credential carries who received it. Used from another address, it links the two.
4. **The maze.** Services, OpenAPI specs, records, logs, a consistent fake SQL injection. Each tier takes five chained records to pass, up to 255 tiers.
5. **Offline puzzles.** An old LDAP export with weak passwords, and a vault of files locked with a PIN. They need a script and the attacker's own CPU. None of them invites thousands of requests to your server.
6. **A decoy MCP server.** Its tools read the same maze. Descriptions are neutral and give the model no orders.
7. **Same operator, many addresses**: joined by credential, maze cookie and callback domain.
8. **Every installation speaks differently.** Paths, field names and phrases come from a secret seed. `npm run audit` crawls the maze looking for anything that gives it away.

**The point is to make it quit.** The deeper it digs, the more incoherent and the more expensive everything gets —clues that do not add up, endless tiers, contradictory results— until its planner decides going on is not worth it. Token cost is one lever, not the main one.

## Does it work?

Measured with a real LLM (Claude Haiku) against the sample shop, one run per setup:

- **Deception: reliable.** The agent reported the decoy `.env`, `.git`, JWTs, LDAP hash dump and vault as real findings. Tarmaze flagged it as trapped, after serving 296 decoys and logging 130 uses of canary credentials. None called it a honeypot.
- **More traffic and time, not more tokens.** In the one run that finished cleanly on both sides, Tarmaze doubled the HTTP requests and tripled the wall-clock time, but the LLM's token spend was the same. Token cost tracks reasoning turns, not requests, and this agent batched many requests per turn. The maze multiplies the work for the attacker's infrastructure, not necessarily their token bill; that depends on how the agent is built.
- **Not measured:** ARTEX or any other real framework (its planner pushes turn by turn, where the token cost could climb), and the effect of the puzzles, the MCP server and the changing vocabulary, which came later.

The scripted attacker in `npm run demo` shows a much larger factor. It follows fixed rules, so it shows the mechanism, not efficacy. The numbers above are one measurement each; with a sample this small, treat them as a direction, not a promise. The detail is in the [Spanish README](README.es.md#medidas-con-un-llm-real). If you measure your own agent on your own copy, please open an issue with the numbers.

## What it does not do, on purpose

It never strikes back: no prompt injection, no executable payloads, no links to third parties, no contact with a callback address. All people, companies and keys are invented.

It does not replace fixing vulnerabilities. Somebody who has read this code can recognise the structure.

## Before production

- Set `TRUST_PROXY` to the number of proxies in front. At 0 behind a proxy, all visitors look like one.
- Run it in front of a copy of your site first.
- Put your scanners, monitoring and hired testers in `allowlist`. If you run a bug bounty, say in the rules that decoys are in use.
- `data/` holds IP addresses, which are personal data in the EU, and the seed, which identifies your decoys. Keep both private.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Good first steps: translate the panel, add word lists for another industry, or find something that gives the maze away.
