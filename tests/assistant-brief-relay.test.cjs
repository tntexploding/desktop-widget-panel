const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AssistantBriefRelay } = require('../dist/main/assistant-brief-relay');
const { normalizeBriefRelayBaseUrl } = require('../dist/main/brief-relay-endpoint');
const { createRelayServer } = require('../services/brief-relay/server');
const { snapshotEtag, stableStringify } = require('../services/brief-relay/storage');

const WRITE_TOKEN = 'write-token-012345678901234567890123456789';
const READ_TOKEN = 'read-token-0123456789012345678901234567890';

function sampleBrief() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'device-projection', 'brief.sample.json'), 'utf8'));
}

function relayReceipt(snapshot, revision = 7, overrides = {}) {
  return new Response(JSON.stringify({
    schemaId: 'desktop-console.brief-relay-response',
    schemaVersion: 1,
    revision,
    etag: snapshotEtag(stableStringify(snapshot)),
    generatedAt: snapshot.generatedAt,
    receivedAt: '2026-08-28T02:00:00.000Z',
    ...overrides,
  }), { status: 201, headers: { 'Content-Type': 'application/json' } });
}

test('brief relay endpoint policy allows HTTPS and loopback development only', () => {
  assert.equal(normalizeBriefRelayBaseUrl('https://brief.example.com/desktop/'), 'https://brief.example.com/desktop');
  assert.equal(normalizeBriefRelayBaseUrl('http://127.0.0.1:8787'), 'http://127.0.0.1:8787');
  assert.equal(normalizeBriefRelayBaseUrl('http://localhost:8787/relay/'), 'http://localhost:8787/relay');
  assert.equal(normalizeBriefRelayBaseUrl('http://[::1]:8787'), 'http://[::1]:8787');
  assert.equal(normalizeBriefRelayBaseUrl('http://0.0.0.0:8787'), null);
  assert.equal(normalizeBriefRelayBaseUrl('http://[::]:8787'), null);
  assert.equal(normalizeBriefRelayBaseUrl('http://192.168.1.4:8787'), null);
  assert.equal(normalizeBriefRelayBaseUrl('https://token@example.com'), null);
  assert.equal(normalizeBriefRelayBaseUrl('https://example.com?token=x'), null);
});

test('desktop publisher persists an outbox, never persists credentials and clears it after success', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-publisher-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const snapshot = sampleBrief();
  let request;
  const relay = new AssistantBriefRelay({
    enabled: true, endpoint: 'http://127.0.0.1:8787', writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, directory, {
    now: () => new Date('2026-08-28T02:00:00.000Z'),
    fetchImpl: async (url, options) => {
      request = { url, options };
      return relayReceipt(snapshot);
    },
  });

  assert.equal(relay.getStatus().state, 'ready');
  const result = await relay.publish(snapshot);
  assert.equal(result.success, true);
  assert.equal(result.status.state, 'published');
  assert.equal(result.status.revision, 7);
  assert.equal(result.status.pending, false);
  assert.equal(request.url, 'http://127.0.0.1:8787/api/v1/brief');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.headers.Authorization, `Bearer ${WRITE_TOKEN}`);
  assert.equal(request.options.headers['X-Idempotency-Key'], snapshotEtag(stableStringify(snapshot)).slice('sha256-'.length));

  const statePath = path.join(directory, 'panel-data', 'assistant-brief-relay-state.json');
  const persisted = fs.readFileSync(statePath, 'utf8');
  assert.equal(persisted.includes(WRITE_TOKEN), false);
  assert.equal(JSON.parse(persisted).pendingSnapshot, undefined);

  const restored = new AssistantBriefRelay({
    enabled: true, endpoint: 'http://127.0.0.1:8787', writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, directory, { fetchImpl: async () => relayReceipt(snapshot) });
  assert.equal(restored.getStatus().state, 'published');
  assert.equal(restored.getStatus().revision, 7);
});

test('desktop publisher rejects a forged success receipt and keeps the snapshot queued', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-publisher-receipt-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const snapshot = sampleBrief();
  const relay = new AssistantBriefRelay({
    enabled: true, endpoint: 'https://brief.example.test', writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, directory, {
    fetchImpl: async () => relayReceipt(snapshot, 7, { etag: `sha256-${'b'.repeat(64)}` }),
  });

  const result = await relay.publish(snapshot);
  assert.equal(result.success, false);
  assert.equal(result.error, '中继成功响应格式无效');
  assert.equal(result.status.state, 'queued');
  assert.equal(result.status.pending, true);
});

