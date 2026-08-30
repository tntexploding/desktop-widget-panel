import { BrowserWindow, shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import * as http from 'http';
import * as https from 'https';
import { exec, ChildProcess } from 'child_process';
import { app } from 'electron';
import { sendMessage } from './qq-bridge';
import {
  isRecord,
  isSafeIdentifier,
  jsonByteLengthWithin,
  normalizeHttpUrl,
  truncateText,
} from './security-policy';

// ===== 数据结构 =====

export type TaskTriggerType = 'once' | 'daily' | 'weekly' | 'interval' | 'cron';
export type TaskStatus = 'idle' | 'running' | 'success' | 'error' | 'disabled';
export type NotifyChannel = 'qq' | 'custom';

export interface TaskNotifyConfig {
  enabled: boolean;
  channel: NotifyChannel;
  // QQ 通知
  qqTargetType?: 'group' | 'private';
  qqTargetId?: string;
  // 自定义 API
  customUrl?: string;
  customMethod?: 'GET' | 'POST';
  customHeaders?: string;       // JSON string
  customBodyTemplate?: string;  // 支持 {{task}}, {{status}}, {{time}}, {{output}}, {{error}} 占位符
  // 通知时机
  onStart?: boolean;
  onSuccess?: boolean;
  onError?: boolean;
}

export interface TaskConfig {
  id: string;
  name: string;
  enabled: boolean;
  // 执行目标
  target: string;           // exe/bat/url/命令/QQ消息内容
  targetType: 'file' | 'url' | 'command' | 'qqmessage';
  args?: string;            // 命令行参数
  workDir?: string;         // 工作目录
  // QQ message fields
  qqMessageType?: 'group' | 'private';  // QQ target type
  qqMessageTarget?: string;             // QQ group/user ID
  // 调度
  triggerType: TaskTriggerType;
  triggerTime?: string;     // ISO datetime (once), HH:mm (daily)
  triggerDays?: number[];   // 0-6 周日到周六 (weekly)
  triggerInterval?: number; // 秒 (interval)
  triggerCron?: string;     // cron 表达式 (预留)
  // 通知
  notify: TaskNotifyConfig;
  // 联动
  syncToCalendar?: boolean;
  syncToLauncher?: boolean;
  // 运行时状态（不持久化）
  status?: TaskStatus;
  lastRun?: string;
  lastResult?: string;
  nextRun?: string;
}

export interface TaskLogEntry {
  taskId: string;
  taskName: string;
  timestamp: string;
  event: 'start' | 'success' | 'error' | 'output';
  message: string;
}

const MAX_TASKS_PER_OWNER = 100;
const MAX_TASK_OUTPUT_LENGTH = 256 * 1024;
const MAX_LOG_MESSAGE_LENGTH = 32 * 1024;
const MAX_LOG_FILE_BYTES = 16 * 1024 * 1024;

function optionalString(value: unknown, maximumLength: number): string | undefined {
  return typeof value === 'string' && value.length <= maximumLength ? value : undefined;
}

function requiredString(value: unknown, maximumLength: number): string | null {
  return typeof value === 'string' && value.trim() && value.length <= maximumLength ? value : null;
}

function validTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  return Boolean(match) && Number(match![1]) <= 23 && Number(match![2]) <= 59;
}

