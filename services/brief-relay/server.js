const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const { URL } = require('node:url');

const { createBriefValidator } = require('./contract');
const { BriefStore, snapshotEtag, stableStringify } = require('./storage');

const TOKEN_PATTERN = /^[A-Za-z0-9._~+\/-]+={0,2}$/;
const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DEVICE_TOKEN_PATTERN = /^dcv1\.[0-9a-f-]{36}\.[A-Za-z0-9_-]{43}$/;
const DEFAULT_MAX_SNAPSHOT_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
const DEFAULT_DEVICE_TTL_DAYS = 90;
const DEFAULT_CLIENT_STALE_AFTER_MS = 15 * 60 * 1000;

class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, Math.trunc(parsed)));
}

function loadServerConfig(environment = process.env) {
  const config = {
    host: String(environment.BRIEF_RELAY_HOST || '0.0.0.0'),
    port: boundedInteger(environment.BRIEF_RELAY_PORT || environment.PORT, 8787, 1, 65535),
    databasePath: path.resolve(environment.BRIEF_RELAY_DB_PATH || path.join(__dirname, 'data', 'brief-relay.sqlite')),
    schemaPath: path.resolve(environment.BRIEF_RELAY_SCHEMA_PATH || path.join(__dirname, '..', '..', 'docs', 'schemas', 'assistant-brief-v1.schema.json')),
    writeToken: String(environment.BRIEF_RELAY_WRITE_TOKEN || '').trim(),
    readToken: String(environment.BRIEF_RELAY_READ_TOKEN || '').trim(),
    retentionCount: boundedInteger(environment.BRIEF_RELAY_RETENTION_COUNT, 24, 1, 1000),
    maxDevices: boundedInteger(environment.BRIEF_RELAY_MAX_DEVICES, 64, 1, 256),
    defaultDeviceTtlDays: boundedInteger(environment.BRIEF_RELAY_DEVICE_TTL_DAYS, DEFAULT_DEVICE_TTL_DAYS, 1, 365),
    clientStaleAfterMs: boundedInteger(environment.BRIEF_RELAY_CLIENT_STALE_AFTER_MS, DEFAULT_CLIENT_STALE_AFTER_MS, 60000, 604800000),
    maxBodyBytes: boundedInteger(environment.BRIEF_RELAY_MAX_BODY_BYTES, 262144, 16384, 1048576),
    maxSnapshotAgeMs: boundedInteger(environment.BRIEF_RELAY_MAX_SNAPSHOT_AGE_MS, DEFAULT_MAX_SNAPSHOT_AGE_MS, 300000, 2592000000),
    futureToleranceMs: boundedInteger(environment.BRIEF_RELAY_FUTURE_TOLERANCE_MS, DEFAULT_FUTURE_TOLERANCE_MS, 0, 3600000),
    allowedOrigin: String(environment.BRIEF_RELAY_ALLOWED_ORIGIN || '').trim(),
  };
  validateServerConfig(config);
  return config;
}

function validateServerConfig(config) {
  for (const [name, token] of [['BRIEF_RELAY_WRITE_TOKEN', config.writeToken]]) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 512
      || !TOKEN_PATTERN.test(token) || /^replace-with-/i.test(token)) {
      throw new Error(`${name} must contain 32 to 512 bearer-token-safe characters`);
    }
  }
  if (config.readToken) {
    if (typeof config.readToken !== 'string' || config.readToken.length < 32 || config.readToken.length > 512
      || !TOKEN_PATTERN.test(config.readToken) || /^replace-with-/i.test(config.readToken)) {
      throw new Error('BRIEF_RELAY_READ_TOKEN must be empty or contain 32 to 512 bearer-token-safe characters');
    }
    if (config.writeToken === config.readToken) throw new Error('Read and write tokens must be different');
  }
  if (config.allowedOrigin) {
    const origin = new URL(config.allowedOrigin);
    if (origin.origin !== config.allowedOrigin || !['http:', 'https:'].includes(origin.protocol)) {
      throw new Error('BRIEF_RELAY_ALLOWED_ORIGIN must be an exact HTTP(S) origin');
    }
  }
}

