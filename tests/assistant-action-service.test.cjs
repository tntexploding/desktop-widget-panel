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
    assert.equal(snapshot.schemaVersion, 2);
    assert.equal(snapshot.actions.length, 1);
    assert.equal(snapshot.actions[0].sourceLabel, '离线样例');
    assert.equal(snapshot.actions[0].priorityScore, 80);
    assert.deepEqual(snapshot.focus.currentActionIds, [first.action.id]);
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
    assert.deepEqual(snapshot.actions.map((action) => action.id), [unscheduled.id, overdue.id, later.id]);
    assert.deepEqual(snapshot.counts, {
      open: 3,
      unscheduled: 1,
      scheduled: 2,
      overdue: 1,
      done: 0,
      dismissed: 0,
      focused: 3,
      queued: 0,
    });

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

test('assistant action service enforces the focus limit and one active task', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-actions-focus-'));
  try {
    const service = new AssistantActionService(dataDir);
    const first = service.createAction({ title: '第一项', priorityScore: 91.25 }).action;
    const second = service.createAction({ title: '第二项', priorityScore: 81.5 }).action;
    const third = service.createAction({ title: '第三项', priorityScore: 71.75 }).action;
    const queued = service.createAction({ title: '排队项', priorityScore: 61.125 }).action;

    let snapshot = service.getSnapshot({ includeCompleted: true });
    assert.deepEqual(snapshot.focus.currentActionIds, [first.id, second.id, third.id]);
    assert.deepEqual(snapshot.focus.queuedActionIds, [queued.id]);
    assert.equal(snapshot.counts.focused, 3);
    assert.equal(snapshot.counts.queued, 1);
    assert.throws(
      () => service.updateFocus({ activeActionId: queued.id }),
      /只有当前关注中的事项/,
    );

    snapshot = service.updateFocus({ activeActionId: second.id });
    assert.equal(snapshot.focus.activeActionId, second.id);
    snapshot = service.updateAction({ id: queued.id, priorityScore: 99.5 }).snapshot;
    assert.equal(snapshot.focus.activeActionId, second.id);
    assert.deepEqual(snapshot.focus.currentActionIds, [queued.id, first.id, second.id]);

    snapshot = service.updateFocus({ limit: 2 });
    assert.equal(snapshot.focus.limit, 2);
    assert.equal(snapshot.focus.activeActionId, undefined);
    assert.deepEqual(snapshot.focus.currentActionIds, [queued.id, first.id]);
    assert.throws(() => service.updateFocus({ limit: 0 }), /1–5/);
    assert.throws(() => service.createAction({ title: '无效分数', priorityScore: 100.01 }), /0–100/);
    assert.throws(() => service.createAction({ title: '空分数', priorityScore: '' }), /0–100/);
    assert.throws(() => service.createAction({ title: '非数字分数', priorityScore: null }), /0–100/);

    const restored = new AssistantActionService(dataDir).getSnapshot({ includeCompleted: true });
    assert.equal(restored.focus.limit, 2);
    assert.deepEqual(restored.focus.currentActionIds, [queued.id, first.id]);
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

test('current focus shares action completion, deletion and restoration', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-focus-lifecycle-'));
  try {
    const service = new AssistantActionService(dataDir);
    const first = service.createAction({ title: '正在处理', priorityScore: 90 }).action;
    const second = service.createAction({ title: '下一项', priorityScore: 80 }).action;
    const queued = service.createAction({ title: '排队项', priorityScore: 70 }).action;
    service.updateFocus({ limit: 2, activeActionId: first.id });

    let snapshot = service.updateAction({ id: first.id, status: 'done' }).snapshot;
    assert.equal(snapshot.focus.activeActionId, undefined);
    assert.deepEqual(snapshot.focus.currentActionIds, [second.id, queued.id]);
    assert.equal(snapshot.actions.find(action => action.id === first.id).status, 'done');

    service.updateFocus({ activeActionId: second.id });
    snapshot = service.updateAction({ id: second.id, status: 'dismissed' }).snapshot;
    assert.equal(snapshot.focus.activeActionId, undefined);
    assert.equal(snapshot.actions.some(action => action.id === second.id), false);
    assert.equal(service.getActionById(second.id).status, 'dismissed');

    snapshot = service.updateAction({ id: first.id, status: 'open' }).snapshot;
    assert.deepEqual(snapshot.focus.currentActionIds, [first.id, queued.id]);
    assert.equal(snapshot.focus.activeActionId, undefined);
    assert.equal(new AssistantActionService(dataDir).getSnapshot().focus.activeActionId, undefined);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
