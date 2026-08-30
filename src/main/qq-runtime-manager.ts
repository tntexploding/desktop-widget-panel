import { spawn, execFile } from 'child_process';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';
import type { QQRuntimeStatus, QQRuntimeSwitchResult } from '../shared/types';
import { buildLoopbackHttpUrl, normalizeLoopbackHost } from './local-endpoint';
import type { QQRuntimeConfig } from './personal-config';

interface ProcessSnapshot {
  id: number;
  name: string;
  path: string;
}

export interface ManagedNapCatConnection {
  napcatApiUrl: string;
  accessToken?: string;
}

function emptyComponents(): QQRuntimeStatus['components'] {
  return {
    personalQQ: { running: false, processCount: 0 },
    napCat: { running: false, processCount: 0, apiHealthy: false },
    astrBot: { running: false, processCount: 0, wsHealthy: false },
  };
}

function normalizeWindowsPath(value: string): string {
  return path.win32.normalize(value).replace(/[\\/]+$/, '').toLowerCase();
}

function isPathInside(candidate: string, root: string): boolean {
  if (!candidate || !root) return false;
  const normalizedCandidate = normalizeWindowsPath(candidate);
  const normalizedRoot = normalizeWindowsPath(root);
  const relative = path.win32.relative(normalizedRoot, normalizedCandidate);
  return relative === '' || (!relative.startsWith('..') && !path.win32.isAbsolute(relative));
}

export function classifyProcessSnapshot(processes: ProcessSnapshot[], config: QQRuntimeConfig) {
  const personal = processes.filter((process) => process.name.toLowerCase() === 'qq'
    && isPathInside(process.path, config.personalQQ.processRoot));
  const napCat = processes.filter((process) => ['qq', 'napcatwinbootmain'].includes(process.name.toLowerCase())
    && isPathInside(process.path, config.napCat.installRoot));
  const astrBot = processes.filter((process) => ['astrbot', 'python', 'pythonw'].includes(process.name.toLowerCase())
    && isPathInside(process.path, config.astrBot.installRoot));
  return { personal, napCat, astrBot };
}

export function validateQQRuntimeMutationConfig(config: QQRuntimeConfig): string[] {
  const errors: string[] = [];
  const components = [
    { label: '个人 QQ', executable: config.personalQQ.executable, root: config.personalQQ.processRoot },
    { label: 'NapCat', executable: config.napCat.launcherExecutable, root: config.napCat.installRoot },
    { label: 'AstrBot', executable: config.astrBot.executable, root: config.astrBot.installRoot },
  ];

  for (const component of components) {
    if (!component.root || !path.win32.isAbsolute(component.root)) {
      errors.push(`${component.label} 的进程根目录必须是绝对路径`);
      continue;
    }
    const normalizedRoot = normalizeWindowsPath(component.root);
    if (normalizedRoot === normalizeWindowsPath(path.win32.parse(normalizedRoot).root)) {
      errors.push(`${component.label} 的进程根目录不能是磁盘根目录`);
    }
    if (!component.executable || !path.win32.isAbsolute(component.executable)
      || !isPathInside(component.executable, component.root)) {
      errors.push(`${component.label} 的启动文件必须位于对应进程根目录内`);
    }
  }

  const roots = components.map((component) => ({
    label: component.label,
    value: component.root,
  })).filter((component) => path.win32.isAbsolute(component.value));
  for (let left = 0; left < roots.length; left += 1) {
    for (let right = left + 1; right < roots.length; right += 1) {
      if (isPathInside(roots[left].value, roots[right].value)
        || isPathInside(roots[right].value, roots[left].value)) {
        errors.push(`${roots[left].label} 与 ${roots[right].label} 的进程根目录不能重叠`);
      }
    }
  }
  if (!normalizeLoopbackHost(config.astrBot.healthHost)) {
    errors.push('AstrBot 健康检查只允许本机回环地址');
  }
  if (!Number.isInteger(config.astrBot.healthPort) || config.astrBot.healthPort < 1 || config.astrBot.healthPort > 65535) {
    errors.push('AstrBot 健康检查端口必须在 1–65535 之间');
  }
  for (const [label, timeout] of [
    ['AstrBot', config.astrBot.startupTimeoutMs],
    ['NapCat', config.napCat.startupTimeoutMs],
  ] as const) {
    if (!Number.isFinite(timeout) || timeout < 5000 || timeout > 180000) {
      errors.push(`${label} 启动超时必须在 5000–180000 毫秒之间`);
    }
  }
  return [...new Set(errors)];
}

