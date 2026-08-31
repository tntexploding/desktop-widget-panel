const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { AssistantBriefService } = require('../dist/main/assistant-brief-service');

const now = new Date('2026-08-31T00:30:00.000Z');

function agendaItem(id, title, start, end, ongoing = false) {
  return { id, source: 'course', title, start, end, location: 'N楼329', teacher: '不进入投影', ongoing };
}

function action(id, title, dueAt, priority = 'medium') {
  return {
    id, title, dueAt, priority, status: 'open', source: 'manual', notes: 'secret note',
    sourceLabel: '私密来源', target: { type: 'file', value: 'C:\\Secret\\app.exe' },
    createdAt: now.toISOString(), updatedAt: now.toISOString(),
  };
}

function topic(id, score) {
  return {
    id, title: `主题 ${id}`, summary: ['raw message'], keywords: ['私密关键词'],
    sources: [{ groupId: '123456789', groupName: '班级群', messageCount: 3 }],
    excerpts: [{ messageId: '1', groupId: '123456789', groupName: '班级群', senderName: '同学', text: 'raw message', sentAt: now.toISOString() }],
    messageCount: 3, participantCount: 2, firstMessageAt: now.toISOString(), lastMessageAt: now.toISOString(),
    interestScore: score, interestLevel: score >= 70 ? 'high' : 'medium', feedback: null,
  };
}

function sources(overrides = {}) {
  const next = agendaItem('course-now', '操作系统', '2026-08-31T00:00:00.000Z', '2026-08-31T01:45:00.000Z', true);
  return {
    getAgendaSnapshot: async () => ({
      generatedAt: now.toISOString(),
      term: { id: 'term-secret', label: '2026 秋季学期', weekOneMonday: '2026-08-31', currentWeek: 1, phase: 'active' },
      next,
      upcoming: [
        next,
        agendaItem('course-2', '高等数学', '2026-08-31T02:05:00.000Z', '2026-08-31T03:50:00.000Z'),
        agendaItem('course-3', '大学英语', '2026-08-31T06:00:00.000Z', '2026-08-31T07:45:00.000Z'),
      ],
      warnings: ['D:\\private\\schedule.xls'],
    }),
    getActionSnapshot: () => ({
      schemaVersion: 1,
      generatedAt: now.toISOString(),
      actions: [
        action('a1', '准备课堂材料', '2026-08-31T01:00:00.000Z', 'high'),
        action('a2', '复习笔记', undefined),
        action('a3', '查看收藏', '2026-09-01T01:00:00.000Z', 'low'),
        action('a4', '第四项', undefined),
      ],
      counts: { open: 4, unscheduled: 2, scheduled: 2, overdue: 0, done: 8, dismissed: 0 },
      persistenceWarning: 'D:\\private\\actions.json',
    }),
    getAggregationSnapshot: () => ({
      generatedAt: now.toISOString(), state: 'ready', summaryMode: 'extractive-v1',
      groups: [{ id: '123456789', name: '班级群', enabled: true, priority: 5, state: 'ready', retainedMessages: 3 }],
      topics: [topic('t1', 88), topic('t2', 66), topic('t3', 50)],
      stats: { configuredGroups: 1, activeGroups: 1, retainedMessages: 3, visibleTopics: 3, newMessagesInLastSync: 0, lastSyncAt: now.toISOString() },
    }),
    ...overrides,
  };
}