function normalizeNotifyConfig(value: unknown): TaskNotifyConfig | null {
  if (!isRecord(value)) return null;
  const enabled = value.enabled === true;
  const channel = value.channel === 'custom' ? 'custom' : value.channel === 'qq' ? 'qq' : null;
  if (!channel) return null;
  const qqTargetType = value.qqTargetType === 'private' ? 'private' : 'group';
  const qqTargetId = optionalString(value.qqTargetId, 20);
  const customMethod = value.customMethod === 'GET' ? 'GET' : 'POST';
  const customUrlValue = optionalString(value.customUrl, 4096) || '';
  const customUrl = customUrlValue
    ? (normalizeHttpUrl(customUrlValue, { httpsOnlyForRemote: true }) || undefined)
    : undefined;
  if (enabled && channel === 'qq' && !/^\d{5,20}$/.test(qqTargetId || '')) return null;
  if (enabled && channel === 'custom' && !customUrl) return null;

  let customHeaders = optionalString(value.customHeaders, 16 * 1024);
  if (customHeaders) {
    try {
      const parsed = JSON.parse(customHeaders);
      if (!isRecord(parsed) || Object.keys(parsed).length > 64) return null;
      const normalizedHeaders: Record<string, string> = {};
      for (const [key, headerValue] of Object.entries(parsed)) {
        if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/.test(key)
          || ['host', 'content-length', 'transfer-encoding'].includes(key.toLowerCase())
          || typeof headerValue !== 'string' || /[\r\n]/.test(headerValue) || headerValue.length > 4096) return null;
        normalizedHeaders[key] = headerValue;
      }
      customHeaders = JSON.stringify(normalizedHeaders);
    } catch {
      return null;
    }
  }

  return {
    enabled,
    channel,
    qqTargetType,
    qqTargetId,
    customUrl,
    customMethod,
    customHeaders,
    customBodyTemplate: optionalString(value.customBodyTemplate, 64 * 1024),
    onStart: value.onStart === true,
    onSuccess: value.onSuccess === true,
    onError: value.onError === true,
  };
}

export function normalizeTaskOwnerId(value: unknown): string | null {
  return isSafeIdentifier(value) ? value : null;
}

export function normalizeTaskConfigs(value: unknown): TaskConfig[] | null {
  if (!Array.isArray(value) || value.length > MAX_TASKS_PER_OWNER || !jsonByteLengthWithin(value, 2 * 1024 * 1024)) return null;
  const tasks: TaskConfig[] = [];
  const ids = new Set<string>();
  for (const candidate of value) {
    if (!isRecord(candidate) || !isSafeIdentifier(candidate.id) || ids.has(candidate.id)) return null;
    const name = requiredString(candidate.name, 120);
    const target = requiredString(candidate.target, 64 * 1024);
    const targetType = ['file', 'url', 'command', 'qqmessage'].includes(String(candidate.targetType))
      ? candidate.targetType as TaskConfig['targetType']
      : null;
    const triggerType = ['once', 'daily', 'weekly', 'interval'].includes(String(candidate.triggerType))
      ? candidate.triggerType as TaskTriggerType
      : null;
    const notify = normalizeNotifyConfig(candidate.notify);
    if (!name || !target || !targetType || !triggerType || !notify) return null;

    let normalizedTarget = target;
    if (targetType === 'url') {
      const normalizedUrl = normalizeHttpUrl(target);
      if (!normalizedUrl) return null;
      normalizedTarget = normalizedUrl;
    }
    const qqMessageType = candidate.qqMessageType === 'private' ? 'private' : 'group';
    const qqMessageTarget = optionalString(candidate.qqMessageTarget, 20);
    if (targetType === 'qqmessage' && !/^\d{5,20}$/.test(qqMessageTarget || '')) return null;

    let triggerTime: string | undefined;
    let triggerDays: number[] | undefined;
    let triggerInterval: number | undefined;
    if (triggerType === 'once') {
      triggerTime = optionalString(candidate.triggerTime, 64);
      if (!triggerTime || Number.isNaN(new Date(triggerTime).getTime())) return null;
    } else if (triggerType === 'daily' || triggerType === 'weekly') {
      if (!validTime(candidate.triggerTime)) return null;
      triggerTime = candidate.triggerTime;
      if (triggerType === 'weekly') {
        if (!Array.isArray(candidate.triggerDays)) return null;
        triggerDays = [...new Set(candidate.triggerDays.map(Number))]
          .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
          .sort();
        if (triggerDays.length === 0) return null;
      }
    } else {
      const interval = Number(candidate.triggerInterval);
      if (!Number.isInteger(interval) || interval < 10 || interval > 31_536_000) return null;
      triggerInterval = interval;
    }

    ids.add(candidate.id);
    tasks.push({
      id: candidate.id,
      name,
      enabled: candidate.enabled !== false,
      target: normalizedTarget,
      targetType,
      args: optionalString(candidate.args, 16 * 1024),
      workDir: optionalString(candidate.workDir, 4096),
      qqMessageType,
      qqMessageTarget,
      triggerType,
      triggerTime,
      triggerDays,
      triggerInterval,
      notify,
      syncToCalendar: candidate.syncToCalendar === true,
      syncToLauncher: candidate.syncToLauncher === true,
    });
  }
  return tasks;
}

