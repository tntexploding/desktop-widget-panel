const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  AssistantBriefAutoSync,
  assistantBriefContentFingerprint,
  assistantBriefRetryDelay,
} = require('../dist/main/assistant-brief-auto-sync');

const WRITE_TOKEN = 'write-token-that-must-never-enter-auto-sync-state-0123456789';

function sampleBrief() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'device-projection', 'brief.sample.json'), 'utf8'));
}

function relayStatus(overrides = {}) {
  return {
    enabled: true,
    configured: true,
    state: 'ready',
    pending: false,
    ...overrides,
  };
}

function autoConfig(overrides = {}) {
  return {
    enabled: true,
    checkIntervalMs: 60000,
    pauseOnBattery: true,
    ...overrides,
  };
}

function fakeScheduler() {
  const timers = [];
  return {
    timers,
    scheduleTimer(callback, delayMs) {
      const timer = { callback, delayMs, cancelled: false };
      timers.push(timer);
      return timer;
    },
    cancelTimer(timer) {
      timer.cancelled = true;
    },
    active() {
      return timers.filter((timer) => !timer.cancelled);
    },
  };
}

function successResult(revision = 1) {
  return { success: true, status: relayStatus({ state: 'published', revision }) };
}

test('auto sync fingerprint ignores volatile freshness while retaining display semantics', () => {
  const first = sampleBrief();
  const second = sampleBrief();
  second.generatedAt = '2026-08-28T00:16:00.000Z';
  second.freshness.agendaAt = '2026-08-28T00:16:00.000Z';
  second.freshness.actionsAt = '2026-08-28T00:16:00.000Z';
  second.freshness.topicsAt = '2026-08-28T00:16:00.000Z';
  second.topics.lastSyncAt = '2026-08-28T00:16:00.000Z';

  assert.equal(assistantBriefContentFingerprint(first), assistantBriefContentFingerprint(second));
  second.actions.items[0].title = '显示内容确实发生变化';
  assert.notEqual(assistantBriefContentFingerprint(first), assistantBriefContentFingerprint(second));
  assert.equal(assistantBriefRetryDelay(1, 0.5), 15000);
  assert.equal(assistantBriefRetryDelay(2, 0.5), 30000);
  assert.equal(assistantBriefRetryDelay(100, 1), 900000);
});

test('auto sync is default-off and cannot schedule or publish while disabled', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-auto-disabled-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const scheduler = fakeScheduler();
  let snapshotCount = 0;
  let publishCount = 0;
  const autoSync = new AssistantBriefAutoSync(undefined, directory, {
    getSnapshot: async () => { snapshotCount += 1; return sampleBrief(); },
    publish: async () => { publishCount += 1; return successResult(); },
    getRelayStatus: () => relayStatus(),
    isNetworkOnline: () => true,
    isOnBatteryPower: () => false,
    scheduleTimer: scheduler.scheduleTimer,
    cancelTimer: scheduler.cancelTimer,
  });

  autoSync.start();
  assert.equal(autoSync.getStatus().state, 'disabled');
  assert.equal(scheduler.active().length, 0);
  await autoSync.runCheck('manual');
  assert.equal(snapshotCount, 0);
  assert.equal(publishCount, 0);
  assert.equal((await autoSync.setPaused(true)).success, false);
});

