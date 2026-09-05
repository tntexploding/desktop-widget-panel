import { app, BrowserWindow, ClipboardItem, Tray, Menu, globalShortcut, nativeImage, nativeTheme, screen, dialog, clipboard, shell, Notification, protocol, net as electronNet, powerMonitor } from 'electron';
import * as fs from 'fs';

import * as path from 'path';
import { registerStorageHandlers } from './storage';
import { startQQBridge, stopQQBridge, sendMessage, pollMessages, fetchGroupMessagesStrict } from './qq-bridge';
import { startScheduler, stopScheduler, updateSchedulerTasks, runTaskNow, getTaskLogs, killTask } from './task-scheduler';
import { PLUGIN_MODULE_SCHEME, registerPluginHandlers } from './plugin-loader';
import { AgendaService } from './agenda-service';
import { AssistantActionService } from './assistant-action-service';
import { applyPendingDesktopRestore, inspectDesktopBackup, queueDesktopRestore } from './desktop-restore';
import { AssistantBriefService } from './assistant-brief-service';
import { AssistantBriefRelay } from './assistant-brief-relay';
import { AssistantBriefAutoSync } from './assistant-brief-auto-sync';
import { AssistantControlService } from './assistant-control-service';
import type { AssistantReminderNotification } from './assistant-control-service';
import { AssistantExecutionService } from './assistant-execution-service';
import { ASSISTANT_DEVICE_TOKEN_PATTERN, AssistantDeviceService } from './assistant-device-service';
import {
  loadPersonalConfig,
  resolveBriefRelayConfig,
  savePersonalConfigFile,
  validatePersonalConfig,
} from './personal-config';
import type { LoadedPersonalConfig } from './personal-config';
import { QQRuntimeManager } from './qq-runtime-manager';
import { normalizeLoopbackHttpUrl } from './local-endpoint';
import { AGENDA_OVERVIEW_ITEM_LIMIT } from '../shared/types';
import { InformationAggregationService } from './information-aggregation-service';
import {
  buildConfigurationSnapshot,
  normalizePersonalConfigDraft,
} from './config-diagnostics';
import {
  createAggregationSimulationDefaults,
  runAggregationSimulation,
} from './aggregation-simulator';
import { fetchImageAsDataUrl } from './image-proxy';
import { getAppLogPath, initializeAppLogger, logAppEvent } from './app-logger';
import { trustedIpcMain as ipcMain } from './ipc-security';
import { registerRendererProtocols } from './renderer-protocol';
import {
  CURRENT_ONBOARDING_VERSION,
  DEFAULT_DESKTOP_RUNTIME_SETTINGS,
  beginDesktopRuntimeSession,
  createDesktopBackup,
  desktopBackupIsDue,
  getDesktopBackupRoot,
  getDesktopBackupSummary,
  loadDesktopRuntimeSettings,
  markDesktopRuntimeSessionClean,
  saveDesktopRuntimeSettings,
} from './desktop-runtime';
import {
  assistantTileWindowShape,
  DEFAULT_ASSISTANT_TILE_PREFERENCES,
  resizeAssistantTileBounds,
  restoreAssistantTileBounds,
  loadAssistantTilePreferences,
  saveAssistantTilePreferences,
} from './assistant-tile-state';
import {
  APP_RENDERER_HOST,
  APP_RENDERER_SCHEME,
  isRecord,
  isSafeIdentifier,
  jsonByteLengthWithin,
  normalizeHttpUrl,
  normalizeRendererDevServerUrl,
  parseImageDataUrl,
  truncateText,
  LOCAL_IMAGE_SCHEME,
} from './security-policy';
import type {
  AssistantActionSnapshot,
  AssistantActionSnapshotOptions,
  AssistantActionTargetOpenResult,
  AssistantThemeMode,
  AssistantTilePreferences,
  AssistantTileSize,
  AssistantTileSnapshot,
  AssistantCenterOpenRequest,
  AssistantControlSnapshot,
  AssistantBriefExportResult,
  AssistantBriefPublishResult,
  AssistantBriefRelayStatus,
  AssistantBriefAutoSyncMutationResult,
  AssistantBriefAutoSyncStatus,
  AssistantBriefSnapshotOptions,
  AssistantQuickActionKey,
  AssistantReminderAction,
  AssistantReminderActionResult,
  AssistantDeviceMutationResult,
  AssistantDeviceRegistrySnapshot,
  RegisterAssistantDeviceRequest,
  ReissueAssistantDeviceCredentialRequest,
  AggregationFeedbackRequest,
  AggregationSimulationExport,
  AggregationSimulationRequest,
  AggregationSnapshot,
  AggregationSnapshotOptions,
  AgendaItemMutationResult,
  ConfigurationSnapshot,
  ConfigurationSnapshotOptions,
  DesktopBackupResult,
  DesktopRuntimeSession,
  DesktopRuntimeSettings,
  DesktopRuntimeSnapshot,
  DesktopRuntimeUpdateResult,
  AssistantReminderMutationResult,
  ConfigurationConnectionKind,
  ConfigurationConnectionTestResult,
  ConfigurationPathKind,
  ConfigurationPathPickerResult,
  CreateManualAgendaEventRequest,
  ManualAgendaEventMutationResult,
  ManualAgendaEventsSnapshot,
  PersonalConfigDraft,
  QuickLaunchItemConfig,
  QuickLaunchResult,
  QuickLaunchSnapshot,
  QQRuntimeStatus,
  QQRuntimeSwitchResult,
  SavePersonalConfigResult,
  SettingsSectionTarget,
  UpdateManualAgendaEventRequest,
} from '../shared/types';
import {
  desktopRuntimeCommandFromArguments,
  desktopUserDataPathFromArguments,
  resolveDesktopRuntimeCommand,
} from './runtime-command';

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_RENDERER_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      codeCache: true,
    },
  },
  {
    scheme: LOCAL_IMAGE_SCHEME,
    privileges: {
      standard: true,
      secure: true,
    },
  },
  {
    scheme: PLUGIN_MODULE_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      codeCache: true,
    },
  },
]);

// GPU acceleration hints for transparent windows
app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.enableSandbox();

// 保留 V0.1 的应用名以继续使用既有 %APPDATA% 数据目录；安装包和可执行文件
// 仍由 electron-builder 的 productName/executableName 显示为 DesktopConsole。
app.setName('桌面小组件面板');
// A separate local profile makes native verification and parallel profiles independent of personal data.
const isolatedUserDataPath = desktopUserDataPathFromArguments(process.argv);
if (isolatedUserDataPath) {
  fs.mkdirSync(isolatedUserDataPath, { recursive: true });
  if (fs.lstatSync(isolatedUserDataPath).isSymbolicLink()) throw new Error('隔离数据目录不能是符号链接');
  app.setPath('userData', isolatedUserDataPath);
  const sessionPath = path.join(isolatedUserDataPath, 'session');
  fs.mkdirSync(sessionPath, { recursive: true });
  if (fs.lstatSync(sessionPath).isSymbolicLink()) throw new Error('隔离会话目录不能是符号链接');
  app.setPath('sessionData', sessionPath);
}
if (process.platform === 'win32') {
  app.setAppUserModelId('io.desktopconsole.app');
}

// 每个显示器对应一个窗口
const windows: Map<number, BrowserWindow> = new Map();
const initialRuntimeCommand = desktopRuntimeCommandFromArguments(process.argv);
const hasSingleInstanceLock = app.requestSingleInstanceLock({ command: initialRuntimeCommand });
// Give Electron enough time to deliver the second-instance payload before the
// helper exits. The whenReady guard below still prevents it from initializing
// services or touching persistent runtime state.
if (!hasSingleInstanceLock) {
  setTimeout(() => app.exit(0), 500);
}
let tray: Tray | null = null;
let settingsWindow: BrowserWindow | null = null;
let isOnTop = false;
const recentNotifications: Map<string, number> = new Map();
let agendaService: AgendaService | null = null;
let assistantActionService: AssistantActionService | null = null;
let assistantBriefService: AssistantBriefService | null = null;
let assistantBriefRelay: AssistantBriefRelay | null = null;
let assistantBriefAutoSync: AssistantBriefAutoSync | null = null;
let assistantControlService: AssistantControlService | null = null;
let assistantExecutionService: AssistantExecutionService | null = null;
let assistantDeviceService: AssistantDeviceService | null = null;
let qqRuntimeManager: QQRuntimeManager | null = null;
let informationAggregationService: InformationAggregationService | null = null;
let loadedPersonalConfig: LoadedPersonalConfig | null = null;
let qqBridgeRunning = false;
let desktopRuntimeSettings: DesktopRuntimeSettings = { ...DEFAULT_DESKTOP_RUNTIME_SETTINGS };
let assistantTilePreferences: AssistantTilePreferences = structuredClone(DEFAULT_ASSISTANT_TILE_PREFERENCES);
let desktopRuntimeSession: DesktopRuntimeSession | null = null;
let desktopRuntimeWarnings: string[] = [];
let previousRuntimeExit: DesktopRuntimeSnapshot['session']['previousExit'] = 'first-run';
let isQuitting = false;
let shouldStartHidden = false;
let runtimeErrorHandlersRegistered = false;
let automaticBackupTimer: NodeJS.Timeout | null = null;
let registeredAssistantShortcut: string | null = null;
let assistantShortcutWarning = '';
const AUTOMATIC_BACKUP_INITIAL_DELAY_MS = 5_000;
const AUTOMATIC_BACKUP_CHECK_INTERVAL_MS = 60 * 60 * 1000;
const closingDisplayIds = new Set<number>();
const rendererRecoveryAttempts = new Map<number, number[]>();
const assistantTileMoveTimers = new Map<number, NodeJS.Timeout>();
const assistantTileApplyingBounds = new Set<number>();
// 记录哪些显示器被选中（用 display.id）
let activeDisplayIds: Set<number> = new Set();

app.on('second-instance', (_event, commandLine, _workingDirectory, additionalData) => {
  const command = resolveDesktopRuntimeCommand(commandLine, additionalData);
  logAppEvent('info', 'Secondary instance command received', {
    command,
    hasShutdownArgument: commandLine.includes('--shutdown'),
    additionalCommand: isRecord(additionalData) ? additionalData.command : undefined,
  });
  if (command === 'shutdown') {
    logAppEvent('info', 'Safe shutdown requested by a secondary instance');
    isQuitting = true;
    app.quit();
    return;
  }
  showPanels();
});

// “关闭”快捷入口在没有主实例时只做一次无副作用探测，不初始化服务或窗口。
if (hasSingleInstanceLock && initialRuntimeCommand === 'shutdown') app.exit(0);

const { startSystemMonitor, stopSystemMonitor } = require('./system-monitor');

function aggregationOptions(value: unknown): AggregationSnapshotOptions {
  if (!isRecord(value)) return {};
  return {
    limit: Number.isFinite(Number(value.limit)) ? Number(value.limit) : undefined,
    minimumScore: Number.isFinite(Number(value.minimumScore)) ? Number(value.minimumScore) : undefined,
    includeIgnored: value.includeIgnored === true,
  };
}

function invalidQQRuntimeResult(error: string): QQRuntimeSwitchResult {
  const status = qqRuntimeManager?.getCachedStatus() || {
    mode: 'unconfigured' as const,
    transitioning: false,
    updatedAt: new Date().toISOString(),
    message: error,
    components: {
      personalQQ: { running: false, processCount: 0 },
      napCat: { running: false, processCount: 0, apiHealthy: false },
      astrBot: { running: false, processCount: 0, wsHealthy: false },
    },
  };
  return { success: false, error, status };
}

function qqModeLabel(status?: QQRuntimeStatus): string {
  switch (status?.mode) {
    case 'personal': return '个人模式';
    case 'bot': return '自动模式';
    case 'mixed': return '冲突：两种模式同时运行';
    case 'transitioning': return status.desiredMode === 'bot' ? '正在切到自动模式' : '正在切到个人模式';
    case 'error': return '错误';
    case 'unconfigured': return '未配置';
    default: return '已停止';
  }
}

function aggregationModeLabel(snapshot?: AggregationSnapshot): string {
  switch (snapshot?.state) {
    case 'unconfigured': return '待配置来源';
    case 'waiting_for_bot': return '等待来源';
    case 'syncing': return '正在同步';
    case 'ready': return `${snapshot.stats.visibleTopics} 个主题`;
    case 'error': return '同步异常';
    default: return '初始化中';
  }
}

function broadcastQQRuntimeStatus(status: QQRuntimeStatus) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('qq-runtime-status', status);
  }
}

function broadcastAggregationSnapshot(snapshot: AggregationSnapshot) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('aggregation-snapshot', snapshot);
  }
}

function broadcastAssistantActionSnapshot(snapshot: AssistantActionSnapshot) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('assistant-action-snapshot', snapshot);
  }
}

function broadcastAssistantBriefRelayStatus(status: AssistantBriefRelayStatus) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('assistant-brief-relay-status', status);
  }
}

function broadcastAssistantBriefAutoSyncStatus(status: AssistantBriefAutoSyncStatus) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('assistant-brief-auto-sync-status', status);
  }
}

function disabledAssistantBriefAutoSyncStatus(): AssistantBriefAutoSyncStatus {
  return {
    enabled: false,
    paused: false,
    state: 'disabled',
    checkIntervalMs: 60000,
    pauseOnBattery: true,
    consecutiveFailures: 0,
    history: [],
  };
}

function notifyAssistantBriefAutoSyncEnvironmentChange(): void {
  assistantBriefAutoSync?.notifyEnvironmentChange();
}

function refreshDesktopAfterResume(): void {
  for (const display of screen.getAllDisplays()) fitAssistantTileWindowToDisplay(display);
  void assistantControlService?.refresh(new Date(), true).catch(error => {
    logAppEvent('warning', 'Reminder refresh after resume failed', { error: String(error) });
  });
  notifyAssistantBriefAutoSyncEnvironmentChange();
}

function broadcastAssistantDeviceRegistry(snapshot: AssistantDeviceRegistrySnapshot) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('assistant-device-registry', snapshot);
  }
}

function broadcastAssistantControlSnapshot(snapshot: AssistantControlSnapshot) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('assistant-control-snapshot', snapshot);
  }
}

function quickLaunchItems(): QuickLaunchItemConfig[] {
  return loadedPersonalConfig?.config.quickLaunch?.items || [];
}

