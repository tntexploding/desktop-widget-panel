const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AssistantActionService } = require('../dist/main/assistant-action-service');

test('assistant action service persists actions and deduplicates source topics', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-actions-'));
  try {
    const service = new AssistantActionService(dataDir);
    const first = service.createAction({
      title: '  整理课程通知  ',
      notes: '确认教室和时间',
      priority: 'high',
      source: 'aggregation-simulation',
      sourceId: 'topic-1',
      sourceLabel: '离线样例',
    });
    assert.equal(first.created, true);
    assert.equal(first.action.title, '整理课程通知');
    assert.equal(first.snapshot.counts.open, 1);

    const duplicate = service.createAction({
      title: '重复主题',
      source: 'aggregation-simulation',
      sourceId: 'topic-1',
    });
    assert.equal(duplicate.created, false);
    assert.equal(duplicate.action.id, first.action.id);
    assert.equal(duplicate.snapshot.counts.open, 1);

    const restored = new AssistantActionService(dataDir);
    const snapshot = restored.getSnapshot({ includeCompleted: true });
    assert.equal(snapshot.schemaVersion, 1);
    assert.equal(snapshot.actions.length, 1);
    assert.equal(snapshot.actions[0].sourceLabel, '离线样例');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('assistant action service orders active work and tracks completion', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-actions-order-'));
  try {
    const service = new AssistantActionService(dataDir);
    const later = service.createAction({
      title: '低优先事项',
      priority: 'low',
      dueAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    }).action;
    const overdue = service.createAction({
      title: '已逾期事项',
      priority: 'medium',
      dueAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    }).action;
    const unscheduled = service.createAction({ title: '高优先事项', priority: 'high' }).action;

    let snapshot = service.getSnapshot({ includeCompleted: true });
    assert.deepEqual(snapshot.actions.map((action) => action.id), [overdue.id, unscheduled.id, later.id]);
    assert.deepEqual(snapshot.counts, { open: 3, unscheduled: 1, scheduled: 2, overdue: 1, done: 0, dismissed: 0 });

    const completed = service.updateAction({ id: overdue.id, status: 'done' });
    assert.ok(completed.action.completedAt);
    assert.equal(completed.snapshot.counts.open, 2);
    assert.equal(completed.snapshot.counts.done, 1);
    assert.equal(service.getSnapshot().actions.some((action) => action.id === overdue.id), false);

    const restored = service.updateAction({ id: overdue.id, status: 'open', dueAt: null });
    assert.equal(restored.action.completedAt, undefined);
    assert.equal(restored.action.dueAt, undefined);
    assert.equal(restored.snapshot.counts.unscheduled, 2);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('assistant action service validates launch targets and ignores malformed persisted records', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-actions-invalid-'));
  const stateDir = path.join(dataDir, 'panel-data', 'assistant-actions');
  const statePath = path.join(stateDir, 'state.json');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify({
    version: 1,
    actions: [
      null,
      { id: 'broken' },
      {
        id: 'valid', title: '保留事项', status: 'open', priority: 'medium', source: 'manual',
        createdAt: new Date().toISOString(), updatedAt: new Date(Date.now() - 1000).toISOString(),
      },
      {
        id: 'valid', title: '保留较新的事项', status: 'open', priority: 'medium', source: 'manual',
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      },
    ],
  }));

  try {
    const service = new AssistantActionService(dataDir);
    const snapshot = service.getSnapshot();
    assert.equal(snapshot.actions.length, 1);
    assert.equal(snapshot.actions[0].title, '保留较新的事项');
    assert.match(snapshot.persistenceWarning, /已忽略 3 条/);
    assert.throws(() => service.createAction({ title: '危险链接', target: { type: 'url', value: 'javascript:alert(1)' } }), /HTTP\/HTTPS/);
    assert.throws(() => service.createAction({ title: '带凭据链接', target: { type: 'url', value: 'https://user:pass@example.com/' } }), /HTTP\/HTTPS/);
    assert.throws(() => service.createAction({ title: '相对路径', target: { type: 'file', value: 'tools/app.exe' } }), /绝对路径/);
    const valid = service.createAction({ title: '学习视频', target: { type: 'url', value: 'https://www.bilibili.com/' } });
    assert.equal(valid.action.target.type, 'url');
    assert.equal(valid.snapshot.persistenceWarning, undefined);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
