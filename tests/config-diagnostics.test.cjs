const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  buildConfigurationSnapshot,
  createPersonalConfigDraft,
  normalizePersonalConfigDraft,
} = require('../dist/main/config-diagnostics');

function runtimeStatus() {
  return {
    mode: 'personal',
    transitioning: false,
    updatedAt: new Date().toISOString(),
    components: {
      personalQQ: { running: true, processCount: 3 },
      napCat: { running: false, processCount: 0, apiHealthy: false },
      astrBot: { running: false, processCount: 0, wsHealthy: false },
    },
  };
}

test('configuration diagnostics are read-only, redacted and actionable', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-diagnostics-'));
  const schedulePath = path.join(dataDir, 'schedule.xls');
  const qqPath = path.join(dataDir, 'QQ.exe');
  const napCatPath = path.join(dataDir, 'NapCat.exe');
  const astrBotPath = path.join(dataDir, 'AstrBot.exe');
  const napCatConfig = path.join(dataDir, 'napcat-config');
  fs.writeFileSync(schedulePath, 'fixture');
  fs.writeFileSync(qqPath, 'fixture');
  fs.writeFileSync(napCatPath, 'fixture');
  fs.writeFileSync(astrBotPath, 'fixture');
  fs.mkdirSync(napCatConfig);

  try {
    const config = {
      agenda: { term: {
        id: 'term', label: '测试学期', timezone: 'Asia/Shanghai', utcOffset: '+08:00',
        weekOneMonday: '2026-08-31', sourcePath: schedulePath,
        periods: { '1-2': { start: '08:00', end: '09:45' } },
      } },
      qqRuntime: {
        enabled: true,
        rollbackToPersonalOnBotFailure: true,
        astrBot: { executable: astrBotPath, installRoot: dataDir, healthHost: '127.0.0.1', healthPort: 6199, startupTimeoutMs: 45000, keepRunningInPersonalMode: true },
        napCat: { installRoot: dataDir, launcherExecutable: napCatPath, quickLoginScript: napCatPath, configDir: napCatConfig, startupTimeoutMs: 45000 },
        personalQQ: { executable: qqPath, processRoot: dataDir },
      },
      informationAggregation: {
        enabled: true, pollIntervalMs: 30000, historyCountPerGroup: 80, retentionDays: 7,
        topicLookbackHours: 48, topicWindowMinutes: 120, maxStoredMessages: 5000, maxTopics: 30,
        groups: [],
        interests: { positiveKeywords: ['课程'], negativeKeywords: [], announcementKeywords: ['通知'] },
      },
      briefRelay: {
        enabled: true,
        endpoint: 'https://brief.example.test/relay',
        writeToken: 'diagnostic-secret-write-token-0123456789',
        requestTimeoutMs: 10000,
        autoSync: { enabled: true, checkIntervalMs: 60000, pauseOnBattery: true },
      },
    };
    const sourcePath = path.join(dataDir, 'personal-config.json');
    fs.writeFileSync(sourcePath, '{}');
    const snapshot = buildConfigurationSnapshot({
      loaded: { config, sourcePath, warnings: [] },
      userDataPath: dataDir,
      runtimeStatus: runtimeStatus(),
      agendaSnapshot: {
        generatedAt: new Date().toISOString(),
        next: { id: 'course', source: 'course', title: '操作系统', start: '2026-08-31T02:05:00.000Z', end: '2026-08-31T03:50:00.000Z', ongoing: false },
        upcoming: [], warnings: [],
      },
      managedNapCatUrl: 'http://127.0.0.1:4096',
      probeRuntime: true,
    });

    assert.equal(snapshot.safety.processMutation, false);
    assert.equal(snapshot.safety.networkScope, 'localhost-only');
    assert.equal(snapshot.overallStatus, 'attention');
    assert.equal(snapshot.checks.find((check) => check.id === 'agenda-source').status, 'pass');
    assert.equal(snapshot.checks.find((check) => check.id === 'aggregation-groups').status, 'warning');
    assert.equal(snapshot.checks.find((check) => check.id === 'relay-endpoint').status, 'pass');
    assert.equal(snapshot.checks.find((check) => check.id === 'relay-write-token').status, 'pass');
    assert.match(snapshot.checks.find((check) => check.id === 'relay-publish-mode').summary, /有界自动同步已启用/);
    assert.equal(snapshot.config.briefRelay.writeToken, '');
    assert.equal(snapshot.config.briefRelay.writeTokenConfigured, true);
    assert.deepEqual(snapshot.config.briefRelay.autoSync, { enabled: true, checkIntervalMs: 60000, pauseOnBattery: true });
    assert.equal(JSON.stringify(snapshot).includes('accessToken'), false);
    assert.equal(JSON.stringify(snapshot).includes('diagnostic-secret-write-token'), false);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('configuration draft normalization applies safe operating bounds', () => {
  const draft = createPersonalConfigDraft({ agenda: {} });
  assert.equal(draft.informationAggregation.enabled, false);
  assert.deepEqual(
    draft.quickLaunch.items.map((item) => item.label),
    ['Codex', 'Bilibili'],
  );
  draft.quickLaunch.items = Array.from({ length: 25 }, (_, index) => ({
    id: `quick-${index}`,
    label: `入口-${index}-${'长'.repeat(100)}`,
    type: 'url',
    target: `https://example.test/${index}`,
  }));
  draft.informationAggregation.pollIntervalMs = 100;
  draft.informationAggregation.retentionDays = 999;
  draft.informationAggregation.groups = [
    null,
    ...Array.from({ length: 25 }, (_, index) => ({
      id: `${12345000000 + index}${'9'.repeat(30)}`,
      name: `群 ${index}${'名'.repeat(200)}`,
      enabled: true,
      priority: 999,
    })),
  ];
  draft.informationAggregation.interests.positiveKeywords = Array.from(
    { length: 120 },
    (_, index) => `关键词-${index}-${'长'.repeat(120)}`,
  );
  draft.qqRuntime.astrBot.healthPort = 99999;
  draft.qqRuntime.astrBot.healthHost = 'h'.repeat(300);
  draft.briefRelay.enabled = true;
  draft.briefRelay.endpoint = `https://brief.example.test/${'e'.repeat(3000)}`;
  draft.briefRelay.requestTimeoutMs = 999999;
  draft.briefRelay.autoSync.enabled = true;
  draft.briefRelay.autoSync.checkIntervalMs = 9999999;
  draft.briefRelay.autoSync.pauseOnBattery = false;
  const normalized = normalizePersonalConfigDraft(draft, {
    agenda: {},
    briefRelay: {
      enabled: true,
      endpoint: 'https://old.example.test',
      writeToken: 'preserved-write-token-01234567890123456789',
      requestTimeoutMs: 10000,
    },
  });

  assert.equal(normalized.informationAggregation.pollIntervalMs, 15000);
  assert.equal(normalized.quickLaunch.items.length, 20);
  assert.equal(normalized.quickLaunch.items[0].label.length, 80);
  assert.equal(normalized.informationAggregation.retentionDays, 90);
  assert.equal(normalized.informationAggregation.groups.length, 20);
  assert.equal(normalized.informationAggregation.groups[0].id.length, 20);
  assert.equal(normalized.informationAggregation.groups[0].name.length, 120);
  assert.equal(normalized.informationAggregation.groups[0].priority, 5);
  assert.equal(normalized.informationAggregation.interests.positiveKeywords.length, 100);
  assert.equal(normalized.informationAggregation.interests.positiveKeywords[0].length, 100);
  assert.equal(normalized.qqRuntime.astrBot.healthPort, 65535);
  assert.equal(normalized.qqRuntime.astrBot.healthHost.length, 255);
  assert.equal(normalized.briefRelay.endpoint.length, 2048);
  assert.equal(normalized.briefRelay.requestTimeoutMs, 60000);
  assert.equal(normalized.briefRelay.writeToken, 'preserved-write-token-01234567890123456789');
  assert.deepEqual(normalized.briefRelay.autoSync, { enabled: true, checkIntervalMs: 900000, pauseOnBattery: false });
});

test('configuration draft reports only a valid relay token as configured', () => {
  const invalid = createPersonalConfigDraft({
    agenda: {},
    briefRelay: {
      enabled: true,
      endpoint: 'https://brief.example.test',
      writeToken: 'too-short',
      requestTimeoutMs: 10000,
    },
  });
  assert.equal(invalid.briefRelay.writeToken, '');
  assert.equal(invalid.briefRelay.writeTokenConfigured, false);
});
