const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AssistantActionService } = require('../dist/main/assistant-action-service');
const { AssistantControlService } = require('../dist/main/assistant-control-service');
// Keep the delivery fixture outside default quiet hours in every host timezone.
const now = new Date(2026, 8, 5, 8, 0, 0, 0);

function seed(count) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-action-management-'));
  const actions = Array.from({ length: count }, (_, index) => ({
    id: 'action-' + index, title: 'Record ' + index, status: 'open', priority: 'medium', priorityScore: 50,
    source: 'manual', createdAt: now.toISOString(), updatedAt: now.toISOString(),
  }));
  return { root, actions };
}
function serviceFrom(root, actions) {
  const target = path.join(root, 'panel-data', 'assistant-actions', 'state.json');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify({ version: 2, actions, focus: { limit: 3 } }));
  return new AssistantActionService(root);
}

test('pagination and search reach records beyond the resident snapshot, and reminders cover them', async () => {
  const { root, actions } = seed(650);
  try {
    Object.assign(actions[649], { notes: 'Needle in notes', priorityScore: 1, dueAt: new Date(now.getTime() - 60_000).toISOString() });
    const service = serviceFrom(root, actions);
    assert.equal(service.getSnapshot({ limit: 500 }).actions.some(action => action.id === 'action-649'), false);
    const last = service.queryActions({ offset: 640, limit: 20 });
    assert.equal(last.total, 650);
    assert.equal(last.actions.length, 10);
    assert.equal(last.actions.at(-1).id, 'action-649');
    assert.equal(service.queryActions({ query: 'needle', due: 'overdue' }, now).actions[0].id, 'action-649');
    assert.equal(service.queryActions({ due: 'unscheduled' }).total, 649);
    assert.equal(service.queryActions({ offset: 1980 }).offset, 640);
    const notifications = [];
    const control = new AssistantControlService({
      userDataPath: root,
      getAgendaSnapshot: async () => ({ generatedAt: now.toISOString(), next: null, upcoming: [], warnings: [] }),
      getActionSnapshot: at => service.getReminderSnapshot(at),
      codexSearchRoots: [],
    }).on('notification', payload => notifications.push(payload));
    await control.refresh(now, true);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].item.sourceId, 'action-649');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('batch changes validate the whole selection and preserve focus and recovery semantics', () => {
  const { root, actions } = seed(3);
  try {
    const service = serviceFrom(root, actions);
    service.updateFocus({ activeActionId: 'action-0' });
    assert.throws(() => service.batchUpdate({ ids: ['action-0', 'unknown'], operation: 'complete' }), /已变化/);
    assert.equal(service.getActionById('action-0').status, 'open');
    assert.throws(() => service.batchUpdate({ ids: ['action-0'], operation: 'purge' }), /已删除/);
    service.batchUpdate({ ids: ['action-0', 'action-1'], operation: 'complete' });
    assert.equal(service.getSnapshot().focus.activeActionId, undefined);
    assert.equal(service.queryActions({ status: 'done' }).total, 2);
    service.batchUpdate({ ids: ['action-0', 'action-1'], operation: 'dismiss' });
    assert.equal(service.queryActions({ status: 'dismissed' }).total, 2);
    service.batchUpdate({ ids: ['action-0'], operation: 'restore' });
    assert.equal(service.getActionById('action-0').status, 'open');
    assert.equal(service.getSnapshot().focus.activeActionId, undefined);
    service.batchUpdate({ ids: ['action-1'], operation: 'purge' });
    assert.equal(new AssistantActionService(root).getActionById('action-1'), null);
    assert.equal(service.queryActions({ status: 'dismissed', offset: 20 }).offset, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('capacity refuses new records without silently evicting completed or deleted history', () => {
  const { root, actions } = seed(2000);
  try {
    actions[0].status = 'done';
    actions[1].status = 'dismissed';
    const service = serviceFrom(root, actions);
    assert.throws(() => service.createAction({ title: 'over capacity' }), /上限/);
    assert.equal(new AssistantActionService(root).getActionById('action-0').status, 'done');
    service.batchUpdate({ ids: ['action-1'], operation: 'purge' });
    assert.equal(service.createAction({ title: 'after explicit cleanup' }).created, true);
    assert.equal(service.queryActions({ status: 'done' }).total, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('query and batch parameters reject unsupported values before mutating data', () => {
  const { root, actions } = seed(1);
  try {
    const service = serviceFrom(root, actions);
    for (const request of [null, { status: 'all' }, { limit: 101 }, { offset: -1 }, { query: 'x'.repeat(241) }, { due: 'unknown' }, { due: ['all'] }]) {
      assert.throws(() => service.queryActions(request));
    }
    for (const request of [{ ids: [], operation: 'complete' }, { ids: ['action-0', 'action-0'], operation: 'complete' }, { ids: ['action-0'], operation: 'run' }, { ids: ['action-0'], operation: ['complete'] }]) {
      assert.throws(() => service.batchUpdate(request));
    }
    assert.equal(service.getActionById('action-0').status, 'open');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