function runPowerShell(script: string, timeout = 10000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      script,
    ], {
      encoding: 'utf8',
      windowsHide: true,
      timeout,
      maxBuffer: 2 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error((stderr || error.message).trim()));
        return;
      }
      resolve(stdout);
    });
  });
}

async function listManagedProcessCandidates(): Promise<ProcessSnapshot[]> {
  const script = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '$items = @(Get-Process -Name QQ,NapCatWinBootMain,AstrBot,python,pythonw -ErrorAction SilentlyContinue | ForEach-Object {',
    '  $processPath = $null',
    '  try { $processPath = $_.Path } catch {}',
    '  [PSCustomObject]@{ id = $_.Id; name = $_.ProcessName; path = [string]$processPath }',
    '})',
    '$items | ConvertTo-Json -Compress',
  ].join('; ');
  const output = (await runPowerShell(script)).trim().replace(/^\uFEFF/, '');
  if (!output) return [];
  const parsed = JSON.parse(output);
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows
    .map((row: any) => ({ id: Number(row.id), name: String(row.name || ''), path: String(row.path || '') }))
    .filter((row: ProcessSnapshot) => Number.isInteger(row.id) && row.id > 0);
}

function checkPort(host: string, port: number, timeout = 700): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const finish = (value: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(timeout);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitFor(predicate: () => Promise<boolean>, timeout: number, interval = 500): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await wait(interval);
  }
  return predicate();
}

async function requestProcessClose(ids: number[], force: boolean): Promise<void> {
  if (ids.length === 0) return;
  const safeIds = ids.filter((id) => Number.isInteger(id) && id > 0);
  if (safeIds.length === 0) return;
  const idList = safeIds.join(',');
  const action = force
    ? 'Stop-Process -Id $targetIds -Force -ErrorAction SilentlyContinue'
    : 'Get-Process -Id $targetIds -ErrorAction SilentlyContinue | ForEach-Object { [void]$_.CloseMainWindow() }';
  await runPowerShell(`$targetIds = @(${idList}); ${action}`, 10000);
}

function launchDetached(executable: string, args: string[], cwd: string, visible: boolean): void {
  if (!fs.existsSync(executable)) throw new Error(`启动文件不存在：${executable}`);
  const child = spawn(executable, args, {
    cwd,
    detached: true,
    windowsHide: !visible,
    stdio: 'ignore',
  });
  child.unref();
}

function parseQuickLoginAccount(scriptPath: string): string {
  if (!fs.existsSync(scriptPath)) throw new Error(`NapCat 快速登录脚本不存在：${scriptPath}`);
  const stat = fs.statSync(scriptPath);
  if (!stat.isFile() || stat.size > 256 * 1024) throw new Error('NapCat 快速登录脚本必须是 256 KB 以内的普通文件');
  const content = fs.readFileSync(scriptPath, 'utf8');
  const match = content.match(/NapCatWinBootMain\.exe"?\s+(\d{5,})/i);
  if (!match) throw new Error('无法从 NapCat 快速登录脚本读取本地账号参数');
  return match[1];
}

function parseJsonFile(filePath: string): any {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('OneBot 配置必须是 1 MB 以内的普通 JSON 文件');
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function oneBotHealth(connection: ManagedNapCatConnection, timeout = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const url = new URL('/get_login_info', connection.napcatApiUrl);
      const payload = '{}';
      const request = http.request({
        hostname: normalizeLoopbackHost(url.hostname) || '127.0.0.1',
        port: url.port,
        path: url.pathname,
        method: 'POST',
        timeout,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...(connection.accessToken ? { Authorization: `Bearer ${connection.accessToken}` } : {}),
        },
      }, (response) => {
        let body = '';
        let receivedBytes = 0;
        response.on('data', (chunk: Buffer) => {
          receivedBytes += chunk.length;
          if (receivedBytes > 1024 * 1024) {
            request.destroy(new Error('OneBot 健康检查响应超过 1 MB'));
            return;
          }
          body += chunk.toString('utf8');
        });
        response.on('end', () => {
          try {
            const parsed = JSON.parse(body);
            resolve(response.statusCode === 200 && (parsed.status === 'ok' || parsed.retcode === 0));
          } catch {
            resolve(false);
          }
        });
      });
      request.once('timeout', () => { request.destroy(); resolve(false); });
      request.once('error', () => resolve(false));
      request.write(payload);
      request.end();
    } catch {
      resolve(false);
    }
  });
}

