import { BrowserWindow, shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import * as http from 'http';
import * as https from 'https';
import { exec, ChildProcess } from 'child_process';
import { app } from 'electron';
import { sendMessage } from './qq-bridge';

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
  const line = JSON.stringify(entry) + '\n';
  fs.appendFileSync(logPath, line, 'utf-8');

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
    const content = fs.readFileSync(logPath, 'utf-8');
    let entries = content.trim().split('\n')
      .filter(Boolean)
      .map((line) => { try { return JSON.parse(line); } catch { return null; } })
      .filter(Boolean) as TaskLogEntry[];
    if (taskId) entries = entries.filter((e) => e.taskId === taskId);
    return entries.slice(-limit);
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

    const content = `[任务计划] ${task.name}\n${statusText}\n时间: ${now}${message ? '\n' + message : ''}`;

    // 广播给渲染进程，让它通过已有的 QQ IPC 发送
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('task-notify-qq', { type: qqType, id: qqId, content });
      }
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
      const url = notify.customUrl;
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
      const body = formatNotifyBody(bodyTemplate, vars);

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
          res.resume();
          res.on('end', () => resolve());
        });
        req.on('error', (e) => { console.error('[TaskScheduler] notify error:', e.message); reject(e); });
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
      message,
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
      await shell.openExternal(task.target);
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

      const cmd = task.args ? `${task.target} ${task.args}` : task.target;
      const child = exec(cmd, opts, (error, stdout, stderr) => {
        runningProcesses.delete(task.id);
        const output = String(stdout || '').trim();
        const errMsg = String(stderr || '').trim();

        if (error) {
          const msg = errMsg || error.message;
          logEntry('error', msg);
          sendNotification(task, 'error', msg);
          resolve({ success: false, output, error: msg });
        } else {
          if (output) logEntry('output', output);
          logEntry('success', '执行完成');
          sendNotification(task, 'success', output ? output.slice(0, 200) : '');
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
// 防止同一触发窗口内重复执行：记录 taskId -> 上次触发的时间戳(分钟精度)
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
      const days = task.triggerDays.sort();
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

    const nextRun = getNextRunTime(task);
    if (!nextRun) continue;

    // 3 秒窗口内触发
    if (Math.abs(nowMs - nextRun.getTime()) < 3000) {
      // 用分钟精度的 key 防止重复触发
      const fireKey = `${task.id}_${nextRun.getFullYear()}-${nextRun.getMonth()}-${nextRun.getDate()}-${nextRun.getHours()}-${nextRun.getMinutes()}`;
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

export function startScheduler(tasks: TaskConfig[]) {
  currentTasks = tasks;
  // 计算 nextRun
  for (const task of currentTasks) {
    task.nextRun = getNextRunTime(task)?.toISOString();
  }
  if (schedulerTimer) clearInterval(schedulerTimer);
  schedulerTimer = setInterval(checkAndRunTasks, 1000);
  console.log(`[TaskScheduler] started with ${tasks.length} tasks`);
}

export function stopScheduler() {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = undefined;
  }
  // 终止所有运行中的进程
  for (const [id, child] of runningProcesses) {
    try { child.kill(); } catch { /* ignore */ }
  }
  runningProcesses.clear();
  currentTasks = [];
  console.log('[TaskScheduler] stopped');
}

export function updateSchedulerTasks(tasks: TaskConfig[]) {
  currentTasks = tasks;
  for (const task of currentTasks) {
    if (!task.nextRun) {
      task.nextRun = getNextRunTime(task)?.toISOString();
    }
  }
}

export function runTaskNow(taskId: string): Promise<{ success: boolean; output: string; error?: string }> {
  const task = currentTasks.find((t) => t.id === taskId);
  if (!task) return Promise.resolve({ success: false, output: '', error: 'Task not found' });
  task.lastRun = new Date().toISOString();
  task.status = 'running';
  broadcastTaskUpdate(task);
  return executeTask(task).then((result) => {
    task.status = result.success ? 'success' : 'error';
    task.lastResult = result.success ? result.output : (result.error || '');
    task.nextRun = getNextRunTime(task)?.toISOString();
    broadcastTaskUpdate(task);
    return result;
  });
}

export function getTaskLogs(taskId?: string, limit?: number): TaskLogEntry[] {
  return readLogs(taskId, limit);
}

export function killTask(taskId: string): boolean {
  const child = runningProcesses.get(taskId);
  if (child) {
    try { child.kill(); } catch { /* ignore */ }
    runningProcesses.delete(taskId);
    return true;
  }
  return false;
}