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
    assert.equal(JSON.stringify(snapshot).includes('accessToken'), false);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('configuration draft normalization applies safe operating bounds', () => {
  const draft = createPersonalConfigDraft({ agenda: {} });
  draft.informationAggregation.pollIntervalMs = 100;
  draft.informationAggregation.retentionDays = 999;
  draft.qqRuntime.astrBot.healthPort = 99999;
  const normalized = normalizePersonalConfigDraft(draft);

  assert.equal(normalized.informationAggregation.pollIntervalMs, 15000);
  assert.equal(normalized.informationAggregation.retentionDays, 90);
  assert.equal(normalized.qqRuntime.astrBot.healthPort, 65535);
});