// ===== 路径 =====
const getTasksDir = () => path.join(app.getPath('userData'), 'panel-data', 'tasks');
const getTaskLogPath = () => path.join(getTasksDir(), 'task-log.jsonl');

function ensureTasksDir() {
  const dir = getTasksDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// ===== 日志 =====
const MAX_LOG_LINES = 500;

function appendLog(entry: TaskLogEntry) {
  ensureTasksDir();
  const logPath = getTaskLogPath();
  const safeEntry: TaskLogEntry = {
    taskId: truncateText(entry.taskId, 128),
    taskName: truncateText(entry.taskName, 120),
    timestamp: entry.timestamp,
    event: entry.event,
    message: truncateText(entry.message, MAX_LOG_MESSAGE_LENGTH),
  };
  const line = JSON.stringify(safeEntry) + '\n';
  if (fs.existsSync(logPath)) {
    const stat = fs.lstatSync(logPath);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('任务日志不是普通文件');
    if (stat.size > MAX_LOG_FILE_BYTES) {
      fs.writeFileSync(logPath, line, { encoding: 'utf8', mode: 0o600 });
      return;
    }
  }
  fs.appendFileSync(logPath, line, { encoding: 'utf8', mode: 0o600 });

  // 定期截断
  try {
    const content = fs.readFileSync(logPath, 'utf-8');
    const lines = content.trim().split('\n');
    if (lines.length > MAX_LOG_LINES * 1.5) {
      const trimmed = lines.slice(-MAX_LOG_LINES).join('\n') + '\n';
      fs.writeFileSync(logPath, trimmed, 'utf-8');
    }
  } catch { /* ignore */ }
}

function readLogs(taskId?: string, limit = 100): TaskLogEntry[] {
  ensureTasksDir();
  const logPath = getTaskLogPath();
  if (!fs.existsSync(logPath)) return [];
  try {
    const stat = fs.lstatSync(logPath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_LOG_FILE_BYTES) return [];
    const content = fs.readFileSync(logPath, 'utf-8');
    let entries = content.trim().split('\n')
      .filter(Boolean)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .map((entry): TaskLogEntry | null => {
        if (!isRecord(entry) || !isSafeIdentifier(entry.taskId)
          || typeof entry.taskName !== 'string' || entry.taskName.length > 120
          || typeof entry.timestamp !== 'string' || entry.timestamp.length > 64 || Number.isNaN(new Date(entry.timestamp).getTime())
          || !['start', 'success', 'error', 'output'].includes(String(entry.event))
          || typeof entry.message !== 'string' || entry.message.length > MAX_LOG_MESSAGE_LENGTH) return null;
        return entry as unknown as TaskLogEntry;
      })
      .filter((entry): entry is TaskLogEntry => Boolean(entry));
    if (taskId) entries = entries.filter((e) => e.taskId === taskId);
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(Number(limit) || 100)));
    return entries.slice(-safeLimit);
  } catch { return []; }
}

// ===== 通知广播 =====
function formatNotifyBody(template: string, vars: Record<string, string>): string {
  let result = template;
  for (const [key, val] of Object.entries(vars)) {
    result = result.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), val);
  }
  return result;
}

