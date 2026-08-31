const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AssistantDeviceService } = require('../dist/main/assistant-device-service');
const { createRelayServer } = require('../services/brief-relay/server');

const WRITE_TOKEN = 'desktop-device-write-token-012345678901234567890';

async function startRelay(directory) {
  const application = createRelayServer({
    host: '127.0.0.1', port: 0,
    databasePath: path.join(directory, 'relay.sqlite'),
    schemaPath: path.join(__dirname, '..', 'docs', 'schemas', 'assistant-brief-v1.schema.json'),
    writeToken: WRITE_TOKEN, readToken: '', retentionCount: 24, maxBodyBytes: 262144,
    maxDevices: 8, defaultDeviceTtlDays: 90, clientStaleAfterMs: 900000, allowedOrigin: '',
  }, { now: () => new Date('2026-08-28T12:00:00.000Z') });
  await new Promise((resolve, reject) => {
    application.server.once('error', reject);
    application.server.listen(0, '127.0.0.1', resolve);
  });
  const address = application.server.address();
  return { application, baseUrl: `http://127.0.0.1:${address.port}` };
}

test('desktop device service manages one-time credentials without retaining secrets in snapshots', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-device-service-'));
  const relay = await startRelay(directory);
  t.after(async () => {
    await relay.application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const service = new AssistantDeviceService({
    enabled: true, endpoint: relay.baseUrl, writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, { now: () => new Date('2026-08-28T12:00:01.000Z') });

  const initial = await service.getSnapshot();
  assert.equal(initial.state, 'ready');
  assert.deepEqual(initial.devices, []);

  const registered = await service.register({ name: '床头屏', expiresInDays: 30 });
  assert.equal(registered.success, true);
  assert.match(registered.credential.token, /^dcv1\./);
  assert.equal(registered.snapshot.devices.length, 1);
  assert.equal(JSON.stringify(registered.snapshot).includes(registered.credential.token), false);
  const deviceId = registered.credential.deviceId;
  const firstToken = registered.credential.token;

  const revoked = await service.revoke(deviceId);
  assert.equal(revoked.success, true);
  assert.equal(revoked.snapshot.devices[0].status, 'revoked');

  const reissued = await service.reissue({ deviceId, expiresInDays: 90 });
  assert.equal(reissued.success, true);
  assert.notEqual(reissued.credential.token, firstToken);
  assert.equal(reissued.snapshot.devices[0].status, 'active');

  const refreshed = await service.getSnapshot();
  assert.equal(refreshed.state, 'ready');
  assert.equal(refreshed.devices[0].id, deviceId);
  assert.equal(JSON.stringify(refreshed).includes(reissued.credential.token), false);
});

test('desktop device service preserves the last metadata snapshot when the relay goes offline', async () => {
  const device = {
    id: '12345678-1234-4234-8234-123456789abc',
    name: '离线测试屏',
    status: 'active',
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    expiresAt: '2026-12-01T00:00:00.000Z',
  };
  let online = true;
  const service = new AssistantDeviceService({
    enabled: true, endpoint: 'https://brief.example.test', writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, {
    now: () => new Date('2026-08-28T12:00:00.000Z'),
    fetchImpl: async () => {
      if (!online) throw new Error('offline');
      return new Response(JSON.stringify({
        schemaId: 'desktop-console.device-registry', schemaVersion: 1, devices: [device],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });

  const ready = await service.getSnapshot();
  assert.equal(ready.state, 'ready');
  assert.equal(ready.devices.length, 1);
  online = false;
  const offline = await service.getSnapshot();
  assert.equal(offline.state, 'offline');
  assert.equal(offline.devices[0].name, '离线测试屏');
  assert.match(offline.error, /上次成功读取/);
});

test('desktop device service refuses unconfigured mutations without networking', async () => {
  let requests = 0;
  const service = new AssistantDeviceService({
    enabled: true, endpoint: 'https://brief.example.test', writeToken: 'short', requestTimeoutMs: 10000,
  }, { fetchImpl: async () => { requests += 1; throw new Error('unexpected'); } });
  const snapshot = await service.getSnapshot();
  assert.equal(snapshot.state, 'unconfigured');
  const result = await service.register({ name: '屏幕', expiresInDays: 90 });
  assert.equal(result.success, false);
  assert.equal(requests, 0);
});

test('desktop device service does not report an authentication failure as ready', async () => {
  const service = new AssistantDeviceService({
    enabled: true, endpoint: 'https://brief.example.test', writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, {
    fetchImpl: async () => new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401, headers: { 'Content-Type': 'application/json' },
    }),
  });
  const snapshot = await service.getSnapshot();
  assert.equal(snapshot.state, 'error');
  assert.match(snapshot.error, /拒绝/);
});