function resolveQuickLaunchApplicationTarget(item: QuickLaunchItemConfig): string | null {
  const configuredTarget = item.target.trim();
  if (!configuredTarget && item.type === 'codex') {
    return assistantControlService?.getResolvedCodexTarget() || null;
  }
  try {
    if (!configuredTarget
      || !path.isAbsolute(configuredTarget)
      || !['.exe', '.lnk'].includes(path.extname(configuredTarget).toLowerCase())) return null;
    const stat = fs.lstatSync(configuredTarget);
    return !stat.isSymbolicLink() && stat.isFile() ? path.resolve(configuredTarget) : null;
  } catch {
    return null;
  }
}

function buildQuickLaunchSnapshot(): QuickLaunchSnapshot {
  return {
    generatedAt: new Date().toISOString(),
    items: quickLaunchItems().map((item) => {
      if (item.type === 'url') {
        const normalizedUrl = normalizeHttpUrl(item.target, { httpsOnlyForRemote: true });
        return {
          id: item.id,
          label: item.label,
          type: item.type,
          available: Boolean(normalizedUrl),
          detail: normalizedUrl ? new URL(normalizedUrl).hostname : '链接不可用',
        };
      }
      const target = resolveQuickLaunchApplicationTarget(item);
      return {
        id: item.id,
        label: item.label,
        type: item.type,
        available: Boolean(target),
        detail: target ? '已就绪' : item.type === 'codex' ? '未找到 Codex' : '目标不可用',
      };
    }),
  };
}

function broadcastQuickLaunchSnapshot(): QuickLaunchSnapshot {
  const snapshot = buildQuickLaunchSnapshot();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('quick-launch-snapshot', snapshot);
  }
  return snapshot;
}

function handleAssistantBriefRelayStatus(status: AssistantBriefRelayStatus): void {
  broadcastAssistantBriefRelayStatus(status);
}

function handleAssistantBriefAutoSyncStatus(status: AssistantBriefAutoSyncStatus): void {
  broadcastAssistantBriefAutoSyncStatus(status);
}

function handleAssistantDeviceRegistry(snapshot: AssistantDeviceRegistrySnapshot): void {
  broadcastAssistantDeviceRegistry(snapshot);
}

function handleAggregationSnapshot(snapshot: AggregationSnapshot): void {
  broadcastAggregationSnapshot(snapshot);
  buildTrayMenu();
  assistantBriefAutoSync?.notifyLocalChange();
}

function handleQQRuntimeStatus(status: QQRuntimeStatus): void {
  broadcastQQRuntimeStatus(status);
  informationAggregationService?.setSourceReady(isQQInformationSourceReady(status));
  buildTrayMenu();
}

function loginItemArguments(settings = desktopRuntimeSettings): string[] {
  return settings.startHidden ? ['--hidden'] : [];
}

function getLaunchAtLoginState(): DesktopRuntimeSnapshot['launchAtLogin'] {
  if (process.platform !== 'win32') {
    return { supported: false, enabled: false, reason: '当前版本只在 Windows 提供开机自启' };
  }
  if (isolatedUserDataPath) {
    return { supported: false, enabled: false, reason: '隔离数据目录不修改系统启动项' };
  }
  if (!app.isPackaged) {
    return { supported: false, enabled: false, reason: '安装包版本中可启用；开发模式不会修改系统启动项' };
  }
  try {
    const state = app.getLoginItemSettings({
      path: process.execPath,
      args: loginItemArguments(),
    });
    return { supported: true, enabled: state.openAtLogin };
  } catch (error: any) {
    return { supported: true, enabled: false, reason: error?.message || '无法读取系统启动项' };
  }
}

function applyLaunchAtLoginSetting(): string | undefined {
  if (process.platform !== 'win32' || !app.isPackaged || isolatedUserDataPath) return undefined;
  try {
    app.setLoginItemSettings({
      openAtLogin: desktopRuntimeSettings.launchAtLogin,
      path: process.execPath,
      args: loginItemArguments(),
    });
    return undefined;
  } catch (error: any) {
    const message = error?.message || '无法更新系统启动项';
    logAppEvent('error', 'Failed to update login item', { message });
    return message;
  }
}

function buildDesktopRuntimeSnapshot(): DesktopRuntimeSnapshot {
  let backup: DesktopRuntimeSnapshot['backup'] = { count: 0 };
  const warnings = [...desktopRuntimeWarnings];
  try {
    backup = getDesktopBackupSummary(app.getPath('userData'));
  } catch (error: any) {
    warnings.push(`无法读取备份状态：${error?.message || '未知错误'}`);
  }
  const launchAtLogin = getLaunchAtLoginState();
  if (launchAtLogin.reason && launchAtLogin.supported) warnings.push(launchAtLogin.reason);
  if (launchAtLogin.supported && launchAtLogin.enabled !== desktopRuntimeSettings.launchAtLogin) {
    warnings.push('开机自启设置与 Windows 启动项状态不一致，请重新保存该设置');
  }
  return {
    appName: app.getName(),
    appVersion: app.getVersion(),
    packaged: app.isPackaged,
    singleInstance: true,
    settings: { ...desktopRuntimeSettings },
    onboardingRequired: desktopRuntimeSettings.onboardingVersion < CURRENT_ONBOARDING_VERSION,
    launchAtLogin,
    session: {
      previousExit: previousRuntimeExit,
      startedAt: desktopRuntimeSession?.startedAt || new Date().toISOString(),
    },
    backup,
    paths: {
      dataDirectory: app.getPath('userData'),
      backupDirectory: getDesktopBackupRoot(app.getPath('userData')),
      logFile: getAppLogPath(app.getPath('userData')),
    },
    warnings: [...new Set(warnings)],
  };
}

function broadcastDesktopRuntimeSnapshot(): DesktopRuntimeSnapshot {
  const snapshot = buildDesktopRuntimeSnapshot();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('desktop-runtime-snapshot', snapshot);
  }
  return snapshot;
}

function applyWindowRuntimeSettings(): void {
  isOnTop = desktopRuntimeSettings.alwaysOnTop;
  for (const win of windows.values()) {
    if (!win.isDestroyed()) win.setAlwaysOnTop(isOnTop, isOnTop ? 'floating' : undefined as any);
  }
}

function updateDesktopRuntimeSettings(value: unknown): DesktopRuntimeUpdateResult {
  try {
    if (!isRecord(value) || !jsonByteLengthWithin(value, 64 * 1024)) {
      throw new Error('运行设置补丁无效或超过 64 KB 限制');
    }
    if (value.launchAtLogin === true && !getLaunchAtLoginState().supported) {
      throw new Error('开机自启只能在已安装的 Windows 版本中启用');
    }
    const next: Record<string, unknown> = { ...desktopRuntimeSettings };
    const booleanKeys: Array<keyof DesktopRuntimeSettings> = [
      'launchAtLogin',
      'startHidden',
      'closeToTray',
      'alwaysOnTop',
      'restoreOnCrash',
      'automaticDailyBackup',
    ];
    for (const key of booleanKeys) {
      if (!(key in value)) continue;
      if (typeof value[key] !== 'boolean') throw new Error(`运行设置 ${key} 必须是布尔值`);
      next[key] = value[key];
    }
    if ('onboardingVersion' in value) {
      const version = Number(value.onboardingVersion);
      if (!Number.isInteger(version) || version < 0 || version > CURRENT_ONBOARDING_VERSION) {
        throw new Error('首次启动引导版本无效');
      }
      next.onboardingVersion = version;
    }
    desktopRuntimeSettings = saveDesktopRuntimeSettings(app.getPath('userData'), next);
    const loginItemError = applyLaunchAtLoginSetting();
    applyWindowRuntimeSettings();
    scheduleAutomaticBackup();
    buildTrayMenu();
    const snapshot = broadcastDesktopRuntimeSnapshot();
    logAppEvent('info', 'Desktop runtime settings updated', {
      launchAtLogin: desktopRuntimeSettings.launchAtLogin,
      startHidden: desktopRuntimeSettings.startHidden,
      closeToTray: desktopRuntimeSettings.closeToTray,
      alwaysOnTop: desktopRuntimeSettings.alwaysOnTop,
      restoreOnCrash: desktopRuntimeSettings.restoreOnCrash,
      automaticDailyBackup: desktopRuntimeSettings.automaticDailyBackup,
      onboardingVersion: desktopRuntimeSettings.onboardingVersion,
    });
    return loginItemError
      ? { success: false, error: loginItemError, snapshot }
      : { success: true, snapshot };
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || '更新运行设置失败',
      snapshot: buildDesktopRuntimeSnapshot(),
    };
  }
}

function createLocalDesktopBackup(): DesktopBackupResult {
  const result = createDesktopBackup(app.getPath('userData'), app.getVersion());
  if (result.success) {
    logAppEvent('info', 'Local backup created', {
      backupPath: result.backupPath,
      fileCount: result.fileCount,
      totalBytes: result.totalBytes,
      warningCount: result.warnings?.length || 0,
    });
  } else {
    logAppEvent('error', 'Local backup failed', { error: result.error });
  }
  broadcastDesktopRuntimeSnapshot();
  return result;
}