test('brief compact projection is bounded and excludes raw or executable data', async () => {
  const service = new AssistantBriefService(sources());
  const snapshot = await service.getSnapshot({ profile: 'compact' }, now);

  assert.equal(snapshot.schemaId, 'desktop-console.assistant-brief');
  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.profile, 'compact');
  assert.equal(snapshot.focus.kind, 'agenda');
  assert.equal(snapshot.focus.urgency, 'now');
  assert.equal(snapshot.agenda.upcoming.length, 1);
  assert.equal(snapshot.actions.items.length, 3);
  assert.equal(snapshot.topics.items.length, 2);
  assert.equal(snapshot.actions.items[0].canOpen, true);
  assert.equal(snapshot.agenda.warningCount, 1);
  assert.equal(snapshot.actions.warningCount, 1);

  const serialized = JSON.stringify(snapshot);
  for (const secret of ['secret note', 'C:\\Secret', '123456789', '班级群', 'raw message', '私密关键词', 'term-secret', 'schedule.xls', 'course-now']) {
    assert.equal(serialized.includes(secret), false, `projection leaked ${secret}`);
  }
  assert.deepEqual(snapshot.actions.items.map((item) => item.id), ['action-1', 'action-2', 'action-3']);
  assert.deepEqual(snapshot.topics.items.map((item) => item.id), ['topic-1', 'topic-2']);
  assert.deepEqual(snapshot.agenda.upcoming.map((item) => item.id), ['agenda-upcoming-1']);
  assert.deepEqual(snapshot.privacy, {
    projection: 'display-safe-v1', readOnly: true, rawMessagesIncluded: false,
    groupIdentifiersIncluded: false, actionNotesIncluded: false, launchTargetsIncluded: false,
    credentialsIncluded: false, topicTitlesMayContainExtractedText: true,
    containsPersonalSchedule: true, containsUserAuthoredTitles: true,
  });
});

test('brief focus prefers overdue action before a later agenda item', async () => {
  const futureAgenda = agendaItem('course-next', '计算机网络', '2026-08-31T04:00:00.000Z', '2026-08-31T05:45:00.000Z');
  const service = new AssistantBriefService(sources({
    getAgendaSnapshot: async () => ({ generatedAt: now.toISOString(), next: futureAgenda, upcoming: [futureAgenda], warnings: [] }),
    getActionSnapshot: () => ({
      schemaVersion: 1, generatedAt: now.toISOString(),
      actions: [action('overdue', '提交实验报告', '2026-08-30T23:00:00.000Z', 'high')],
      counts: { open: 1, unscheduled: 0, scheduled: 1, overdue: 1, done: 0, dismissed: 0 },
    }),
  }));
  const snapshot = await service.getSnapshot({ profile: 'desktop' }, now);
  assert.equal(snapshot.focus.kind, 'action');
  assert.equal(snapshot.focus.id, 'action-focus');
  assert.equal(snapshot.focus.urgency, 'overdue');
});

test('brief focus considers imminent work outside the displayed action limit', async () => {
  let requestedLimit = 0;
  const futureAgenda = agendaItem('course-next', '编译原理', '2026-08-31T04:00:00.000Z', '2026-08-31T05:45:00.000Z');
  const actions = Array.from({ length: 5 }, (_, index) => action(`unscheduled-${index}`, `高优先事项 ${index + 1}`, undefined, 'high'));
  actions.push(action('due-outside-list', '临近截止'.repeat(80), '2026-08-31T01:00:00.000Z', 'low'));
  const service = new AssistantBriefService(sources({
    getAgendaSnapshot: async () => ({ generatedAt: now.toISOString(), next: futureAgenda, upcoming: [futureAgenda], warnings: [] }),
    getActionSnapshot: (options) => {
      requestedLimit = options.limit;
      return {
        schemaVersion: 1, generatedAt: now.toISOString(), actions,
        counts: { open: 6, unscheduled: 5, scheduled: 1, overdue: 0, done: 0, dismissed: 0 },
      };
    },
  }));

  const snapshot = await service.getSnapshot({ profile: 'desktop' }, now);
  assert.equal(requestedLimit, 500);
  assert.equal(snapshot.actions.items.length, 5);
  assert.equal(snapshot.actions.items.some((item) => item.title.startsWith('临近截止')), false);
  assert.equal(snapshot.focus.kind, 'action');
  assert.equal(snapshot.focus.id, 'action-focus');
  assert.equal(snapshot.focus.urgency, 'soon');
  assert.equal(Array.from(snapshot.focus.title).length, 240);
});

