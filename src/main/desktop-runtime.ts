import * as fs from 'fs';
import * as path from 'path';
import type {
  DesktopBackupResult,
  DesktopRuntimeSettings,
  DesktopRuntimeSession,
} from '../shared/types';
import { isRecord, jsonByteLengthWithin } from './security-policy';

const MAX_SETTINGS_BYTES = 64 * 1024;
const MAX_SESSION_BYTES = 64 * 1024;
const MAX_BACKUP_FILE_BYTES = 32 * 1024 * 1024;
const MAX_BACKUP_TOTAL_BYTES = 128 * 1024 * 1024;
const MAX_BACKUP_FILES = 4096;
const MAX_BACKUPS = 7;
export const DESKTOP_BACKUP_ROOTS = ['panel-data', 'personal-config.json', 'runtime-settings.json', 'assistant-tile-state.json'] as const;
const BACKUP_NAME_PATTERN = /^desktop-console-\d{8}T\d{9}Z(?:-\d+)?$/;

export const CURRENT_ONBOARDING_VERSION = 1;

export const DEFAULT_DESKTOP_RUNTIME_SETTINGS: DesktopRuntimeSettings = {
  schemaVersion: 1,
  launchAtLogin: false,
  startHidden: true,
  closeToTray: true,
  alwaysOnTop: false,
  restoreOnCrash: true,
  automaticDailyBackup: true,
  onboardingVersion: 0,
};

export interface LoadedDesktopRuntimeSettings {
  settings: DesktopRuntimeSettings;
  warnings: string[];
}

export interface BackupSummary {
  count: number;
  latestCreatedAt?: string;
  latestPath?: string;
}

function settingsPath(userDataPath: string): string {
  return path.join(userDataPath, 'runtime-settings.json');
}

function sessionPath(userDataPath: string): string {
  return path.join(userDataPath, 'runtime-session.json');
}

export function getDesktopBackupRoot(userDataPath: string): string {
  return path.join(userDataPath, 'backups');
}

function readBoundedJson(filePath: string, maximumBytes: number): unknown {
  const stat = fs.lstatSync(filePath);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maximumBytes) {
    throw new Error('数据文件不是受支持的普通 JSON 文件');
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function writeJsonAtomic(filePath: string, value: unknown, maximumBytes: number): void {
  if (!jsonByteLengthWithin(value, maximumBytes)) throw new Error('数据结构无效或超出大小限制');
  const directory = path.dirname(filePath);
  if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) {
    throw new Error('数据目录不能是符号链接');
  }
  fs.mkdirSync(directory, { recursive: true });
  if (fs.existsSync(filePath)) {
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('数据目标必须是普通文件');
  }
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    try {
      fs.renameSync(temporaryPath, filePath);
    } catch (error: any) {
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
      fs.copyFileSync(temporaryPath, filePath);
    }
  } finally {
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
  }
}

export function normalizeDesktopRuntimeSettings(value: unknown): DesktopRuntimeSettings {
  const source = isRecord(value) ? value : {};
  const booleanValue = (key: keyof DesktopRuntimeSettings, fallback: boolean): boolean => (
    typeof source[key] === 'boolean' ? source[key] as boolean : fallback
  );
  const onboardingVersion = Number.isInteger(source.onboardingVersion)
    ? Math.max(0, Math.min(100, Number(source.onboardingVersion)))
    : 0;
  return {
    schemaVersion: 1,
    launchAtLogin: booleanValue('launchAtLogin', false),
    startHidden: booleanValue('startHidden', true),
    closeToTray: booleanValue('closeToTray', true),
    alwaysOnTop: booleanValue('alwaysOnTop', false),
    restoreOnCrash: booleanValue('restoreOnCrash', true),
    automaticDailyBackup: booleanValue('automaticDailyBackup', true),
    onboardingVersion,
  };
}

export function loadDesktopRuntimeSettings(userDataPath: string): LoadedDesktopRuntimeSettings {
  const targetPath = settingsPath(userDataPath);
  if (!fs.existsSync(targetPath)) {
    return { settings: { ...DEFAULT_DESKTOP_RUNTIME_SETTINGS }, warnings: [] };
  }
  try {
    return { settings: normalizeDesktopRuntimeSettings(readBoundedJson(targetPath, MAX_SETTINGS_BYTES)), warnings: [] };
  } catch (error: any) {
    return {
      settings: { ...DEFAULT_DESKTOP_RUNTIME_SETTINGS },
      warnings: [`运行设置读取失败，已使用安全默认值：${error?.message || '未知错误'}`],
    };
  }
}

export function saveDesktopRuntimeSettings(userDataPath: string, value: unknown): DesktopRuntimeSettings {
  const settings = normalizeDesktopRuntimeSettings(value);
  writeJsonAtomic(settingsPath(userDataPath), settings, MAX_SETTINGS_BYTES);
  return settings;
}

