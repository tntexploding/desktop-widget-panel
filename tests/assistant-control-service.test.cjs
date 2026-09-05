const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  AssistantControlService,
  findCodexTarget,
  isQuietHoursActive,
  normalizeAssistantControlSettings,
} = require('../dist/main/assistant-control-service');

function localDate(hour, minute = 0, day = 31) {
  return new Date(2026, 7, day, hour, minute, 0, 0);
}

function actionSnapshot(actions, now) {
  const open = actions.filter((action) => action.status === 'open');
  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    actions,
    counts: {
      open: open.length,
      unscheduled: open.filter((action) => !action.dueAt).length,
      scheduled: open.filter((action) => action.dueAt).length,
      overdue: open.filter((action) => action.dueAt && new Date(action.dueAt) < now).length,
      done: 0,
      dismissed: 0,
    },
  };
}

function createService(directory, agendaItems, actions, notifications, codexSearchRoots = []) {
  return new AssistantControlService({
    userDataPath: directory,
    getAgendaSnapshot: async (now) => ({
      generatedAt: now.toISOString(),
      next: agendaItems[0] || null,
      upcoming: agendaItems,
      warnings: [],
    }),
    getActionSnapshot: (now) => actionSnapshot(actions, now),
    codexSearchRoots,
  }).on('notification', (payload) => notifications.push(payload));
}

