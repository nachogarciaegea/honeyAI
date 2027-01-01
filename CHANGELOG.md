# Changelog

## 0.4.0

**The project is now called Tarmaze.** It was honeyAI; other products already use that name. Nothing else changes. Old links to the repository redirect.

If you installed it under the old name, run the old `deploy/install.sh --uninstall` first, install again, and then use the new names:

| Before | Now |
|---|---|
| `HONEYAI_KEY`, `HONEYAI_CLOUD`, `HONEYAI_CONFIG` | `TARMAZE_KEY`, `TARMAZE_CLOUD`, `TARMAZE_CONFIG` |
| `/etc/honeyai/`, `/etc/honeyai.env` | `/etc/tarmaze/`, `/etc/tarmaze.env` |
| `/opt/honeyai`, `/var/lib/honeyai` | `/opt/tarmaze`, `/var/lib/tarmaze` |
| `import { honeyai } from 'honeyai'` | `import { tarmaze } from 'tarmaze'` |
| `honeyai.db` in the panel's data folder | `tarmaze.db` (rename the file to keep accounts and history) |
| Site keys starting with `hny_` | Keys starting with `tmz_`: create a new one for each site |

Decoys change, except in installations without a panel that keep their `seed.json`.

## 0.3.1

**Update if you run 0.3.0 or older.** An independent review found serious flaws in the full proxy. Each one now has a test in `test/regress.test.js`.

Security
- One 64 KB request could block the process, and the site behind it, for about a second.
- A client could make Tarmaze drop `Content-Length`, so a request body reached the site as new, uninspected requests (request smuggling).
- Long callback names and User-Agents stayed in memory until the process ran out of it.
- `Upgrade: websocket` skipped the traps and opened a tunnel to the site even if the site had not accepted it.
- Anybody could lock the owner of an email out of the cloud panel with ten wrong passwords.

Real visitors
- Saving a text that mentions an attack twice no longer gets a decoy instead of being saved. Writes always reach the site.
- Normal WordPress use and repeated broken links no longer add up to an attacker. Points fade with time.
- The site receives `X-Forwarded-For` exactly as your web server sent it. **If you raised your app's trusted proxy count by one for Tarmaze, lower it again.**
- A GET is retried if the site had just closed the reused connection. Event streams start at once.
- Worker: a slow panel no longer delays the first visit by up to 8 seconds.
- Stopping the service lets current requests finish.

New
- **Traps-only mode**, now the recommended one: nginx or Caddy keeps serving the site and sends only the trap paths. `deploy/install.sh --traps`, `tarmaze --traps`, `tarmaze config nginx|caddy`.

## 0.3.0

First public version.