function normalizeSession(value: unknown): DesktopRuntimeSession | null {
  if (!isRecord(value)
    || value.schemaVersion !== 1
    || typeof value.cleanExit !== 'boolean'
    || typeof value.startedAt !== 'string'
    || typeof value.appVersion !== 'string') return null;
  return {
    schemaVersion: 1,
    cleanExit: value.cleanExit,
    startedAt: value.startedAt.slice(0, 64),
    endedAt: typeof value.endedAt === 'string' ? value.endedAt.slice(0, 64) : undefined,
    appVersion: value.appVersion.slice(0, 64),
    pid: Number.isSafeInteger(Number(value.pid)) ? Number(value.pid) : 0,
  };
}

export function beginDesktopRuntimeSession(
  userDataPath: string,
  appVersion: string,
  now = new Date(),
): { current: DesktopRuntimeSession; previousExit: 'first-run' | 'clean' | 'unclean' | 'unknown'; warning?: string } {
  const targetPath = sessionPath(userDataPath);
  let previousExit: 'first-run' | 'clean' | 'unclean' | 'unknown' = 'first-run';
  let warning: string | undefined;
  if (fs.existsSync(targetPath)) {
    try {
      const previous = normalizeSession(readBoundedJson(targetPath, MAX_SESSION_BYTES));
      previousExit = previous ? (previous.cleanExit ? 'clean' : 'unclean') : 'unknown';
      if (!previous) warning = '上次会话标记格式无效';
    } catch (error: any) {
      previousExit = 'unknown';
      warning = `无法读取上次会话标记：${error?.message || '未知错误'}`;
    }
  }
  const current: DesktopRuntimeSession = {
    schemaVersion: 1,
    cleanExit: false,
    startedAt: now.toISOString(),
    appVersion: appVersion.slice(0, 64),
    pid: process.pid,
  };
  writeJsonAtomic(targetPath, current, MAX_SESSION_BYTES);
  return { current, previousExit, warning };
}

export function markDesktopRuntimeSessionClean(
  userDataPath: string,
  current: DesktopRuntimeSession | null,
  now = new Date(),
): void {
  if (!current) return;
  writeJsonAtomic(sessionPath(userDataPath), {
    ...current,
    cleanExit: true,
    endedAt: now.toISOString(),
  }, MAX_SESSION_BYTES);
}

interface CopyState {
  fileCount: number;
  totalBytes: number;
  warnings: string[];
}

function shouldSkipBackupName(name: string): boolean {
  return name.endsWith('.tmp') || name.endsWith('.lock') || name === 'SingletonLock';
}

