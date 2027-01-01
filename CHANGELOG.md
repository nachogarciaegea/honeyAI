# Changelog

## 0.3.1

**Update if you run 0.3.0 or older.** An independent review found serious flaws in the full proxy. Each one now has a test in `test/regress.test.js`.

Security
- One 64 KB request could block the process, and the site behind it, for about a second.
- A client could make honeyAI drop `Content-Length`, so a request body reached the site as new, uninspected requests (request smuggling).
- Long callback names and User-Agents stayed in memory until the process ran out of it.
- `Upgrade: websocket` skipped the traps and opened a tunnel to the site even if the site had not accepted it.
- Anybody could lock the owner of an email out of the cloud panel with ten wrong passwords.

Real visitors
- Saving a text that mentions an attack twice no longer gets a decoy instead of being saved. Writes always reach the site.
- Normal WordPress use and repeated broken links no longer add up to an attacker. Points fade with time.
- The site receives `X-Forwarded-For` exactly as your web server sent it. **If you raised your app's trusted proxy count by one for honeyAI, lower it again.**
- A GET is retried if the site had just closed the reused connection. Event streams start at once.
- Worker: a slow panel no longer delays the first visit by up to 8 seconds.
- Stopping the service lets current requests finish.

New
- **Traps-only mode**, now the recommended one: nginx or Caddy keeps serving the site and sends only the trap paths. `deploy/install.sh --traps`, `honeyai --traps`, `honeyai config nginx|caddy`.

## 0.3.0

First public version.
