const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  AgendaService,
  buildCourseOccurrences,
  parseTermScheduleRows,
  parseWeekSpec,
} = require('../dist/main/agenda-service');
const { AGENDA_OVERVIEW_ITEM_LIMIT } = require('../dist/shared/types');

test('Windows package ships the legacy workbook reader outside ASAR', () => {
  const packageConfig = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'),
  );
  assert.ok(packageConfig.build.extraResources.some((entry) => (
    entry.from === 'scripts/read-legacy-xls.ps1'
      && entry.to === 'scripts/read-legacy-xls.ps1'
  )));
});

const term = {
  id: '2026-fall',
  label: '2026 秋季学期',
  timezone: 'Asia/Shanghai',
  utcOffset: '+08:00',
  weekOneMonday: '2026-08-31',
  sourcePath: 'fixture.xls',
  sheetName: '班级课表',
  periods: {
    '1-2': { start: '08:00', end: '09:45' },
    '3-4': { start: '10:05', end: '11:50' },
  },
};

test('parseWeekSpec supports ranges and Chinese separators', () => {
  assert.deepEqual(parseWeekSpec('1-5，7-9周'), [1, 2, 3, 4, 5, 7, 8, 9]);
  assert.deepEqual(parseWeekSpec('10，11周'), [10, 11]);
});

test('course rows become deterministic term occurrences', () => {
  const rows = [
    ['示例课表', '', '', ''],
    ['', '', '星期一', '星期二'],
    ['上午', '1-2', '', '计算机网络◇刘老师[1-2周]◇N楼-331'],
    ['上午', '3-4', '操作系统◇周老师[1，3周]◇N楼-329', ''],
    ['其它课程：实践课程◇教师◇5-7', '', '', ''],
  ];

  const parsed = parseTermScheduleRows(rows, term);
  assert.equal(parsed.rules.length, 2);
  assert.deepEqual(parsed.rules.find((rule) => rule.title === '操作系统').weeks, [1, 3]);
  assert.equal(parsed.warnings.length, 1);

  const items = buildCourseOccurrences(parsed.rules, term).sort((left, right) =>
    left.start.localeCompare(right.start),
  );
  assert.equal(items[0].title, '操作系统');
  assert.equal(items[0].start, '2026-08-31T02:05:00.000Z');
  assert.equal(items[1].title, '计算机网络');
  assert.equal(items[1].start, '2026-09-01T00:00:00.000Z');
  const networkItems = items.filter((item) => item.title === '计算机网络');
  assert.equal(networkItems.length, 2);
  assert.equal(networkItems[0].seriesId, networkItems[1].seriesId);
  assert.notEqual(networkItems[0].seriesId, items[0].seriesId);
});

test('student timetable rows support line-based courses, split weeks, and shared locations', () => {
  const rows = [
    ['示例课表', '', '', ''],
    ['', '', '星期一', '星期二'],
    [
      '上午',
      '1-2',
      '物联网系统\n吕为工[1-5，7]周M楼-401，[8，9]周H楼-536机房',
      '',
    ],
    [
      '上午',
      '3-4',
      '',
      '操作系统\n周广禄[1-5，7-9]周N楼-329\n计算机体系结构\n季振洲[12-17]周，李少博[10，11]周\nN楼-333',
    ],
  ];

  const parsed = parseTermScheduleRows(rows, term);
  assert.equal(parsed.warnings.length, 0);
  assert.equal(parsed.rules.length, 5);

  const internetOfThings = parsed.rules.filter((rule) => rule.title === '物联网系统');
  assert.deepEqual(internetOfThings.map((rule) => rule.weeks), [
    [1, 2, 3, 4, 5, 7],
    [8, 9],
  ]);
  assert.deepEqual(internetOfThings.map((rule) => rule.location), [
    'M楼-401',
    'H楼-536机房',
  ]);
  assert.equal(internetOfThings.every((rule) => rule.teacher === '吕为工'), true);

  const architecture = parsed.rules.filter((rule) => rule.title === '计算机体系结构');
  assert.deepEqual(architecture.map((rule) => rule.teacher), ['季振洲', '李少博']);
  assert.equal(architecture.every((rule) => rule.location === 'N楼-333'), true);
});