function copyBackupTree(sourcePath: string, destinationPath: string, state: CopyState, depth = 0): void {
  if (depth > 16) {
    state.warnings.push(`已跳过过深目录：${path.basename(sourcePath)}`);
    return;
  }
  const stat = fs.lstatSync(sourcePath);
  if (stat.isSymbolicLink()) {
    state.warnings.push(`已跳过符号链接：${path.basename(sourcePath)}`);
    return;
  }
  if (stat.isDirectory()) {
    fs.mkdirSync(destinationPath, { recursive: true });
    for (const name of fs.readdirSync(sourcePath).sort()) {
      if (shouldSkipBackupName(name)) continue;
      copyBackupTree(path.join(sourcePath, name), path.join(destinationPath, name), state, depth + 1);
    }
    return;
  }
  if (!stat.isFile()) return;
  if (state.fileCount >= MAX_BACKUP_FILES) throw new Error(`备份文件数超过 ${MAX_BACKUP_FILES} 个限制`);
  if (stat.size > MAX_BACKUP_FILE_BYTES) {
    state.warnings.push(`已跳过超过 32 MB 的文件：${path.basename(sourcePath)}`);
    return;
  }
  if (state.totalBytes + stat.size > MAX_BACKUP_TOTAL_BYTES) throw new Error('备份总大小超过 128 MB 限制');
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  fs.copyFileSync(sourcePath, destinationPath, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(destinationPath, 0o600);
  state.fileCount += 1;
  state.totalBytes += stat.size;
}

function backupName(now: Date): string {
  return `desktop-console-${now.toISOString().replace(/[-:.]/g, '')}`;
}

function safeBackupDirectories(backupRoot: string): Array<{ path: string; name: string; createdAt: string }> {
  if (!fs.existsSync(backupRoot)) return [];
  const rootStat = fs.lstatSync(backupRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('备份目录不是受支持的普通目录');
  return fs.readdirSync(backupRoot)
    .filter((name) => BACKUP_NAME_PATTERN.test(name))
    .map((name) => {
      const backupPath = path.join(backupRoot, name);
      const stat = fs.lstatSync(backupPath);
      return !stat.isSymbolicLink() && stat.isDirectory()
        ? { path: backupPath, name, createdAt: stat.mtime.toISOString() }
        : null;
    })
    .filter((entry): entry is { path: string; name: string; createdAt: string } => Boolean(entry))
    .sort((left, right) => right.name.localeCompare(left.name));
}

function pruneBackups(backupRoot: string): void {
  const backups = safeBackupDirectories(backupRoot);
  for (const backup of backups.slice(MAX_BACKUPS)) {
    fs.rmSync(backup.path, { recursive: true, force: false });
  }
}

export function getDesktopBackupSummary(userDataPath: string): BackupSummary {
  const backups = safeBackupDirectories(getDesktopBackupRoot(userDataPath));
  if (backups.length === 0) return { count: 0 };
  const latest = backups[0];
  let latestCreatedAt = latest.createdAt;
  try {
    const manifestPath = path.join(latest.path, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      const manifest = readBoundedJson(manifestPath, MAX_SETTINGS_BYTES);
      if (isRecord(manifest) && typeof manifest.createdAt === 'string') latestCreatedAt = manifest.createdAt;
    }
  } catch {
    // 目录时间仍可作为保守回退。
  }
  return { count: backups.length, latestCreatedAt, latestPath: latest.path };
}

export function hasDesktopBackupSource(userDataPath: string): boolean {
  return fs.existsSync(path.join(userDataPath, 'panel-data'))
    || fs.existsSync(path.join(userDataPath, 'personal-config.json'))
    || fs.existsSync(settingsPath(userDataPath));
}

export function desktopBackupIsDue(userDataPath: string, now = new Date()): boolean {
  if (!hasDesktopBackupSource(userDataPath)) return false;
  const summary = getDesktopBackupSummary(userDataPath);
  if (!summary.latestCreatedAt) return true;
  const latest = Date.parse(summary.latestCreatedAt);
  return !Number.isFinite(latest) || now.getTime() - latest >= 24 * 60 * 60 * 1000;
}

export function createDesktopBackup(
  userDataPath: string,
  appVersion: string,
  now = new Date(),
): DesktopBackupResult {
  const createdAt = now.toISOString();
  const backupRoot = getDesktopBackupRoot(userDataPath);
  try {
    if (fs.existsSync(backupRoot) && fs.lstatSync(backupRoot).isSymbolicLink()) {
      throw new Error('备份目录不能是符号链接');
    }
    fs.mkdirSync(backupRoot, { recursive: true });
    let name = backupName(now);
    let destinationPath = path.join(backupRoot, name);
    if (fs.existsSync(destinationPath)) {
      name = `${name}-${process.pid}`;
      destinationPath = path.join(backupRoot, name);
    }
    const temporaryPath = `${destinationPath}.tmp-${process.pid}`;
    if (fs.existsSync(temporaryPath)) throw new Error('临时备份目录已存在');
    fs.mkdirSync(temporaryPath, { recursive: false });
    const state: CopyState = { fileCount: 0, totalBytes: 0, warnings: [] };
    try {
      const sources = [
        { source: path.join(userDataPath, 'panel-data'), destination: 'panel-data' },
        { source: path.join(userDataPath, 'personal-config.json'), destination: 'personal-config.json' },
        { source: settingsPath(userDataPath), destination: 'runtime-settings.json' },
        { source: path.join(userDataPath, 'assistant-tile-state.json'), destination: 'assistant-tile-state.json' },
      ];
      for (const item of sources) {
        if (fs.existsSync(item.source)) copyBackupTree(item.source, path.join(temporaryPath, item.destination), state);
      }
      const manifest = {
        schemaVersion: 2,
        restoreRoots: [...DESKTOP_BACKUP_ROOTS],
        appVersion: appVersion.slice(0, 64),
        createdAt,
        fileCount: state.fileCount,
        totalBytes: state.totalBytes,
        warnings: state.warnings,
        contents: ['panel-data', 'personal-config.json (仅当配置保存在应用数据目录时)', 'runtime-settings.json', 'assistant-tile-state.json'],
        privacy: '备份仅保存在本机，可能包含私人日程、群号和磁贴内保存的访问凭据。',
      };
      writeJsonAtomic(path.join(temporaryPath, 'manifest.json'), manifest, MAX_SETTINGS_BYTES);
      fs.renameSync(temporaryPath, destinationPath);
      pruneBackups(backupRoot);
      return {
        success: true,
        backupPath: destinationPath,
        createdAt,
        fileCount: state.fileCount,
        totalBytes: state.totalBytes,
        warnings: state.warnings,
      };
    } catch (error) {
      if (fs.existsSync(temporaryPath)) fs.rmSync(temporaryPath, { recursive: true, force: true });
      throw error;
    }
  } catch (error: any) {
    return { success: false, error: error?.message || '创建本地备份失败' };
  }
}