async function sendNotification(
  task: TaskConfig,
  event: 'start' | 'success' | 'error',
  message: string,
): Promise<void> {
  const notify = task.notify;
  if (!notify.enabled) return;

  // 检查通知时机
  if (event === 'start' && !notify.onStart) return;
  if (event === 'success' && !notify.onSuccess) return;
  if (event === 'error' && !notify.onError) return;

  const now = new Date().toLocaleString('zh-CN');
  const statusLabels = { start: '▶ 开始执行', success: '✅ 执行成功', error: '❌ 执行失败' };
  const statusText = statusLabels[event];

  if (notify.channel === 'qq') {
    // 通过已有的 QQ Bridge 发送
    const qqType = notify.qqTargetType || 'group';
    const qqId = Number(notify.qqTargetId);
    if (!qqId) return;

    const content = truncateText(`[任务计划] ${task.name}\n${statusText}\n时间: ${now}${message ? '\n' + message : ''}`, 10_000);

    try {
      await sendMessage(qqType, qqId, content);
    } catch (e: any) {
      console.error('[TaskScheduler] QQ notify error:', e.message);
    }
  }

  if (notify.channel === 'custom' && notify.customUrl) {
    const vars = {
      task: task.name,
      taskId: task.id,
      status: event,
      statusText,
      time: now,
      message,
      target: task.target,
    };

    try {
      const method = notify.customMethod || 'POST';
      const url = normalizeHttpUrl(notify.customUrl, { httpsOnlyForRemote: true });
      if (!url) throw new Error('自定义通知 URL 无效');
      let headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (notify.customHeaders) {
        try { headers = { ...headers, ...JSON.parse(notify.customHeaders) }; } catch { /* ignore */ }
      }

      const bodyTemplate = notify.customBodyTemplate || JSON.stringify({
        task: '{{task}}',
        status: '{{status}}',
        statusText: '{{statusText}}',
        time: '{{time}}',
        message: '{{message}}',
      });
      const body = truncateText(formatNotifyBody(bodyTemplate, vars), 256 * 1024);

      const urlObj = new URL(url);
      const mod = urlObj.protocol === 'https:' ? https : http;

      await new Promise<void>((resolve, reject) => {
        const opts: http.RequestOptions = {
          hostname: urlObj.hostname,
          port: urlObj.port,
          path: urlObj.pathname + urlObj.search,
          method,
          headers: method === 'POST' ? { ...headers, 'Content-Length': String(Buffer.byteLength(body)) } : headers,
        };
        const req = mod.request(opts, (res) => {
          let responseBytes = 0;
          res.on('data', (chunk: Buffer) => {
            responseBytes += chunk.length;
            if (responseBytes > 64 * 1024) req.destroy(new Error('通知响应超过 64 KB 限制'));
          });
          res.on('end', () => {
            const statusCode = res.statusCode || 0;
            if (statusCode >= 200 && statusCode < 300) resolve();
            else reject(new Error(`通知接口返回 HTTP ${statusCode}`));
          });
        });
        req.on('error', (e) => { console.error('[TaskScheduler] notify error:', e.message); reject(e); });
        req.setTimeout(10_000, () => req.destroy(new Error('通知请求超时')));
        if (method === 'POST') req.write(body);
        req.end();
      });
    } catch (e: any) {
      console.error('[TaskScheduler] custom notify error:', e.message);
    }
  }
}

// ===== 任务执行 =====
const runningProcesses: Map<string, ChildProcess> = new Map();