test('assistant reminders deliver once, persist dedupe state and never persist private titles', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-assistant-control-'));
  const now = localDate(8, 50);
  const agendaItems = [{
    id: 'course-a', source: 'course', title: 'Distributed Systems',
    start: localDate(9, 0).toISOString(), end: localDate(10, 0).toISOString(), ongoing: false,
  }];
  const actions = [{
    id: 'action-a', title: 'Finish private assignment', status: 'open', priority: 'high', source: 'manual',
    notes: 'Private action notes must stay in the action store',
    target: { type: 'file', value: 'C:\\Private\\secret-tool.exe' },
    dueAt: localDate(9, 20).toISOString(), createdAt: now.toISOString(), updatedAt: now.toISOString(),
  }];
  const notifications = [];
  try {
    const service = createService(directory, agendaItems, actions, notifications);
    const first = await service.refresh(now, true);
    assert.equal(notifications.length, 2);
    assert.equal(first.reminders.recent.length, 2);
    await service.refresh(now, true);
    assert.equal(notifications.length, 2);

    const persisted = fs.readFileSync(path.join(directory, 'panel-data', 'assistant-control', 'state.json'), 'utf8');
    assert.equal(persisted.includes('Distributed Systems'), false);
    assert.equal(persisted.includes('Finish private assignment'), false);
    assert.equal(persisted.includes('Private action notes'), false);
    assert.equal(persisted.includes('secret-tool.exe'), false);

    const afterRestartNotifications = [];
    const restarted = createService(directory, agendaItems, actions, afterRestartNotifications);
    await restarted.refresh(now, true);
    assert.equal(afterRestartNotifications.length, 0);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('delivered reminders can be snoozed and delivered again without duplicating other records', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-assistant-snooze-'));
  const now = localDate(8, 50);
  const agendaItems = [{
    id: 'course-b', source: 'course', title: 'Operating Systems',
    start: localDate(9, 5).toISOString(), end: localDate(10, 0).toISOString(), ongoing: false,
  }];
  const notifications = [];
  try {
    const service = createService(directory, agendaItems, [], notifications);
    const delivered = await service.refresh(now, true);
    assert.equal(notifications.length, 1);
    const reminder = delivered.reminders.recent[0];

    const snoozed = await service.snooze(reminder.id, 10, now);
    assert.equal(snoozed.reminders.pending[0].status, 'snoozed');
    await service.refresh(localDate(8, 59), true);
    assert.equal(notifications.length, 1);
    await service.refresh(localDate(9, 0), true);
    assert.equal(notifications.length, 2);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('omitted snooze duration uses the configured default and waits until that time', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-assistant-default-snooze-'));
  const now = localDate(8, 50);
  const agendaItems = [{
    id: 'course-default-snooze', source: 'course', title: 'Configured reminder',
    start: localDate(9, 5).toISOString(), end: localDate(10, 0).toISOString(), ongoing: false,
  }];
  const notifications = [];
  try {
    const service = createService(directory, agendaItems, [], notifications);
    await service.updateSettings({ reminders: { defaultSnoozeMinutes: 25 } }, now);
    const delivered = await service.refresh(now, true);
    assert.equal(notifications.length, 1);
    const snoozed = await service.snooze(delivered.reminders.recent[0].id, undefined, now);
    assert.equal(snoozed.reminders.pending[0].status, 'snoozed');
    assert.equal(snoozed.reminders.pending[0].snoozedUntil, localDate(9, 15).toISOString());
    await service.refresh(localDate(9, 14), true);
    assert.equal(notifications.length, 1);
    await service.refresh(localDate(9, 15), true);
    assert.equal(notifications.length, 2);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('every reminder in a delivery batch emits even when the recent UI list is truncated', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-assistant-batch-'));
  const now = localDate(8, 50);
  const actions = Array.from({ length: 12 }, (_, index) => ({
    id: `action-batch-${index}`,
    title: `Batch action ${index}`,
    status: 'open',
    priority: 'medium',
    source: 'manual',
    dueAt: localDate(9, 0).toISOString(),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  }));
  const notifications = [];
  try {
    const service = createService(directory, [], actions, notifications);
    const delivered = await service.refresh(now, true);
    assert.equal(delivered.reminders.recent.length, 8);
    assert.equal(notifications.length, 12);
    assert.equal(new Set(notifications.map((payload) => payload.item.id)).size, 12);
    await service.refresh(now, true);
    assert.equal(notifications.length, 12);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('quiet hours suppress due work and release still-valid reminders afterwards', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-assistant-quiet-'));
  const quietNow = localDate(23, 30);
  const due = localDate(7, 10, 32);
  const actions = [{
    id: 'action-night', title: 'Morning preparation', status: 'open', priority: 'medium', source: 'manual',
    dueAt: due.toISOString(), createdAt: quietNow.toISOString(), updatedAt: quietNow.toISOString(),
  }];
  const notifications = [];
  try {
    const service = createService(directory, [], actions, notifications);
    await service.updateSettings({ reminders: { actionLeadMinutes: 600 } }, quietNow);
    const quietSnapshot = await service.refresh(quietNow, true);
    assert.equal(quietSnapshot.quietHoursActive, true);
    assert.equal(quietSnapshot.reminders.pending[0].status, 'due');
    assert.equal(notifications.length, 0);

    const morning = localDate(7, 31, 32);
    assert.equal(isQuietHoursActive(quietSnapshot.settings.reminders, morning), false);
    await service.refresh(morning, true);
    assert.equal(notifications.length, 1);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('assistant settings normalize bounds and Codex auto-detection chooses the newest valid executable', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-codex-target-'));
  try {
    const older = path.join(directory, 'older');
    const newer = path.join(directory, 'newer');
    fs.mkdirSync(older);
    fs.mkdirSync(newer);
    fs.writeFileSync(path.join(older, 'codex.exe'), 'old');
    fs.writeFileSync(path.join(newer, 'codex.exe'), 'new');
    fs.utimesSync(path.join(older, 'codex.exe'), localDate(8), localDate(8));
    fs.utimesSync(path.join(newer, 'codex.exe'), localDate(9), localDate(9));
    assert.equal(findCodexTarget('', [directory]), path.join(newer, 'codex.exe'));

    const normalized = normalizeAssistantControlSettings({
      reminders: { agendaLeadMinutes: 9999, defaultSnoozeMinutes: 1, quietHoursStart: '99:00' },
      quickActions: { entertainmentUrl: 'http://example.com/' },
    });
    assert.equal(normalized.reminders.agendaLeadMinutes, 240);
    assert.equal(normalized.reminders.defaultSnoozeMinutes, 5);
    assert.equal(normalized.reminders.quietHoursStart, '22:30');
    assert.equal(normalized.quickActions.entertainmentUrl, 'https://www.bilibili.com/');
    assert.equal(normalized.globalShortcut.enabled, true);
    assert.equal(normalized.globalShortcut.accelerator, 'Ctrl+Shift+Space');
    const alternateShortcut = normalizeAssistantControlSettings({
      globalShortcut: { enabled: false, accelerator: 'Ctrl+Alt+Space' },
    });
    assert.equal(alternateShortcut.globalShortcut.enabled, false);
    assert.equal(alternateShortcut.globalShortcut.accelerator, 'Ctrl+Alt+Space');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('assistant execution history persists only fixed metadata and survives restart', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-execution-history-'));
  try {
    const service = createService(directory, [], [], []);
    const snapshot = await service.recordExecution('open-action-target', 'failed', {
      source: 'action',
      sourceId: 'action-private',
      failureCode: 'target-not-allowed',
    });
    assert.equal(snapshot.executions.recent.length, 1);
    assert.equal(snapshot.executions.recent[0].operation, 'open-action-target');
    assert.equal(snapshot.executions.recent[0].failureCode, 'target-not-allowed');

    const persisted = fs.readFileSync(path.join(directory, 'panel-data', 'assistant-control', 'state.json'), 'utf8');
    assert.equal(persisted.includes('Private title'), false);
    assert.equal(persisted.includes('C:\\Private'), false);

    const restarted = createService(directory, [], [], []);
    const afterRestart = await restarted.refresh(new Date(), false);
    assert.equal(afterRestart.executions.recent.length, 1);
    assert.equal(afterRestart.executions.recent[0].sourceId, 'action-private');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
