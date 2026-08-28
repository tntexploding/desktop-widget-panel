const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createRelayServer } = require('../services/brief-relay/server');

const WRITE_TOKEN = 'write-token-012345678901234567890123456789';
const READ_TOKEN = 'read-token-0123456789012345678901234567890';

function sampleBrief() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'device-projection', 'brief.sample.json'), 'utf8'));
}

async function startRelay(directory, overrides = {}) {
  const application = createRelayServer({
    host: '127.0.0.1',
    port: 0,
    databasePath: path.join(directory, 'relay.sqlite'),
    schemaPath: path.join(__dirname, '..', 'docs', 'schemas', 'assistant-brief-v1.schema.json'),
    writeToken: WRITE_TOKEN,
    readToken: READ_TOKEN,
    retentionCount: 2,
    maxBodyBytes: 16384,
    allowedOrigin: 'https://device.example.test',
    ...overrides,
  }, { now: () => new Date('2026-08-28T12:00:00.000Z') });
  await new Promise((resolve, reject) => {
    application.server.once('error', reject);
    application.server.listen(0, '127.0.0.1', resolve);
  });
  const address = application.server.address();
  return { application, baseUrl: `http://127.0.0.1:${address.port}` };
}

test('brief relay authenticates, validates, persists and serves conditional reads', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-relay-server-'));
  const { application, baseUrl } = await startRelay(directory);
  t.after(async () => {
    await application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const health = await fetch(`${baseUrl}/healthz`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), {
    status: 'ok', schemaId: 'desktop-console.assistant-brief', schemaVersion: 1,
    storage: 'sqlite',
  });

  const unauthorized = await fetch(`${baseUrl}/api/v1/brief`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sampleBrief()),
  });
  assert.equal(unauthorized.status, 401);

  const unsupportedMediaType = await fetch(`${baseUrl}/api/v1/brief`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json-malformed' },
    body: JSON.stringify(sampleBrief()),
  });
  assert.equal(unsupportedMediaType.status, 415);

  const invalidDate = sampleBrief();
  invalidDate.generatedAt = '2026-08-27T24:00:00.000Z';
  const invalidDateResponse = await fetch(`${baseUrl}/api/v1/brief`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(invalidDate),
  });
  assert.equal(invalidDateResponse.status, 422);
  assert.equal((await invalidDateResponse.json()).error, 'invalid_brief');

  const invalid = sampleBrief();
  invalid.privacy.rawMessagesIncluded = true;
  const rejected = await fetch(`${baseUrl}/api/v1/brief`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(invalid),
  });
  assert.equal(rejected.status, 422);
  const rejectedBody = await rejected.json();
  assert.equal(rejectedBody.error, 'invalid_brief');
  assert.equal(rejectedBody.details.some((item) => item.path === '$/privacy/rawMessagesIncluded'), true);

  const snapshot = sampleBrief();
  const created = await fetch(`${baseUrl}/api/v1/brief`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(snapshot),
  });
  assert.equal(created.status, 201);
  const receipt = await created.json();
  assert.equal(receipt.revision, 1);
  assert.equal(receipt.duplicate, false);

  const duplicate = await fetch(`${baseUrl}/api/v1/brief`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(snapshot),
  });
  assert.equal(duplicate.status, 200);
  assert.equal((await duplicate.json()).revision, 1);

  const deniedRead = await fetch(`${baseUrl}/api/v1/brief/latest`);
  assert.equal(deniedRead.status, 401);

  const latest = await fetch(`${baseUrl}/api/v1/brief/latest`, {
    headers: { Authorization: `Bearer ${READ_TOKEN}`, Origin: 'https://device.example.test' },
  });
  assert.equal(latest.status, 200);
  assert.equal(latest.headers.get('access-control-allow-origin'), 'https://device.example.test');
  assert.match(latest.headers.get('access-control-expose-headers') || '', /ETag/);
  assert.match(latest.headers.get('access-control-expose-headers') || '', /X-Brief-Revision/);
  assert.equal(latest.headers.get('x-brief-revision'), '1');
  assert.deepEqual(await latest.json(), snapshot);

  const disallowedOrigin = await fetch(`${baseUrl}/api/v1/brief/latest`, {
    headers: { Authorization: `Bearer ${READ_TOKEN}`, Origin: 'https://untrusted.example.test' },
  });
  assert.equal(disallowedOrigin.status, 200);
  assert.equal(disallowedOrigin.headers.get('access-control-allow-origin'), null);
  assert.equal(disallowedOrigin.headers.get('vary'), 'Origin');

  const unchanged = await fetch(`${baseUrl}/api/v1/brief/latest`, {
    headers: { Authorization: `Bearer ${READ_TOKEN}`, 'If-None-Match': latest.headers.get('etag') },
  });
  assert.equal(unchanged.status, 304);

  const oversized = await fetch(`${baseUrl}/api/v1/brief`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ padding: 'x'.repeat(17000) }),
  });
  assert.equal(oversized.status, 413);
});

test('brief relay keeps only the configured number of recent SQLite revisions', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-relay-retention-'));
  const { application, baseUrl } = await startRelay(directory);
  t.after(async () => {
    await application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  for (let index = 0; index < 3; index += 1) {
    const snapshot = sampleBrief();
    snapshot.generatedAt = `2026-08-28T0${index}:00:00.000Z`;
    const response = await fetch(`${baseUrl}/api/v1/brief`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(snapshot),
    });
    assert.equal(response.status, 201);
  }
  assert.deepEqual(application.store.health(), { snapshotCount: 2, latestRevision: 3 });

  const stale = sampleBrief();
  stale.generatedAt = '2026-08-28T01:00:00.000Z';
  const staleResponse = await fetch(`${baseUrl}/api/v1/brief`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(stale),
  });
  assert.equal(staleResponse.status, 409);
  assert.equal((await staleResponse.json()).error, 'stale_snapshot');

  const conflict = sampleBrief();
  conflict.generatedAt = '2026-08-28T02:00:00.000Z';
  conflict.focus.title = '同一时间的不同内容';
  const conflictResponse = await fetch(`${baseUrl}/api/v1/brief`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(conflict),
  });
  assert.equal(conflictResponse.status, 409);
  assert.equal((await conflictResponse.json()).error, 'timestamp_conflict');

  const future = sampleBrief();
  future.generatedAt = '2026-08-28T13:00:00.000Z';
  const futureResponse = await fetch(`${baseUrl}/api/v1/brief`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${WRITE_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(future),
  });
  assert.equal(futureResponse.status, 422);
  assert.equal((await futureResponse.json()).error, 'snapshot_from_future');
});