async function executeTask(task: TaskConfig): Promise<{ success: boolean; output: string; error?: string }> {
  const logEntry = (event: TaskLogEntry['event'], message: string) => {
    const entry: TaskLogEntry = {
      taskId: task.id,
      taskName: task.name,
      timestamp: new Date().toISOString(),
      event,
      message: truncateText(message, MAX_LOG_MESSAGE_LENGTH),
    };
    appendLog(entry);
    // 广播日志给渲染进程
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('task-log', entry);
      }
    }
  };

  logEntry('start', `执行: ${task.target}`);
  await sendNotification(task, 'start', '');

  try {
    if (task.targetType === 'qqmessage') {
      // QQ message task: send message via QQ Bridge
      const qqType = (task.qqMessageType || 'group') as 'group' | 'private';
      const qqId = Number(task.qqMessageTarget);
      if (!qqId) {
        logEntry('error', 'QQ target ID not set');
        await sendNotification(task, 'error', 'QQ target ID not set');
        return { success: false, output: '', error: 'QQ target ID not set' };
      }
      try {
        const result = await sendMessage(qqType, qqId, task.target);
        if (result && (result.status === 'ok' || result.retcode === 0)) {
          logEntry('success', `Message sent to ${qqType} ${qqId}`);
          await sendNotification(task, 'success', `Message sent to ${qqType} ${qqId}`);
          return { success: true, output: `Message sent to ${qqType} ${qqId}` };
        } else {
          const err = result?.message || result?.wording || 'Send failed';
          logEntry('error', err);
          await sendNotification(task, 'error', err);
          return { success: false, output: '', error: err };
        }
      } catch (e: any) {
        logEntry('error', e.message);
        await sendNotification(task, 'error', e.message);
        return { success: false, output: '', error: e.message };
      }
    }

    if (task.targetType === 'url') {
      const target = normalizeHttpUrl(task.target);
      if (!target) throw new Error('任务 URL 无效');
      await shell.openExternal(target);
      logEntry('success', '已打开 URL');
      await sendNotification(task, 'success', '');
      return { success: true, output: '已打开 URL' };
    }

    if (task.targetType === 'file') {
      const resolved = path.resolve(task.target);
      const err = await shell.openPath(resolved);
      if (err) {
        logEntry('error', err);
        await sendNotification(task, 'error', err);
        return { success: false, output: '', error: err };
      }
      logEntry('success', '已启动文件');
      await sendNotification(task, 'success', '');
      return { success: true, output: '已启动文件' };
    }

    // command 类型：用 exec 执行
    return await new Promise((resolve) => {
      const opts: any = {};
      if (task.workDir) opts.cwd = task.workDir;
      opts.windowsHide = true;
      opts.timeout = 300000; // 5 分钟超时
      opts.maxBuffer = MAX_TASK_OUTPUT_LENGTH;

      const cmd = task.args ? `${task.target} ${task.args}` : task.target;
      const child = exec(cmd, opts, (error, stdout, stderr) => {
        runningProcesses.delete(task.id);
        const output = truncateText(String(stdout || '').trim(), MAX_TASK_OUTPUT_LENGTH);
        const errMsg = truncateText(String(stderr || '').trim(), MAX_TASK_OUTPUT_LENGTH);

        if (error) {
          const msg = errMsg || error.message;
          logEntry('error', msg);
          void sendNotification(task, 'error', msg);
          resolve({ success: false, output, error: msg });
        } else {
          if (output) logEntry('output', output);
          logEntry('success', '执行完成');
          void sendNotification(task, 'success', output ? output.slice(0, 200) : '');
          resolve({ success: true, output });
        }
      });

      runningProcesses.set(task.id, child);
    });
  } catch (e: any) {
    logEntry('error', e.message);
    await sendNotification(task, 'error', e.message);
    return { success: false, output: '', error: e.message };
  }
}

// ===== 调度器 =====
let schedulerTimer: NodeJS.Timeout | undefined;
let currentTasks: TaskConfig[] = [];
const taskGroups: Map<string, TaskConfig[]> = new Map();
const taskGroupRefCounts: Map<string, number> = new Map();
// 防止同一计划时间重复执行：记录 taskId -> 本次 nextRun 的精确时间戳
const firedKeys: Map<string, string> = new Map();

function getNextRunTime(task: TaskConfig): Date | null {
  const now = new Date();

  switch (task.triggerType) {
    case 'once': {
      if (!task.triggerTime) return null;
      const t = new Date(task.triggerTime);
      return t > now ? t : null;
    }
    case 'daily': {
      if (!task.triggerTime) return null;
      const [h, m] = task.triggerTime.split(':').map(Number);
      const today = new Date(now);
      today.setHours(h, m, 0, 0);
      if (today > now) return today;
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);
      return tomorrow;
    }
    case 'weekly': {
      if (!task.triggerTime || !task.triggerDays?.length) return null;
      const [h, m] = task.triggerTime.split(':').map(Number);
      const days = [...task.triggerDays].sort();
      for (let offset = 0; offset < 7; offset++) {
        const candidate = new Date(now);
        candidate.setDate(candidate.getDate() + offset);
        candidate.setHours(h, m, 0, 0);
        if (candidate > now && days.includes(candidate.getDay())) {
          return candidate;
        }
      }
      // 下一周
      const candidate = new Date(now);
      candidate.setDate(candidate.getDate() + 7);
      candidate.setHours(h, m, 0, 0);
      return candidate;
    }
    case 'interval': {
      if (!task.triggerInterval) return null;
      const lastRun = task.lastRun ? new Date(task.lastRun) : now;
      return new Date(lastRun.getTime() + task.triggerInterval * 1000);
    }
    default:
      return null;
  }
}

