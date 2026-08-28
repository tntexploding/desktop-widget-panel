const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCourseOccurrences, parseTermScheduleRows, parseWeekSpec } = require('../dist/main/agenda-service');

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

  const items = buildCourseOccurrences(parsed.rules, term).sort((left, right) => left.start.localeCompare(right.start));
  assert.equal(items[0].title, '操作系统');
  assert.equal(items[0].start, '2026-08-31T02:05:00.000Z');
  assert.equal(items[1].title, '计算机网络');
  assert.equal(items[1].start, '2026-09-01T00:00:00.000Z');
});