export class QQRuntimeManager extends EventEmitter {
  private status: QQRuntimeStatus;
  private monitorTimer?: NodeJS.Timeout;
  private refreshInFlight = false;
  private transitioning = false;
  private desiredMode?: 'personal' | 'bot';

  constructor(private readonly config?: QQRuntimeConfig, private readonly configWarnings: string[] = []) {
    super();
    this.status = {
      mode: config?.enabled ? 'stopped' : 'unconfigured',
      transitioning: false,
      updatedAt: new Date().toISOString(),
      message: configWarnings[0],
      components: emptyComponents(),
    };
  }

  getCachedStatus(): QQRuntimeStatus {
    return this.status;
  }

  private setStatus(status: QQRuntimeStatus): QQRuntimeStatus {
    this.status = status;
    this.emit('status', status);
    return status;
  }

  private setTransitionMessage(message: string): void {
    this.setStatus({
      ...this.status,
      mode: 'transitioning',
      transitioning: true,
      desiredMode: this.desiredMode,
      updatedAt: new Date().toISOString(),
      message,
    });
  }

  async getManagedNapCatConnection(): Promise<ManagedNapCatConnection | null> {
    const config = this.config;
    if (!config?.enabled || !fs.existsSync(config.napCat.configDir)) return null;
    let preferredConfigName = '';
    try {
      preferredConfigName = `onebot11_${parseQuickLoginAccount(config.napCat.quickLoginScript)}.json`.toLowerCase();
    } catch {
      // 快速登录脚本缺失或格式变化时，仍可回退到最近使用的 OneBot 配置。
    }
    const candidates = fs.readdirSync(config.napCat.configDir)
      .filter((name) => /^onebot11_\d+\.json$/i.test(name))
      .map((name) => {
        const filePath = path.join(config.napCat.configDir, name);
        return { filePath, name: name.toLowerCase(), mtime: fs.statSync(filePath).mtimeMs };
      })
      .sort((left, right) => {
        if (preferredConfigName) {
          if (left.name === preferredConfigName) return -1;
          if (right.name === preferredConfigName) return 1;
        }
        return right.mtime - left.mtime;
      })
      .slice(0, 100);

    for (const candidate of candidates) {
      try {
        const parsed = parseJsonFile(candidate.filePath);
        const servers = parsed?.network?.httpServers;
        if (!Array.isArray(servers)) continue;
        const server = servers.find((item: any) => item?.enable && Number(item?.port) > 0);
        if (!server) continue;
        const napcatApiUrl = buildLoopbackHttpUrl(server.host || '127.0.0.1', server.port);
        if (!napcatApiUrl) continue;
        return {
          napcatApiUrl,
          accessToken: server.token ? String(server.token) : undefined,
        };
      } catch {
        // 尝试下一个账号配置。
      }
    }
    return null;
  }