function checkAndRunTasks() {
  const now = new Date();
  const nowMs = now.getTime();

  for (const task of currentTasks) {
    if (!task.enabled) continue;
    if (runningProcesses.has(task.id)) continue; // 已在运行

    let nextRun = task.nextRun ? new Date(task.nextRun) : getNextRunTime(task);
    if (!nextRun) continue;
    if (Number.isNaN(nextRun.getTime())) {
      task.nextRun = undefined;
      continue;
    }
    if (!task.nextRun) task.nextRun = nextRun.toISOString();

    // 固定时刻任务错过窗口后重新计算；间隔任务则尽快补跑一次。
    if (task.triggerType !== 'interval' && nextRun.getTime() < nowMs - 3000) {
      task.nextRun = undefined;
      nextRun = getNextRunTime(task);
      task.nextRun = nextRun?.toISOString();
      continue;
    }

    const shouldRun = task.triggerType === 'interval'
      ? nowMs >= nextRun.getTime()
      : Math.abs(nowMs - nextRun.getTime()) < 3000;

    if (shouldRun) {
      const fireKey = `${task.id}_${nextRun.toISOString()}`;
      if (firedKeys.has(fireKey)) continue;
      firedKeys.set(fireKey, now.toISOString());

      // 清理过期的 firedKeys（保留最近 100 条）
      if (firedKeys.size > 100) {
        const keys = Array.from(firedKeys.keys());
        for (let i = 0; i < keys.length - 50; i++) {
          firedKeys.delete(keys[i]);
        }
      }

      task.lastRun = now.toISOString();
      task.nextRun = undefined;
      task.status = 'running';
      broadcastTaskUpdate(task);

      executeTask(task).then((result) => {
        task.status = result.success ? 'success' : 'error';
        task.lastResult = result.success ? result.output : (result.error || 'Unknown error');
        task.nextRun = getNextRunTime(task)?.toISOString();
        broadcastTaskUpdate(task);
      });
    }
  }
}

function broadcastTaskUpdate(task: TaskConfig) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('task-update', {
        id: task.id,
        status: task.status,
        lastRun: task.lastRun,
        lastResult: task.lastResult,
        nextRun: task.nextRun,
      });
    }
  }
}

function rebuildCurrentTasks() {
  currentTasks = Array.from(taskGroups.values()).flat();
}

function hasScheduleChanged(task: TaskConfig, previous?: TaskConfig): boolean {
  if (!previous) return true;
  return task.triggerType !== previous.triggerType
    || task.triggerTime !== previous.triggerTime
    || task.triggerInterval !== previous.triggerInterval
    || JSON.stringify(task.triggerDays || []) !== JSON.stringify(previous.triggerDays || []);
}

function mergeRuntimeState(tasks: TaskConfig[], previousTasks: TaskConfig[] = []): TaskConfig[] {
  return tasks.map((task) => {
    const previous = previousTasks.find((item) => item.id === task.id);
    const keepPreviousSchedule = !hasScheduleChanged(task, previous);
    const merged = {
      ...task,
      status: task.status ?? previous?.status,
      lastRun: task.lastRun ?? previous?.lastRun,
      lastResult: task.lastResult ?? previous?.lastResult,
      nextRun: keepPreviousSchedule ? (task.nextRun ?? previous?.nextRun) : undefined,
    };
    if (!merged.nextRun) {
      merged.nextRun = getNextRunTime(merged)?.toISOString();
    }
    return merged;
  });
}

function replaceTaskGroup(ownerId: string, tasks: TaskConfig[]) {
  const otherTaskIds = new Set(Array.from(taskGroups.entries())
    .filter(([existingOwner]) => existingOwner !== ownerId)
    .flatMap(([, existingTasks]) => existingTasks.map((task) => task.id)));
  const duplicate = tasks.find((task) => otherTaskIds.has(task.id));
  if (duplicate) throw new Error(`任务 ID 与其他磁贴冲突：${duplicate.id}`);
  const previousTasks = taskGroups.get(ownerId) || [];
  const nextIds = new Set(tasks.map((task) => task.id));
  for (const previous of previousTasks) {
    if (!nextIds.has(previous.id)) killTask(previous.id);
  }
  taskGroups.set(ownerId, mergeRuntimeState(tasks, previousTasks));
  rebuildCurrentTasks();
}

