import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { createDesktopBackup, DESKTOP_BACKUP_ROOTS } from './desktop-runtime';
import { isRecord, jsonByteLengthWithin } from './security-policy';

const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
const MAX_FILES = 4096;
const PENDING = 'restore-pending';
const WORKING = 'restore-working';

export interface DesktopRestorePreview {
  createdAt: string;
  appVersion: string;
  fileCount: number;
  totalBytes: number;
  roots: string[];
}

interface RestoreJournal {
  phase: 'applying' | 'committed' | 'rolled-back';
  originals: Array<{ name: string; existed: boolean }>;
}

function ordinary(file: string, directory: boolean): fs.Stats {
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || (directory ? !stat.isDirectory() : !stat.isFile())) {
    throw new Error('恢复只接受普通文件和目录，不接受符号链接');
  }
  return stat;
}

function readJson(file: string, maximum = MAX_FILE_BYTES): unknown {
  if (ordinary(file, false).size > maximum) throw new Error('恢复文件超过大小上限');
  const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!jsonByteLengthWithin(value, maximum)) throw new Error('恢复文件的 JSON 结构无效');
  return value;
}

function managedPath(root: string, name: string): string {
  const base = path.resolve(root);
  const target = path.resolve(base, name);
  if (!target.startsWith(base + path.sep) || target === base) throw new Error('恢复路径越界');
  return target;
}

function removeOwnedTree(root: string, name: string): void {
  const target = managedPath(root, name);
  if (!fs.existsSync(target)) return;
  ordinary(target, true);
  fs.rmSync(target, { recursive: true, force: false });
}

function writeJournal(directory: string, value: RestoreJournal): void {
  const target = path.join(directory, 'journal.json');
  const temporary = path.join(directory, 'journal.tmp');
  fs.writeFileSync(temporary, JSON.stringify(value), { encoding: 'utf8', mode: 0o600, flush: true });
  fs.renameSync(temporary, target);
}

function checkedJournal(directory: string): RestoreJournal {
  const value = readJson(path.join(directory, 'journal.json'), 64 * 1024);
  if (!isRecord(value)
    || typeof value.phase !== 'string' || !['applying', 'committed', 'rolled-back'].includes(value.phase)
    || !Array.isArray(value.originals)
    || value.originals.length > DESKTOP_BACKUP_ROOTS.length) throw new Error('恢复事务记录无效');
  const seen = new Set<string>();
  for (const entry of value.originals) {
    if (!isRecord(entry) || !DESKTOP_BACKUP_ROOTS.includes(entry.name as any)
      || typeof entry.existed !== 'boolean' || seen.has(String(entry.name))) throw new Error('恢复事务目标无效');
    seen.add(String(entry.name));
  }
  return value as unknown as RestoreJournal;
}

export function inspectDesktopBackup(backupPath: string): DesktopRestorePreview {
  ordinary(backupPath, true);
  const manifest = readJson(path.join(backupPath, 'manifest.json'), 64 * 1024);
  if (!isRecord(manifest) || (manifest.schemaVersion !== 1 && manifest.schemaVersion !== 2)
    || typeof manifest.createdAt !== 'string' || !Number.isFinite(Date.parse(manifest.createdAt))
    || typeof manifest.appVersion !== 'string'
    || !Number.isSafeInteger(manifest.fileCount) || Number(manifest.fileCount) < 1
    || !Number.isSafeInteger(manifest.totalBytes) || Number(manifest.totalBytes) < 1
    || !Array.isArray(manifest.warnings) || manifest.warnings.length > 0) {
    throw new Error('备份清单无效、为空或记录了跳过文件；不能作为完整恢复来源');
  }
  const roots = manifest.schemaVersion === 2
    ? [...DESKTOP_BACKUP_ROOTS]
    : DESKTOP_BACKUP_ROOTS.filter(name => name !== 'assistant-tile-state.json');
  if (manifest.schemaVersion === 2
    && (!Array.isArray(manifest.restoreRoots)
      || JSON.stringify(manifest.restoreRoots) !== JSON.stringify(roots))) {
    throw new Error('备份恢复范围与当前版本不兼容');
  }
  for (const name of fs.readdirSync(backupPath)) {
    if (name !== 'manifest.json' && !roots.includes(name as any)) throw new Error('备份包含范围外的文件');
  }
  let fileCount = 0;
  let totalBytes = 0;
  const visit = (file: string, depth: number): void => {
    const stat = fs.lstatSync(file);
    if (depth > 16 || stat.isSymbolicLink()) throw new Error('备份包含链接或过深目录');
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(file)) visit(path.join(file, name), depth + 1);
    } else {
      ordinary(file, false);
      fileCount += 1;
      totalBytes += stat.size;
      if (stat.size > MAX_FILE_BYTES || totalBytes > MAX_TOTAL_BYTES || fileCount > MAX_FILES) {
        throw new Error('备份内容超过恢复大小或数量上限');
      }
      if (file.endsWith('.json')) readJson(file);
    }
  };
  for (const name of roots) {
    const file = path.join(backupPath, name);
    if (!fs.existsSync(file)) continue;
    ordinary(file, name === 'panel-data');
    visit(file, 0);
  }
  if (fileCount !== manifest.fileCount || totalBytes !== manifest.totalBytes) {
    throw new Error('备份内容与清单不一致，可能不完整或已被修改');
  }
  const actionFile = path.join(backupPath, 'panel-data', 'assistant-actions', 'state.json');
  if (fs.existsSync(actionFile)) {
    const state = readJson(actionFile);
    if (!isRecord(state) || (state.version !== 1 && state.version !== 2) || !Array.isArray(state.actions)) {
      throw new Error('备份中的事项数据版本或结构不受支持');
    }
  }
  return { createdAt: manifest.createdAt, appVersion: manifest.appVersion, fileCount, totalBytes, roots };
}