test('brief snapshot handles empty local sources without requiring network data', async () => {
  const service = new AssistantBriefService({
    getAgendaSnapshot: async () => ({ generatedAt: now.toISOString(), next: null, upcoming: [], warnings: [] }),
    getActionSnapshot: () => ({
      schemaVersion: 1, generatedAt: now.toISOString(), actions: [],
      counts: { open: 0, unscheduled: 0, scheduled: 0, overdue: 0, done: 0, dismissed: 0 },
    }),
    getAggregationSnapshot: () => ({
      generatedAt: now.toISOString(), state: 'unconfigured', summaryMode: 'extractive-v1', groups: [], topics: [],
      stats: { configuredGroups: 0, activeGroups: 0, retainedMessages: 0, visibleTopics: 0, newMessagesInLastSync: 0 },
    }),
  });
  const snapshot = await service.getSnapshot({}, now);
  assert.deepEqual(snapshot.focus, { kind: 'none', title: '当前没有待处理事项', label: '状态清空', urgency: 'clear' });
  assert.equal(snapshot.topics.state, 'unconfigured');
  assert.equal(snapshot.topics.items.length, 0);
});

test('published V1 schema and 320x240 reference sample share the privacy contract', () => {
  const root = path.resolve(__dirname, '..');
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'schemas', 'assistant-brief-v1.schema.json'), 'utf8'));
  const sample = JSON.parse(fs.readFileSync(path.join(root, 'examples', 'device-projection', 'brief.sample.json'), 'utf8'));
  const client = fs.readFileSync(path.join(root, 'examples', 'device-projection', 'app.js'), 'utf8');
  const clientState = fs.readFileSync(path.join(root, 'examples', 'device-projection', 'client-state.js'), 'utf8');

  for (const key of schema.required) assert.equal(Object.hasOwn(sample, key), true, `sample is missing ${key}`);
  assert.equal(sample.schemaId, schema.properties.schemaId.const);
  assert.equal(sample.schemaVersion, schema.properties.schemaVersion.const);
  assert.equal(sample.privacy.projection, schema.properties.privacy.properties.projection.const);
  assert.equal(sample.privacy.readOnly, true);
  assert.equal(sample.privacy.rawMessagesIncluded, false);
  assert.equal(sample.privacy.groupIdentifiersIncluded, false);
  assert.equal(sample.privacy.topicTitlesMayContainExtractedText, true);
  assert.ok(sample.agenda.upcoming.length <= schema.properties.agenda.properties.upcoming.maxItems);
  assert.ok(sample.actions.items.length <= schema.properties.actions.properties.items.maxItems);
  assert.ok(sample.topics.items.length <= schema.properties.topics.properties.items.maxItems);
  assert.match(sample.focus.id, new RegExp(schema.$defs.focus.properties.id.pattern));
  assert.match(sample.agenda.next.id, new RegExp(schema.$defs.agendaItem.properties.id.pattern));
  assert.match(sample.actions.items[0].id, new RegExp(schema.$defs.actionItem.properties.id.pattern));
  assert.match(sample.topics.items[0].id, new RegExp(schema.$defs.topicItem.properties.id.pattern));
  assert.equal(client.includes('innerHTML'), false, 'reference client must render untrusted titles as text');
  assert.equal(client.includes('URLSearchParams'), false, 'reference client must not accept credentials or sources through the URL');
  assert.match(clientState, /远程中继必须使用 HTTPS/);
  assert.match(clientState, /excludedPrivacyFlags\.some/);
  assert.match(clientState, /containsSecretField/);
  assert.match(client, /credentials: 'omit'/);
  assert.match(client, /if \(configuration && cache\) render\(cache\.snapshot/);
  assert.match(client, /简报响应不是有效 JSON/);
});
