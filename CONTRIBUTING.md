# Contributing

Issues and pull requests are welcome, in English or Spanish. For something big, open an issue first.

## Rules of the project

- **The real site comes first.** When in doubt, a request passes. A write (POST, PUT) is never swapped for a decoy on a real path. A false positive costs more than a missed attacker.
- **No dependencies, no LLM inside.**
- **No striking back.** No prompt injection, no executable payloads, no contact with the attacker or with third parties.
- **No load on the host.** A puzzle must be solvable offline. Nothing may invite thousands of requests.
- **Deterministic.** The same URL always gives the same answer: agents test twice.
- **Nothing searchable.** A new word in a decoy goes through `src/lexicon.js`, a new sentence through `say()`.
- **Invented data only.** Never copy a real system, company or person.

## Before you send it

```bash
npm test
npm run audit
npm run bench    # if you touched the proxy or the engine
```

Only let an attack agent loose on your own copy. Do not post addresses, logs or screenshots of a running installation.

## Ideas

- Panel in English and other languages (`cloud/public/app.js`, `src/dashboard.html`)
- Word lists per industry: health, education, games
- Interceptors for nginx `auth_request`, Traefik, PHP, Python
- Measurements with other models and agents
- Export of attackers as STIX or CSV

Contributions are under the licence of the project, [Apache 2.0](LICENSE).
