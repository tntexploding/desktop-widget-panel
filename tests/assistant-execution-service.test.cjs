const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  AssistantExecutionService,
  resolveAssistantExecutionTarget,
} = require('../dist/main/assistant-execution-service');

function reminder(overrides = {}) {
  return {
    id: 'reminder-test',
    source: 'action',
    sourceId: 'action-test',
    title: 'Private title',
    dueAt: new Date().toISOString(),
    remindAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    detail: 'now',
    status: 'due',
    canComplete: true,
    canOpenTarget: true,
    ...overrides,
  };
}

test('assistant execution resolves only HTTPS or safe local regular files', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-execution-target-'));
  const documentPath = path.join(directory, 'notes.txt');
  const scriptPath = path.join(directory, 'unsafe.cmd');
  const executablePath = path.join(directory, 'unsafe.exe');
  const unknownPath = path.join(directory, 'unknown.bin');
  fs.writeFileSync(documentPath, 'notes');
  fs.writeFileSync(scriptPath, 'echo unsafe');
  fs.writeFileSync(executablePath, 'MZ');
  fs.writeFileSync(unknownPath, 'unknown');
  try {
    assert.deepEqual(resolveAssistantExecutionTarget({ type: 'url', value: 'https://example.com/work' }), {
      type: 'url', value: 'https://example.com/work',
    });
    assert.equal(resolveAssistantExecutionTarget({ type: 'url', value: 'http://example.com/work' }), null);
    assert.deepEqual(resolveAssistantExecutionTarget({ type: 'file', value: documentPath }), {
      type: 'file', value: documentPath,
    });
    assert.equal(resolveAssistantExecutionTarget({ type: 'file', value: scriptPath }), null);
    assert.equal(resolveAssistantExecutionTarget({ type: 'file', value: executablePath }), null);
    assert.equal(resolveAssistantExecutionTarget({ type: 'file', value: unknownPath }), null);
    assert.equal(resolveAssistantExecutionTarget({ type: 'file', value: path.join(directory, 'missing.txt') }), null);
    if (process.platform === 'win32') {
      assert.equal(resolveAssistantExecutionTarget({ type: 'file', value: '\\\\server\\share\\notes.txt' }), null);
      assert.equal(resolveAssistantExecutionTarget({ type: 'file', value: `${documentPath}:stream.txt` }), null);
      assert.equal(resolveAssistantExecutionTarget({ type: 'file', value: `${documentPath}.` }), null);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('assistant execution binds operations to stored action IDs and fixed enums', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-execution-flow-'));
  const targetPath = path.join(directory, 'target.txt');
  fs.writeFileSync(targetPath, 'target');
  const actions = new Map([['action-test', {
    id: 'action-test', title: 'Private title', status: 'open', priority: 'medium', source: 'manual',
    target: { type: 'file', value: targetPath },
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }]]);
  const opened = [];
  const updates = [];
  const service = new AssistantExecutionService({
    getActionById: (id) => actions.get(id) || null,
    updateAction: (request) => {
      updates.push(request);
      const current = actions.get(request.id);
      const next = { ...current, status: 'done', completedAt: new Date().toISOString() };
      actions.set(request.id, next);
      return { action: next, snapshot: { actions: [], counts: {} } };
    },
    openPath: async (target) => { opened.push(target); return ''; },
    openExternal: async (target) => { opened.push(target); },
  });
  try {
    const navigation = await service.executeReminder(reminder(), 'show-source');
    assert.deepEqual(navigation.navigation, { widgetType: 'assistantActions', sourceId: 'action-test' });

    const earlyCompletion = await service.executeReminder(reminder({ status: 'upcoming' }), 'complete');
    assert.equal(earlyCompletion.success, false);
    assert.equal(earlyCompletion.failureCode, 'operation-not-allowed');

    const blockedOpen = await service.executeReminder(reminder({ canOpenTarget: false }), 'open-target');
    assert.equal(blockedOpen.success, false);
    assert.equal(blockedOpen.failureCode, 'operation-not-allowed');
    assert.deepEqual(opened, []);

    const openedResult = await service.executeReminder(reminder(), 'open-target');
    assert.equal(openedResult.success, true);
    assert.deepEqual(opened, [targetPath]);

    const completed = await service.executeReminder(reminder(), 'complete');
    assert.equal(completed.success, true);
    assert.deepEqual(updates, [{ id: 'action-test', status: 'done' }]);

    const repeated = await service.executeReminder(reminder(), 'complete');
    assert.equal(repeated.success, false);
    assert.equal(repeated.failureCode, 'action-not-open');

    const agendaCompletion = await service.executeReminder(reminder({ source: 'agenda', sourceId: 'course-test' }), 'complete');
    assert.equal(agendaCompletion.success, false);
    assert.equal(agendaCompletion.failureCode, 'operation-not-allowed');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
