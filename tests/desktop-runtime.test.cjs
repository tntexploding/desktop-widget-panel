const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  CURRENT_ONBOARDING_VERSION,
  beginDesktopRuntimeSession,
  createDesktopBackup,
  desktopBackupIsDue,
  getDesktopBackupSummary,
  loadDesktopRuntimeSettings,
  markDesktopRuntimeSessionClean,
  normalizeDesktopRuntimeSettings,
  saveDesktopRuntimeSettings,
} = require('../dist/main/desktop-runtime');
const { serializeLogDetails } = require('../dist/main/app-logger');

function temporaryRuntimeDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-runtime-'));
}

test('runtime settings use bounded defaults and persist normalized values', () => {
  const directory = temporaryRuntimeDirectory();
  try {
    const normalized = normalizeDesktopRuntimeSettings({
      launchAtLogin: true,
      startHidden: 'yes',
      closeToTray: false,
      onboardingVersion: 999,
    });
    assert.equal(normalized.launchAtLogin, true);
    assert.equal(normalized.startHidden, true);
    assert.equal(normalized.closeToTray, false);
    assert.equal(normalized.onboardingVersion, 100);

    saveDesktopRuntimeSettings(directory, {
      ...normalized,
      onboardingVersion: CURRENT_ONBOARDING_VERSION,
    });
    const loaded = loadDesktopRuntimeSettings(directory);
    assert.equal(loaded.warnings.length, 0);
    assert.equal(loaded.settings.onboardingVersion, CURRENT_ONBOARDING_VERSION);
    assert.equal(loaded.settings.closeToTray, false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('session marker identifies unclean and clean prior exits', () => {
  const directory = temporaryRuntimeDirectory();
  try {
    const first = beginDesktopRuntimeSession(directory, '0.2.0', new Date('2026-08-30T08:00:00.000Z'));
    assert.equal(first.previousExit, 'first-run');
    const unclean = beginDesktopRuntimeSession(directory, '0.2.0', new Date('2026-08-30T08:01:00.000Z'));
    assert.equal(unclean.previousExit, 'unclean');
    markDesktopRuntimeSessionClean(directory, unclean.current, new Date('2026-08-30T08:02:00.000Z'));
    const clean = beginDesktopRuntimeSession(directory, '0.2.0', new Date('2026-08-30T08:03:00.000Z'));
    assert.equal(clean.previousExit, 'clean');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('local backup copies app-managed state and reports the latest snapshot', () => {
  const directory = temporaryRuntimeDirectory();
  try {
    fs.mkdirSync(path.join(directory, 'panel-data', 'widgets'), { recursive: true });
    fs.writeFileSync(path.join(directory, 'panel-data', 'layout.json'), '{"version":1,"items":[]}\n');
    fs.writeFileSync(path.join(directory, 'panel-data', 'widgets', 'agenda-core.json'), '{"id":"agenda-core"}\n');
    fs.writeFileSync(path.join(directory, 'personal-config.json'), '{"agenda":{}}\n');
    saveDesktopRuntimeSettings(directory, { onboardingVersion: 1, automaticDailyBackup: true });

    assert.equal(desktopBackupIsDue(directory, new Date('2026-08-30T08:00:00.000Z')), true);
    const result = createDesktopBackup(directory, '0.2.0', new Date('2026-08-30T08:00:00.000Z'));
    assert.equal(result.success, true);
    assert.ok(result.backupPath);
    assert.equal(fs.existsSync(path.join(result.backupPath, 'panel-data', 'layout.json')), true);
    assert.equal(fs.existsSync(path.join(result.backupPath, 'personal-config.json')), true);
    const manifest = JSON.parse(fs.readFileSync(path.join(result.backupPath, 'manifest.json'), 'utf8'));
    assert.equal(manifest.appVersion, '0.2.0');
    assert.equal(manifest.fileCount, result.fileCount);

    const summary = getDesktopBackupSummary(directory);
    assert.equal(summary.count, 1);
    assert.equal(summary.latestCreatedAt, '2026-08-30T08:00:00.000Z');
    assert.equal(desktopBackupIsDue(directory, new Date('2026-08-30T09:00:00.000Z')), false);
    assert.equal(desktopBackupIsDue(directory, new Date('2026-08-31T09:00:00.000Z')), true);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('local backup retention removes only snapshots older than the newest seven', () => {
  const directory = temporaryRuntimeDirectory();
  try {
    fs.mkdirSync(path.join(directory, 'panel-data'), { recursive: true });
    fs.writeFileSync(path.join(directory, 'panel-data', 'layout.json'), '{"version":1,"items":[]}\n');
    const results = [];
    for (let day = 1; day <= 9; day += 1) {
      results.push(createDesktopBackup(directory, '0.2.0', new Date(`2026-08-${String(day).padStart(2, '0')}T08:00:00.000Z`)));
    }
    assert.equal(results.every((result) => result.success), true);
    const summary = getDesktopBackupSummary(directory);
    assert.equal(summary.count, 7);
    assert.equal(fs.existsSync(results[0].backupPath), false);
    assert.equal(fs.existsSync(results[1].backupPath), false);
    assert.equal(fs.existsSync(results[2].backupPath), true);
    assert.equal(summary.latestCreatedAt, '2026-08-09T08:00:00.000Z');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('application log detail serialization redacts common credential fields', () => {
  const serialized = serializeLogDetails({
    endpoint: 'https://example.com',
    accessToken: 'secret-value',
    nested: { Authorization: 'Bearer private', message: 'safe' },
  });
  assert.equal(serialized.includes('secret-value'), false);
  assert.equal(serialized.includes('Bearer private'), false);
  assert.equal(serialized.includes('https://example.com'), true);
  assert.equal(serialized.includes('safe'), true);
});