test('desktop publisher retains a failed snapshot for manual retry and rejects unsafe projections before networking', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-publisher-failure-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let requestCount = 0;
  const relay = new AssistantBriefRelay({
    enabled: true, endpoint: 'https://brief.example.test', writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, directory, {
    fetchImpl: async () => {
      requestCount += 1;
      throw new Error('network unavailable');
    },
  });
  const failed = await relay.publish(sampleBrief());
  assert.equal(failed.success, false);
  assert.equal(failed.status.state, 'queued');
  assert.equal(failed.status.pending, true);
  assert.equal(requestCount, 1);

  const unsafe = sampleBrief();
  unsafe.privacy.credentialsIncluded = true;
  const rejected = await relay.publish(unsafe);
  assert.equal(rejected.success, false);
  assert.match(rejected.error, /display-safe-v1/);
  assert.equal(requestCount, 1);

  const hostileDirectory = path.join(directory, 'hostile-response');
  const hostileRelay = new AssistantBriefRelay({
    enabled: true, endpoint: 'https://brief.example.test', writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, hostileDirectory, {
    fetchImpl: async () => new Response(JSON.stringify({ error: 'unknown', message: WRITE_TOKEN }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    }),
  });
  const hostile = await hostileRelay.publish(sampleBrief());
  assert.equal(hostile.error, '中继返回 HTTP 500');
  assert.equal(JSON.stringify(hostile).includes(WRITE_TOKEN), false);
  assert.equal(fs.readFileSync(path.join(hostileDirectory, 'panel-data', 'assistant-brief-relay-state.json'), 'utf8').includes(WRITE_TOKEN), false);
});

test('desktop publisher refuses to send when its durable outbox cannot be written', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-publisher-blocked-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const blockedUserDataPath = path.join(directory, 'not-a-directory');
  fs.writeFileSync(blockedUserDataPath, 'fixture');
  let requestCount = 0;
  const relay = new AssistantBriefRelay({
    enabled: true, endpoint: 'https://brief.example.test', writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, blockedUserDataPath, { fetchImpl: async () => { requestCount += 1; return relayReceipt(sampleBrief()); } });

  const result = await relay.publish(sampleBrief());
  assert.equal(result.success, false);
  assert.equal(result.error, '无法保存本地发布队列；为避免丢失，本次未发送');
  assert.equal(requestCount, 0);
});

test('desktop publisher accepts an external abort signal and keeps the latest snapshot queued', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-publisher-abort-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let requestStarted;
  const started = new Promise((resolve) => { requestStarted = resolve; });
  const relay = new AssistantBriefRelay({
    enabled: true, endpoint: 'https://brief.example.test', writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, directory, {
    fetchImpl: async (_url, options) => {
      requestStarted();
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
      });
    },
  });
  const controller = new AbortController();
  const publishing = relay.publish(sampleBrief(), controller.signal);
  await started;
  controller.abort();
  const result = await publishing;

  assert.equal(result.success, false);
  assert.equal(result.status.state, 'queued');
  assert.equal(result.status.pending, true);
  assert.equal(result.error, '发布已取消；快照已保留，可恢复自动同步后重试');
  assert.equal(result.status.error, undefined);
});

test('desktop publisher completes a real local relay round trip', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-relay-e2e-'));
  const application = createRelayServer({
    host: '127.0.0.1', port: 0,
    databasePath: path.join(directory, 'relay.sqlite'),
    schemaPath: path.join(__dirname, '..', 'docs', 'schemas', 'assistant-brief-v1.schema.json'),
    writeToken: WRITE_TOKEN, readToken: READ_TOKEN,
    retentionCount: 24, maxBodyBytes: 262144, allowedOrigin: '',
  }, { now: () => new Date('2026-08-28T12:00:00.000Z') });
  await new Promise((resolve, reject) => {
    application.server.once('error', reject);
    application.server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    await application.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  const address = application.server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const publisher = new AssistantBriefRelay({
    enabled: true, endpoint: baseUrl, writeToken: WRITE_TOKEN, requestTimeoutMs: 10000,
  }, directory);
  const snapshot = sampleBrief();
  const published = await publisher.publish(snapshot);
  assert.equal(published.success, true);
  assert.equal(published.status.state, 'published');

  const latest = await fetch(`${baseUrl}/api/v1/brief/latest`, {
    headers: { Authorization: `Bearer ${READ_TOKEN}` },
  });
  assert.equal(latest.status, 200);
  assert.deepEqual(await latest.json(), snapshot);
});