test('auto sync publishes changed content only and persists metadata without brief content', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-auto-change-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const scheduler = fakeScheduler();
  let snapshot = sampleBrief();
  let publishCount = 0;
  const autoSync = new AssistantBriefAutoSync(autoConfig(), directory, {
    getSnapshot: async () => JSON.parse(JSON.stringify(snapshot)),
    publish: async () => { publishCount += 1; return successResult(publishCount); },
    getRelayStatus: () => relayStatus(),
    isNetworkOnline: () => true,
    isOnBatteryPower: () => false,
    now: () => new Date('2026-09-01T00:00:00.000Z'),
    random: () => 0.5,
    scheduleTimer: scheduler.scheduleTimer,
    cancelTimer: scheduler.cancelTimer,
  });

  autoSync.start();
  await autoSync.runCheck('startup');
  assert.equal(publishCount, 1);
  assert.equal(autoSync.getStatus().state, 'idle');
  assert.equal(autoSync.getStatus().history[0].result, 'published');

  snapshot.generatedAt = '2026-09-01T00:01:00.000Z';
  snapshot.freshness.agendaAt = '2026-09-01T00:01:00.000Z';
  snapshot.topics.lastSyncAt = '2026-09-01T00:01:00.000Z';
  await autoSync.runCheck('schedule');
  assert.equal(publishCount, 1);

  snapshot.actions.items[0].title = '最新行动标题';
  await autoSync.runCheck('change');
  assert.equal(publishCount, 2);
  assert.equal(autoSync.getStatus().history[0].revision, 2);

  const statePath = path.join(directory, 'panel-data', 'assistant-brief-auto-sync-state.json');
  const persisted = fs.readFileSync(statePath, 'utf8');
  assert.equal(persisted.includes('最新行动标题'), false);
  assert.equal(persisted.includes(WRITE_TOKEN), false);
  assert.equal(persisted.includes('pendingSnapshot'), false);
  assert.match(JSON.parse(persisted).lastPublishedFingerprint, /^sha256-[a-f0-9]{64}$/);
  autoSync.stop();
});

test('auto sync defers before snapshot generation when network or power policy blocks it', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-auto-constraints-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const scheduler = fakeScheduler();
  let online = false;
  let battery = false;
  let snapshotCount = 0;
  let publishCount = 0;
  const autoSync = new AssistantBriefAutoSync(autoConfig(), directory, {
    getSnapshot: async () => { snapshotCount += 1; return sampleBrief(); },
    publish: async () => { publishCount += 1; return successResult(); },
    getRelayStatus: () => relayStatus(),
    isNetworkOnline: () => online,
    isOnBatteryPower: () => battery,
    scheduleTimer: scheduler.scheduleTimer,
    cancelTimer: scheduler.cancelTimer,
  });

  autoSync.start();
  await autoSync.runCheck('startup');
  assert.equal(autoSync.getStatus().state, 'waiting-network');
  assert.equal(autoSync.getStatus().history[0].result, 'deferred-network');
  assert.equal(snapshotCount, 0);

  online = true;
  battery = true;
  await autoSync.runCheck('schedule');
  assert.equal(autoSync.getStatus().state, 'waiting-power');
  assert.equal(autoSync.getStatus().history[0].result, 'deferred-power');
  assert.equal(snapshotCount, 0);

  battery = false;
  await autoSync.runCheck('schedule');
  assert.equal(snapshotCount, 1);
  assert.equal(publishCount, 1);
  autoSync.stop();
});

test('auto sync defers transient aggregation snapshots instead of publishing poll churn', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-auto-transient-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const scheduler = fakeScheduler();
  const snapshot = sampleBrief();
  snapshot.topics.state = 'syncing';
  let publishCount = 0;
  const autoSync = new AssistantBriefAutoSync(autoConfig(), directory, {
    getSnapshot: async () => snapshot,
    publish: async () => { publishCount += 1; return successResult(); },
    getRelayStatus: () => relayStatus(),
    isNetworkOnline: () => true,
    isOnBatteryPower: () => false,
    scheduleTimer: scheduler.scheduleTimer,
    cancelTimer: scheduler.cancelTimer,
  });

  autoSync.start();
  await autoSync.runCheck('startup');
  assert.equal(publishCount, 0);
  assert.equal(autoSync.getStatus().state, 'checking');
  assert.equal(scheduler.active().at(-1).delayMs, 3000);
  autoSync.stop();
});