async function restoreLocalDesktopBackup(): Promise<void> {
  try {
    const selected = await dialog.showOpenDialog({
      title: '选择要恢复的 DesktopConsole 备份',
      defaultPath: getDesktopBackupRoot(app.getPath('userData')),
      properties: ['openDirectory'],
      buttonLabel: '检查此备份',
    });
    if (selected.canceled || selected.filePaths.length !== 1) return;
    const preview = inspectDesktopBackup(selected.filePaths[0]);
    const confirmation = await dialog.showMessageBox({
      type: 'warning',
      title: '恢复本地备份',
      message: '恢复所选备份并重启 DesktopConsole？',
      detail: [
        '备份时间：' + new Date(preview.createdAt).toLocaleString('zh-CN'),
        '文件：' + preview.fileCount + ' 个，约 ' + Math.ceil(preview.totalBytes / 1024) + ' KB',
        '将替换日程、事项和应用内设置。当前数据会先另存为恢复前备份。',
        '外部配置和源文件不在恢复范围内。恢复后的已启用来源会按配置工作。',
      ].join('\n'),
      buttons: ['取消', '备份当前数据并恢复'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (confirmation.response !== 1) return;
    queueDesktopRestore(app.getPath('userData'), selected.filePaths[0], app.getVersion());
    restartDesktopApp();
  } catch (error) {
    await dialog.showMessageBox({
      type: 'error', title: '无法恢复备份',
      message: error instanceof Error ? error.message : '备份恢复失败',
      detail: '未开始替换当前数据。请检查备份后重试。',
    });
  }
}

async function revealDesktopRuntimeTarget(
  target: 'data' | 'backups' | 'logs',
): Promise<{ success: boolean; error?: string }> {
  try {
    const userDataPath = app.getPath('userData');
    if (target === 'logs') {
      const logPath = getAppLogPath(userDataPath);
      if (fs.existsSync(logPath)) {
        shell.showItemInFolder(logPath);
        return { success: true };
      }
      const logDirectory = path.dirname(logPath);
      fs.mkdirSync(logDirectory, { recursive: true });
      const error = await shell.openPath(logDirectory);
      return error ? { success: false, error } : { success: true };
    }
    const targetPath = target === 'backups' ? getDesktopBackupRoot(userDataPath) : userDataPath;
    fs.mkdirSync(targetPath, { recursive: true });
    const error = await shell.openPath(targetPath);
    return error ? { success: false, error } : { success: true };
  } catch (error: any) {
    return { success: false, error: error?.message || '无法打开运行目录' };
  }
}

function scheduleAutomaticBackup(delayMs = AUTOMATIC_BACKUP_INITIAL_DELAY_MS): void {
  if (automaticBackupTimer) clearTimeout(automaticBackupTimer);
  automaticBackupTimer = null;
  if (!desktopRuntimeSettings.automaticDailyBackup) return;
  automaticBackupTimer = setTimeout(() => {
    automaticBackupTimer = null;
    try {
      if (desktopBackupIsDue(app.getPath('userData'))) createLocalDesktopBackup();
    } catch (error: any) {
      logAppEvent('error', 'Automatic backup check failed', { message: error?.message || 'unknown error' });
    } finally {
      if (!isQuitting && desktopRuntimeSettings.automaticDailyBackup) {
        scheduleAutomaticBackup(AUTOMATIC_BACKUP_CHECK_INTERVAL_MS);
      }
    }
  }, delayMs);
}

function openAssistantCenter(
  focus: AssistantCenterOpenRequest['focus'] = 'overview',
  reminderId?: string,
): void {
  showPanels();
  const target = [...windows.values()].find((win) => !win.isDestroyed() && win.isVisible());
  if (!target) return;
  setAssistantTileSizeForWindow(target, 'expanded');
  const send = () => {
    if (!target.isDestroyed()) target.webContents.send('assistant-control-open-center', { focus, reminderId });
  };
  if (target.webContents.isLoading()) target.webContents.once('did-finish-load', send);
  else send();
}

function registerAssistantGlobalShortcut(settings = assistantControlService?.getCachedSnapshot()?.settings.globalShortcut): boolean {
  if (registeredAssistantShortcut) {
    globalShortcut.unregister(registeredAssistantShortcut);
    registeredAssistantShortcut = null;
  }
  assistantShortcutWarning = '';
  if (!settings?.enabled || isolatedUserDataPath) return true;
  try {
    if (!globalShortcut.register(settings.accelerator, () => openAssistantCenter('capture'))) {
      assistantShortcutWarning = `助手全局快捷键 ${settings.accelerator} 注册失败，可能已被其他程序占用`;
      logAppEvent('warning', 'Assistant global shortcut registration failed', { accelerator: settings.accelerator });
      return false;
    }
    registeredAssistantShortcut = settings.accelerator;
    return true;
  } catch (error: any) {
    assistantShortcutWarning = `助手全局快捷键 ${settings.accelerator} 无法注册`;
    logAppEvent('warning', 'Assistant global shortcut registration error', {
      accelerator: settings.accelerator,
      message: error?.message || 'unknown error',
    });
    return false;
  }
}

async function recordAssistantExecution(
  operation: 'complete-action' | 'open-action-target' | 'show-source' | 'open-codex' | 'open-entertainment',
  success: boolean,
  context: { source?: 'agenda' | 'action'; sourceId?: string; failureCode?: string } = {},
): Promise<AssistantControlSnapshot | null> {
  if (!assistantControlService) return null;
  try {
    return await assistantControlService.recordExecution(operation, success ? 'success' : 'failed', context);
  } catch (error: any) {
    logAppEvent('error', 'Assistant execution record could not be persisted', {
      operation,
      source: context.source,
      sourceId: context.sourceId,
      message: error?.message || 'unknown error',
    });
    return assistantControlService.refresh(new Date(), false);
  }
}

async function executeAssistantQuickAction(action: AssistantQuickActionKey): Promise<{ success: boolean; error?: string }> {
  if (!assistantControlService) return { success: false, error: '助手控制服务未初始化' };
  let result: { success: boolean; error?: string };
  try {
    if (action === 'codex') {
      const target = assistantControlService.getResolvedCodexTarget();
      if (!target) result = { success: false, error: '未找到 Codex，请在设置中指定可执行文件或快捷方式' };
      else {
        const error = await shell.openPath(target);
        result = error ? { success: false, error: '系统未能打开 Codex' } : { success: true };
      }
    } else if (action === 'entertainment') {
      await shell.openExternal(assistantControlService.getEntertainmentUrl(), { activate: true });
      result = { success: true };
    } else {
      result = { success: false, error: '未知快捷动作' };
    }
  } catch (error: any) {
    result = { success: false, error: error?.message || '快捷动作执行失败' };
  }
  await recordAssistantExecution(
    action === 'codex' ? 'open-codex' : 'open-entertainment',
    result.success,
    result.success ? {} : { failureCode: 'open-failed' },
  );
  return result;
}

async function executeQuickLaunchItem(itemId: unknown): Promise<QuickLaunchResult> {
  if (!isSafeIdentifier(itemId, 64)) return { success: false, error: '快速打开项目无效' };
  const item = quickLaunchItems().find((candidate) => candidate.id === itemId);
  if (!item) return { success: false, error: '快速打开项目不存在或已被移除' };
  let result: QuickLaunchResult;
  try {
    if (item.type === 'url') {
      const target = normalizeHttpUrl(item.target, { httpsOnlyForRemote: true });
      if (!target) return { success: false, error: `${item.label} 的链接不可用` };
      await shell.openExternal(target, { activate: true });
      result = { success: true };
    } else {
      const target = resolveQuickLaunchApplicationTarget(item);
      if (!target) return {
        success: false,
        error: item.type === 'codex' ? '未找到 Codex，请在设置中指定程序或快捷方式' : `${item.label} 的目标不可用`,
      };
      const error = await shell.openPath(target);
      result = error ? { success: false, error: `系统未能打开 ${item.label}` } : { success: true };
    }
  } catch (error: any) {
    result = { success: false, error: error?.message || `无法打开 ${item.label}` };
  }
  if (item.id === 'codex' || item.id === 'bilibili') {
    await recordAssistantExecution(
      item.id === 'codex' ? 'open-codex' : 'open-entertainment',
      result.success,
      result.success ? {} : { failureCode: 'open-failed' },
    );
  }
  return result;
}

function restartDesktopApp(): void {
  logAppEvent('info', 'Application restart requested');
  isQuitting = true;
  try {
    markDesktopRuntimeSessionClean(app.getPath('userData'), desktopRuntimeSession);
  } catch (error) {
    logAppEvent('error', 'Failed to mark restart as clean', error);
  }
  app.relaunch();
  app.exit(0);
}

function registerRuntimeErrorHandlers(): void {
  if (runtimeErrorHandlersRegistered) return;
  runtimeErrorHandlersRegistered = true;
  let handlingFatalError = false;
  process.on('uncaughtException', (error) => {
    logAppEvent('fatal', 'Uncaught main-process exception', error);
    if (handlingFatalError) return;
    handlingFatalError = true;
    try {
      if (app.isReady()) dialog.showErrorBox('DesktopConsole 遇到严重错误', '错误已记录。下次启动时会提示恢复状态。');
    } finally {
      app.exit(1);
    }
  });
  process.on('unhandledRejection', (reason) => {
    logAppEvent('error', 'Unhandled main-process rejection', reason);
  });
}

async function getConfigurationDiagnostics(
  options: ConfigurationSnapshotOptions = {},
): Promise<ConfigurationSnapshot> {
  const loaded = loadedPersonalConfig || loadPersonalConfig(app.getPath('userData'));
  loadedPersonalConfig = loaded;
  const diagnosticAgendaService = agendaService
    || new AgendaService(loaded.config.agenda, app.getPath('userData'), loaded.warnings);
  const diagnosticRuntimeManager = new QQRuntimeManager(loaded.config.qqRuntime, loaded.warnings);
  const [agendaSnapshot, managedConnection] = await Promise.all([
    diagnosticAgendaService.getSnapshot(new Date(), 3),
    diagnosticRuntimeManager.getManagedNapCatConnection().catch(() => null),
  ]);
  const runtimeStatus = options.probeRuntime
    ? await diagnosticRuntimeManager.refreshStatus()
    : qqRuntimeManager?.getCachedStatus();
  return buildConfigurationSnapshot({
    loaded,
    userDataPath: app.getPath('userData'),
    runtimeStatus,
    agendaSnapshot,
    managedNapCatUrl: managedConnection?.napcatApiUrl,
    probeRuntime: Boolean(options.probeRuntime),
    restartRequired: false,
  });
}

async function applyLoadedPersonalConfiguration(loaded: LoadedPersonalConfig): Promise<void> {
  if (!assistantBriefService) throw new Error('简报服务尚未初始化');
  const userDataPath = app.getPath('userData');
  const nextAgendaService = new AgendaService(loaded.config.agenda, userDataPath, loaded.warnings);
  const nextQQRuntimeManager = new QQRuntimeManager(loaded.config.qqRuntime, loaded.warnings);
  const nextInformationAggregationService = new InformationAggregationService(
    loaded.config.informationAggregation,
    userDataPath,
    fetchAggregationGroupMessages,
    loaded.warnings,
  );
  const briefRelayConfig = resolveBriefRelayConfig(loaded.config);
  const nextAssistantBriefRelay = new AssistantBriefRelay(briefRelayConfig, userDataPath);
  const nextAssistantBriefAutoSync = new AssistantBriefAutoSync(
    briefRelayConfig?.autoSync,
    userDataPath,
    {
      getSnapshot: () => assistantBriefService!.getSnapshot({ profile: 'compact' }),
      publish: (snapshot, signal) => nextAssistantBriefRelay.publish(snapshot, signal),
      getRelayStatus: () => nextAssistantBriefRelay.getStatus(),
      isNetworkOnline: () => electronNet.isOnline(),
      isOnBatteryPower: () => powerMonitor.isOnBatteryPower(),
    },
  );
  const nextAssistantDeviceService = new AssistantDeviceService(briefRelayConfig);

  informationAggregationService?.stop();
  informationAggregationService?.removeListener('snapshot', handleAggregationSnapshot);
  qqRuntimeManager?.stopMonitoring();
  qqRuntimeManager?.removeListener('status', handleQQRuntimeStatus);
  assistantBriefAutoSync?.stop();
  assistantBriefAutoSync?.removeListener('status', handleAssistantBriefAutoSyncStatus);
  assistantBriefRelay?.removeListener('status', handleAssistantBriefRelayStatus);
  assistantDeviceService?.removeListener('snapshot', handleAssistantDeviceRegistry);
  stopQQBridge();
  qqBridgeRunning = false;

  loadedPersonalConfig = loaded;
  agendaService = nextAgendaService;
  qqRuntimeManager = nextQQRuntimeManager;
  informationAggregationService = nextInformationAggregationService;
  assistantBriefRelay = nextAssistantBriefRelay;
  assistantBriefAutoSync = nextAssistantBriefAutoSync;
  assistantDeviceService = nextAssistantDeviceService;

  assistantBriefRelay.on('status', handleAssistantBriefRelayStatus);
  assistantBriefAutoSync.on('status', handleAssistantBriefAutoSyncStatus);
  assistantDeviceService.on('snapshot', handleAssistantDeviceRegistry);
  informationAggregationService.on('snapshot', handleAggregationSnapshot);
  qqRuntimeManager.on('status', handleQQRuntimeStatus);

  informationAggregationService.setSourceReady(isQQInformationSourceReady(qqRuntimeManager.getCachedStatus()));
  informationAggregationService.start();
  qqRuntimeManager.startMonitoring();
  assistantBriefAutoSync.start();
  broadcastAssistantBriefRelayStatus(assistantBriefRelay.getStatus());
  broadcastAssistantBriefAutoSyncStatus(assistantBriefAutoSync.getStatus());
  broadcastAssistantDeviceRegistry(assistantDeviceService.getCachedSnapshot());
  broadcastQuickLaunchSnapshot();
  await assistantControlService?.refresh(new Date(), false);
  buildTrayMenu();
}

function connectionTestResult(
  kind: ConfigurationConnectionKind,
  success: boolean,
  status: ConfigurationConnectionTestResult['status'],
  summary: string,
  details: string[],
  networkScope: ConfigurationConnectionTestResult['safety']['networkScope'],
): ConfigurationConnectionTestResult {
  return {
    kind,
    success,
    status,
    summary,
    details: details.slice(0, 12).map((detail) => truncateText(detail, 500)),
    safety: { processMutation: false, networkScope },
  };
}

async function testConfigurationConnection(
  kind: ConfigurationConnectionKind,
  draft: PersonalConfigDraft,
): Promise<ConfigurationConnectionTestResult> {
  const normalized = normalizePersonalConfigDraft(draft, loadedPersonalConfig?.config);
  if (kind === 'agenda') {
    if (!normalized.agenda.term) {
      return connectionTestResult(
        kind,
        false,
        'attention',
        '尚未启用导入时间表',
        ['人工日程仍可正常使用。'],
        'none',
      );
    }
    const service = new AgendaService(normalized.agenda, app.getPath('userData'));
    const snapshot = await service.getSnapshot(new Date(), 3);
    const failures = snapshot.warnings.filter((warning) => /读取时间表失败|解析.+失败/i.test(warning));
    return connectionTestResult(
      kind,
      failures.length === 0,
      failures.length === 0 ? 'ready' : 'blocked',
      failures.length === 0
        ? snapshot.next
          ? `时间表可读取；下一项为“${snapshot.next.title}”`
          : '时间表可读取；当前没有后续安排'
        : '时间表读取或解析失败',
      failures.length > 0 ? failures : snapshot.warnings,
      'none',
    );
  }

  if (kind === 'qq') {
    const runtime = normalized.qqRuntime;
    if (!runtime) {
      return connectionTestResult(
        kind,
        false,
        'blocked',
        'QQ 本机配置结构无效',
        [],
        'localhost-only',
      );
    }
    runtime.enabled = true;
    const runtimeWarnings = validatePersonalConfig(normalized)
      .filter((warning) => warning.startsWith('qqRuntime.'));
    if (runtimeWarnings.length > 0) {
      return connectionTestResult(
        kind,
        false,
        'blocked',
        'QQ 本机路径尚未配置完整',
        runtimeWarnings,
        'localhost-only',
      );
    }
    const manager = new QQRuntimeManager(runtime);
    const [status, managedConnection] = await Promise.all([
      manager.refreshStatus(),
      manager.getManagedNapCatConnection().catch(() => null),
    ]);
    const blocked = status.mode === 'mixed' || status.mode === 'error';
    const ready = status.mode === 'personal' || status.mode === 'bot';
    const summary = blocked
      ? status.message || '检测到需要处理的 QQ 运行状态'
      : ready
        ? `本机检测完成：${qqModeLabel(status)}`
        : '本机路径有效；QQ 与 Bot 当前均未运行';
    return connectionTestResult(
      kind,
      !blocked,
      blocked ? 'blocked' : ready ? 'ready' : 'attention',
      summary,
      [
        `个人 QQ：${status.components.personalQQ.processCount} 个进程`,
        `NapCat：${status.components.napCat.processCount} 个进程`,
        `AstrBot：${status.components.astrBot.processCount} 个进程`,
        managedConnection ? '已发现启用的本机 OneBot HTTP 配置' : '尚未发现启用的 OneBot HTTP 配置',
        '检查过程不会启动、关闭或切换任何进程',
      ],
      'localhost-only',
    );
  }

  const relayConfig = resolveBriefRelayConfig(normalized);
  if (!relayConfig) {
    return connectionTestResult(
      kind,
      false,
      'blocked',
      '尚未填写中继配置',
      [],
      'configured-endpoint',
    );
  }
  const service = new AssistantDeviceService({ ...relayConfig, enabled: true });
  const snapshot = await service.getSnapshot();
  const ready = snapshot.state === 'ready';
  return connectionTestResult(
    kind,
    ready,
    ready ? 'ready' : 'blocked',
    ready
      ? `中继连接成功；读取到 ${snapshot.devices.length} 个设备`
      : snapshot.error || '中继地址或写入令牌无效',
    [
      ready ? '只执行了经过认证的设备列表读取' : '未改变远端数据',
      '测试不会发布简报，也不会启用后台同步',
    ],
    'configured-endpoint',
  );
}

function runtimeCheckpointPath(): string {
  return path.join(app.getPath('userData'), 'panel-data', 'qq-checkpoints.json');
}

async function resolveQQBridgeConfig(requested?: { napcatApiUrl?: string }) {
  const managed = await qqRuntimeManager?.getManagedNapCatConnection();
  const requestedUrl = requested?.napcatApiUrl?.trim();
  const normalizedRequested = requestedUrl ? normalizeLoopbackHttpUrl(requestedUrl) : null;
  if (requestedUrl && !normalizedRequested) throw new Error('NapCat 地址必须是本机 HTTP 回环地址');
  const legacyDefault = 'http://127.0.0.1:5800';
  const useManaged = Boolean(managed)
    && (!normalizedRequested || normalizedRequested === legacyDefault || normalizedRequested === managed!.napcatApiUrl);
  return {
    napcatApiUrl: useManaged ? managed!.napcatApiUrl : (normalizedRequested || managed?.napcatApiUrl || 'http://127.0.0.1:4096'),
    accessToken: useManaged ? managed?.accessToken : undefined,
    checkpointPath: runtimeCheckpointPath(),
  };
}

function isQQInformationSourceReady(status: QQRuntimeStatus): boolean {
  return status.mode === 'bot' && status.components.napCat.apiHealthy === true;
}

async function fetchAggregationGroupMessages(groupId: number, count: number) {
  const managed = await qqRuntimeManager?.getManagedNapCatConnection();
  if (!managed) throw new Error('未找到已启用的 NapCat OneBot HTTP 配置');
  startQQBridge({
    ...managed,
    checkpointPath: runtimeCheckpointPath(),
  });
  qqBridgeRunning = true;
  return fetchGroupMessagesStrict(groupId, count);
}

async function switchManagedQQRuntime(target: 'personal' | 'bot', force = false): Promise<QQRuntimeSwitchResult> {
  if (!qqRuntimeManager) {
    const status: QQRuntimeStatus = {
      mode: 'unconfigured',
      transitioning: false,
      updatedAt: new Date().toISOString(),
      message: 'QQ 运行时尚未初始化',
      components: {
        personalQQ: { running: false, processCount: 0 },
        napCat: { running: false, processCount: 0, apiHealthy: false },
        astrBot: { running: false, processCount: 0, wsHealthy: false },
      },
    };
    return { success: false, error: status.message, status };
  }

  const result = await qqRuntimeManager.switchMode(target, force);
  if (result.success && target === 'personal') {
    stopQQBridge();
    qqBridgeRunning = false;
  } else if (result.success && target === 'bot') {
    try {
      const bridgeConfig = await resolveQQBridgeConfig();
      startQQBridge(bridgeConfig);
      qqBridgeRunning = true;
    } catch (error: any) {
      return {
        success: false,
        error: `Bot 已启动，但 QQ 桥接初始化失败：${error?.message || '未知错误'}`,
        status: result.status,
      };
    }
  }
  return result;
}

async function switchManagedQQRuntimeFromTray(target: 'personal' | 'bot'): Promise<void> {
  let result = await switchManagedQQRuntime(target);
  if (result.requiresForce) {
    const targetLabel = target === 'bot' ? '自动模式' : '个人模式';
    const confirmation = await dialog.showMessageBox({
      type: 'warning',
      title: '确认 QQ 模式切换',
      message: result.error || '当前 QQ 进程未能正常退出。',
      detail: `强制切换到${targetLabel}可能中断尚未完成的 QQ 操作。仅在确认当前没有未发送内容时继续。`,
      buttons: ['取消', '强制切换'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (confirmation.response !== 1) return;
    result = await switchManagedQQRuntime(target, true);
  }
  if (!result.success && Notification.isSupported()) {
    new Notification({ title: 'QQ 模式切换', body: result.error || '切换失败' }).show();
  }
}

function showPanels(): void {
  const displays = screen.getAllDisplays();
  if (activeDisplayIds.size === 0) activeDisplayIds.add(screen.getPrimaryDisplay().id);
  for (const display of displays) {
    if (activeDisplayIds.has(display.id) && !windows.has(display.id)) createWindowForDisplay(display, true);
  }
  let focused = false;
  for (const win of windows.values()) {
    if (win.isDestroyed()) continue;
    if (win.isMinimized()) win.restore();
    win.show();
    if (!focused) {
      win.focus();
      focused = true;
    }
  }
  buildTrayMenu();
}

function hidePanels(): void {
  for (const win of windows.values()) {
    if (!win.isDestroyed()) win.hide();
  }
  buildTrayMenu();
}

function togglePanel(): void {
  const hasVisibleWindow = [...windows.values()].some((win) => !win.isDestroyed() && win.isVisible());
  if (hasVisibleWindow) hidePanels();
  else showPanels();
}

function recordRendererFailure(displayId: number): boolean {
  const now = Date.now();
  const attempts = (rendererRecoveryAttempts.get(displayId) || []).filter((timestamp) => now - timestamp < 60_000);
  attempts.push(now);
  rendererRecoveryAttempts.set(displayId, attempts);
  return attempts.length <= 2;
}

function assistantTileDisplayIdForWindow(target: BrowserWindow): number {
  for (const [displayId, candidate] of windows.entries()) {
    if (candidate === target) return displayId;
  }
  return screen.getDisplayMatching(target.getBounds()).id;
}

function assistantTilePlacement(displayId: number) {
  return assistantTilePreferences.placements[String(displayId)];
}

function buildAssistantTileSnapshot(displayId: number): AssistantTileSnapshot {
  return {
    schemaVersion: 1,
    displayId,
    size: assistantTilePlacement(displayId)?.size || 'compact',
    theme: assistantTilePreferences.theme,
  };
}

function persistAssistantTilePlacement(
  displayId: number,
  bounds: Electron.Rectangle,
  size = assistantTilePlacement(displayId)?.size || 'compact',
): void {
  assistantTilePreferences = {
    ...assistantTilePreferences,
    placements: {
      ...assistantTilePreferences.placements,
      [String(displayId)]: { size, x: bounds.x, y: bounds.y },
    },
  };
  try {
    assistantTilePreferences = saveAssistantTilePreferences(app.getPath('userData'), assistantTilePreferences);
  } catch (error: any) {
    logAppEvent('error', 'Assistant tile placement could not be persisted', {
      displayId,
      message: error?.message || 'unknown error',
    });
  }
}

function broadcastAssistantTileSnapshots(): void {
  for (const [displayId, win] of windows.entries()) {
    if (!win.isDestroyed()) win.webContents.send('assistant-tile-snapshot', buildAssistantTileSnapshot(displayId));
  }
}

function applyAssistantTileBounds(
  target: BrowserWindow,
  displayId: number,
  bounds: Electron.Rectangle,
  size?: AssistantTileSize,
): void {
  assistantTileApplyingBounds.add(displayId);
  try {
    target.setBounds(bounds, false);
    if (size) applyAssistantTileWindowShape(target, size);
  } finally {
    assistantTileApplyingBounds.delete(displayId);
  }
}

function applyAssistantTileWindowShape(target: BrowserWindow, size: AssistantTileSize): void {
  if (process.platform !== 'win32' || target.isDestroyed()) return;
  try {
    target.setShape(assistantTileWindowShape(size));
  } catch (error: any) {
    logAppEvent('warning', 'Assistant tile window shape could not be applied', {
      message: error?.message || 'unknown error',
      size,
    });
  }
}

function setAssistantTileSizeForWindow(target: BrowserWindow, size: AssistantTileSize): AssistantTileSnapshot {
  const displayId = assistantTileDisplayIdForWindow(target);
  const display = screen.getAllDisplays().find((candidate) => candidate.id === displayId)
    || screen.getDisplayMatching(target.getBounds());
  const nextBounds = resizeAssistantTileBounds(target.getBounds(), size, display.workArea);
  applyAssistantTileBounds(target, displayId, nextBounds, size);
  persistAssistantTilePlacement(displayId, nextBounds, size);
  const snapshot = buildAssistantTileSnapshot(displayId);
  if (!target.isDestroyed()) target.webContents.send('assistant-tile-snapshot', snapshot);
  return snapshot;
}

function fitAssistantTileWindowToDisplay(display: Electron.Display): void {
  const target = windows.get(display.id);
  if (!target || target.isDestroyed()) return;
  const size = assistantTilePlacement(display.id)?.size || 'compact';
  const nextBounds = resizeAssistantTileBounds(target.getBounds(), size, display.workArea);
  applyAssistantTileBounds(target, display.id, nextBounds, size);
  persistAssistantTilePlacement(display.id, nextBounds, size);
}

function updateAssistantTileFromRenderer(
  target: BrowserWindow,
  value: unknown,
): AssistantTileSnapshot {
  if (!isRecord(value) || !jsonByteLengthWithin(value, 4 * 1024)) {
    throw new Error('磁贴设置补丁无效或超过 4 KB 限制');
  }
  const displayId = assistantTileDisplayIdForWindow(target);
  const allowedSizes = new Set<AssistantTileSize>(['collapsed', 'compact', 'expanded']);
  const allowedThemes = new Set<AssistantThemeMode>(['system', 'light', 'dark']);
  if (value.size !== undefined && !allowedSizes.has(value.size as AssistantTileSize)) {
    throw new Error('未知的磁贴尺寸');
  }
  if (value.theme !== undefined && !allowedThemes.has(value.theme as AssistantThemeMode)) {
    throw new Error('未知的主题模式');
  }

  if (value.theme !== undefined) {
    const nextPreferences: AssistantTilePreferences = {
      ...assistantTilePreferences,
      theme: value.theme as AssistantThemeMode,
    };
    assistantTilePreferences = saveAssistantTilePreferences(app.getPath('userData'), nextPreferences);
    broadcastAssistantTileSnapshots();
  }
  if (value.size !== undefined) return setAssistantTileSizeForWindow(target, value.size as AssistantTileSize);
  return buildAssistantTileSnapshot(displayId);
}

function hardenRendererWindow(target: BrowserWindow): void {
  target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  target.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl !== target.webContents.getURL()) event.preventDefault();
  });
  target.webContents.on('will-attach-webview', (event) => event.preventDefault());
  target.webContents.session.setPermissionCheckHandler(() => false);
  target.webContents.session.setPermissionRequestHandler(
    (_webContents, _permission, callback) => callback(false),
  );
}

function loadRendererRoute(target: BrowserWindow, route: '/' | '/settings'): void {
  const requestedDevServerUrl = process.env.VITE_DEV_SERVER_URL;
  const devServerUrl = normalizeRendererDevServerUrl(requestedDevServerUrl, app.isPackaged);
  if (requestedDevServerUrl && !devServerUrl) {
    console.error(
      '[Security] ignored unsafe VITE_DEV_SERVER_URL; only unpackaged loopback HTTP is allowed',
    );
  }
  const targetUrl = devServerUrl
    ? new URL(route, devServerUrl).toString()
    : `${APP_RENDERER_SCHEME}://${APP_RENDERER_HOST}${route}`;
  const load = (): void => {
    target.loadURL(targetUrl).catch(() => {
      if (!target.isDestroyed()) setTimeout(load, 500);
    });
  };
  load();
}

function openSettingsWindow(section?: SettingsSectionTarget): void {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (settingsWindow.isMinimized()) settingsWindow.restore();
    settingsWindow.show();
    settingsWindow.focus();
    if (section) settingsWindow.webContents.send('settings-navigate', section);
    return;
  }

  const useDarkBackground = assistantTilePreferences.theme === 'dark'
    || (assistantTilePreferences.theme === 'system' && nativeTheme.shouldUseDarkColors);
  const target = new BrowserWindow({
    width: 1040,
    height: 760,
    minWidth: 760,
    minHeight: 640,
    show: false,
    center: true,
    title: '设置与来源 · DesktopConsole',
    backgroundColor: useDarkBackground ? '#171b1a' : '#f0f5f3',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/settings.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  settingsWindow = target;
  target.setMenuBarVisibility(false);
  hardenRendererWindow(target);
  target.webContents.on('render-process-gone', (_event, details) => {
    logAppEvent('error', 'Settings renderer process exited', {
      reason: details.reason,
      exitCode: details.exitCode,
    });
  });
  target.once('ready-to-show', () => {
    if (!target.isDestroyed()) {
      target.show();
      target.focus();
      if (section) target.webContents.send('settings-navigate', section);
    }
  });
  target.on('closed', () => {
    if (settingsWindow === target) settingsWindow = null;
  });
  loadRendererRoute(target, '/settings');
}

function createWindowForDisplay(display: Electron.Display, show = !shouldStartHidden) {
  // 如果该显示器已有窗口，跳过
  if (windows.has(display.id)) return;

  const initialSize = assistantTilePlacement(display.id)?.size || 'compact';
  const initialBounds = restoreAssistantTileBounds(assistantTilePlacement(display.id), display.workArea);

  const win = new BrowserWindow({
    ...initialBounds,
    transparent: true,
    frame: false,
    show,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    // CSS owns the tile radius and outline. Native framing leaves light corner
    // pixels on transparent Windows surfaces and clips the in-app focus ring.
    hasShadow: false,
    roundedCorners: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    }
  });

  applyAssistantTileWindowShape(win, initialSize);

  hardenRendererWindow(win);
  win.webContents.on('render-process-gone', (_event, details) => {
    logAppEvent('error', 'Renderer process exited', {
      displayId: display.id,
      reason: details.reason,
      exitCode: details.exitCode,
    });
    if (isQuitting || ['clean-exit', 'killed'].includes(details.reason)) return;
    if (!desktopRuntimeSettings.restoreOnCrash || !recordRendererFailure(display.id)) {
      if (Notification.isSupported()) {
        new Notification({ title: 'DesktopConsole', body: '面板连续异常退出，请在系统托盘的“运行维护”中查看日志。' }).show();
      }
      return;
    }
    setTimeout(() => {
      if (!win.isDestroyed()) win.webContents.reload();
    }, 750);
  });
  win.on('unresponsive', () => logAppEvent('warning', 'Panel window became unresponsive', { displayId: display.id }));
  loadRendererRoute(win, '/');

  win.setAlwaysOnTop(isOnTop, isOnTop ? 'floating' : undefined as any);

  win.on('moved', () => {
    if (assistantTileApplyingBounds.has(display.id)) return;
    const existingTimer = assistantTileMoveTimers.get(display.id);
    if (existingTimer) clearTimeout(existingTimer);
    assistantTileMoveTimers.set(display.id, setTimeout(() => {
      assistantTileMoveTimers.delete(display.id);
      if (win.isDestroyed()) return;
      const currentDisplay = screen.getAllDisplays().find((candidate) => candidate.id === display.id);
      if (!currentDisplay) return;
      const size = assistantTilePlacement(display.id)?.size || 'compact';
      const currentBounds = win.getBounds();
      // Windows can round native bounds outward while moving at fractional DPI.
      // Restore the selected DIP size before snapping so that rounding cannot
      // accumulate or make the renderer larger than the native corner mask.
      const snappedBounds = restoreAssistantTileBounds({
        size, x: currentBounds.x, y: currentBounds.y,
      }, currentDisplay.workArea);
      if (snappedBounds.x !== currentBounds.x || snappedBounds.y !== currentBounds.y
        || snappedBounds.width !== currentBounds.width || snappedBounds.height !== currentBounds.height) {
        applyAssistantTileBounds(win, display.id, snappedBounds, size);
      }
      persistAssistantTilePlacement(display.id, snappedBounds, size);
    }, 120));
  });

  win.on('close', (event) => {
    if (!isQuitting && !closingDisplayIds.has(display.id) && desktopRuntimeSettings.closeToTray) {
      event.preventDefault();
      win.hide();
      buildTrayMenu();
      return;
    }
    if (!isQuitting && !closingDisplayIds.has(display.id) && windows.size === 1) {
      // 用户明确关闭了最后一个面板且关闭到托盘已禁用，此时应真正退出。
      isQuitting = true;
      app.quit();
    }
  });

  win.on('closed', () => {
    const moveTimer = assistantTileMoveTimers.get(display.id);
    if (moveTimer) clearTimeout(moveTimer);
    assistantTileMoveTimers.delete(display.id);
    assistantTileApplyingBounds.delete(display.id);
    closingDisplayIds.delete(display.id);
    rendererRecoveryAttempts.delete(display.id);
    windows.delete(display.id);
    if (windows.size === 0) {
      stopSystemMonitor(true);
    }
  });

  windows.set(display.id, win);
}

function removeWindowForDisplay(displayId: number) {
  const win = windows.get(displayId);
  if (win) {
    closingDisplayIds.add(displayId);
    win.close();
    // closed 事件会处理 map 清理
  }
}

function getDisplayLabel(display: Electron.Display, index: number): string {
  const { width, height } = display.size;
  const primary = display.id === screen.getPrimaryDisplay().id ? ' (主)' : '';
  return `显示器 ${index + 1}${primary} - ${width}×${height}`;
}

function buildTrayMenu() {
  if (!tray) return;
  const displays = screen.getAllDisplays();
  const runtimeStatus = qqRuntimeManager?.getCachedStatus();
  const aggregationSnapshot = informationAggregationService?.getSnapshot({ limit: 30 });
  const assistantSnapshot = assistantControlService?.getCachedSnapshot();
  const quickLaunchSnapshot = buildQuickLaunchSnapshot();
  const runtimeSnapshot = buildDesktopRuntimeSnapshot();
  const panelsVisible = [...windows.values()].some((win) => !win.isDestroyed() && win.isVisible());
  const nextAgendaLabel = assistantSnapshot?.nextAgenda
    ? `${new Date(assistantSnapshot.nextAgenda.start).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })} ${truncateText(assistantSnapshot.nextAgenda.title, 36)}`
    : '暂无后续安排';
  const dueReminderCount = assistantSnapshot?.reminders.pending.filter((item) => item.status === 'due').length || 0;
  const reminderStateLabel = !assistantSnapshot?.settings.reminders.enabled
    ? '已暂停'
    : assistantSnapshot.quietHoursActive
      ? '静默时段'
      : dueReminderCount > 0
        ? `${dueReminderCount} 项待处理`
        : `${assistantSnapshot?.reminders.pending.length || 0} 项已排程`;

  const displayMenuItems: Electron.MenuItemConstructorOptions[] = displays.map((display, index) => ({
    label: getDisplayLabel(display, index),
    type: 'checkbox' as const,
    checked: activeDisplayIds.has(display.id),
    click: () => {
      if (activeDisplayIds.has(display.id)) {
        activeDisplayIds.delete(display.id);
        removeWindowForDisplay(display.id);
      } else {
        activeDisplayIds.add(display.id);
        createWindowForDisplay(display);
      }
      // 重建菜单以更新勾选状态
      buildTrayMenu();
    },
  }));

  const maintenanceMenuItems: Electron.MenuItemConstructorOptions[] = [
    { label: `版本 ${runtimeSnapshot.appVersion}`, enabled: false },
    { label: `上次退出：${runtimeSnapshot.session.previousExit === 'unclean' ? '异常，已恢复' : '正常'}`, enabled: false },
    { label: `本地备份：${runtimeSnapshot.backup.count} 份`, enabled: false },
    { type: 'separator' },
    ...(runtimeSnapshot.onboardingRequired ? [{
      label: '完成初始设置',
      click: () => { updateDesktopRuntimeSettings({ onboardingVersion: CURRENT_ONBOARDING_VERSION }); },
    } satisfies Electron.MenuItemConstructorOptions] : []),
    {
      label: '开机自启',
      type: 'checkbox',
      checked: runtimeSnapshot.launchAtLogin.enabled,
      enabled: runtimeSnapshot.launchAtLogin.supported,
      click: () => { updateDesktopRuntimeSettings({ launchAtLogin: !desktopRuntimeSettings.launchAtLogin }); },
    },
    {
      label: '启动后保持隐藏',
      type: 'checkbox',
      checked: desktopRuntimeSettings.startHidden,
      click: () => { updateDesktopRuntimeSettings({ startHidden: !desktopRuntimeSettings.startHidden }); },
    },
    {
      label: '关闭按钮收至托盘',
      type: 'checkbox',
      checked: desktopRuntimeSettings.closeToTray,
      click: () => { updateDesktopRuntimeSettings({ closeToTray: !desktopRuntimeSettings.closeToTray }); },
    },
    {
      label: '异常退出后自主恢复',
      type: 'checkbox',
      checked: desktopRuntimeSettings.restoreOnCrash,
      click: () => { updateDesktopRuntimeSettings({ restoreOnCrash: !desktopRuntimeSettings.restoreOnCrash }); },
    },
    {
      label: '每日自动备份',
      type: 'checkbox',
      checked: desktopRuntimeSettings.automaticDailyBackup,
      click: () => { updateDesktopRuntimeSettings({ automaticDailyBackup: !desktopRuntimeSettings.automaticDailyBackup }); },
    },
    { type: 'separator' },
    {
      label: '立即创建本地备份',
      click: () => {
        const result = createLocalDesktopBackup();
        if (Notification.isSupported()) {
          new Notification({
            title: '运行维护',
            body: result.success ? `备份已完成，共 ${result.fileCount || 0} 个文件` : result.error || '备份失败',
          }).show();
        }
      },
    },
    {
      label: '打开数据目录',
      click: () => { void revealDesktopRuntimeTarget('data'); },
    },
    {
      label: '从本地备份恢复…',
      click: () => { void restoreLocalDesktopBackup(); },
    },
    {
      label: '打开备份目录',
      click: () => { void revealDesktopRuntimeTarget('backups'); },
    },
    {
      label: '查看运行日志',
      click: () => { void revealDesktopRuntimeTarget('logs'); },
    },
    { type: 'separator' },
    { label: '重启 DesktopConsole', click: restartDesktopApp },
  ];

  const contextMenu = Menu.buildFromTemplate([
    {
      label: `${panelsVisible ? '隐藏' : '显示'}面板 (Ctrl+Shift+D)`,
      click: togglePanel,
    },
    {
      label: '始终置顶',
      type: 'checkbox',
      checked: desktopRuntimeSettings.alwaysOnTop,
      click: () => { updateDesktopRuntimeSettings({ alwaysOnTop: !desktopRuntimeSettings.alwaysOnTop }); },
    },
    { type: 'separator' },
    { label: `下一项：${nextAgendaLabel}`, enabled: false },
    { label: `主动提醒：${reminderStateLabel}`, enabled: false },
    {
      label: '助手控制中心…',
      click: () => openAssistantCenter('overview'),
    },
    {
      label: `快速记录事项…${assistantSnapshot?.settings.globalShortcut.enabled ? ` (${assistantSnapshot.settings.globalShortcut.accelerator})` : ''}`,
      click: () => openAssistantCenter('capture'),
    },
    {
      label: '快速打开',
      submenu: quickLaunchSnapshot.items.length > 0
        ? quickLaunchSnapshot.items.map((item) => ({
            label: item.label,
            enabled: item.available,
            click: () => {
              void executeQuickLaunchItem(item.id).then((result) => {
                if (!result.success && Notification.isSupported()) {
                  new Notification({ title: '快速打开', body: result.error || `无法打开 ${item.label}` }).show();
                }
              });
            },
          }))
        : [{ label: '尚未配置项目', enabled: false }],
    },
    {
      label: '设置与来源…',
      click: () => openSettingsWindow(),
    },
    { label: '运行维护', submenu: maintenanceMenuItems },
    { type: 'separator' },
    { label: `QQ 模式：${qqModeLabel(runtimeStatus)}`, enabled: false },
    {
      label: '切换到个人模式',
      enabled: Boolean(qqRuntimeManager) && !runtimeStatus?.transitioning,
      click: () => {
        void switchManagedQQRuntimeFromTray('personal');
      },
    },
    {
      label: '切换到自动模式',
      enabled: Boolean(qqRuntimeManager) && !runtimeStatus?.transitioning,
      click: () => {
        void switchManagedQQRuntimeFromTray('bot');
      },
    },
    { type: 'separator' },
    { label: `信息聚合：${aggregationModeLabel(aggregationSnapshot)}`, enabled: false },
    {
      label: '立即同步信息源',
      enabled: Boolean(informationAggregationService)
        && aggregationSnapshot?.state !== 'unconfigured'
        && aggregationSnapshot?.state !== 'waiting_for_bot'
        && aggregationSnapshot?.state !== 'syncing',
      click: () => {
        void informationAggregationService?.syncNow().then((snapshot) => {
          if (snapshot.state === 'error' && Notification.isSupported()) {
            new Notification({ title: '信息聚合', body: snapshot.message || '同步失败' }).show();
          }
        });
      },
    },
    { type: 'separator' },
    { label: '显示器', enabled: false },
    ...displayMenuItems,
    { type: 'separator' },
    {
      label: '退出',
      click: () => app.quit(),
    },
  ]);

  tray.setContextMenu(contextMenu);
}

function createTray() {
  const iconPath = path.join(__dirname, '../../assets/icon.png');
  const icon = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip(`DesktopConsole ${app.getVersion()}`);
  tray.on('click', togglePanel);
  buildTrayMenu();
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock || initialRuntimeCommand === 'shutdown') return;
  const userDataPath = app.getPath('userData');
  try {
    const restore = applyPendingDesktopRestore(userDataPath);
    if (restore.message) await dialog.showMessageBox({ type: restore.restored ? 'info' : 'warning', title: '备份恢复', message: restore.message });
  } catch (error) {
    dialog.showErrorBox('恢复事务需要处理', (error instanceof Error ? error.message : '恢复状态无效') + '\n为保护本地数据，应用暂不加载服务。请保留数据目录和 backups 中的恢复前副本。');
    app.exit(1);
    return;
  }
  registerRendererProtocols();
  try {
    initializeAppLogger(userDataPath);
  } catch (error) {
    console.error('[Runtime] failed to initialize app logger:', error);
  }
  const loadedRuntime = loadDesktopRuntimeSettings(userDataPath);
  desktopRuntimeSettings = loadedRuntime.settings;
  desktopRuntimeWarnings = [...loadedRuntime.warnings];
  const loadedTilePreferences = loadAssistantTilePreferences(userDataPath);
  assistantTilePreferences = loadedTilePreferences.preferences;
  desktopRuntimeWarnings.push(...loadedTilePreferences.warnings);
  try {
    const session = beginDesktopRuntimeSession(userDataPath, app.getVersion());
    desktopRuntimeSession = session.current;
    previousRuntimeExit = session.previousExit;
    if (session.warning) desktopRuntimeWarnings.push(session.warning);
  } catch (error: any) {
    previousRuntimeExit = 'unknown';
    desktopRuntimeWarnings.push(`无法写入会话恢复标记：${error?.message || '未知错误'}`);
  }
  isOnTop = desktopRuntimeSettings.alwaysOnTop;
  shouldStartHidden = process.argv.includes('--hidden')
    && desktopRuntimeSettings.startHidden
    && desktopRuntimeSettings.onboardingVersion >= CURRENT_ONBOARDING_VERSION;
  const loginItemError = applyLaunchAtLoginSetting();
  if (loginItemError) desktopRuntimeWarnings.push(loginItemError);
  registerRuntimeErrorHandlers();
  logAppEvent('info', 'Application session started', {
    appVersion: app.getVersion(),
    packaged: app.isPackaged,
    previousExit: previousRuntimeExit,
    hidden: shouldStartHidden,
  });

  loadedPersonalConfig = loadPersonalConfig(app.getPath('userData'));
  agendaService = new AgendaService(
    loadedPersonalConfig.config.agenda,
    app.getPath('userData'),
    loadedPersonalConfig.warnings,
  );
  assistantActionService = new AssistantActionService(app.getPath('userData'));
  assistantActionService.on('snapshot', (snapshot: AssistantActionSnapshot) => {
    broadcastAssistantActionSnapshot(snapshot);
    void assistantControlService?.refresh(new Date(), false);
    assistantBriefAutoSync?.notifyLocalChange();
  });
  qqRuntimeManager = new QQRuntimeManager(
    loadedPersonalConfig.config.qqRuntime,
    loadedPersonalConfig.warnings,
  );
  informationAggregationService = new InformationAggregationService(
    loadedPersonalConfig.config.informationAggregation,
    app.getPath('userData'),
    fetchAggregationGroupMessages,
    loadedPersonalConfig.warnings,
  );
  assistantBriefService = new AssistantBriefService({
    getAgendaSnapshot: (now, upcomingCount) => agendaService!.getSnapshot(now, upcomingCount),
    getActionSnapshot: (options, now) => assistantActionService!.getSnapshot(options, now),
    getAggregationSnapshot: (options) => informationAggregationService!.getSnapshot(options),
  });
  const briefRelayConfig = resolveBriefRelayConfig(loadedPersonalConfig.config);
  assistantBriefRelay = new AssistantBriefRelay(
    briefRelayConfig,
    app.getPath('userData'),
  );
  assistantBriefRelay.on('status', handleAssistantBriefRelayStatus);
  assistantBriefAutoSync = new AssistantBriefAutoSync(
    briefRelayConfig?.autoSync,
    app.getPath('userData'),
    {
      getSnapshot: () => assistantBriefService!.getSnapshot({ profile: 'compact' }),
      publish: (snapshot, signal) => assistantBriefRelay!.publish(snapshot, signal),
      getRelayStatus: () => assistantBriefRelay!.getStatus(),
      isNetworkOnline: () => electronNet.isOnline(),
      isOnBatteryPower: () => powerMonitor.isOnBatteryPower(),
    },
  );
  assistantBriefAutoSync.on('status', handleAssistantBriefAutoSyncStatus);
  assistantDeviceService = new AssistantDeviceService(briefRelayConfig);
  assistantDeviceService.on('snapshot', handleAssistantDeviceRegistry);
  assistantControlService = new AssistantControlService({
    userDataPath: app.getPath('userData'),
    getAgendaSnapshot: (now, upcomingCount) => agendaService!.getSnapshot(now, upcomingCount),
    getActionSnapshot: (now) => assistantActionService!.getReminderSnapshot(now),
    codexSearchRoots: process.platform === 'win32'
      ? [path.join(app.getPath('home'), 'AppData', 'Local', 'OpenAI', 'Codex', 'bin')]
      : [],
    getRuntimeWarnings: () => assistantShortcutWarning ? [assistantShortcutWarning] : [],
  });
  assistantExecutionService = new AssistantExecutionService({
    getActionById: (actionId) => assistantActionService!.getActionById(actionId),
    updateAction: (request) => assistantActionService!.updateAction(request),
    openPath: (target) => shell.openPath(target),
    openExternal: (target) => shell.openExternal(target, { activate: true }),
  });
  assistantControlService.on('snapshot', (snapshot: AssistantControlSnapshot) => {
    broadcastAssistantControlSnapshot(snapshot);
    buildTrayMenu();
  });
  assistantControlService.on('notification', (payload: AssistantReminderNotification) => {
    logAppEvent('info', 'Assistant reminder delivered', {
      reminderId: payload.item.id,
      source: payload.item.source,
      dueAt: payload.item.dueAt,
    });
    if (!Notification.isSupported()) return;
    const notification = new Notification({ title: payload.title, body: payload.body, silent: false });
    notification.on('click', () => openAssistantCenter('reminders', payload.item.id));
    notification.show();
  });
  informationAggregationService.on('snapshot', handleAggregationSnapshot);
  qqRuntimeManager.on('status', handleQQRuntimeStatus);
  informationAggregationService.setSourceReady(isQQInformationSourceReady(qqRuntimeManager.getCachedStatus()));
  informationAggregationService.start();
  qqRuntimeManager.startMonitoring();
  powerMonitor.on('resume', refreshDesktopAfterResume);
  powerMonitor.on('on-ac', notifyAssistantBriefAutoSyncEnvironmentChange);
  powerMonitor.on('on-battery', notifyAssistantBriefAutoSyncEnvironmentChange);
  assistantBriefAutoSync.start();

  registerStorageHandlers();

  ipcMain.handle('assistantTile:getSnapshot', (event) => {
    const target = BrowserWindow.fromWebContents(event.sender);
    if (!target) throw new Error('找不到磁贴窗口');
    return buildAssistantTileSnapshot(assistantTileDisplayIdForWindow(target));
  });

  ipcMain.handle('assistantTile:update', (event, patch: unknown) => {
    const target = BrowserWindow.fromWebContents(event.sender);
    if (!target) throw new Error('找不到磁贴窗口');
    return updateAssistantTileFromRenderer(target, patch);
  });
  registerPluginHandlers();

  ipcMain.handle('desktopRuntime:reportRendererError', (_event, data: unknown) => {
    if (!isRecord(data) || typeof data.message !== 'string' || !data.message.trim()) return { success: false };
    logAppEvent('error', 'Renderer reported an error', {
      message: truncateText(data.message, 2_000),
      stack: typeof data.stack === 'string' ? truncateText(data.stack, 8_000) : undefined,
      source: typeof data.source === 'string' ? truncateText(data.source, 256) : undefined,
    });
    return { success: true };
  });

  ipcMain.handle('settings:getTheme', () => assistantTilePreferences.theme);

  ipcMain.handle('assistantControl:getSnapshot', async () => {
    if (!assistantControlService) throw new Error('助手控制服务未初始化');
    return assistantControlService.refresh(new Date(), false);
  });

  ipcMain.handle('assistantControl:updateSettings', async (_event, patch: unknown) => {
    if (!assistantControlService) throw new Error('助手控制服务未初始化');
    if (!isRecord(patch) || !jsonByteLengthWithin(patch, 64 * 1024)) {
      throw new Error('助手设置补丁无效或超过 64 KB 限制');
    }
    const snapshot = await assistantControlService.updateSettings(patch);
    if (Object.prototype.hasOwnProperty.call(patch, 'globalShortcut')) {
      registerAssistantGlobalShortcut(snapshot.settings.globalShortcut);
      return assistantControlService.refresh(new Date(), false);
    }
    return snapshot;
  });

  ipcMain.handle('assistantControl:snooze', async (_event, request: unknown): Promise<AssistantReminderMutationResult> => {
    if (!assistantControlService) throw new Error('助手控制服务未初始化');
    try {
      if (!isRecord(request)) throw new Error('稍后提醒参数无效');
      const snapshot = await assistantControlService.snooze(request.reminderId, request.minutes);
      return { success: true, snapshot };
    } catch (error: any) {
      return {
        success: false,
        error: error?.message || '设置稍后提醒失败',
        snapshot: await assistantControlService.refresh(new Date(), false),
      };
    }
  });

  ipcMain.handle('assistantControl:dismissReminder', async (_event, reminderId: unknown): Promise<AssistantReminderMutationResult> => {
    if (!assistantControlService) throw new Error('助手控制服务未初始化');
    try {
      const snapshot = await assistantControlService.dismiss(reminderId);
      return { success: true, snapshot };
    } catch (error: any) {
      return {
        success: false,
        error: error?.message || '忽略提醒失败',
        snapshot: await assistantControlService.refresh(new Date(), false),
      };
    }
  });

  ipcMain.handle('assistantControl:executeReminderAction', async (_event, request: unknown): Promise<AssistantReminderActionResult> => {
    if (!assistantControlService || !assistantExecutionService) throw new Error('助手执行服务未初始化');
    const fallbackSnapshot = () => assistantControlService!.refresh(new Date(), false);
    if (!isRecord(request)
      || !jsonByteLengthWithin(request, 4 * 1024)
      || !isSafeIdentifier(request.reminderId, 96)
      || !['complete', 'open-target', 'show-source'].includes(String(request.action))) {
      return { success: false, error: '提醒操作参数无效', snapshot: await fallbackSnapshot() };
    }
    const item = await assistantControlService.findReminder(request.reminderId);
    if (!item) return { success: false, error: '提醒已过期或对应事项已变化', snapshot: await fallbackSnapshot() };
    const action = request.action as AssistantReminderAction;
    const outcome = await assistantExecutionService.executeReminder(item, action);
    const operation = action === 'complete'
      ? 'complete-action'
      : action === 'open-target' ? 'open-action-target' : 'show-source';
    const recordedSnapshot = await recordAssistantExecution(operation, outcome.success, {
      source: item.source,
      sourceId: item.sourceId,
      failureCode: outcome.failureCode,
    });
    return {
      success: outcome.success,
      error: outcome.error,
      navigation: outcome.navigation,
      snapshot: recordedSnapshot || await fallbackSnapshot(),
    };
  });

  ipcMain.handle('assistantControl:executeQuickAction', async (_event, action: unknown) => {
    if (action !== 'codex' && action !== 'entertainment') return { success: false, error: '未知快捷动作' };
    return executeAssistantQuickAction(action);
  });

  ipcMain.handle('quickLaunch:getSnapshot', () => buildQuickLaunchSnapshot());

  ipcMain.handle('quickLaunch:execute', (_event, itemId: unknown) => executeQuickLaunchItem(itemId));

  ipcMain.handle('settings:openSection', (_event, section: unknown) => {
    if (section !== 'agenda' && section !== 'assistant') {
      return { success: false, error: '未知的设置页面' };
    }
    openSettingsWindow(section);
    return { success: true };
  });

  ipcMain.handle('agenda:getSnapshot', async (_event, options?: { upcomingCount?: number }) => {
    if (!agendaService) {
      return { generatedAt: new Date().toISOString(), next: null, upcoming: [], hidden: [], warnings: ['日程服务未初始化'] };
    }
    const requestedCount = isRecord(options) ? Number(options.upcomingCount) : 5;
    const upcomingCount = Number.isFinite(requestedCount)
      ? Math.max(1, Math.min(AGENDA_OVERVIEW_ITEM_LIMIT, requestedCount))
      : 5;
    return agendaService.getSnapshot(new Date(), upcomingCount);
  });

  ipcMain.handle('agenda:updateItem', async (_event, request: unknown): Promise<AgendaItemMutationResult> => {
    if (!agendaService) throw new Error('日程服务未初始化');
    const result = await agendaService.updateItem(request);
    await assistantControlService?.refresh(new Date(), false);
    return result;
  });

  ipcMain.handle('agenda:setItemHidden', async (
    _event,
    itemId: unknown,
    hidden: unknown,
  ): Promise<AgendaItemMutationResult> => {
    if (!agendaService) throw new Error('日程服务未初始化');
    const result = await agendaService.setItemHidden(itemId, hidden);
    await assistantControlService?.refresh(new Date(), false);
    return result;
  });

  ipcMain.handle('agenda:resetItem', async (_event, itemId: unknown): Promise<AgendaItemMutationResult> => {
    if (!agendaService) throw new Error('日程服务未初始化');
    const result = await agendaService.resetItem(itemId);
    await assistantControlService?.refresh(new Date(), false);
    return result;
  });

  ipcMain.handle('agenda:getManualEvents', (): ManualAgendaEventsSnapshot => {
    if (!agendaService) throw new Error('日程服务未初始化');
    return agendaService.getManualEventsSnapshot();
  });

  ipcMain.handle('agenda:createManualEvent', async (
    _event,
    request: unknown,
  ): Promise<ManualAgendaEventMutationResult> => {
    if (!agendaService) throw new Error('日程服务未初始化');
    if (!isRecord(request) || !jsonByteLengthWithin(request, 32 * 1024)) {
      throw new Error('人工日程参数无效或超过 32 KB 限制');
    }
    const result = await agendaService.createManualEvent(
      request as unknown as CreateManualAgendaEventRequest,
    );
    await assistantControlService?.refresh(new Date(), false);
    assistantBriefAutoSync?.notifyLocalChange();
    return result;
  });

  ipcMain.handle('agenda:updateManualEvent', async (
    _event,
    request: unknown,
  ): Promise<ManualAgendaEventMutationResult> => {
    if (!agendaService) throw new Error('日程服务未初始化');
    if (!isRecord(request) || !jsonByteLengthWithin(request, 32 * 1024)) {
      throw new Error('人工日程参数无效或超过 32 KB 限制');
    }
    const result = await agendaService.updateManualEvent(
      request as unknown as UpdateManualAgendaEventRequest,
    );
    await assistantControlService?.refresh(new Date(), false);
    assistantBriefAutoSync?.notifyLocalChange();
    return result;
  });

  ipcMain.handle('agenda:deleteManualEvent', async (
    _event,
    eventId: unknown,
  ): Promise<ManualAgendaEventMutationResult> => {
    if (!agendaService) throw new Error('日程服务未初始化');
    if (typeof eventId !== 'string' || eventId.length > 96) {
      throw new Error('人工日程 ID 无效');
    }
    const result = await agendaService.deleteManualEvent(eventId);
    await assistantControlService?.refresh(new Date(), false);
    assistantBriefAutoSync?.notifyLocalChange();
    return result;
  });

  ipcMain.handle('assistantAction:getSnapshot', (_event, options?: AssistantActionSnapshotOptions) => {
    if (!assistantActionService) throw new Error('行动收件箱未初始化');
    const requestedLimit = isRecord(options) ? Number(options.limit) : undefined;
    return assistantActionService.getSnapshot({
      includeCompleted: isRecord(options) && options.includeCompleted === true,
      includeDismissed: isRecord(options) && options.includeDismissed === true,
      limit: Number.isFinite(requestedLimit) ? requestedLimit : undefined,
    });
  });

  ipcMain.handle('assistantAction:query', (_event, request: unknown) => {
    if (!assistantActionService) throw new Error('事项服务未初始化');
    return assistantActionService.queryActions(request);
  });

  ipcMain.handle('assistantAction:batchUpdate', (_event, request: unknown) => {
    if (!assistantActionService) throw new Error('事项服务未初始化');
    return assistantActionService.batchUpdate(request);
  });

  ipcMain.handle('assistantAction:create', (_event, request: unknown) => {
    if (!assistantActionService) throw new Error('行动收件箱未初始化');
    return assistantActionService.createAction(request);
  });

  ipcMain.handle('assistantAction:update', async (_event, request: unknown) => {
    if (!assistantActionService) throw new Error('行动收件箱未初始化');
    const previous = isRecord(request) ? assistantActionService.getActionById(request.id) : null;
    const result = assistantActionService.updateAction(request);
    if (isRecord(request) && request.status === 'done' && previous?.status === 'open') {
      await recordAssistantExecution('complete-action', true, { source: 'action', sourceId: result.action.id });
    }
    return result;
  });

  ipcMain.handle('assistantAction:updateFocus', (_event, request: unknown) => {
    if (!assistantActionService) throw new Error('行动收件箱未初始化');
    return assistantActionService.updateFocus(request);
  });

  ipcMain.handle('assistantAction:openTarget', async (_event, actionId: unknown): Promise<AssistantActionTargetOpenResult> => {
    if (!assistantExecutionService) return { success: false, error: '助手执行服务未初始化' };
    if (!isSafeIdentifier(actionId, 128)) return { success: false, error: '行动 ID 无效' };
    const result = await assistantExecutionService.openActionTarget(actionId);
    await recordAssistantExecution('open-action-target', result.success, {
      source: 'action',
      sourceId: actionId,
      failureCode: result.failureCode,
    });
    return { success: result.success, error: result.error };
  });

  ipcMain.handle('assistantBrief:getSnapshot', (_event, options?: AssistantBriefSnapshotOptions) => {
    if (!assistantBriefService) throw new Error('今日简报服务未初始化');
    return assistantBriefService.getSnapshot(options);
  });

  ipcMain.handle('assistantBrief:export', async (_event, options?: AssistantBriefSnapshotOptions): Promise<AssistantBriefExportResult> => {
    if (!assistantBriefService) return { success: false, error: '今日简报服务未初始化' };
    try {
      const snapshot = await assistantBriefService.getSnapshot(options);
      const timestamp = snapshot.generatedAt.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z').replace('T', '-');
      const result = await dialog.showSaveDialog({
        title: '导出今日简报设备投影',
        defaultPath: path.join(app.getPath('documents'), `desktop-console-brief-${timestamp}.json`),
        filters: [{ name: 'JSON 快照', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePath) return { success: false, cancelled: true };
      fs.writeFileSync(result.filePath, JSON.stringify(snapshot, null, 2), 'utf8');
      return { success: true, filePath: result.filePath };
    } catch (error: any) {
      return { success: false, error: error?.message || '导出今日简报失败' };
    }
  });

  ipcMain.handle('assistantBrief:getRelayStatus', (): AssistantBriefRelayStatus => {
    if (!assistantBriefRelay) {
      return { enabled: false, configured: false, state: 'disabled', pending: false };
    }
    return assistantBriefRelay.getStatus();
  });

  ipcMain.handle('assistantBrief:getAutoSyncStatus', (): AssistantBriefAutoSyncStatus => {
    return assistantBriefAutoSync?.getStatus() || disabledAssistantBriefAutoSyncStatus();
  });

  ipcMain.handle('assistantBrief:setAutoSyncPaused', async (_event, paused: unknown): Promise<AssistantBriefAutoSyncMutationResult> => {
    if (!assistantBriefAutoSync) {
      return { success: false, error: '自动同步服务未初始化', status: disabledAssistantBriefAutoSyncStatus() };
    }
    if (typeof paused !== 'boolean') {
      return { success: false, error: '自动同步暂停参数无效', status: assistantBriefAutoSync.getStatus() };
    }
    return assistantBriefAutoSync.setPaused(paused);
  });

  ipcMain.handle('assistantBrief:publish', async (_event, options?: AssistantBriefSnapshotOptions): Promise<AssistantBriefPublishResult> => {
    if (!assistantBriefService || !assistantBriefRelay) {
      const status = assistantBriefRelay?.getStatus() || { enabled: false, configured: false, state: 'disabled' as const, pending: false };
      return { success: false, error: '设备简报发布服务未初始化', status };
    }
    try {
      const snapshot = await assistantBriefService.getSnapshot(options);
      const result = await assistantBriefRelay.publish(snapshot);
      assistantBriefAutoSync?.recordManualPublish(snapshot, result);
      return result;
    } catch (error: any) {
      return {
        success: false,
        error: error?.message || '生成设备简报失败',
        status: assistantBriefRelay.getStatus(),
      };
    }
  });

  ipcMain.handle('assistantDevice:getRegistry', async (): Promise<AssistantDeviceRegistrySnapshot> => {
    if (!assistantDeviceService) {
      return { enabled: false, configured: false, state: 'disabled', devices: [], error: '设备管理服务未初始化' };
    }
    return assistantDeviceService.getSnapshot();
  });

  ipcMain.handle('assistantDevice:register', async (_event, request: unknown): Promise<AssistantDeviceMutationResult> => {
    if (!assistantDeviceService) {
      return {
        success: false,
        error: '设备管理服务未初始化',
        snapshot: { enabled: false, configured: false, state: 'disabled', devices: [] },
      };
    }
    if (!isRecord(request) || !jsonByteLengthWithin(request, 4 * 1024)) {
      return { success: false, error: '设备注册参数无效', snapshot: assistantDeviceService.getCachedSnapshot() };
    }
    return assistantDeviceService.register(request as unknown as RegisterAssistantDeviceRequest);
  });

  ipcMain.handle('assistantDevice:reissue', async (_event, request: unknown): Promise<AssistantDeviceMutationResult> => {
    if (!assistantDeviceService) {
      return {
        success: false,
        error: '设备管理服务未初始化',
        snapshot: { enabled: false, configured: false, state: 'disabled', devices: [] },
      };
    }
    if (!isRecord(request) || !jsonByteLengthWithin(request, 4 * 1024)) {
      return { success: false, error: '设备凭据签发参数无效', snapshot: assistantDeviceService.getCachedSnapshot() };
    }
    return assistantDeviceService.reissue(request as unknown as ReissueAssistantDeviceCredentialRequest);
  });

  ipcMain.handle('assistantDevice:revoke', async (_event, deviceId: unknown): Promise<AssistantDeviceMutationResult> => {
    if (!assistantDeviceService) {
      return {
        success: false,
        error: '设备管理服务未初始化',
        snapshot: { enabled: false, configured: false, state: 'disabled', devices: [] },
      };
    }
    return assistantDeviceService.revoke(deviceId);
  });

  ipcMain.handle('assistantDevice:copyCredential', (_event, token: unknown) => {
    if (typeof token !== 'string' || !ASSISTANT_DEVICE_TOKEN_PATTERN.test(token)) {
      return { success: false, error: '设备凭据格式无效' };
    }
    clipboard.writeText(token);
    return { success: true };
  });

  ipcMain.handle('qqRuntime:getStatus', async () => {
    if (!qqRuntimeManager) throw new Error('QQ 运行时未初始化');
    return qqRuntimeManager.refreshStatus();
  });

  ipcMain.handle('qqRuntime:switchMode', async (_event, data: unknown) => {
    if (!isRecord(data) || (data.target !== 'personal' && data.target !== 'bot')) {
      return invalidQQRuntimeResult('无效的 QQ 模式切换目标');
    }
    return switchManagedQQRuntime(data.target, data.force === true);
  });

  ipcMain.handle('aggregation:getSnapshot', (_event, options?: AggregationSnapshotOptions) => {
    if (!informationAggregationService) throw new Error('信息聚合服务未初始化');
    return informationAggregationService.getSnapshot(aggregationOptions(options));
  });

  ipcMain.handle('aggregation:refresh', async (_event, options?: AggregationSnapshotOptions) => {
    if (!informationAggregationService) throw new Error('信息聚合服务未初始化');
    return informationAggregationService.syncNow(aggregationOptions(options));
  });

  ipcMain.handle('aggregation:setFeedback', (_event, request: AggregationFeedbackRequest) => {
    if (!informationAggregationService) throw new Error('信息聚合服务未初始化');
    if (!isRecord(request) || typeof request.topicId !== 'string' || !request.topicId.trim()
      || !['interested', 'ignored', 'clear'].includes(String(request.feedback))) {
      throw new Error('无效的聚合反馈请求');
    }
    return informationAggregationService.setFeedback({
      ...aggregationOptions(request),
      topicId: request.topicId,
      feedback: request.feedback,
    });
  });

  ipcMain.handle('configuration:getSnapshot', async (_event, options?: ConfigurationSnapshotOptions) => {
    return getConfigurationDiagnostics({ probeRuntime: isRecord(options) && options.probeRuntime === true });
  });

  ipcMain.handle('configuration:pickPath', async (
    event,
    kind: unknown,
  ): Promise<ConfigurationPathPickerResult> => {
    const allowedKinds = new Set<ConfigurationPathKind>([
      'schedule-file',
      'executable',
      'shortcut',
      'script',
      'directory',
    ]);
    if (typeof kind !== 'string' || !allowedKinds.has(kind as ConfigurationPathKind)) {
      return { success: false, error: '未知的路径选择类型' };
    }
    const selectedKind = kind as ConfigurationPathKind;
    const options: Electron.OpenDialogOptions = {
      title: selectedKind === 'directory' ? '选择目录' : '选择文件',
      properties: selectedKind === 'directory' ? ['openDirectory'] : ['openFile'],
      filters: selectedKind === 'schedule-file'
        ? [{ name: '旧版时间表文件', extensions: ['xls'] }]
        : selectedKind === 'executable'
          ? [{ name: '可执行文件', extensions: ['exe'] }]
          : selectedKind === 'shortcut'
            ? [{ name: '程序或快捷方式', extensions: ['exe', 'lnk'] }]
            : selectedKind === 'script'
              ? [{ name: '脚本或程序', extensions: ['bat', 'cmd', 'exe'] }]
              : undefined,
    };
    try {
      const parent = BrowserWindow.fromWebContents(event.sender);
      const result = parent
        ? await dialog.showOpenDialog(parent, options)
        : await dialog.showOpenDialog(options);
      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, cancelled: true };
      }
      return { success: true, path: result.filePaths[0] };
    } catch (error: any) {
      return { success: false, error: error?.message || '无法选择路径' };
    }
  });

  ipcMain.handle('configuration:testConnection', async (
    _event,
    kind: unknown,
    draft: unknown,
  ): Promise<ConfigurationConnectionTestResult> => {
    if (!['agenda', 'qq', 'relay'].includes(String(kind))) {
      throw new Error('未知的连接检查类型');
    }
    const selectedKind = kind as ConfigurationConnectionKind;
    if (!isRecord(draft) || !jsonByteLengthWithin(draft, 1024 * 1024)) {
      return connectionTestResult(
        selectedKind,
        false,
        'blocked',
        '配置草稿无效或超过 1 MB 限制',
        [],
        selectedKind === 'qq'
          ? 'localhost-only'
          : selectedKind === 'relay' ? 'configured-endpoint' : 'none',
      );
    }
    try {
      return await testConfigurationConnection(
        selectedKind,
        draft as unknown as PersonalConfigDraft,
      );
    } catch (error: any) {
      return connectionTestResult(
        selectedKind,
        false,
        'blocked',
        '检查未通过',
        [error?.message || '未知错误'],
        selectedKind === 'qq'
          ? 'localhost-only'
          : selectedKind === 'relay' ? 'configured-endpoint' : 'none',
      );
    }
  });

  ipcMain.handle('configuration:save', async (_event, draft: unknown): Promise<SavePersonalConfigResult> => {
    try {
      if (!isRecord(draft) || !jsonByteLengthWithin(draft, 1024 * 1024)) {
        throw new Error('个人配置数据无效或超过 1 MB 限制');
      }
      if (qqRuntimeManager?.getCachedStatus().transitioning) {
        throw new Error('QQ 运行模式正在切换，请等待切换完成后再保存');
      }
      if (informationAggregationService?.getSnapshot({ limit: 1 }).state === 'syncing') {
        throw new Error('信息来源正在同步，请等待本次同步完成后再保存');
      }
      const normalized = normalizePersonalConfigDraft(draft as unknown as PersonalConfigDraft, loadedPersonalConfig?.config);
      const validationWarnings = validatePersonalConfig(normalized);
      if (validationWarnings.length > 0) {
        throw new Error('配置校验未通过：' + validationWarnings.join('；'));
      }
      const saved = savePersonalConfigFile(
        app.getPath('userData'),
        normalized,
        loadedPersonalConfig?.sourcePath,
      );
      await applyLoadedPersonalConfiguration(saved);
      const snapshot = await getConfigurationDiagnostics();
      return { success: true, snapshot, restartRequired: false };
    } catch (error: any) {
      const snapshot = await getConfigurationDiagnostics();
      return {
        success: false,
        error: error?.message || '保存个人配置失败',
        snapshot,
        restartRequired: false,
      };
    }
  });

  ipcMain.handle('configuration:reveal', async () => {
    try {
      const sourcePath = loadedPersonalConfig?.sourcePath;
      if (sourcePath && fs.existsSync(sourcePath)) {
        shell.showItemInFolder(sourcePath);
        return { success: true };
      }
      const error = await shell.openPath(app.getPath('userData'));
      return error ? { success: false, error } : { success: true };
    } catch (error: any) {
      return { success: false, error: error?.message || '无法打开配置位置' };
    }
  });

  ipcMain.handle('aggregationSimulator:getDefaults', () => {
    return createAggregationSimulationDefaults(loadedPersonalConfig?.config.informationAggregation);
  });

  ipcMain.handle('aggregationSimulator:run', (_event, request: unknown) => {
    if (!isRecord(request) || !jsonByteLengthWithin(request, 2 * 1024 * 1024)) {
      throw new Error('聚合模拟请求无效或超过 2 MB 限制');
    }
    return runAggregationSimulation(request as unknown as AggregationSimulationRequest);
  });

  ipcMain.handle('aggregationSimulator:importSource', async () => {
    try {
      const result = await dialog.showOpenDialog({
        title: '导入聚合模拟数据',
        filters: [
          { name: '模拟数据', extensions: ['txt', 'log', 'json'] },
          { name: '所有文件', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });
      if (result.canceled || result.filePaths.length === 0) return { success: false, cancelled: true };
      const filePath = result.filePaths[0];
      const stat = fs.statSync(filePath);
      if (stat.size > 1024 * 1024) return { success: false, error: '文件过大，最多允许 1 MB' };
      return {
        success: true,
        sourceName: path.basename(filePath),
        sourceText: fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''),
      };
    } catch (error: any) {
      return { success: false, error: error?.message || '导入模拟数据失败' };
    }
  });

  ipcMain.handle('aggregationSimulator:export', async (_event, data: unknown) => {
    try {
      if (!isRecord(data) || !jsonByteLengthWithin(data, 5 * 1024 * 1024)) {
        return { success: false, error: '导出数据无效或超过 5 MB 限制' };
      }
      const date = new Date().toISOString().slice(0, 10);
      const result = await dialog.showSaveDialog({
        title: '导出聚合模拟结果',
        defaultPath: path.join(app.getPath('documents'), `aggregation-simulation-${date}.json`),
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (result.canceled || !result.filePath) return { success: false, cancelled: true };
      fs.writeFileSync(result.filePath, `${JSON.stringify(data as unknown as AggregationSimulationExport, null, 2)}\n`, 'utf8');
      return { success: true, filePath: result.filePath };
    } catch (error: any) {
      return { success: false, error: error?.message || '导出模拟结果失败' };
    }
  });

  // System monitor: start/stop on demand from renderer
  ipcMain.handle('monitor:start', () => {
    const hasWindow = BrowserWindow.getAllWindows().some(w => !w.isDestroyed());
    if (hasWindow) startSystemMonitor(3000);
    return { success: true };
  });
  ipcMain.handle('monitor:stop', () => {
    stopSystemMonitor();
    return { success: true };
  });

  // QQ Bridge IPC
  ipcMain.handle('qq:start', async (_event, config: unknown) => {
    try {
      const requested = isRecord(config) && typeof config.napcatApiUrl === 'string'
        ? { napcatApiUrl: config.napcatApiUrl }
        : undefined;
      const bridgeConfig = await resolveQQBridgeConfig(requested);
      startQQBridge(bridgeConfig);
      qqBridgeRunning = true;
      return { success: true, napcatApiUrl: bridgeConfig.napcatApiUrl };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('qq:stop', () => {
    stopQQBridge();
    qqBridgeRunning = false;
    return { success: true };
  });

  ipcMain.handle('qq:status', () => {
    return { running: qqBridgeRunning };
  });

  // 发送消息
  ipcMain.handle('qq:send', async (_event, data: unknown) => {
    try {
      if (!isRecord(data) || (data.type !== 'group' && data.type !== 'private')
        || !Number.isSafeInteger(Number(data.id)) || Number(data.id) <= 0
        || typeof data.content !== 'string' || !data.content.trim() || data.content.length > 10000) {
        return { status: 'failed', error: '无效的 QQ 消息参数' };
      }
      const result = await sendMessage(data.type, Number(data.id), data.content);
      return result;
    } catch (e: any) {
      return { status: 'failed', error: e.message };
    }
  });

  // 代理下载图片：每次跳转均校验公网地址，并限制协议、类型、体积与耗时。
  ipcMain.handle('qq:proxyImage', async (_event, url: unknown) => {
    try {
      return await fetchImageAsDataUrl(url);
    } catch (e: any) {
      console.error('[QQ Bridge] proxy image error:', e.message);
      return '';
    }
  });

  // ===== 图片操作 =====
  ipcMain.handle('image:save', async (_event, data: unknown) => {
    try {
      if (!isRecord(data)) return { success: false, error: '图片数据无效' };
      const parsed = parseImageDataUrl(data.dataUrl);
      if (!parsed) return { success: false, error: '仅支持 10 MB 以内的 PNG/JPEG/GIF/WebP/BMP/AVIF/ICO 图片' };
      const defaultName = `image_${Date.now()}.${parsed.extension}`;

      const result = await dialog.showSaveDialog({
        title: '保存图片',
        defaultPath: path.join(app.getPath('pictures'), defaultName),
        filters: [
          { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, cancelled: true };
      }

      fs.writeFileSync(result.filePath, parsed.buffer, { mode: 0o600 });

      if (data.openFolder === true) {
        shell.showItemInFolder(result.filePath);
      }

      return { success: true, filePath: result.filePath, filename: path.basename(result.filePath) };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ===== 日历 ICS 操作 =====
  ipcMain.handle('calendar:importICS', async () => {
    try {
      const fs = require('fs');
      const result = await dialog.showOpenDialog({
        title: '导入 ICS 文件',
        filters: [
          { name: 'iCalendar', extensions: ['ics'] },
          { name: '所有文件', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, cancelled: true };
      }

      const selectedPath = result.filePaths[0];
      const stat = fs.statSync(selectedPath);
      if (!stat.isFile() || stat.size > 5 * 1024 * 1024) {
        return { success: false, error: 'ICS 文件必须是 5 MB 以内的普通文件' };
      }
      const content = fs.readFileSync(selectedPath, 'utf-8');
      return { success: true, content, filePath: result.filePaths[0] };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('calendar:exportICS', async (_event, content: unknown) => {
    try {
      if (typeof content !== 'string' || !content.startsWith('BEGIN:VCALENDAR')
        || Buffer.byteLength(content, 'utf8') > 5 * 1024 * 1024) {
        return { success: false, error: 'ICS 内容无效或超过 5 MB 限制' };
      }
      const fs = require('fs');
      const pathMod = require('path');
      const defaultName = `calendar_${new Date().toISOString().slice(0, 10)}.ics`;

      const result = await dialog.showSaveDialog({
        title: '导出 ICS 文件',
        defaultPath: pathMod.join(app.getPath('documents'), defaultName),
        filters: [
          { name: 'iCalendar', extensions: ['ics'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, cancelled: true };
      }

      fs.writeFileSync(result.filePath, content, 'utf-8');
      return { success: true, filePath: result.filePath };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ===== 快捷启动 =====
  ipcMain.handle('launcher:exec', async (_event, target: unknown) => {
    try {
      if (typeof target !== 'string' || !target.trim() || target.length > 4096 || target.includes('\0')) {
        return { success: false, error: '启动目标无效' };
      }
      // URL: 用默认浏览器打开
      if (/^https?:\/\//i.test(target)) {
        const normalizedUrl = normalizeHttpUrl(target);
        if (!normalizedUrl) return { success: false, error: '仅允许 HTTP 或 HTTPS URL' };
        await shell.openExternal(normalizedUrl);
        return { success: true };
      }
      // 文件路径: 用系统默认方式打开 (exe, bat, lnk, etc.)
      const resolved = path.resolve(target);
      const err = await shell.openPath(resolved);
      if (err) return { success: false, error: err };
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('launcher:getIcon', async (_event, filePath: unknown) => {
    try {
      if (typeof filePath !== 'string' || !filePath.trim() || filePath.length > 4096 || filePath.includes('\0')) {
        return { success: false, error: 'File path is invalid' };
      }
      const resolved = path.resolve(filePath);
      if (!fs.existsSync(resolved)) return { success: false, error: 'File not found' };
      // .lnk 快捷方式：解析目标路径，从目标获取图标
      let iconTarget = resolved;
      if (resolved.toLowerCase().endsWith('.lnk')) {
        try {
          const shortcut = shell.readShortcutLink(resolved);
          if (shortcut.target && fs.existsSync(shortcut.target)) {
            iconTarget = shortcut.target;
          }
        } catch { /* 解析失败则用原文件 */ }
      }
      const icon = await app.getFileIcon(iconTarget, { size: 'large' });
      const dataUrl = icon.toDataURL();
      return { success: true, dataUrl };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('launcher:getFileInfo', async (_event, filePath: unknown) => {
    try {
      if (typeof filePath !== 'string' || !filePath.trim() || filePath.length > 4096 || filePath.includes('\0')) {
        return { success: false, error: 'File path is invalid' };
      }
      const resolved = path.resolve(filePath);
      if (!fs.existsSync(resolved)) return { success: false, error: 'File not found' };
      let iconTarget = resolved;
      let displayName = path.basename(resolved, path.extname(resolved));
      if (resolved.toLowerCase().endsWith('.lnk')) {
        try {
          const shortcut = shell.readShortcutLink(resolved);
          if (shortcut.target && fs.existsSync(shortcut.target)) {
            iconTarget = shortcut.target;
          }
        } catch { /* ignore */ }
      }
      const icon = await app.getFileIcon(iconTarget, { size: 'large' });
      return { success: true, name: displayName, dataUrl: icon.toDataURL() };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('launcher:pickFile', async () => {
    try {
      const result = await dialog.showOpenDialog({
        title: '选择程序或快捷方式',
        filters: [
          { name: '可执行文件', extensions: ['exe', 'bat', 'cmd', 'lnk', 'url'] },
          { name: '所有文件', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, cancelled: true };
      }
      const fp = result.filePaths[0];
      let iconTarget = fp;
      const displayName = path.basename(fp, path.extname(fp));
      // .lnk: 解析目标以获取正确图标
      if (fp.toLowerCase().endsWith('.lnk')) {
        try {
          const shortcut = shell.readShortcutLink(fp);
          if (shortcut.target && fs.existsSync(shortcut.target)) {
            iconTarget = shortcut.target;
          }
        } catch { /* ignore */ }
      }
      const icon = await app.getFileIcon(iconTarget, { size: 'large' });
      return { success: true, filePath: fp, name: displayName, dataUrl: icon.toDataURL() };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ===== 任务计划 =====
  ipcMain.handle('task:startScheduler', (_event, data: unknown) => {
    try {
      if (!isRecord(data) || typeof data.ownerId !== 'string' || !Array.isArray(data.tasks)) {
        return { success: false, error: '任务计划请求无效' };
      }
      startScheduler(data.ownerId, data.tasks);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('task:stopScheduler', (_event, ownerId: unknown) => {
    if (!isSafeIdentifier(ownerId)) return { success: false, error: '任务磁贴 ID 无效' };
    stopScheduler(ownerId);
    return { success: true };
  });

  ipcMain.handle('task:updateTasks', (_event, data: unknown) => {
    try {
      if (!isRecord(data) || typeof data.ownerId !== 'string' || !Array.isArray(data.tasks)) {
        return { success: false, error: '任务计划请求无效' };
      }
      updateSchedulerTasks(data.ownerId, data.tasks);
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error?.message || '更新任务失败' };
    }
  });

  ipcMain.handle('task:runNow', async (_event, taskId: unknown) => {
    try {
      if (!isSafeIdentifier(taskId)) return { success: false, error: '任务 ID 无效' };
      const result = await runTaskNow(taskId);
      return result;
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('task:kill', (_event, taskId: unknown) => {
    return { success: isSafeIdentifier(taskId) && killTask(taskId) };
  });

  ipcMain.handle('task:getLogs', (_event, data: unknown) => {
    if (!isRecord(data)) return [];
    const taskId = isSafeIdentifier(data.taskId) ? data.taskId : undefined;
    const limit = Number.isFinite(Number(data.limit)) ? Number(data.limit) : undefined;
    return getTaskLogs(taskId, limit);
  });

  // 跨磁贴通信：任务计划 → 日程/快捷启动
  ipcMain.handle('crossWidget:addCalendarEvent', (_event, eventData: unknown) => {
    if (!isRecord(eventData) || !isSafeIdentifier(eventData.id)
      || typeof eventData.title !== 'string' || eventData.title.length > 200
      || !jsonByteLengthWithin(eventData, 64 * 1024)) {
      return { success: false, error: '跨磁贴日程数据无效' };
    }
    // 广播给渲染进程，由 App.tsx 处理注入
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('cross-widget-event', { type: 'addCalendarEvent', data: eventData });
      }
    }
    return { success: true };
  });

  ipcMain.handle('crossWidget:addLauncherItem', (_event, itemData: unknown) => {
    if (!isRecord(itemData) || !isSafeIdentifier(itemData.id)
      || typeof itemData.label !== 'string' || itemData.label.length > 200
      || typeof itemData.target !== 'string' || itemData.target.length > 4096
      || !jsonByteLengthWithin(itemData, 256 * 1024)) {
      return { success: false, error: '跨磁贴启动项数据无效' };
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('cross-widget-event', { type: 'addLauncherItem', data: itemData });
      }
    }
    return { success: true };
  });

  // ===== 系统通知 =====
  ipcMain.handle('notification:show', (_event, data: unknown) => {
    try {
      if (!isRecord(data) || typeof data.title !== 'string' || typeof data.body !== 'string'
        || !data.title.trim() || data.title.length > 200 || data.body.length > 2000) {
        return { success: false, error: 'Notification content is invalid' };
      }
      if (!Notification.isSupported()) {
        return { success: false, error: 'Notifications not supported' };
      }

      const key = `${data.title}\n${data.body}`;
      const now = Date.now();
      const lastShownAt = recentNotifications.get(key) || 0;
      if (now - lastShownAt < 5000) {
        return { success: true, deduplicated: true };
      }
      recentNotifications.set(key, now);
      if (recentNotifications.size > 100) {
        for (const [notificationKey, shownAt] of recentNotifications) {
          if (now - shownAt > 60000) recentNotifications.delete(notificationKey);
        }
      }

      const notification = new Notification({
        title: data.title,
        body: data.body,
        silent: false,
      });
      notification.show();
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('image:copyToClipboard', async (_event, dataUrl: unknown) => {
    try {
      const parsed = parseImageDataUrl(dataUrl);
      if (!parsed) return { success: false, error: 'Invalid or oversized image data' };
      const img = nativeImage.createFromBuffer(parsed.buffer);
      if (img.isEmpty()) {
        return { success: false, error: 'Invalid image data' };
      }
      const size = img.getSize();
      if (size.width <= 0 || size.height <= 0 || size.width > 16_384 || size.height > 16_384
        || size.width * size.height > 64_000_000) {
        return { success: false, error: 'Image dimensions exceed the safety limit' };
      }
      const clipboardItem = new ClipboardItem({
        [parsed.mimeType]: new Blob([parsed.buffer], { type: parsed.mimeType }),
      });
      await clipboard.write([clipboardItem]);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // 获取消息（轮询 NapCat API）
  ipcMain.handle('qq:getMessages', async (_event, data: unknown) => {
    try {
      if (!isRecord(data) || (data.type !== 'group' && data.type !== 'private')
        || !Number.isSafeInteger(Number(data.id)) || Number(data.id) <= 0) {
        return { messages: [], error: '无效的 QQ 消息查询参数' };
      }
      const count = Math.max(1, Math.min(200, Math.trunc(Number(data.count) || 20)));
      const messages = await pollMessages(data.type, Number(data.id), count);
      return { messages };
    } catch (e: any) {
      return { messages: [], error: e.message };
    }
  });

  // 默认在主显示器上创建窗口
  const primaryDisplay = screen.getPrimaryDisplay();
  activeDisplayIds.add(primaryDisplay.id);
  createWindowForDisplay(primaryDisplay);

  createTray();

  assistantControlService?.start();
  if (assistantControlService) {
    const initialAssistantSnapshot = await assistantControlService.refresh(new Date(), false);
    registerAssistantGlobalShortcut(initialAssistantSnapshot.settings.globalShortcut);
    if (assistantShortcutWarning) await assistantControlService.refresh(new Date(), false);
  }

  scheduleAutomaticBackup();

  // 注册全局快捷键 Ctrl+Shift+D 显示或隐藏面板
  if (!isolatedUserDataPath && !globalShortcut.register('Ctrl+Shift+D', togglePanel)) {
    desktopRuntimeWarnings.push('全局快捷键 Ctrl+Shift+D 注册失败，可能已被其他程序占用');
    logAppEvent('warning', 'Global shortcut registration failed', { accelerator: 'Ctrl+Shift+D' });
    broadcastDesktopRuntimeSnapshot();
  }

  // 监听显示器变化（插拔显示器）
  screen.on('display-added', () => buildTrayMenu());
  screen.on('display-removed', (_, display) => {
    const removedWindow = windows.get(display.id);
    const wasVisible = Boolean(removedWindow && !removedWindow.isDestroyed() && removedWindow.isVisible());
    activeDisplayIds.delete(display.id);
    if (removedWindow && wasVisible && activeDisplayIds.size === 0) {
      removedWindow.once('closed', () => {
        const primary = screen.getPrimaryDisplay();
        activeDisplayIds.add(primary.id);
        createWindowForDisplay(primary, true);
        buildTrayMenu();
      });
    }
    removeWindowForDisplay(display.id);
    buildTrayMenu();
  });
  screen.on('display-metrics-changed', (_event, display) => {
    fitAssistantTileWindowToDisplay(display);
    buildTrayMenu();
  });
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  if (automaticBackupTimer) clearTimeout(automaticBackupTimer);
  automaticBackupTimer = null;
  try {
    markDesktopRuntimeSessionClean(app.getPath('userData'), desktopRuntimeSession);
    logAppEvent('info', 'Application session ended cleanly');
  } catch (error) {
    logAppEvent('error', 'Failed to mark application session as clean', error);
  }
  globalShortcut.unregisterAll();
  informationAggregationService?.stop();
  assistantControlService?.stop();
  assistantBriefAutoSync?.stop();
  powerMonitor.removeListener('resume', refreshDesktopAfterResume);
  powerMonitor.removeListener('on-ac', notifyAssistantBriefAutoSyncEnvironmentChange);
  powerMonitor.removeListener('on-battery', notifyAssistantBriefAutoSyncEnvironmentChange);
  qqRuntimeManager?.stopMonitoring();
  stopScheduler();
  stopSystemMonitor(true);
  stopQQBridge();
});

app.on('window-all-closed', () => {
  // 桌面助手需要在没有面板窗口时继续驻留：托盘仍可恢复显示器窗口，
  // QQ 运行态监控与模式切换也应继续工作。真正退出只走托盘“退出”。
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    const primaryDisplay = screen.getPrimaryDisplay();
    activeDisplayIds.add(primaryDisplay.id);
    createWindowForDisplay(primaryDisplay, true);
  } else {
    showPanels();
  }
});
