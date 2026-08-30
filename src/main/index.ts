import { app, BrowserWindow, ClipboardItem, Tray, Menu, globalShortcut, nativeImage, screen, ipcMain, dialog, clipboard, shell, Notification, protocol } from 'electron';
import * as fs from 'fs';

import * as path from 'path';
import { registerStorageHandlers } from './storage';
import { startQQBridge, stopQQBridge, sendMessage, pollMessages, fetchGroupMessagesStrict } from './qq-bridge';
import { startScheduler, stopScheduler, updateSchedulerTasks, runTaskNow, getTaskLogs, killTask } from './task-scheduler';
import { PLUGIN_MODULE_SCHEME, registerPluginHandlers } from './plugin-loader';
import { AgendaService } from './agenda-service';
import { AssistantActionService } from './assistant-action-service';
import { AssistantBriefService } from './assistant-brief-service';
import { AssistantBriefRelay } from './assistant-brief-relay';
import { loadPersonalConfig, resolveBriefRelayConfig, savePersonalConfigFile } from './personal-config';
import type { LoadedPersonalConfig } from './personal-config';
import { QQRuntimeManager } from './qq-runtime-manager';
import { normalizeLoopbackHttpUrl } from './local-endpoint';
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
import {
  isRecord,
  isSafeIdentifier,
  jsonByteLengthWithin,
  normalizeHttpUrl,
  normalizeRendererDevServerUrl,
  parseImageDataUrl,
  truncateText,
} from './security-policy';
import type {
  AssistantActionSnapshot,
  AssistantActionSnapshotOptions,
  AssistantBriefExportResult,
  AssistantBriefPublishResult,
  AssistantBriefRelayStatus,
  AssistantBriefSnapshotOptions,
  AggregationFeedbackRequest,
  AggregationSimulationExport,
  AggregationSimulationRequest,
  AggregationSnapshot,
  AggregationSnapshotOptions,
  ConfigurationSnapshot,
  ConfigurationSnapshotOptions,
  PersonalConfigDraft,
  QQRuntimeStatus,
  QQRuntimeSwitchResult,
  SavePersonalConfigResult,
} from '../shared/types';

protocol.registerSchemesAsPrivileged([{
  scheme: PLUGIN_MODULE_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
    corsEnabled: true,
    codeCache: true,
  },
}]);

// GPU acceleration hints for transparent windows
app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.enableSandbox();

// 设置应用名称（用于系统通知标题）
app.setName('桌面小组件面板');
if (process.platform === 'win32') {
  app.setAppUserModelId('桌面小组件面板');
}

// 每个显示器对应一个窗口
const windows: Map<number, BrowserWindow> = new Map();
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();
let tray: Tray | null = null;
let isOnTop = false;
const recentNotifications: Map<string, number> = new Map();
let agendaService: AgendaService | null = null;
let assistantActionService: AssistantActionService | null = null;
let assistantBriefService: AssistantBriefService | null = null;
let assistantBriefRelay: AssistantBriefRelay | null = null;
let qqRuntimeManager: QQRuntimeManager | null = null;
let informationAggregationService: InformationAggregationService | null = null;
let loadedPersonalConfig: LoadedPersonalConfig | null = null;
let personalConfigRestartRequired = false;
let qqBridgeRunning = false;
// 记录哪些显示器被选中（用 display.id）
let activeDisplayIds: Set<number> = new Set();

app.on('second-instance', () => {
  const firstWindow = windows.values().next().value as BrowserWindow | undefined;
  if (!firstWindow || firstWindow.isDestroyed()) return;
  if (firstWindow.isMinimized()) firstWindow.restore();
  firstWindow.show();
  firstWindow.focus();
});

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
    case 'personal': return '个人 QQ';
    case 'bot': return 'Bot';
    case 'mixed': return '冲突：双端同时运行';
    case 'transitioning': return status.desiredMode === 'bot' ? '正在切到 Bot' : '正在切到个人 QQ';
    case 'error': return '错误';
    case 'unconfigured': return '未配置';
    default: return '已停止';
  }
}

