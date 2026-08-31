const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { DEVICE_TOKEN_PATTERN, createRelayServer } = require('../services/brief-relay/server');

const WRITE_TOKEN = 'device-admin-write-token-012345678901234567890';

function sampleBrief() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'device-projection', 'brief.sample.json'), 'utf8'));
}

async function startRelay(directory) {
  let currentTime = new Date('2026-08-28T12:00:00.000Z');
  const application = createRelayServer({
    host: '127.0.0.1',
    port: 0,
    databasePath: path.join(directory, 'relay.sqlite'),
    schemaPath: path.join(__dirname, '..', 'docs', 'schemas', 'assistant-brief-v1.schema.json'),
    writeToken: WRITE_TOKEN,
    readToken: '',
    retentionCount: 2,
    maxDevices: 4,
    defaultDeviceTtlDays: 90,
    clientStaleAfterMs: 15 * 60 * 1000,
    maxBodyBytes: 16384,
    allowedOrigin: 'https://device.example.test',
  }, { now: () => new Date(currentTime) });
  await new Promise((resolve, reject) => {
    application.server.once('error', reject);
    application.server.listen(0, '127.0.0.1', resolve);
  });
  const address = application.server.address();
  return {
    application,
    baseUrl: `http://127.0.0.1:${address.port}`,
    setTime(value) { currentTime = new Date(value); },
  };
}

async function adminRequest(baseUrl, pathname, options = {}) {
  return fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: { Authorization: `Bearer ${WRITE_TOKEN}`, ...(options.headers || {}) },
  });
}

async function createDevice(baseUrl, name, expiresInDays = 30) {
  const response = await adminRequest(baseUrl, '/api/v1/devices', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, expiresInDays }),
  });
  return { response, body: await response.json() };
}

test('relay issues one-time per-device credentials and supports revoke and reissue', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-relay-devices-'));
  const { application, baseUrl } = await startRelay(directory);
  t.after(async () => {
    await application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const published = await adminRequest(baseUrl, '/api/v1/brief', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sampleBrief()),
  });
  assert.equal(published.status, 201);

  const initialList = await adminRequest(baseUrl, '/api/v1/devices');
  assert.deepEqual(await initialList.json(), {
    schemaId: 'desktop-console.device-registry', schemaVersion: 1, devices: [],
  });

  const created = await createDevice(baseUrl, '桌面屏 01', 30);
  assert.equal(created.response.status, 201);
  assert.equal(DEVICE_TOKEN_PATTERN.test(created.body.credential.token), true);
  assert.equal(created.body.device.name, '桌面屏 01');
  assert.equal(created.body.device.status, 'active');
  assert.equal(created.body.credential.expiresAt, '2026-09-27T12:00:00.000Z');
  const deviceId = created.body.device.id;
  const firstToken = created.body.credential.token;

  const listed = await adminRequest(baseUrl, '/api/v1/devices');
  const listedBody = await listed.json();
  assert.equal(listedBody.devices.length, 1);
  assert.equal(JSON.stringify(listedBody).includes(firstToken), false);
  assert.equal(JSON.stringify(application.store.listDevices()).includes(firstToken), false);

  const duplicate = await createDevice(baseUrl, '桌面屏 01', 30);
  assert.equal(duplicate.response.status, 409);
  assert.equal(duplicate.body.error, 'device_name_conflict');

  const invalidLifetime = await createDevice(baseUrl, '坏期限', 0);
  assert.equal(invalidLifetime.response.status, 422);
  assert.equal(invalidLifetime.body.error, 'invalid_device_ttl');

  const latest = await fetch(`${baseUrl}/api/v1/brief/latest`, {
    headers: { Authorization: `Bearer ${firstToken}`, Origin: 'https://device.example.test' },
  });
  assert.equal(latest.status, 200);
  assert.equal(latest.headers.get('x-device-id'), deviceId);
  assert.equal(latest.headers.get('x-device-expires-at'), '2026-09-27T12:00:00.000Z');
  assert.equal(latest.headers.get('x-brief-stale-after'), '900');
  assert.equal(latest.headers.get('x-relay-time'), '2026-08-28T12:00:00.000Z');
  assert.equal(application.store.listDevices()[0].lastSeenAt, '2026-08-28T12:00:00.000Z');

  const revoked = await adminRequest(baseUrl, `/api/v1/devices/${deviceId}/revoke`, { method: 'POST' });
  assert.equal(revoked.status, 200);
  assert.equal((await revoked.json()).device.status, 'revoked');
  const deniedRevoked = await fetch(`${baseUrl}/api/v1/brief/latest`, {
    headers: { Authorization: `Bearer ${firstToken}` },
  });
  assert.equal(deniedRevoked.status, 401);
  assert.equal((await deniedRevoked.json()).error, 'device_revoked');

  const reissued = await adminRequest(baseUrl, `/api/v1/devices/${deviceId}/credential`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresInDays: 90 }),
  });
  assert.equal(reissued.status, 200);
  const reissuedBody = await reissued.json();
  assert.equal(reissuedBody.device.status, 'active');
  assert.notEqual(reissuedBody.credential.token, firstToken);

  const deniedOld = await fetch(`${baseUrl}/api/v1/brief/latest`, {
    headers: { Authorization: `Bearer ${firstToken}` },
  });
  assert.equal(deniedOld.status, 401);
  const acceptedNew = await fetch(`${baseUrl}/api/v1/brief/latest`, {
    headers: { Authorization: `Bearer ${reissuedBody.credential.token}` },
  });
  assert.equal(acceptedNew.status, 200);

  const persistedBytes = fs.readdirSync(directory)
    .filter((name) => name.startsWith('relay.sqlite'))
    .map((name) => fs.readFileSync(path.join(directory, name)));
  assert.equal(persistedBytes.some((content) => content.includes(Buffer.from(firstToken))), false);
  assert.equal(persistedBytes.some((content) => content.includes(Buffer.from(reissuedBody.credential.token))), false);
});

test('relay rejects expired device credentials while preserving legacy migration mode', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-relay-expiry-'));
  const relay = await startRelay(directory);
  t.after(async () => {
    await relay.application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const created = await createDevice(relay.baseUrl, '短期屏幕', 1);
  assert.equal(created.response.status, 201);
  relay.setTime('2026-08-29T12:00:01.000Z');
  const expired = await fetch(`${relay.baseUrl}/api/v1/brief/latest`, {
    headers: { Authorization: `Bearer ${created.body.credential.token}` },
  });
  assert.equal(expired.status, 401);
  assert.equal((await expired.json()).error, 'device_credential_expired');

  const anonymous = await fetch(`${relay.baseUrl}/api/v1/brief/latest`);
  assert.equal(anonymous.status, 401);
});