  private async detectStatus(message?: string): Promise<QQRuntimeStatus> {
    const config = this.config;
    if (!config?.enabled) {
      return {
        mode: 'unconfigured',
        transitioning: false,
        updatedAt: new Date().toISOString(),
        message: message || this.configWarnings[0] || 'QQ 运行时未配置',
        components: emptyComponents(),
      };
    }

    const healthHost = normalizeLoopbackHost(config.astrBot.healthHost);
    const [processes, astrBotHealthy, connection] = await Promise.all([
      listManagedProcessCandidates(),
      healthHost ? checkPort(healthHost, config.astrBot.healthPort) : Promise.resolve(false),
      this.getManagedNapCatConnection(),
    ]);
    const groups = classifyProcessSnapshot(processes, config);
    const apiHealthy = connection ? await oneBotHealth(connection) : false;
    const personalRunning = groups.personal.length > 0;
    const botRunning = groups.napCat.length > 0 || apiHealthy;

    let mode: QQRuntimeStatus['mode'] = 'stopped';
    if (personalRunning && botRunning) mode = 'mixed';
    else if (botRunning) mode = 'bot';
    else if (personalRunning) mode = 'personal';

    if (this.transitioning) mode = 'transitioning';
    return {
      mode,
      desiredMode: this.transitioning ? this.desiredMode : undefined,
      transitioning: this.transitioning,
      updatedAt: new Date().toISOString(),
      message: message || this.configWarnings[0],
      components: {
        personalQQ: { running: personalRunning, processCount: groups.personal.length },
        napCat: { running: botRunning, processCount: groups.napCat.length, apiHealthy },
        astrBot: { running: groups.astrBot.length > 0 || astrBotHealthy, processCount: groups.astrBot.length, wsHealthy: astrBotHealthy },
      },
    };
  }

  async refreshStatus(message?: string): Promise<QQRuntimeStatus> {
    const status = await this.detectStatus(message);
    return this.setStatus(status);
  }

  startMonitoring(interval = 5000): void {
    if (this.monitorTimer) return;
    const refresh = async () => {
      if (this.refreshInFlight || this.transitioning) return;
      this.refreshInFlight = true;
      try {
        await this.refreshStatus();
      } catch (error: any) {
        this.setStatus({
          ...this.status,
          updatedAt: new Date().toISOString(),
          message: `状态检查失败：${error.message}`,
        });
      } finally {
        this.refreshInFlight = false;
      }
    };
    void refresh();
    this.monitorTimer = setInterval(refresh, interval);
  }

  stopMonitoring(): void {
    if (this.monitorTimer) clearInterval(this.monitorTimer);
    this.monitorTimer = undefined;
  }

  private async remainingProcesses(component: 'personal' | 'napCat' | 'astrBot'): Promise<ProcessSnapshot[]> {
    const config = this.config!;
    return classifyProcessSnapshot(await listManagedProcessCandidates(), config)[component];
  }

  private async closeManagedProcesses(component: 'personal' | 'napCat' | 'astrBot', force: boolean): Promise<boolean> {
    const initial = await this.remainingProcesses(component);
    if (initial.length === 0) return true;
    await requestProcessClose(initial.map((process) => process.id), false);
    const closedGracefully = await waitFor(async () => (await this.remainingProcesses(component)).length === 0, 8000);
    if (closedGracefully) return true;
    if (!force) return false;

    const remaining = await this.remainingProcesses(component);
    await requestProcessClose(remaining.map((process) => process.id), true);
    return waitFor(async () => (await this.remainingProcesses(component)).length === 0, 5000);
  }

  private launchPersonalQQ(): void {
    const config = this.config!;
    launchDetached(config.personalQQ.executable, [], path.dirname(config.personalQQ.executable), true);
  }

  private launchAstrBot(): void {
    const config = this.config!;
    launchDetached(config.astrBot.executable, [], path.dirname(config.astrBot.executable), false);
  }

  private launchNapCat(): void {
    const config = this.config!;
    const account = parseQuickLoginAccount(config.napCat.quickLoginScript);
    launchDetached(config.napCat.launcherExecutable, [account], config.napCat.installRoot, false);
  }

  private async switchToPersonal(force: boolean): Promise<{ success: boolean; requiresForce?: boolean; error?: string }> {
    const config = this.config!;
    this.setTransitionMessage('正在保存连接状态并退出 Bot QQ…');
    const closed = await this.closeManagedProcesses('napCat', force);
    if (!closed) {
      return { success: false, requiresForce: true, error: 'Bot QQ 未能正常退出，需要确认后强制结束。' };
    }

    if (!config.astrBot.keepRunningInPersonalMode) {
      this.setTransitionMessage('正在停止 AstrBot…');
      const astrBotClosed = await this.closeManagedProcesses('astrBot', force);
      if (!astrBotClosed) return { success: false, requiresForce: true, error: 'AstrBot 未能正常退出。' };
    }

    this.setTransitionMessage('正在打开个人 QQ…');
    if ((await this.remainingProcesses('personal')).length === 0) this.launchPersonalQQ();
    const started = await waitFor(async () => (await this.remainingProcesses('personal')).length > 0, 15000);
    if (!started) return { success: false, error: '个人 QQ 未在预期时间内启动。' };
    return { success: true };
  }