function aggregationModeLabel(snapshot?: AggregationSnapshot): string {
  switch (snapshot?.state) {
    case 'unconfigured': return '待配置群号';
    case 'waiting_for_bot': return '等待 Bot';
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

async function getConfigurationDiagnostics(
  options: ConfigurationSnapshotOptions = {},
): Promise<ConfigurationSnapshot> {
  const loaded = loadedPersonalConfig || loadPersonalConfig(app.getPath('userData'));
  loadedPersonalConfig = loaded;
  const diagnosticAgendaService = personalConfigRestartRequired || !agendaService
    ? new AgendaService(loaded.config.agenda, app.getPath('userData'), loaded.warnings)
    : agendaService;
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
    restartRequired: personalConfigRestartRequired,
  });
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

function togglePanel() {
  if (windows.size === 0) return;
  isOnTop = !isOnTop;
  for (const win of windows.values()) {
    if (isOnTop) {
      win.setAlwaysOnTop(true, 'floating');
      win.focus();
    } else {
      win.setAlwaysOnTop(false);
      win.blur();
    }
  }
}

function createWindowForDisplay(display: Electron.Display) {
  // 如果该显示器已有窗口，跳过
  if (windows.has(display.id)) return;

  const { x, y, width, height } = display.bounds;

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    skipTaskbar: true,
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

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, targetUrl) => {
    if (targetUrl !== win.webContents.getURL()) event.preventDefault();
  });
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));

  const requestedDevServerUrl = process.env.VITE_DEV_SERVER_URL;
  const devServerUrl = normalizeRendererDevServerUrl(requestedDevServerUrl, app.isPackaged);
  if (requestedDevServerUrl && !devServerUrl) {
    console.error('[Security] ignored unsafe VITE_DEV_SERVER_URL; only unpackaged loopback HTTP is allowed');
  }
  if (devServerUrl) {
    const loadDevServer = () => {
      win.loadURL(devServerUrl).catch(() => {
        if (!win.isDestroyed()) setTimeout(loadDevServer, 500);
      });
    };
    loadDevServer();
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  win.setAlwaysOnTop(isOnTop, isOnTop ? 'floating' : undefined as any);

  win.on('closed', () => {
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

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '切换面板 (Ctrl+Shift+D)',
      click: togglePanel,
    },
    { type: 'separator' },
    { label: `QQ 模式：${qqModeLabel(runtimeStatus)}`, enabled: false },
    {
      label: '切换到个人 QQ',
      enabled: Boolean(qqRuntimeManager) && !runtimeStatus?.transitioning,
      click: () => {
        void switchManagedQQRuntime('personal').then((result) => {
          if (!result.success && Notification.isSupported()) {
            new Notification({ title: 'QQ 模式切换', body: result.error || '切换失败' }).show();
          }
        });
      },
    },
    {
      label: '切换到 Bot',
      enabled: Boolean(qqRuntimeManager) && !runtimeStatus?.transitioning,
      click: () => {
        void switchManagedQQRuntime('bot').then((result) => {
          if (!result.success && Notification.isSupported()) {
            const body = result.requiresForce
              ? 'QQ 未能正常退出，请在 QQ 磁贴中确认是否强制切换。'
              : (result.error || '切换失败');
            new Notification({ title: 'QQ 模式切换', body }).show();
          }
        });
      },
    },
    { type: 'separator' },
    { label: `群聊聚合：${aggregationModeLabel(aggregationSnapshot)}`, enabled: false },
    {
      label: '立即同步关注群',
      enabled: Boolean(informationAggregationService)
        && aggregationSnapshot?.state !== 'unconfigured'
        && aggregationSnapshot?.state !== 'waiting_for_bot'
        && aggregationSnapshot?.state !== 'syncing',
      click: () => {
        void informationAggregationService?.syncNow().then((snapshot) => {
          if (snapshot.state === 'error' && Notification.isSupported()) {
            new Notification({ title: '群聊聚合', body: snapshot.message || '同步失败' }).show();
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
  tray.setToolTip('Desktop Widget Panel');
  tray.on('click', togglePanel);
  buildTrayMenu();
}

app.whenReady().then(async () => {
  loadedPersonalConfig = loadPersonalConfig(app.getPath('userData'));
  agendaService = new AgendaService(
    loadedPersonalConfig.config.agenda,
    app.getPath('userData'),
    loadedPersonalConfig.warnings,
  );
  assistantActionService = new AssistantActionService(app.getPath('userData'));
  assistantActionService.on('snapshot', (snapshot: AssistantActionSnapshot) => {
    broadcastAssistantActionSnapshot(snapshot);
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
  assistantBriefRelay = new AssistantBriefRelay(
    resolveBriefRelayConfig(loadedPersonalConfig.config),
    app.getPath('userData'),
  );
  assistantBriefRelay.on('status', (status: AssistantBriefRelayStatus) => {
    broadcastAssistantBriefRelayStatus(status);
  });
  informationAggregationService.on('snapshot', (snapshot: AggregationSnapshot) => {
    broadcastAggregationSnapshot(snapshot);
    buildTrayMenu();
  });
  qqRuntimeManager.on('status', (status: QQRuntimeStatus) => {
    broadcastQQRuntimeStatus(status);
    informationAggregationService?.setRuntimeStatus(status);
    buildTrayMenu();
  });
  informationAggregationService.setRuntimeStatus(qqRuntimeManager.getCachedStatus());
  informationAggregationService.start();
  qqRuntimeManager.startMonitoring();

  registerStorageHandlers();
  registerPluginHandlers();

  ipcMain.handle('agenda:getSnapshot', async (_event, options?: { upcomingCount?: number }) => {
    if (!agendaService) {
      return { generatedAt: new Date().toISOString(), next: null, upcoming: [], warnings: ['日程服务未初始化'] };
    }
    const requestedCount = isRecord(options) ? Number(options.upcomingCount) : 5;
    const upcomingCount = Number.isFinite(requestedCount) ? Math.max(1, Math.min(20, requestedCount)) : 5;
    return agendaService.getSnapshot(new Date(), upcomingCount);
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

  ipcMain.handle('assistantAction:create', (_event, request: unknown) => {
    if (!assistantActionService) throw new Error('行动收件箱未初始化');
    return assistantActionService.createAction(request);
  });

  ipcMain.handle('assistantAction:update', (_event, request: unknown) => {
    if (!assistantActionService) throw new Error('行动收件箱未初始化');
    return assistantActionService.updateAction(request);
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

  ipcMain.handle('assistantBrief:publish', async (_event, options?: AssistantBriefSnapshotOptions): Promise<AssistantBriefPublishResult> => {
    if (!assistantBriefService || !assistantBriefRelay) {
      const status = assistantBriefRelay?.getStatus() || { enabled: false, configured: false, state: 'disabled' as const, pending: false };
      return { success: false, error: '设备简报发布服务未初始化', status };
    }
    try {
      const snapshot = await assistantBriefService.getSnapshot(options);
      return assistantBriefRelay.publish(snapshot);
    } catch (error: any) {
      return {
        success: false,
        error: error?.message || '生成设备简报失败',
        status: assistantBriefRelay.getStatus(),
      };
    }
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

  ipcMain.handle('configuration:save', async (_event, draft: unknown): Promise<SavePersonalConfigResult> => {
    try {
      if (!isRecord(draft) || !jsonByteLengthWithin(draft, 1024 * 1024)) {
        throw new Error('个人配置数据无效或超过 1 MB 限制');
      }
      const normalized = normalizePersonalConfigDraft(draft as unknown as PersonalConfigDraft, loadedPersonalConfig?.config);
      loadedPersonalConfig = savePersonalConfigFile(
        app.getPath('userData'),
        normalized,
        loadedPersonalConfig?.sourcePath,
      );
      personalConfigRestartRequired = true;
      const snapshot = await getConfigurationDiagnostics();
      return { success: true, snapshot, restartRequired: true };
    } catch (error: any) {
      const snapshot = await getConfigurationDiagnostics();
      return {
        success: false,
        error: error?.message || '保存个人配置失败',
        snapshot,
        restartRequired: personalConfigRestartRequired,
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
        title: '导入群聊模拟数据',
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

  // 注册全局快捷键 Ctrl+Shift+D 切换面板
  globalShortcut.register('Ctrl+Shift+D', togglePanel);

  // 监听显示器变化（插拔显示器）
  screen.on('display-added', () => buildTrayMenu());
  screen.on('display-removed', (_, display) => {
    activeDisplayIds.delete(display.id);
    removeWindowForDisplay(display.id);
    buildTrayMenu();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  informationAggregationService?.stop();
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
    createWindowForDisplay(primaryDisplay);
  }
});
