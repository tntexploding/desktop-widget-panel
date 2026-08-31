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

function deviceFromRow(row, now = new Date()) {
  if (!row) return null;
  const status = row.revokedAt
    ? 'revoked'
    : Date.parse(row.expiresAt) <= now.getTime() ? 'expired' : 'active';
  return {
    id: row.id,
    name: row.name,
    status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt || undefined,
    lastSeenAt: row.lastSeenAt || undefined,
  };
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
      CREATE TABLE IF NOT EXISTS relay_devices (
        device_id TEXT PRIMARY KEY,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        last_seen_at TEXT
      );
      CREATE INDEX IF NOT EXISTS relay_devices_token_hash
        ON relay_devices(token_hash);
      CREATE INDEX IF NOT EXISTS relay_devices_updated_at
        ON relay_devices(updated_at DESC);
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
    this.listDevicesStatement = this.database.prepare(`
      SELECT device_id AS id, name, created_at AS createdAt, updated_at AS updatedAt,
        expires_at AS expiresAt, revoked_at AS revokedAt, last_seen_at AS lastSeenAt
      FROM relay_devices ORDER BY created_at DESC
    `);
    this.findDeviceStatement = this.database.prepare(`
      SELECT device_id AS id, name, created_at AS createdAt, updated_at AS updatedAt,
        expires_at AS expiresAt, revoked_at AS revokedAt, last_seen_at AS lastSeenAt
      FROM relay_devices WHERE device_id = ?
    `);
    this.findDeviceByTokenStatement = this.database.prepare(`
      SELECT device_id AS id, name, token_hash AS tokenHash, created_at AS createdAt,
        updated_at AS updatedAt, expires_at AS expiresAt, revoked_at AS revokedAt,
        last_seen_at AS lastSeenAt
      FROM relay_devices WHERE token_hash = ?
    `);
    this.insertDeviceStatement = this.database.prepare(`
      INSERT INTO relay_devices(device_id, name, token_hash, created_at, updated_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    this.rotateDeviceStatement = this.database.prepare(`
      UPDATE relay_devices
      SET token_hash = ?, updated_at = ?, expires_at = ?, revoked_at = NULL
      WHERE device_id = ?
    `);
    this.revokeDeviceStatement = this.database.prepare(`
      UPDATE relay_devices SET revoked_at = ?, updated_at = ?
      WHERE device_id = ? AND revoked_at IS NULL
    `);
    this.touchDeviceStatement = this.database.prepare(`
      UPDATE relay_devices SET last_seen_at = ?
      WHERE device_id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)
    `);
    this.countDevicesStatement = this.database.prepare('SELECT COUNT(*) AS count FROM relay_devices');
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

  listDevices(now = new Date()) {
    return this.listDevicesStatement.all().map((row) => deviceFromRow(row, now));
  }

  deviceCount() {
    return Number(this.countDevicesStatement.get().count);
  }

  createDevice({ id, name, tokenHash, createdAt, expiresAt }, now = new Date(createdAt)) {
    this.insertDeviceStatement.run(id, name, tokenHash, createdAt, createdAt, expiresAt);
    return deviceFromRow(this.findDeviceStatement.get(id), now);
  }

  findDeviceByTokenHash(tokenHash, now = new Date()) {
    const row = this.findDeviceByTokenStatement.get(tokenHash);
    if (!row) return null;
    return { ...deviceFromRow(row, now), tokenHash: row.tokenHash };
  }

  rotateDeviceCredential(id, tokenHash, updatedAt, expiresAt, now = new Date(updatedAt)) {
    const result = this.rotateDeviceStatement.run(tokenHash, updatedAt, expiresAt, id);
    if (Number(result.changes) !== 1) return null;
    return deviceFromRow(this.findDeviceStatement.get(id), now);
  }

  revokeDevice(id, revokedAt, now = new Date(revokedAt)) {
    const existing = this.findDeviceStatement.get(id);
    if (!existing) return null;
    this.revokeDeviceStatement.run(revokedAt, revokedAt, id);
    return deviceFromRow(this.findDeviceStatement.get(id), now);
  }

  touchDevice(id, seenAt) {
    const cutoff = new Date(new Date(seenAt).getTime() - 60_000).toISOString();
    this.touchDeviceStatement.run(seenAt, id, cutoff);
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

module.exports = { BriefStore, deviceFromRow, stableStringify, snapshotEtag };