test('course occurrence identity survives source metadata and layout changes', () => {
  const legacyRows = [
    ['', '', '星期一'],
    ['上午', '1-2', '计算机网络◇原相关人员[1-2周]◇N楼-331'],
  ];
  const studentRows = [
    ['', '', '星期一'],
    ['上午', '1-2', '计算机网络\n新相关人员[1-2]周H楼-536机房'],
  ];
  const legacyItems = buildCourseOccurrences(parseTermScheduleRows(legacyRows, term).rules, term);
  const studentItems = buildCourseOccurrences(parseTermScheduleRows(studentRows, term).rules, term);

  assert.deepEqual(legacyItems.map((item) => item.id), studentItems.map((item) => item.id));
  assert.deepEqual(
    legacyItems.map((item) => item.seriesId),
    studentItems.map((item) => item.seriesId),
  );
});

test('separate imported slots with the same title share one series', () => {
  const items = buildCourseOccurrences(
    [
      {
        id: 'slot-a',
        title: '共同事项',
        weekday: 1,
        period: '1-2',
        weeks: [1],
        sourceCell: 'C3',
      },
      {
        id: 'slot-b',
        title: '共同事项',
        weekday: 2,
        period: '3-4',
        weeks: [1],
        sourceCell: 'D4',
      },
    ],
    term,
  );

  assert.equal(items.length, 2);
  assert.equal(items[0].seriesId, items[1].seriesId);
});