  private async switchToBot(force: boolean): Promise<{ success: boolean; requiresForce?: boolean; error?: string }> {
    const config = this.config!;
    this.setTransitionMessage('正在正常退出个人 QQ…');
    const personalClosed = await this.closeManagedProcesses('personal', force);
    if (!personalClosed) {
      return { success: false, requiresForce: true, error: '个人 QQ 未能正常退出，需要确认后强制结束。' };
    }

    this.setTransitionMessage('正在确保 AstrBot 就绪…');
    const healthHost = normalizeLoopbackHost(config.astrBot.healthHost);
    if (!healthHost) return { success: false, error: 'AstrBot 健康检查只允许本机回环地址。' };
    let astrBotHealthy = await checkPort(healthHost, config.astrBot.healthPort);
    if (!astrBotHealthy) {
      if ((await this.remainingProcesses('astrBot')).length === 0) this.launchAstrBot();
      astrBotHealthy = await waitFor(
        () => checkPort(healthHost, config.astrBot.healthPort),
        config.astrBot.startupTimeoutMs,
      );
    }
    if (!astrBotHealthy) return { success: false, error: 'AstrBot 的 QQ WebSocket 未在预期时间内就绪。' };

    this.setTransitionMessage('正在启动 NapCat Bot QQ…');
    if ((await this.remainingProcesses('napCat')).length === 0) this.launchNapCat();
    const napCatHealthy = await waitFor(async () => {
      const connection = await this.getManagedNapCatConnection();
      return connection ? oneBotHealth(connection) : Promise.resolve(false);
    }, config.napCat.startupTimeoutMs, 800);
    if (!napCatHealthy) return { success: false, error: 'NapCat 已启动，但 OneBot HTTP 健康检查未通过。' };
    return { success: true };
  }

  private async rollbackToPersonal(): Promise<void> {
    const config = this.config!;
    try {
      await this.closeManagedProcesses('napCat', true);
      if ((await this.remainingProcesses('personal')).length === 0) this.launchPersonalQQ();
      await waitFor(async () => (await this.remainingProcesses('personal')).length > 0, 10000);
    } catch {
      // 原始切换错误会返回给 UI；回退失败不会覆盖它。
    }
  }

  async switchMode(target: 'personal' | 'bot', force = false): Promise<QQRuntimeSwitchResult> {
    if (!this.config?.enabled) {
      const status = await this.refreshStatus('QQ 运行时未配置');
      return { success: false, error: status.message, status };
    }
    if (this.transitioning) {
      return { success: false, error: '已有 QQ 模式切换正在进行', status: this.status };
    }
    const safetyErrors = validateQQRuntimeMutationConfig(this.config);
    if (safetyErrors.length > 0) {
      const status = await this.refreshStatus(`拒绝切换：${safetyErrors[0]}`);
      return { success: false, error: status.message, status };
    }

    this.transitioning = true;
    this.desiredMode = target;
    this.setTransitionMessage(target === 'personal' ? '准备切换到个人 QQ…' : '准备切换到 Bot…');
    let result: { success: boolean; requiresForce?: boolean; error?: string };

    try {
      result = target === 'personal'
        ? await this.switchToPersonal(force)
        : await this.switchToBot(force);
      if (!result.success && target === 'bot' && !result.requiresForce && this.config.rollbackToPersonalOnBotFailure) {
        this.setTransitionMessage('Bot 启动失败，正在回退到个人 QQ…');
        await this.rollbackToPersonal();
        result.error = `${result.error || 'Bot 启动失败'} 已尝试回退到个人 QQ。`;
      }
    } catch (error: any) {
      result = { success: false, error: error.message };
      if (target === 'bot' && this.config.rollbackToPersonalOnBotFailure) await this.rollbackToPersonal();
    } finally {
      this.transitioning = false;
      this.desiredMode = undefined;
    }

    const status = await this.refreshStatus(result.error);
    return { ...result, status };
  }
}
