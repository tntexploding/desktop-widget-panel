const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const fields = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${fields.join(',')}}`;
  }
  return JSON.stringify(value);
}

function snapshotEtag(serialized) {
  return `sha256-${crypto.createHash('sha256').update(serialized).digest('hex')}`;
}

class BriefStore {
  constructor(databasePath, retentionCount = 24) {
    this.databasePath = databasePath;
    this.retentionCount = Math.max(1, Math.min(1000, Math.trunc(retentionCount) || 24));
    if (databasePath !== ':memory:') fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    this.database = new DatabaseSync(databasePath);
    if (databasePath !== ':memory:') fs.chmodSync(databasePath, 0o600);
    this.database.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS brief_snapshots (
        revision INTEGER PRIMARY KEY AUTOINCREMENT,
        etag TEXT NOT NULL UNIQUE,
        generated_at TEXT NOT NULL,
        received_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS brief_snapshots_received_at
        ON brief_snapshots(received_at DESC);
    `);
    this.findByEtagStatement = this.database.prepare(`
      SELECT revision, etag, generated_at AS generatedAt, received_at AS receivedAt, payload
      FROM brief_snapshots WHERE etag = ?
    `);
    this.insertStatement = this.database.prepare(`
      INSERT INTO brief_snapshots(etag, generated_at, received_at, payload) VALUES (?, ?, ?, ?)
    `);
    this.latestStatement = this.database.prepare(`
      SELECT revision, etag, generated_at AS generatedAt, received_at AS receivedAt, payload
      FROM brief_snapshots ORDER BY revision DESC LIMIT 1
    `);
    this.trimStatement = this.database.prepare(`
      DELETE FROM brief_snapshots
      WHERE revision NOT IN (
        SELECT revision FROM brief_snapshots ORDER BY revision DESC LIMIT ?
      )
    `);
    this.countStatement = this.database.prepare('SELECT COUNT(*) AS count FROM brief_snapshots');
  }

  save(snapshot, receivedAt) {
    const serialized = stableStringify(snapshot);
    const etag = snapshotEtag(serialized);
    const existing = this.findByEtagStatement.get(etag);
    if (existing) return { ...existing, snapshot: JSON.parse(existing.payload), created: false };

    this.database.exec('BEGIN IMMEDIATE');
    try {
      const result = this.insertStatement.run(etag, snapshot.generatedAt, receivedAt, serialized);
      this.trimStatement.run(this.retentionCount);
      this.database.exec('COMMIT');
      return {
        revision: Number(result.lastInsertRowid),
        etag,
        generatedAt: snapshot.generatedAt,
        receivedAt,
        snapshot,
        created: true,
      };
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  latest() {
    const row = this.latestStatement.get();
    if (!row) return null;
    return { ...row, snapshot: JSON.parse(row.payload) };
  }

  health() {
    const row = this.countStatement.get();
    const latest = this.latestStatement.get();
    return {
      snapshotCount: Number(row.count),
      latestRevision: latest ? Number(latest.revision) : null,
    };
  }

  close() {
    this.database.close();
  }
}

module.exports = { BriefStore, stableStringify, snapshotEtag };
