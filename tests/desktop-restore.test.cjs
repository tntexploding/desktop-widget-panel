const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDesktopBackup, DESKTOP_BACKUP_ROOTS } = require('../dist/main/desktop-runtime');
const { inspectDesktopBackup, queueDesktopRestore, applyPendingDesktopRestore } = require('../dist/main/desktop-restore');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-restore-'));
  fs.mkdirSync(path.join(root, 'panel-data'), { recursive: true });
  write(root, 'panel-data/calendar.json', { title: 'before' });
  write(root, 'personal-config.json', { agenda: {} });
  write(root, 'runtime-settings.json', { schemaVersion: 1, startHidden: true });
  write(root, 'assistant-tile-state.json', { schemaVersion: 1, theme: 'dark', placements: {} });
  return root;
}
function write(root, name, value) {
  const target = path.join(root, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(value));
}
function read(root, name) { return JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')); }
function backup(root) {
  const result = createDesktopBackup(root, '0.6.0');
  assert.equal(result.success, true, result.error);
  return result.backupPath;
}

test('restore stages an independent snapshot and safety backup, then applies once before startup', () => {
  const root = fixture();
  try {
    const source = backup(root);
    write(root, 'panel-data/calendar.json', { title: 'current' });
    write(root, 'panel-data/new-item.json', { title: 'created after backup' });
    write(root, 'assistant-tile-state.json', { schemaVersion: 1, theme: 'light', placements: {} });
    const queued = queueDesktopRestore(root, source, '0.6.0');
    assert.equal(read(root, 'panel-data/calendar.json').title, 'current');
    assert.equal(read(queued.safetyBackupPath, 'panel-data/calendar.json').title, 'current');
    write(source, 'panel-data/calendar.json', { title: 'changed after staging' });
    assert.equal(applyPendingDesktopRestore(root).restored, true);
    assert.equal(read(root, 'panel-data/calendar.json').title, 'before');
    assert.equal(fs.existsSync(path.join(root, 'panel-data/new-item.json')), false);
    assert.equal(read(root, 'assistant-tile-state.json').theme, 'dark');
    assert.deepEqual(applyPendingDesktopRestore(root), { restored: false });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('legacy V1 backups restore their original scope without deleting current tile preferences', () => {
  const root = fixture();
  try {
    const source = backup(root);
    const tileBytes = fs.statSync(path.join(source, 'assistant-tile-state.json')).size;
    fs.unlinkSync(path.join(source, 'assistant-tile-state.json'));
    const manifest = read(source, 'manifest.json');
    manifest.schemaVersion = 1;
    delete manifest.restoreRoots;
    manifest.fileCount--;
    manifest.totalBytes -= tileBytes;
    write(source, 'manifest.json', manifest);
    write(root, 'assistant-tile-state.json', { schemaVersion: 1, theme: 'light', placements: {} });
    queueDesktopRestore(root, source, '0.6.0');
    assert.equal(applyPendingDesktopRestore(root).restored, true);
    assert.equal(read(root, 'assistant-tile-state.json').theme, 'light');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('restore rejects incomplete snapshots, malformed JSON, foreign roots and links', () => {
  const root = fixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-console-restore-outside-'));
  try {
    const source = backup(root);
    const original = read(source, 'manifest.json');
    write(source, 'manifest.json', { ...original, fileCount: original.fileCount + 1 });
    assert.throws(() => inspectDesktopBackup(source), /清单/);
    write(source, 'manifest.json', original);
    write(source, 'manifest.json', { ...original, warnings: ['skipped file'] });
    assert.throws(() => inspectDesktopBackup(source), /跳过文件/);
    write(source, 'manifest.json', original);
    write(source, 'outside.json', {});
    assert.throws(() => inspectDesktopBackup(source), /范围外/);
    fs.unlinkSync(path.join(source, 'outside.json'));
    fs.symlinkSync(outside, path.join(source, 'panel-data', 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => inspectDesktopBackup(source), /链接/);
    fs.unlinkSync(path.join(source, 'panel-data', 'linked'));
    fs.writeFileSync(path.join(source, 'panel-data/calendar.json'), '{broken');
    assert.throws(() => queueDesktopRestore(root, source, '0.6.0'));
    assert.equal(read(root, 'panel-data/calendar.json').title, 'before');
    assert.equal(fs.existsSync(path.join(root, 'restore-pending')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('a failed replacement rolls back every already moved root', () => {
  const root = fixture();
  const rename = fs.renameSync;
  let failed = false;
  try {
    const source = backup(root);
    write(root, 'panel-data/calendar.json', { title: 'keep-current' });
    write(root, 'personal-config.json', { agenda: { title: 'keep-settings' } });
    queueDesktopRestore(root, source, '0.6.0');
    fs.renameSync = (from, to) => {
      if (!failed && from === path.join(root, 'restore-pending', 'snapshot', 'personal-config.json')) {
        failed = true;
        throw Object.assign(new Error('synthetic rename failure'), { code: 'EACCES' });
      }
      return rename(from, to);
    };
    const result = applyPendingDesktopRestore(root);
    assert.equal(failed, true);
    assert.equal(result.restored, false);
    assert.match(result.message, /回退/);
    assert.equal(read(root, 'panel-data/calendar.json').title, 'keep-current');
    assert.equal(read(root, 'personal-config.json').agenda.title, 'keep-settings');
    assert.deepEqual(applyPendingDesktopRestore(root), { restored: false });
  } finally {
    fs.renameSync = rename;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an interrupted transaction restores the original data before services can load it', () => {
  const root = fixture();
  try {
    const source = backup(root);
    write(root, 'panel-data/calendar.json', { title: 'keep-after-crash' });
    queueDesktopRestore(root, source, '0.6.0');
    const working = path.join(root, 'restore-working');
    fs.mkdirSync(path.join(working, 'original'), { recursive: true });
    write(working, 'journal.json', { phase: 'applying', originals: DESKTOP_BACKUP_ROOTS.map(name => ({ name, existed: true })) });
    fs.renameSync(path.join(root, 'panel-data'), path.join(working, 'original', 'panel-data'));
    fs.renameSync(path.join(root, 'restore-pending', 'snapshot', 'panel-data'), path.join(root, 'panel-data'));
    const result = applyPendingDesktopRestore(root);
    assert.equal(result.restored, false);
    assert.match(result.message, /中断/);
    assert.equal(read(root, 'panel-data/calendar.json').title, 'keep-after-crash');
    assert.deepEqual(applyPendingDesktopRestore(root), { restored: false });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a forged transaction cannot address files outside the managed restore roots', () => {
  const root = fixture();
  try {
    write(root, 'untouched.json', { keep: true });
    write(root, 'restore-working/journal.json', { phase: 'applying', originals: [{ name: '../untouched.json', existed: false }] });
    assert.throws(() => applyPendingDesktopRestore(root), /目标无效/);
    assert.equal(read(root, 'untouched.json').keep, true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a damaged pending copy is quarantined without blocking the original profile', () => {
  const root = fixture();
  try {
    queueDesktopRestore(root, backup(root), '1.0.0');
    write(root, 'panel-data/calendar.json', { title: 'still-current' });
    fs.writeFileSync(path.join(root, 'restore-pending/snapshot/panel-data/calendar.json'), '{broken');
    const result = applyPendingDesktopRestore(root);
    assert.equal(result.restored, false);
    assert.match(result.message, /隔离/);
    assert.equal(read(root, 'panel-data/calendar.json').title, 'still-current');
    assert.equal(fs.readdirSync(root).filter(name => name.startsWith('restore-rejected-')).length, 1);
    assert.deepEqual(applyPendingDesktopRestore(root), { restored: false });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
