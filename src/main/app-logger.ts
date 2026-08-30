import * as fs from 'fs';
import * as path from 'path';

const MAX_LOG_BYTES = 1024 * 1024;
const MAX_LOG_FILES = 3;
const MAX_DETAIL_LENGTH = 12_000;
const SECRET_KEY_PATTERN = /(authorization|cookie|password|secret|token|credential|api[-_]?key)/i;

export type AppLogLevel = 'info' | 'warning' | 'error' | 'fatal';

let activeLogPath = '';

function safeLogDirectory(userDataPath: string): string {
  return path.join(userDataPath, 'logs');
}

export function getAppLogPath(userDataPath: string): string {
  return path.join(safeLogDirectory(userDataPath), 'desktop-console.log');
}

function sanitizeValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (depth > 5) return '[depth-limited]';
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message.slice(0, 2_000),
      stack: value.stack?.slice(0, 8_000),
    };
  }
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.slice(0, 4_000);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'undefined') return undefined;
  if (typeof value === 'function' || typeof value === 'symbol') return `[${typeof value}]`;
  if (Buffer.isBuffer(value)) return `[buffer:${value.byteLength}]`;
  if (typeof value !== 'object') return String(value);
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1, seen));
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value).slice(0, 100)) {
    result[key] = SECRET_KEY_PATTERN.test(key) ? '[redacted]' : sanitizeValue(child, depth + 1, seen);
  }
  return result;
}

export function serializeLogDetails(details: unknown): string {
  if (details === undefined) return '';
  try {
    return JSON.stringify(sanitizeValue(details)).slice(0, MAX_DETAIL_LENGTH);
  } catch {
    return '"[unserializable]"';
  }
}

function rotateIfNeeded(logPath: string): void {
  if (!fs.existsSync(logPath)) return;
  const stat = fs.lstatSync(logPath);
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('应用日志目标不是普通文件');
  if (stat.size < MAX_LOG_BYTES) return;

  for (let index = MAX_LOG_FILES - 1; index >= 1; index -= 1) {
    const source = index === 1 ? logPath : `${logPath}.${index - 1}`;
    const destination = `${logPath}.${index}`;
    if (!fs.existsSync(source)) continue;
    if (fs.existsSync(destination)) fs.unlinkSync(destination);
    fs.renameSync(source, destination);
  }
}

export function initializeAppLogger(userDataPath: string): string {
  const directory = safeLogDirectory(userDataPath);
  if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) {
    throw new Error('应用日志目录不能是符号链接');
  }
  fs.mkdirSync(directory, { recursive: true });
  activeLogPath = getAppLogPath(userDataPath);
  return activeLogPath;
}

export function logAppEvent(level: AppLogLevel, message: string, details?: unknown): void {
  if (!activeLogPath) return;
  try {
    rotateIfNeeded(activeLogPath);
    const detailText = serializeLogDetails(details);
    const line = `${new Date().toISOString()} [${level.toUpperCase()}] ${message.slice(0, 2_000)}${detailText ? ` ${detailText}` : ''}\n`;
    fs.appendFileSync(activeLogPath, line, { encoding: 'utf8', mode: 0o600 });
  } catch (error) {
    // 日志失败不能再次触发全局异常处理器。
    console.error('[AppLogger] failed to write log:', error);
  }
}
