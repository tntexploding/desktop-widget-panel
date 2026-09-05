const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert/strict');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const RESIDENT_UI_FILES = [
  'src/renderer/App.tsx',
  'src/renderer/assistant-tile/ActionsPanel.tsx',
  'src/renderer/assistant-tile/AgendaItemEditor.tsx',
  'src/renderer/assistant-tile/MonitoringPanel.tsx',
  'src/renderer/assistant-tile/ScheduleTile.tsx',
  'src/renderer/assistant-tile/schedule-model.ts',
];
const SCENARIO_BOUND_TERMS = [
  '教师',
  '老师',
  '课程',
  '课表',
  '学期',
  '开学',
  '群聊',
  '群号',
  '实验课',
  '教室',
  '学生',
  '校园',
  '上课',
  '作业',
  '等待 Bot',
  '打开 Codex',
  '打开 Bilibili',
];

const SETTINGS_UI_FILES = [
  'src/renderer/settings/SettingsApp.tsx',
  'src/renderer/settings/SettingsIcons.tsx',
];

const PRESET_ROLE_TERMS = [
  '教师',
  '老师',
  '课程',
  '课表',
  '学期',
  '开学',
  '实验课',
  '教室',
  '学生',
  '校园',
  '上课',
  '作业',
];

test('resident UI copy stays independent from preset usage scenarios', () => {
  const findings = [];
  for (const relativePath of RESIDENT_UI_FILES) {
    const source = fs.readFileSync(path.join(PROJECT_ROOT, relativePath), 'utf8');
    for (const term of SCENARIO_BOUND_TERMS) {
      if (source.includes(term)) findings.push(`${relativePath}: ${term}`);
    }
  }
  assert.deepEqual(findings, []);
});

test('settings UI uses generic role and schedule language', () => {
  const findings = [];
  for (const relativePath of SETTINGS_UI_FILES) {
    const source = fs.readFileSync(path.join(PROJECT_ROOT, relativePath), 'utf8');
    for (const term of PRESET_ROLE_TERMS) {
      if (source.includes(term)) findings.push(`${relativePath}: ${term}`);
    }
  }
  assert.deepEqual(findings, []);
});