function tokenMatches(received, expected) {
  const left = Buffer.from(received || '');
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function requireBearerToken(request, expected) {
  const header = request.headers.authorization || '';
  const match = /^Bearer ([^\s]+)$/.exec(header);
  if (!match || !tokenMatches(match[1], expected)) {
    throw new HttpError(401, 'unauthorized', 'A valid bearer token is required');
  }
}

function bearerToken(request) {
  const match = /^Bearer ([^\s]+)$/.exec(request.headers.authorization || '');
  return match?.[1] || '';
}

function deviceTokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function createDeviceCredential(deviceId) {
  return `dcv1.${deviceId}.${crypto.randomBytes(32).toString('base64url')}`;
}

function cleanDeviceName(value) {
  if (typeof value !== 'string') return '';
  const name = value.normalize('NFKC').trim();
  if (!name || Array.from(name).length > 64 || /[\u0000-\u001f\u007f]/.test(name)) return '';
  return name;
}

function deviceExpiry(now, days) {
  return new Date(now.getTime() + days * 86400000).toISOString();
}

function requestDeviceTtlDays(value, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1 || value > 365) {
    throw new HttpError(422, 'invalid_device_ttl', 'Device credential lifetime must be an integer from 1 to 365 days');
  }
  return value;
}

function corsHeaders(request, allowedOrigin) {
  if (!allowedOrigin) return {};
  if (request.headers.origin !== allowedOrigin) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-None-Match',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Expose-Headers': 'ETag, X-Brief-Revision, X-Brief-Received-At, X-Brief-Stale-After, X-Device-Id, X-Device-Expires-At, X-Relay-Time',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

function sendJson(response, status, body, extraHeaders = {}) {
  const payload = Buffer.from(JSON.stringify(body));
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  response.end(payload);
}

function sendEmpty(response, status, extraHeaders = {}) {
  response.writeHead(status, {
    'Content-Length': '0',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  response.end();
}

function readRequestBody(request, limit) {
  const declaredLength = Number(request.headers['content-length']);
  if (Number.isFinite(declaredLength) && declaredLength > limit) {
    request.resume();
    throw new HttpError(413, 'payload_too_large', `Request body exceeds ${limit} bytes`);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    request.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        reject(new HttpError(413, 'payload_too_large', `Request body exceeds ${limit} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      if (!settled) resolve(Buffer.concat(chunks).toString('utf8'));
    });
    request.on('error', (error) => {
      if (!settled) reject(error);
    });
  });
}

function quotedEtag(etag) {
  return `"${etag}"`;
}

function authenticateReadDevice(request, config, store, currentTime) {
  const token = bearerToken(request);
  if (!token) throw new HttpError(401, 'unauthorized', 'A valid device bearer token is required');
  if (config.readToken && tokenMatches(token, config.readToken)) {
    return { id: 'legacy', name: 'Legacy shared reader', status: 'active' };
  }
  if (!DEVICE_TOKEN_PATTERN.test(token)) {
    throw new HttpError(401, 'unauthorized', 'A valid device bearer token is required');
  }
  const device = store.findDeviceByTokenHash(deviceTokenHash(token), currentTime);
  if (!device) throw new HttpError(401, 'unauthorized', 'A valid device bearer token is required');
  if (device.status === 'revoked') throw new HttpError(401, 'device_revoked', 'This device credential has been revoked');
  if (device.status === 'expired') throw new HttpError(401, 'device_credential_expired', 'This device credential has expired');
  return device;
}

function deviceResponse(device) {
  return {
    id: device.id,
    name: device.name,
    status: device.status,
    createdAt: device.createdAt,
    updatedAt: device.updatedAt,
    expiresAt: device.expiresAt,
    ...(device.revokedAt ? { revokedAt: device.revokedAt } : {}),
    ...(device.lastSeenAt ? { lastSeenAt: device.lastSeenAt } : {}),
  };
}

function createRelayServer(config, dependencies = {}) {
  validateServerConfig(config);
  const validator = createBriefValidator(config.schemaPath);
  const store = new BriefStore(config.databasePath, config.retentionCount);
  const now = dependencies.now || (() => new Date());
  const maxSnapshotAgeMs = boundedInteger(config.maxSnapshotAgeMs, DEFAULT_MAX_SNAPSHOT_AGE_MS, 300000, 2592000000);
  const futureToleranceMs = boundedInteger(config.futureToleranceMs, DEFAULT_FUTURE_TOLERANCE_MS, 0, 3600000);
  const maxBodyBytes = boundedInteger(config.maxBodyBytes, 262144, 16384, 1048576);
  const maxDevices = boundedInteger(config.maxDevices, 64, 1, 256);
  const defaultDeviceTtlDays = boundedInteger(config.defaultDeviceTtlDays, DEFAULT_DEVICE_TTL_DAYS, 1, 365);
  const clientStaleAfterMs = boundedInteger(config.clientStaleAfterMs, DEFAULT_CLIENT_STALE_AFTER_MS, 60000, 604800000);

  const server = http.createServer(async (request, response) => {
    const cors = corsHeaders(request, config.allowedOrigin);
    try {
      let requestUrl;
      try {
        requestUrl = new URL(request.url || '/', 'http://brief-relay.local');
      } catch {
        throw new HttpError(400, 'invalid_request_target', 'Request target is invalid');
      }
      if (request.method === 'OPTIONS') {
        if (!config.allowedOrigin || request.headers.origin !== config.allowedOrigin) {
          throw new HttpError(403, 'origin_not_allowed', 'This browser origin is not allowed');
        }
        sendEmpty(response, 204, cors);
        return;
      }

      if (requestUrl.pathname === '/healthz') {
        if (request.method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Only GET is supported');
        store.health();
        sendJson(response, 200, {
          status: 'ok',
          schemaId: 'desktop-console.assistant-brief',
          schemaVersion: 1,
          storage: 'sqlite',
        });
        return;
      }

      if (requestUrl.pathname === '/api/v1/brief') {
        if (request.method !== 'PUT') throw new HttpError(405, 'method_not_allowed', 'Only PUT is supported');
        requireBearerToken(request, config.writeToken);
        const mediaType = String(request.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
        if (mediaType !== 'application/json') {
          throw new HttpError(415, 'unsupported_media_type', 'Content-Type must be application/json');
        }
        const source = await readRequestBody(request, maxBodyBytes);
        let snapshot;
        try {
          snapshot = JSON.parse(source);
        } catch {
          throw new HttpError(400, 'invalid_json', 'Request body is not valid JSON');
        }
        const validation = validator.validate(snapshot);
        if (!validation.valid) {
          throw new HttpError(422, 'invalid_brief', 'Snapshot does not match assistant-brief-v1', validation.errors);
        }
        const receivedAt = now();
        const generatedAtMs = Date.parse(snapshot.generatedAt);
        if (generatedAtMs < receivedAt.getTime() - maxSnapshotAgeMs) {
          throw new HttpError(422, 'snapshot_expired', 'Snapshot generation time is outside the accepted age window');
        }
        if (generatedAtMs > receivedAt.getTime() + futureToleranceMs) {
          throw new HttpError(422, 'snapshot_from_future', 'Snapshot generation time is ahead of server time');
        }
        const latest = store.latest();
        if (latest) {
          const latestGeneratedAtMs = Date.parse(latest.generatedAt);
          if (generatedAtMs < latestGeneratedAtMs) {
            throw new HttpError(409, 'stale_snapshot', 'A newer snapshot is already stored');
          }
          if (generatedAtMs === latestGeneratedAtMs
            && snapshotEtag(stableStringify(snapshot)) !== latest.etag) {
            throw new HttpError(409, 'timestamp_conflict', 'The generation time already belongs to different content');
          }
        }
        const saved = store.save(snapshot, receivedAt.toISOString());
        sendJson(response, saved.created ? 201 : 200, {
          schemaId: 'desktop-console.brief-relay-response',
          schemaVersion: 1,
          revision: Number(saved.revision),
          etag: saved.etag,
          generatedAt: saved.generatedAt,
          receivedAt: saved.receivedAt,
          duplicate: !saved.created,
        });
        return;
      }

      if (requestUrl.pathname === '/api/v1/devices') {
        requireBearerToken(request, config.writeToken);
        if (request.method === 'GET') {
          sendJson(response, 200, {
            schemaId: 'desktop-console.device-registry',
            schemaVersion: 1,
            devices: store.listDevices(now()).map(deviceResponse),
          });
          return;
        }
        if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Only GET and POST are supported');
        const mediaType = String(request.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
        if (mediaType !== 'application/json') throw new HttpError(415, 'unsupported_media_type', 'Content-Type must be application/json');
        const source = await readRequestBody(request, 8192);
        let body;
        try { body = JSON.parse(source); } catch { throw new HttpError(400, 'invalid_json', 'Request body is not valid JSON'); }
        const name = cleanDeviceName(body?.name);
        if (!name) throw new HttpError(422, 'invalid_device_name', 'Device name must contain 1 to 64 visible characters');
        const devices = store.listDevices(now());
        if (devices.some((device) => device.name.toLowerCase() === name.toLowerCase())) {
          throw new HttpError(409, 'device_name_conflict', 'A device with this name already exists');
        }
        if (devices.filter((device) => device.status === 'active').length >= maxDevices) {
          throw new HttpError(409, 'device_limit_reached', 'The active device limit has been reached');
        }
        if (store.deviceCount() >= maxDevices * 4) {
          throw new HttpError(409, 'device_history_limit_reached', 'The retained device history limit has been reached');
        }
        const currentTime = now();
        const id = crypto.randomUUID();
        const token = createDeviceCredential(id);
        const expiresAt = deviceExpiry(currentTime, requestDeviceTtlDays(body?.expiresInDays, defaultDeviceTtlDays));
        const device = store.createDevice({
          id,
          name,
          tokenHash: deviceTokenHash(token),
          createdAt: currentTime.toISOString(),
          expiresAt,
        }, currentTime);
        sendJson(response, 201, {
          schemaId: 'desktop-console.device-credential',
          schemaVersion: 1,
          device: deviceResponse(device),
          credential: { token, expiresAt },
        });
        return;
      }

      const credentialMatch = /^\/api\/v1\/devices\/([0-9a-f-]{36})\/credential$/.exec(requestUrl.pathname);
      if (credentialMatch) {
        if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Only POST is supported');
        requireBearerToken(request, config.writeToken);
        if (!DEVICE_ID_PATTERN.test(credentialMatch[1])) throw new HttpError(404, 'device_not_found', 'Device not found');
        const mediaType = String(request.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
        if (mediaType !== 'application/json') throw new HttpError(415, 'unsupported_media_type', 'Content-Type must be application/json');
        const source = await readRequestBody(request, 4096);
        let body;
        try { body = JSON.parse(source || '{}'); } catch { throw new HttpError(400, 'invalid_json', 'Request body is not valid JSON'); }
        const currentTime = now();
        const devices = store.listDevices(currentTime);
        const existing = devices.find((device) => device.id === credentialMatch[1]);
        if (!existing) throw new HttpError(404, 'device_not_found', 'Device not found');
        if (existing.status !== 'active' && devices.filter((device) => device.status === 'active').length >= maxDevices) {
          throw new HttpError(409, 'device_limit_reached', 'The active device limit has been reached');
        }
        const token = createDeviceCredential(credentialMatch[1]);
        const expiresAt = deviceExpiry(currentTime, requestDeviceTtlDays(body?.expiresInDays, defaultDeviceTtlDays));
        const device = store.rotateDeviceCredential(
          credentialMatch[1], deviceTokenHash(token), currentTime.toISOString(), expiresAt, currentTime,
        );
        if (!device) throw new HttpError(404, 'device_not_found', 'Device not found');
        sendJson(response, 200, {
          schemaId: 'desktop-console.device-credential',
          schemaVersion: 1,
          device: deviceResponse(device),
          credential: { token, expiresAt },
        });
        return;
      }

      const revokeMatch = /^\/api\/v1\/devices\/([0-9a-f-]{36})\/revoke$/.exec(requestUrl.pathname);
      if (revokeMatch) {
        if (request.method !== 'POST') throw new HttpError(405, 'method_not_allowed', 'Only POST is supported');
        requireBearerToken(request, config.writeToken);
        if (!DEVICE_ID_PATTERN.test(revokeMatch[1])) throw new HttpError(404, 'device_not_found', 'Device not found');
        const currentTime = now();
        const device = store.revokeDevice(revokeMatch[1], currentTime.toISOString(), currentTime);
        if (!device) throw new HttpError(404, 'device_not_found', 'Device not found');
        sendJson(response, 200, {
          schemaId: 'desktop-console.device-mutation',
          schemaVersion: 1,
          device: deviceResponse(device),
        });
        return;
      }

      if (requestUrl.pathname === '/api/v1/brief/latest') {
        if (request.method !== 'GET') throw new HttpError(405, 'method_not_allowed', 'Only GET is supported');
        const currentTime = now();
        const device = authenticateReadDevice(request, config, store, currentTime);
        const latest = store.latest();
        if (!latest) throw new HttpError(404, 'brief_not_found', 'No brief has been published');
        if (device.id !== 'legacy') store.touchDevice(device.id, currentTime.toISOString());
        const etag = quotedEtag(latest.etag);
        const headers = {
          ...cors,
          ETag: etag,
          'Cache-Control': 'private, no-cache',
          'X-Brief-Revision': String(latest.revision),
          'X-Brief-Received-At': latest.receivedAt,
          'X-Brief-Stale-After': String(Math.ceil(clientStaleAfterMs / 1000)),
          'X-Device-Id': device.id,
          ...(device.expiresAt ? { 'X-Device-Expires-At': device.expiresAt } : {}),
          'X-Relay-Time': currentTime.toISOString(),
        };
        if (request.headers['if-none-match'] === etag) {
          sendEmpty(response, 304, headers);
          return;
        }
        sendJson(response, 200, latest.snapshot, headers);
        return;
      }

      throw new HttpError(404, 'not_found', 'Endpoint not found');
    } catch (error) {
      if (!request.complete && !request.destroyed) request.resume();
      if (response.destroyed) return;
      if (response.headersSent) {
        response.destroy();
        return;
      }
      if (error instanceof HttpError) {
        sendJson(response, error.status, {
          error: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        }, cors);
        return;
      }
      console.error('[brief-relay] request failed:', error instanceof Error ? error.message : 'unknown error');
      sendJson(response, 500, { error: 'internal_error', message: 'Internal relay error' }, cors);
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;

  return {
    server,
    store,
    close() {
      return new Promise((resolve, reject) => {
        const finish = () => {
          try {
            store.close();
            resolve();
          } catch (error) {
            reject(error);
          }
        };
        if (!server.listening) {
          finish();
          return;
        }
        server.close((error) => error ? reject(error) : finish());
      });
    },
  };
}

if (require.main === module) {
  process.umask(0o077);
  let application;
  try {
    const config = loadServerConfig();
    application = createRelayServer(config);
    application.server.listen(config.port, config.host, () => {
      console.log(`[brief-relay] listening on ${config.host}:${config.port}`);
    });
  } catch (error) {
    console.error(`[brief-relay] startup failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  }

  const shutdown = () => {
    if (!application) return;
    application.close().finally(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

module.exports = {
  DEVICE_TOKEN_PATTERN,
  HttpError,
  cleanDeviceName,
  createRelayServer,
  deviceTokenHash,
  loadServerConfig,
  validateServerConfig,
};