test('auto sync applies bounded backoff and restores retry metadata after restart', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-auto-retry-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const scheduler = fakeScheduler();
  const now = new Date('2026-09-01T00:00:00.000Z');
  const dependencies = {
    getSnapshot: async () => sampleBrief(),
    publish: async () => ({ success: false, error: '无法连接设备简报中继；快照已保留，可稍后手动重试', status: relayStatus({ state: 'queued', pending: true }) }),
    getRelayStatus: () => relayStatus(),
    isNetworkOnline: () => true,
    isOnBatteryPower: () => false,
    now: () => now,
    random: () => 0.5,
    scheduleTimer: scheduler.scheduleTimer,
    cancelTimer: scheduler.cancelTimer,
  };
  const autoSync = new AssistantBriefAutoSync(autoConfig(), directory, dependencies);
  autoSync.start();
  await autoSync.runCheck('startup');

  const status = autoSync.getStatus();
  assert.equal(status.state, 'retry-wait');
  assert.equal(status.consecutiveFailures, 1);
  assert.equal(status.lastErrorCode, 'network');
  assert.equal(status.nextRetryAt, '2026-09-01T00:00:15.000Z');
  assert.equal(scheduler.active().at(-1).delayMs, 15000);

  autoSync.notifyLocalChange();
  assert.equal(autoSync.getStatus().state, 'retry-wait');
  assert.equal(scheduler.active().at(-1).delayMs, 15000);
  autoSync.stop();

  const restoredScheduler = fakeScheduler();
  const restored = new AssistantBriefAutoSync(autoConfig(), directory, {
    ...dependencies,
    scheduleTimer: restoredScheduler.scheduleTimer,
    cancelTimer: restoredScheduler.cancelTimer,
  });
  restored.start();
  assert.equal(restored.getStatus().state, 'retry-wait');
  assert.equal(restored.getStatus().consecutiveFailures, 1);
  assert.equal(restoredScheduler.active()[0].delayMs, 15000);
  restored.stop();
});

test('a change queued during a failed publish cannot bypass retry backoff', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-auto-pending-retry-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const scheduler = fakeScheduler();
  let finishPublish;
  let markPublishStarted;
  const publishStarted = new Promise((resolve) => { markPublishStarted = resolve; });
  const autoSync = new AssistantBriefAutoSync(autoConfig(), directory, {
    getSnapshot: async () => sampleBrief(),
    publish: async () => {
      markPublishStarted();
      return new Promise((resolve) => {
        finishPublish = () => resolve({
          success: false,
          error: '无法连接设备简报中继；快照已保留，可稍后手动重试',
          status: relayStatus({ state: 'queued', pending: true }),
        });
      });
    },
    getRelayStatus: () => relayStatus(),
    isNetworkOnline: () => true,
    isOnBatteryPower: () => false,
    now: () => new Date('2026-09-01T00:00:00.000Z'),
    random: () => 0.5,
    scheduleTimer: scheduler.scheduleTimer,
    cancelTimer: scheduler.cancelTimer,
  });

  autoSync.start();
  const run = autoSync.runCheck('startup');
  await publishStarted;
  autoSync.notifyLocalChange();
  const debounceTimer = scheduler.active().find((timer) => timer.delayMs === 3000);
  assert.ok(debounceTimer);
  debounceTimer.cancelled = true;
  debounceTimer.callback();
  finishPublish();
  await run;

  assert.equal(autoSync.getStatus().state, 'retry-wait');
  assert.equal(scheduler.active().some((timer) => timer.delayMs === 0), false);
  assert.equal(scheduler.active().at(-1).delayMs, 15000);
  autoSync.stop();
});

