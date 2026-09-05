const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { InformationAggregationService } = require('../dist/main/information-aggregation-service');

const config = {
  enabled: true,
  pollIntervalMs: 30000,
  historyCountPerGroup: 80,
  retentionDays: 7,
  topicLookbackHours: 48,
  topicWindowMinutes: 120,
  maxStoredMessages: 5000,
  maxTopics: 30,
  groups: [{ id: '10001', name: '班级群', enabled: true, priority: 3 }],
  interests: {
    positiveKeywords: ['考试'],
    negativeKeywords: [],
    announcementKeywords: ['通知', '截止'],
  },
};

test('aggregation service persists deduplicated messages, cursors and feedback', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-aggregation-'));
  let fetchCount = 0;
  const nowSeconds = Math.floor(Date.now() / 1000);
  const fetcher = async () => {
    fetchCount += 1;
    return [
      { messageId: 1, time: nowSeconds - 120, senderId: 10, senderName: '老师', content: [{ type: 'text', text: '通知：考试时间调整到周五' }] },
      { messageId: 2, time: nowSeconds - 60, senderId: 11, senderName: '同学', content: [{ type: 'text', text: '考试地点还是原教室吗？' }] },
    ];
  };

  try {
    const service = new InformationAggregationService(config, dataDir, fetcher);
    service.setSourceReady(true);
    const first = await service.syncNow({ limit: 10 });
    assert.equal(first.state, 'ready');
    assert.equal(first.stats.retainedMessages, 2);
    assert.equal(first.stats.newMessagesInLastSync, 2);
    assert.equal(first.topics.length, 1);

    const second = await service.syncNow({ limit: 10 });
    assert.equal(second.stats.retainedMessages, 2);
    assert.equal(second.stats.newMessagesInLastSync, 0);
    assert.ok(fetchCount >= 2);

    const topicId = second.topics[0].id;
    const withFeedback = service.setFeedback({ topicId, feedback: 'interested', limit: 10 });
    assert.equal(withFeedback.topics[0].feedback, 'interested');
    service.stop();

    const restored = new InformationAggregationService(config, dataDir, async () => []);
    const snapshot = restored.getSnapshot({ limit: 10 });
    assert.equal(snapshot.stats.retainedMessages, 2);
    assert.equal(snapshot.topics[0].feedback, 'interested');
    restored.stop();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('aggregation service does not fetch before groups and the source are ready', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-aggregation-empty-'));
  let fetchCount = 0;
  try {
    const withoutGroups = new InformationAggregationService(
      { ...config, groups: [] },
      dataDir,
      async () => { fetchCount += 1; return []; },
    );
    const unconfigured = await withoutGroups.syncNow();
    assert.equal(unconfigured.state, 'unconfigured');

    const waiting = new InformationAggregationService(
      config,
      dataDir,
      async () => { fetchCount += 1; return []; },
    );
    const waitingSnapshot = await waiting.syncNow();
    assert.equal(waitingSnapshot.state, 'waiting_for_bot');
    assert.equal(fetchCount, 0);
    withoutGroups.stop();
    waiting.stop();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('aggregation service caps configured groups to protect the polling loop', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-aggregation-cap-'));
  let fetchCount = 0;
  const manyGroups = Array.from({ length: 25 }, (_, index) => ({
    id: String(10000 + index),
    name: `群 ${index + 1}`,
    enabled: true,
    priority: 1,
  }));
  try {
    const service = new InformationAggregationService(
      { ...config, groups: manyGroups },
      dataDir,
      async () => { fetchCount += 1; return []; },
    );
    service.setSourceReady(true);
    const snapshot = await service.syncNow();
    assert.equal(fetchCount, 20);
    assert.equal(snapshot.stats.configuredGroups, 20);
    service.stop();
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('aggregation service ignores malformed and poison-keyed persisted entries and rewrites clean state', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-aggregation-corrupt-'));
  const stateDir = path.join(dataDir, 'panel-data', 'information-aggregation');
  const statePath = path.join(stateDir, 'state.json');
  fs.mkdirSync(stateDir, { recursive: true });
  const corruptState = {
    version: 1,
    messages: [
      null,
      { id: 'broken' },
      {
        id: '10001:9', messageId: '9', groupId: '10001', groupName: '班级群',
        senderId: '10', senderName: '老师', text: '通知：课程调整', sentAt: new Date().toISOString(),
      },
    ],
    cursors: { bad: null },
    feedback: {
      topics: JSON.parse('{"bad":{"value":"unexpected"},"__proto__":{"value":"interested","polluted":true}}'),
      learnedKeywordWeights: JSON.parse('{"":99,"课程":99,"constructor":99}'),
    },
  };
  fs.writeFileSync(statePath, JSON.stringify(corruptState));

  try {
    const service = new InformationAggregationService(config, dataDir, async () => []);
    assert.equal(service.getSnapshot().stats.retainedMessages, 1);
    service.stop();
    const persisted = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    assert.equal(persisted.messages.length, 1);
    assert.deepEqual(persisted.feedback.topics, {});
    assert.equal(persisted.feedback.learnedKeywordWeights.课程, 5);
    assert.equal(Object.hasOwn(persisted.feedback.topics, '__proto__'), false);
    assert.equal(Object.hasOwn(persisted.feedback.learnedKeywordWeights, 'constructor'), false);
    assert.equal(Object.prototype.polluted, undefined);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('read-only source port needs only readiness and a bounded group reader', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-source-port-'));
  const calls = [];
  let fail = false;
  const service = new InformationAggregationService({
    ...config,
    groups: [...config.groups, { id: '10002', name: '停用来源', enabled: false, priority: 1 }],
  }, dataDir, async (groupId, count) => {
    calls.push({ groupId, count });
    if (fail) throw new Error('synthetic source unavailable');
    return [];
  });
  try {
    assert.equal((await service.syncNow()).state, 'waiting_for_bot');
    assert.equal(calls.length, 0);
    service.setSourceReady(true);
    assert.equal((await service.syncNow()).state, 'ready');
    assert.deepEqual(calls, [{ groupId: 10001, count: 80 }]);

    service.setSourceReady(false);
    assert.equal((await service.syncNow()).state, 'waiting_for_bot');
    assert.equal(calls.length, 1);

    fail = true;
    service.setSourceReady(true);
    const failed = await service.syncNow();
    assert.equal(failed.state, 'error');
    assert.equal(failed.stats.retainedMessages, 0);
    // The V1 field records an attempt even when no source read succeeds.
    assert.ok(failed.stats.lastSyncAt);
  } finally {
    service.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