/** Stage a complete copy before creating the safety backup, whose retention may prune the selected source. */
export function queueDesktopRestore(userDataPath: string, backupPath: string, appVersion: string): {
  preview: DesktopRestorePreview; safetyBackupPath: string;
} {
  ordinary(userDataPath, true);
  const preview = inspectDesktopBackup(backupPath);
  const pending = managedPath(userDataPath, PENDING);
  if (fs.existsSync(pending) || fs.existsSync(managedPath(userDataPath, WORKING))) {
    throw new Error('已有待处理的恢复事务，请先重启应用');
  }
  const temporaryName = 'restore-staging-' + randomUUID();
  const temporary = managedPath(userDataPath, temporaryName);
  fs.mkdirSync(temporary);
  try {
    const snapshot = path.join(temporary, 'snapshot');
    fs.mkdirSync(snapshot);
    for (const name of ['manifest.json', ...preview.roots]) {
      const source = path.join(backupPath, name);
      if (fs.existsSync(source)) fs.cpSync(source, path.join(snapshot, name), { recursive: true, errorOnExist: true, force: false });
    }
    inspectDesktopBackup(snapshot);
    const safety = createDesktopBackup(userDataPath, appVersion);
    if (!safety.success || !safety.backupPath || safety.warnings?.length) {
      throw new Error('无法建立完整的恢复前备份：' + (safety.error || safety.warnings?.join('；') || '未知错误'));
    }
    fs.writeFileSync(path.join(temporary, 'request.json'), JSON.stringify({
      schemaVersion: 1, safetyBackupPath: safety.backupPath, createdAt: new Date().toISOString(),
    }), { encoding: 'utf8', mode: 0o600, flush: true });
    fs.renameSync(temporary, pending);
    return { preview, safetyBackupPath: safety.backupPath };
  } finally {
    removeOwnedTree(userDataPath, temporaryName);
  }
}

function rollback(userDataPath: string, working: string, journal: RestoreJournal): void {
  ordinary(path.join(working, 'original'), true);
  fs.mkdirSync(path.join(working, 'discarded'), { recursive: true });
  ordinary(path.join(working, 'discarded'), true);
  for (const entry of journal.originals) {
    const target = managedPath(userDataPath, entry.name);
    const original = path.join(working, 'original', entry.name);
    if (entry.existed && !fs.existsSync(original)) continue;
    if (fs.existsSync(target)) {
      ordinary(target, entry.name === 'panel-data');
      fs.renameSync(target, path.join(working, 'discarded', entry.name + '-' + randomUUID()));
    }
    if (entry.existed) {
      ordinary(original, entry.name === 'panel-data');
      fs.renameSync(original, target);
    }
  }
  writeJournal(working, { ...journal, phase: 'rolled-back' });
}

/** Run once after the single-instance lock, before constructing services or reading settings. */
export function applyPendingDesktopRestore(userDataPath: string): { restored: boolean; message?: string } {
  const pending = managedPath(userDataPath, PENDING);
  const working = managedPath(userDataPath, WORKING);
  if (fs.existsSync(working)) {
    ordinary(working, true);
    if (!fs.existsSync(path.join(working, 'journal.json'))) {
      // No journal means no live data was moved; preparation was interrupted.
      removeOwnedTree(userDataPath, WORKING);
    } else {
      const journal = checkedJournal(working);
      if (journal.phase === 'applying') rollback(userDataPath, working, journal);
      removeOwnedTree(userDataPath, PENDING);
      removeOwnedTree(userDataPath, WORKING);
      return {
        restored: journal.phase === 'committed',
        message: journal.phase === 'committed' ? '已完成备份恢复。' : '上次恢复被中断，已保留恢复前的数据。',
      };
    }
  }
  if (!fs.existsSync(pending)) return { restored: false };
  ordinary(pending, true);
  const snapshot = path.join(pending, 'snapshot');
  let preview: DesktopRestorePreview;
  try {
    preview = inspectDesktopBackup(snapshot);
  } catch (error) {
    // Live data has not been touched. Keep the rejected copy for inspection and allow normal startup.
    fs.renameSync(pending, managedPath(userDataPath, 'restore-rejected-' + randomUUID()));
    return { restored: false, message: '待恢复副本未通过校验，已隔离并保留当前数据：' + (error instanceof Error ? error.message : '未知错误') };
  }
  const originals = preview.roots.map(name => {
    const target = managedPath(userDataPath, name);
    const existed = fs.existsSync(target);
    if (existed) ordinary(target, name === 'panel-data');
    return { name, existed };
  });
  fs.mkdirSync(working);
  fs.mkdirSync(path.join(working, 'original'));
  const journal: RestoreJournal = { phase: 'applying', originals };
  writeJournal(working, journal);
  try {
    for (const entry of originals) {
      const target = managedPath(userDataPath, entry.name);
      if (entry.existed) fs.renameSync(target, path.join(working, 'original', entry.name));
      const replacement = path.join(snapshot, entry.name);
      if (fs.existsSync(replacement)) fs.renameSync(replacement, target);
    }
    writeJournal(working, { ...journal, phase: 'committed' });
  } catch (error) {
    rollback(userDataPath, working, journal);
    removeOwnedTree(userDataPath, PENDING);
    removeOwnedTree(userDataPath, WORKING);
    return { restored: false, message: '恢复未完成，已回退到恢复前的数据：' + (error instanceof Error ? error.message : '未知错误') };
  }
  removeOwnedTree(userDataPath, PENDING);
  removeOwnedTree(userDataPath, WORKING);
  return { restored: true, message: '已恢复日程、事项、磁贴与应用内设置。恢复前副本保留在本地备份中。' };
}