export function startScheduler(ownerId: string, tasks: TaskConfig[]) {
  const safeOwnerId = normalizeTaskOwnerId(ownerId);
  const safeTasks = normalizeTaskConfigs(tasks);
  if (!safeOwnerId || !safeTasks) throw new Error('任务计划数据无效或超过安全限制');
  replaceTaskGroup(safeOwnerId, safeTasks);
  taskGroupRefCounts.set(safeOwnerId, (taskGroupRefCounts.get(safeOwnerId) || 0) + 1);
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = setInterval(checkAndRunTasks, 1000);
  console.log(`[TaskScheduler] started with ${currentTasks.length} task(s) from ${taskGroups.size} owner(s)`);
}

export function stopScheduler(ownerId?: string) {
  if (ownerId) {
    const safeOwnerId = normalizeTaskOwnerId(ownerId);
    if (!safeOwnerId) return;
    ownerId = safeOwnerId;
    const currentRefs = taskGroupRefCounts.get(ownerId);
    if (!currentRefs) return;

    const remainingRefs = currentRefs - 1;
    if (remainingRefs > 0) {
      taskGroupRefCounts.set(ownerId, remainingRefs);
      console.log(`[TaskScheduler] retained owner ${ownerId} for ${remainingRefs} subscriber(s)`);
      return;
    }
    taskGroupRefCounts.delete(ownerId);
  } else {
    taskGroupRefCounts.clear();
  }

  const removedTasks = ownerId ? taskGroups.get(ownerId) || [] : currentTasks;
  if (ownerId) {
    taskGroups.delete(ownerId);
  } else {
    taskGroups.clear();
  }
  rebuildCurrentTasks();

  for (const task of removedTasks) {
    killTask(task.id);
  }

  if (currentTasks.length > 0) {
    console.log(`[TaskScheduler] retained ${currentTasks.length} task(s) from ${taskGroups.size} owner(s)`);
    return;
  }

  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = undefined;
  }
  runningProcesses.clear();
  console.log('[TaskScheduler] stopped');
}

export function updateSchedulerTasks(ownerId: string, tasks: TaskConfig[]) {
  const safeOwnerId = normalizeTaskOwnerId(ownerId);
  const safeTasks = normalizeTaskConfigs(tasks);
  if (!safeOwnerId || !safeTasks || !taskGroupRefCounts.has(safeOwnerId)) {
    throw new Error('任务计划数据无效或调度器尚未启动');
  }
  replaceTaskGroup(safeOwnerId, safeTasks);
}

export function runTaskNow(taskId: string): Promise<{ success: boolean; output: string; error?: string }> {
  if (!isSafeIdentifier(taskId)) return Promise.resolve({ success: false, output: '', error: 'Invalid task ID' });
  const task = currentTasks.find((t) => t.id === taskId);
  if (!task) return Promise.resolve({ success: false, output: '', error: 'Task not found' });
  task.lastRun = new Date().toISOString();
  task.nextRun = undefined;
  task.status = 'running';
  broadcastTaskUpdate(task);
  return executeTask(task).then((result) => {
    task.status = result.success ? 'success' : 'error';
    task.lastResult = truncateText(result.success ? result.output : (result.error || ''), MAX_TASK_OUTPUT_LENGTH);
    task.nextRun = getNextRunTime(task)?.toISOString();
    broadcastTaskUpdate(task);
    return result;
  });
}

export function getTaskLogs(taskId?: string, limit?: number): TaskLogEntry[] {
  return readLogs(taskId && isSafeIdentifier(taskId) ? taskId : undefined, limit);
}

export function killTask(taskId: string): boolean {
  if (!isSafeIdentifier(taskId)) return false;
  const child = runningProcesses.get(taskId);
  if (child) {
    try { child.kill(); } catch { /* ignore */ }
    runningProcesses.delete(taskId);
    return true;
  }
  return false;
}