test('invalid manual recurrence is treated as a single event instead of spinning', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-agenda-'));
  const widgetDir = path.join(dataDir, 'panel-data', 'widgets');
  const now = new Date('2026-08-28T00:00:00.000Z');
  fs.mkdirSync(widgetDir, { recursive: true });
  fs.writeFileSync(
    path.join(widgetDir, 'calendar-1.json'),
    JSON.stringify({
      type: 'calendar',
      settings: {
        events: [
          {
            id: 'event-1',
            title: '只出现一次',
            start: '2026-08-28T01:00:00.000Z',
            end: '2026-08-28T02:00:00.000Z',
            recurrence: '__proto__',
          },
        ],
      },
    }),
  );

  try {
    const snapshot = await new AgendaService({}, dataDir).getSnapshot(now, 20);
    assert.equal(snapshot.upcoming.filter((item) => item.title === '只出现一次').length, 1);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('agenda customizations edit, hide, restore, reset, and persist without changing source data', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-agenda-custom-'));
  const widgetDir = path.join(dataDir, 'panel-data', 'widgets');
  const now = new Date('2026-09-01T00:00:00.000Z');
  fs.mkdirSync(widgetDir, { recursive: true });
  fs.writeFileSync(
    path.join(widgetDir, 'calendar-editable.json'),
    JSON.stringify({
      type: 'calendar',
      settings: {
        events: [
          {
            id: 'editable',
            title: '原始事项',
            description: '来自日历源',
            start: '2026-09-02T01:00:00.000Z',
            end: '2026-09-02T02:00:00.000Z',
          },
        ],
      },
    }),
  );

  try {
    const service = new AgendaService({}, dataDir);
    const original = (await service.getSnapshot(now, 20)).upcoming[0];
    const edited = await service.updateItem(
      {
        id: original.id,
        title: '调整后的事项',
        start: '2026-09-02T03:00:00.000Z',
        end: '2026-09-02T04:00:00.000Z',
        location: '自习室',
        teacher: '',
        note: '记得带材料',
      },
      now,
    );
    assert.equal(edited.item.title, '调整后的事项');
    assert.equal(edited.item.note, '记得带材料');
    assert.equal(edited.item.customized, true);
    assert.equal(edited.snapshot.upcoming[0].location, '自习室');

    const restoredService = new AgendaService({}, dataDir);
    const persisted = await restoredService.getSnapshot(now, 20);
    assert.equal(persisted.upcoming[0].title, '调整后的事项');
    assert.equal(persisted.upcoming[0].description, '来自日历源');

    const hidden = await restoredService.setItemHidden(original.id, true, now);
    assert.equal(hidden.snapshot.upcoming.length, 0);
    assert.equal(hidden.snapshot.hidden[0].title, '调整后的事项');
    assert.equal(hidden.snapshot.hidden[0].hidden, true);

    const visible = await restoredService.setItemHidden(original.id, false, now);
    assert.equal(visible.snapshot.upcoming[0].title, '调整后的事项');
    assert.equal(visible.snapshot.hidden.length, 0);

    const reset = await restoredService.resetItem(original.id, now);
    assert.equal(reset.snapshot.upcoming[0].title, '原始事项');
    assert.equal(reset.snapshot.upcoming[0].note, undefined);
    assert.equal(reset.snapshot.upcoming[0].customized, undefined);

    await assert.rejects(
      () =>
        restoredService.updateItem(
          {
            id: original.id,
            title: '时间错误',
            start: '2026-09-02T04:00:00.000Z',
            end: '2026-09-02T03:00:00.000Z',
          },
          now,
        ),
      /结束时间不能早于开始时间/,
    );
    await assert.rejects(
      () => restoredService.setItemHidden('missing-item', true, now),
      /事项不存在/,
    );
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('edited manual occurrences survive after their source time leaves the rolling window', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-agenda-window-'));
  const widgetDir = path.join(dataDir, 'panel-data', 'widgets');
  const initialNow = new Date('2026-09-01T00:00:00.000Z');
  fs.mkdirSync(widgetDir, { recursive: true });
  fs.writeFileSync(
    path.join(widgetDir, 'calendar-window.json'),
    JSON.stringify({
      type: 'calendar',
      settings: {
        events: [
          {
            id: 'one-off',
            title: '一次事项',
            start: '2026-09-02T01:00:00.000Z',
            end: '2026-09-02T02:00:00.000Z',
          },
          {
            id: 'daily-item',
            title: '循环事项',
            start: '2026-09-02T03:00:00.000Z',
            end: '2026-09-02T03:30:00.000Z',
            recurrence: 'daily',
          },
        ],
      },
    }),
  );

  try {
    const service = new AgendaService({}, dataDir);
    const original = await service.getSnapshot(initialNow, AGENDA_OVERVIEW_ITEM_LIMIT);
    const oneOff = original.upcoming.find((item) => item.id === 'manual-one-off');
    const recurring = original.upcoming.find(
      (item) => item.id === `manual-daily-item-${new Date('2026-09-02T03:00:00.000Z').getTime()}`,
    );
    assert.ok(oneOff);
    assert.ok(recurring);

    await service.updateItem(
      {
        id: oneOff.id,
        title: oneOff.title,
        start: '2026-09-10T01:00:00.000Z',
        end: '2026-09-10T02:00:00.000Z',
        location: '',
        teacher: '',
        note: '保留一次修改',
      },
      initialNow,
    );
    await service.updateItem(
      {
        id: recurring.id,
        title: recurring.title,
        start: '2026-09-11T03:00:00.000Z',
        end: '2026-09-11T03:30:00.000Z',
        location: '',
        teacher: '',
        note: '保留循环中的一次修改',
      },
      initialNow,
    );

    const restoredService = new AgendaService({}, dataDir);
    const later = await restoredService.getSnapshot(
      new Date('2026-09-05T00:00:00.000Z'),
      AGENDA_OVERVIEW_ITEM_LIMIT,
    );
    assert.equal(
      later.upcoming.find((item) => item.id === oneOff.id)?.start,
      '2026-09-10T01:00:00.000Z',
    );
    assert.equal(
      later.upcoming.find((item) => item.id === recurring.id)?.start,
      '2026-09-11T03:00:00.000Z',
    );
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('unified notes follow every occurrence while occurrence notes remain independent', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-agenda-series-'));
  const widgetDir = path.join(dataDir, 'panel-data', 'widgets');
  const now = new Date('2026-09-01T00:00:00.000Z');
  fs.mkdirSync(widgetDir, { recursive: true });
  fs.writeFileSync(
    path.join(widgetDir, 'calendar-recurring.json'),
    JSON.stringify({
      type: 'calendar',
      settings: {
        events: [
          {
            id: 'daily-review',
            title: '每日整理',
            start: '2026-09-02T01:00:00.000Z',
            end: '2026-09-02T01:30:00.000Z',
            recurrence: 'daily',
          },
        ],
      },
    }),
  );

  try {
    const service = new AgendaService({}, dataDir);
    const original = await service.getSnapshot(now, AGENDA_OVERVIEW_ITEM_LIMIT * 2);
    const [first, second] = original.upcoming;
    assert.ok(first);
    assert.ok(second);
    assert.equal(original.upcoming.length, AGENDA_OVERVIEW_ITEM_LIMIT);
    assert.equal(first.seriesId, second.seriesId);

    const updated = await service.updateItem(
      {
        id: first.id,
        title: first.title,
        start: first.start,
        end: first.end,
        location: '',
        teacher: '',
        note: '仅第一次显示',
        unifiedNote: '每次都要检查结果',
      },
      now,
    );
    const updatedSeries = updated.snapshot.upcoming.filter(
      (item) => item.seriesId === first.seriesId,
    );
    assert.equal(updated.snapshot.upcoming.length, AGENDA_OVERVIEW_ITEM_LIMIT);
    assert.ok(updatedSeries.length > 1);
    assert.equal(updatedSeries.find((item) => item.id === first.id).note, '仅第一次显示');
    assert.equal(updatedSeries.find((item) => item.id === second.id).note, undefined);
    assert.equal(
      updatedSeries.every((item) => item.unifiedNote === '每次都要检查结果'),
      true,
    );

    const restoredService = new AgendaService({}, dataDir);
    const restored = await restoredService.getSnapshot(now, AGENDA_OVERVIEW_ITEM_LIMIT);
    assert.equal(
      restored.upcoming.every((item) => item.unifiedNote === '每次都要检查结果'),
      true,
    );

    await assert.rejects(
      () =>
        restoredService.updateItem(
          {
            id: first.id,
            title: first.title,
            start: first.start,
            end: first.end,
            location: '',
            teacher: '',
            note: '',
            unifiedNote: {},
          },
          now,
        ),
      /统一备注无效/,
    );
    const afterRejectedUpdate = await restoredService.getSnapshot(now, AGENDA_OVERVIEW_ITEM_LIMIT);
    assert.equal(
      afterRejectedUpdate.upcoming.every((item) => item.unifiedNote === '每次都要检查结果'),
      true,
    );

    const reset = await restoredService.resetItem(first.id, now);
    assert.equal(reset.snapshot.upcoming.find((item) => item.id === first.id).note, undefined);
    assert.equal(
      reset.snapshot.upcoming.every((item) => item.unifiedNote === '每次都要检查结果'),
      true,
    );
    const persistedAfterReset = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'panel-data', 'agenda', 'customizations.json'), 'utf8'),
    );
    assert.equal(persistedAfterReset.items.length, 0);
    assert.equal(persistedAfterReset.seriesNotes.length, 1);

    const clearTarget = reset.snapshot.upcoming.find((item) => item.id === second.id);
    const cleared = await restoredService.updateItem(
      {
        id: clearTarget.id,
        title: clearTarget.title,
        start: clearTarget.start,
        end: clearTarget.end,
        location: '',
        teacher: '',
        note: '',
        unifiedNote: '',
      },
      now,
    );
    assert.equal(
      cleared.snapshot.upcoming.every((item) => item.unifiedNote === undefined),
      true,
    );
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('version 1 occurrence customizations load and upgrade when a unified note is saved', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-agenda-migration-'));
  const widgetDir = path.join(dataDir, 'panel-data', 'widgets');
  const customizationDir = path.join(dataDir, 'panel-data', 'agenda');
  const customizationPath = path.join(customizationDir, 'customizations.json');
  const now = new Date('2026-09-01T00:00:00.000Z');
  fs.mkdirSync(widgetDir, { recursive: true });
  fs.mkdirSync(customizationDir, { recursive: true });
  fs.writeFileSync(
    path.join(widgetDir, 'calendar-legacy.json'),
    JSON.stringify({
      type: 'calendar',
      settings: {
        events: [
          {
            id: 'legacy',
            title: '旧版事项',
            start: '2026-09-02T01:00:00.000Z',
            end: '2026-09-02T02:00:00.000Z',
          },
        ],
      },
    }),
  );
  fs.writeFileSync(
    customizationPath,
    JSON.stringify({
      version: 1,
      items: [
        {
          id: 'manual-legacy',
          note: '旧版本次备注',
          hidden: false,
          updatedAt: '2026-09-01T00:00:00.000Z',
        },
      ],
    }),
  );

  try {
    const service = new AgendaService({}, dataDir);
    const item = (await service.getSnapshot(now, 20)).upcoming[0];
    assert.equal(item.note, '旧版本次备注');
    await service.updateItem(
      {
        id: item.id,
        title: item.title,
        start: item.start,
        end: item.end,
        location: '',
        teacher: '',
        note: item.note,
        unifiedNote: '升级后的统一备注',
      },
      now,
    );
    const persisted = JSON.parse(fs.readFileSync(customizationPath, 'utf8'));
    assert.equal(persisted.version, 2);
    assert.equal(persisted.seriesNotes.length, 1);
    assert.equal(persisted.seriesNotes[0].note, '升级后的统一备注');
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('managed manual events support recurring CRUD, validation, and protected persistence', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-managed-agenda-'));
  const now = new Date('2026-09-01T00:00:00.000Z');

  try {
    const service = new AgendaService({}, dataDir);
    const created = await service.createManualEvent(
      {
        title: '每周整理',
        description: '每次都显示的统一说明',
        start: '2026-09-02T08:00:00.000Z',
        end: '2026-09-02T09:00:00.000Z',
        recurrence: 'weekly',
      },
      now,
      AGENDA_OVERVIEW_ITEM_LIMIT,
    );
    assert.match(created.event.id, /^event-[a-f0-9-]+$/);
    assert.equal(created.events.events.length, 1);
    const occurrences = created.agenda.upcoming.filter((item) => item.title === '每周整理');
    assert.ok(occurrences.length > 2);
    assert.equal(new Set(occurrences.map((item) => item.seriesId)).size, 1);
    assert.equal(occurrences.every((item) => item.description === '每次都显示的统一说明'), true);
    assert.equal(occurrences.every((item) => item.unifiedNote === '每次都显示的统一说明'), true);

    const storagePath = path.join(dataDir, 'panel-data', 'agenda', 'manual-events.json');
    assert.equal(fs.lstatSync(storagePath).isFile(), true);
    const persisted = JSON.parse(fs.readFileSync(storagePath, 'utf8'));
    assert.equal(persisted.version, 1);
    assert.equal(persisted.events[0].id, created.event.id);

    const restored = new AgendaService({}, dataDir);
    assert.equal(restored.getManualEventsSnapshot(now).events[0].title, '每周整理');
    const updated = await restored.updateManualEvent(
      {
        id: created.event.id,
        title: '每日整理',
        description: '更新后的统一说明',
        start: '2026-09-02T08:30:00.000Z',
        end: '2026-09-02T09:15:00.000Z',
        recurrence: 'daily',
      },
      now,
      AGENDA_OVERVIEW_ITEM_LIMIT,
    );
    assert.equal(updated.event.createdAt, created.event.createdAt);
    assert.equal(updated.event.title, '每日整理');
    assert.ok(updated.agenda.upcoming.filter((item) => item.title === '每日整理').length > 10);

    await assert.rejects(
      () => restored.updateManualEvent({
        id: created.event.id,
        title: '时间错误',
        start: '2026-09-02T10:00:00.000Z',
        end: '2026-09-02T09:00:00.000Z',
        recurrence: 'daily',
      }, now),
      /结束时间不能早于开始时间/,
    );
    assert.equal(restored.getManualEventsSnapshot(now).events[0].title, '每日整理');

    const deleted = await restored.deleteManualEvent(created.event.id, now);
    assert.equal(deleted.event, null);
    assert.equal(deleted.events.events.length, 0);
    assert.equal(deleted.agenda.upcoming.some((item) => item.title === '每日整理'), false);
    await assert.rejects(
      () => restored.deleteManualEvent(created.event.id, now),
      /不存在或已被删除/,
    );
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