test('manual success seeds the semantic fingerprint and pause aborts an active automatic request', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-auto-pause-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const scheduler = fakeScheduler();
  const snapshot = sampleBrief();
  let publishCount = 0;
  let releasePublish;
  let signalWasAborted = false;
  const publishStarted = new Promise((resolve) => { releasePublish = resolve; });
  const blockingPublish = async (_value, signal) => {
    publishCount += 1;
    releasePublish();
    return new Promise((resolve) => {
      signal.addEventListener('abort', () => {
        signalWasAborted = true;
        resolve({ success: false, error: '发布超时', status: relayStatus({ state: 'queued', pending: true }) });
      }, { once: true });
    });
  };
  const autoSync = new AssistantBriefAutoSync(autoConfig(), directory, {
    getSnapshot: async () => sampleBrief(),
    publish: blockingPublish,
    getRelayStatus: () => relayStatus(),
    isNetworkOnline: () => true,
    isOnBatteryPower: () => false,
    scheduleTimer: scheduler.scheduleTimer,
    cancelTimer: scheduler.cancelTimer,
  });

  autoSync.recordManualPublish(snapshot, successResult(4));
  autoSync.start();
  await autoSync.runCheck('startup');
  assert.equal(publishCount, 0);

  const changed = sampleBrief();
  changed.focus.title = '变化后的焦点';
  autoSync.stop();

  const aborting = new AssistantBriefAutoSync(autoConfig(), path.join(directory, 'aborting'), {
    getSnapshot: async () => changed,
    publish: blockingPublish,
    getRelayStatus: () => relayStatus(),
    isNetworkOnline: () => true,
    isOnBatteryPower: () => false,
    scheduleTimer: scheduler.scheduleTimer,
    cancelTimer: scheduler.cancelTimer,
  });
  aborting.start();
  const run = aborting.runCheck('change');
  await publishStarted;
  const pauseResult = await aborting.setPaused(true);
  await run;
  assert.equal(pauseResult.success, true);
  assert.equal(signalWasAborted, true);
  assert.equal(aborting.getStatus().state, 'paused');
  assert.equal(scheduler.active().length, 0);
});

test('a local change arriving during publish is queued and checked immediately afterwards', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-auto-concurrency-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const scheduler = fakeScheduler();
  let snapshot = sampleBrief();
  let finishFirstPublish;
  let markFirstPublishStarted;
  let markSecondPublishFinished;
  const firstPublishStarted = new Promise((resolve) => { markFirstPublishStarted = resolve; });
  const secondPublishFinished = new Promise((resolve) => { markSecondPublishFinished = resolve; });
  let publishCount = 0;
  const autoSync = new AssistantBriefAutoSync(autoConfig(), directory, {
    getSnapshot: async () => JSON.parse(JSON.stringify(snapshot)),
    publish: async () => {
      publishCount += 1;
      if (publishCount === 1) {
        markFirstPublishStarted();
        return new Promise((resolve) => { finishFirstPublish = () => resolve(successResult(1)); });
      }
      markSecondPublishFinished();
      return successResult(2);
    },
    getRelayStatus: () => relayStatus(),
    isNetworkOnline: () => true,
    isOnBatteryPower: () => false,
    scheduleTimer: scheduler.scheduleTimer,
    cancelTimer: scheduler.cancelTimer,
  });

  autoSync.start();
  const firstRun = autoSync.runCheck('startup');
  await firstPublishStarted;
  snapshot.focus.title = '发布期间到达的新焦点';
  autoSync.notifyLocalChange();
  const debounceTimer = scheduler.active().find((timer) => timer.delayMs === 3000);
  assert.ok(debounceTimer);
  debounceTimer.cancelled = true;
  debounceTimer.callback();
  finishFirstPublish();
  await firstRun;

  const immediateTimer = scheduler.active().find((timer) => timer.delayMs === 0);
  assert.ok(immediateTimer);
  immediateTimer.cancelled = true;
  immediateTimer.callback();
  await secondPublishFinished;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(publishCount, 2);
  assert.equal(autoSync.getStatus().history[0].revision, 2);
  autoSync.stop();
});
