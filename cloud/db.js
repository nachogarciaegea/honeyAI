import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orgs (id TEXT PRIMARY KEY, name TEXT NOT NULL, max_sites INTEGER NOT NULL DEFAULT 25, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, email TEXT NOT NULL UNIQUE, pass TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, name TEXT NOT NULL, domain TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE, settings TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sites_org ON sites(org_id);
CREATE TABLE IF NOT EXISTS agents (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, id TEXT NOT NULL, kind TEXT NOT NULL, version TEXT NOT NULL,
  last_batch TEXT, seen_at INTEGER NOT NULL, PRIMARY KEY (site_id, id));
CREATE TABLE IF NOT EXISTS attackers (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, ip TEXT NOT NULL, tag TEXT NOT NULL, kind TEXT NOT NULL, score INTEGER NOT NULL,
  depth INTEGER NOT NULL, reasons TEXT NOT NULL, linked TEXT NOT NULL, held_ms INTEGER NOT NULL, requests INTEGER NOT NULL, decoys INTEGER NOT NULL,
  bytes INTEGER NOT NULL, canary_hits INTEGER NOT NULL, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL, PRIMARY KEY (site_id, ip));
CREATE INDEX IF NOT EXISTS attackers_last ON attackers(site_id, last_at);
CREATE TABLE IF NOT EXISTS events (
  n INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, at INTEGER NOT NULL,
  type TEXT NOT NULL, ip TEXT NOT NULL, detail TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS events_site ON events(site_id, n);
CREATE TABLE IF NOT EXISTS metrics (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, hour INTEGER NOT NULL, requests INTEGER NOT NULL, decoys INTEGER NOT NULL,
  bytes INTEGER NOT NULL, canary_hits INTEGER NOT NULL, PRIMARY KEY (site_id, hour));
`;
const KEEP_EVENTS = 20_000, KEEP_DAYS = 90, KEEP_ATTACKERS = 5000;

export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;' + SCHEMA);
  const cache = new Map();
  const q = (sql) => { let s = cache.get(sql); if (!s) cache.set(sql, (s = db.prepare(sql))); return s; };
  return {
    get: (sql, ...p) => q(sql).get(...p), all: (sql, ...p) => q(sql).all(...p), run: (sql, ...p) => q(sql).run(...p),
    tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    prune(now = Date.now()) {
      this.run('DELETE FROM sessions WHERE expires_at < ?', now);
      const old = now - KEEP_DAYS * 86400_000;
      this.run('DELETE FROM events WHERE at < ?', old); this.run('DELETE FROM attackers WHERE last_at < ?', old);
      this.run('DELETE FROM metrics WHERE hour < ?', Math.floor(old / 3600_000)); this.run('DELETE FROM agents WHERE seen_at < ?', now - 7 * 86400_000);
      for (const s of this.all('SELECT id FROM sites')) this.run('DELETE FROM events WHERE site_id = ? AND n <= (SELECT n FROM events WHERE site_id = ? ORDER BY n DESC LIMIT 1 OFFSET ?)', s.id, s.id, KEEP_EVENTS);
      for (const s of this.all('SELECT id FROM sites')) this.run('DELETE FROM attackers WHERE site_id = ? AND rowid NOT IN (SELECT rowid FROM attackers WHERE site_id = ? ORDER BY last_at DESC LIMIT ?)', s.id, s.id, KEEP_ATTACKERS);
    },
    close: () => db.close(),
  };
}
