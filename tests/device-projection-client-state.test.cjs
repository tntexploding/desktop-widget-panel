const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const state = require('../examples/device-projection/client-state');

function sampleBrief() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'device-projection', 'brief.sample.json'), 'utf8'));
}

test('device projection accepts only display-safe V1 snapshots', () => {
  const sample = sampleBrief();
  assert.equal(state.validateSnapshot(sample), sample);

  const rawMessages = sampleBrief();
  rawMessages.privacy.rawMessagesIncluded = true;
  assert.throws(() => state.validateSnapshot(rawMessages), /未经投影/);

  const secret = sampleBrief();
  secret.device = { token: 'must-not-enter-cache' };
  assert.throws(() => state.validateSnapshot(secret), /包含凭据|未经投影/);

  const malformedAction = sampleBrief();
  malformedAction.actions.items[0].priority = 42;
  assert.throws(() => state.validateSnapshot(malformedAction), /必要分区/);

  const unexpectedNestedField = sampleBrief();
  unexpectedNestedField.focus.debug = 'not part of V1';
  assert.throws(() => state.validateSnapshot(unexpectedNestedField), /必要分区/);

  const oversizedList = sampleBrief();
  oversizedList.topics.items = Array.from({ length: 9 }, (_, index) => ({
    ...oversizedList.topics.items[0], id: `topic-${index + 1}`,
  }));
  assert.throws(() => state.validateSnapshot(oversizedList), /必要分区/);
});

test('device projection enforces HTTPS except for loopback development', () => {
  assert.equal(state.normalizeEndpoint('https://brief.example.test/base/'), 'https://brief.example.test/base');
  assert.equal(state.normalizeEndpoint('http://127.0.0.1:8787/'), 'http://127.0.0.1:8787');
  assert.throws(() => state.normalizeEndpoint('http://[::1]:8787/'), /HTTPS/);
  assert.throws(() => state.normalizeEndpoint('http://brief.example.test'), /HTTPS/);
  assert.throws(() => state.normalizeEndpoint('https://user:pass@brief.example.test'), /不能包含/);
  assert.throws(() => state.normalizeEndpoint('https://brief.example.test?token=secret'), /不能包含/);
});

test('device projection validates device credentials and never carries them into cache', () => {
  const token = `dcv1.11111111-1111-4111-8111-111111111111.${'A'.repeat(43)}`;
  assert.equal(state.validateDeviceToken(token), token);
  assert.throws(() => state.validateDeviceToken('shared-read-token'), /格式无效/);

  const cached = state.sanitizeCache({
    snapshot: sampleBrief(),
    receivedAt: '2026-08-28T00:16:00.000Z',
    staleAfterMs: 900000,
    etag: '"etag"',
    deviceId: '11111111-1111-4111-8111-111111111111',
    credentialExpiresAt: '2026-11-26T00:16:00.000Z',
    token,
  });
  assert.ok(cached);
  assert.equal(Object.hasOwn(cached, 'token'), false);
  assert.equal(JSON.stringify(cached).includes(token), false);
});

test('device projection freshness distinguishes live, stale and offline cache', () => {
  const snapshot = sampleBrief();
  const generatedAt = Date.parse(snapshot.generatedAt);
  assert.equal(state.freshnessState(snapshot, 15 * 60_000, generatedAt + 14 * 60_000), 'live');
  assert.equal(state.freshnessState(snapshot, 15 * 60_000, generatedAt + 16 * 60_000), 'stale');
  assert.equal(state.freshnessState(snapshot, 15 * 60_000, generatedAt + 1_000, 'offline'), 'offline');
});
