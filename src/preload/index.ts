import { contextBridge, ipcRenderer } from 'electron';
import type {
  AssistantActionSnapshot,
  AssistantActionSnapshotOptions,
  AssistantActionQuery,
  AssistantActionBatchRequest,
  AssistantBriefSnapshotOptions,
  AssistantBriefRelayStatus,
  AssistantBriefAutoSyncStatus,
  AssistantCenterOpenRequest,
  AssistantControlSnapshot,
  AssistantQuickActionKey,
  AssistantTileSnapshot,
  AssistantTileUpdateRequest,
  AssistantReminderActionRequest,
  AssistantReminderSnoozeRequest,
  AssistantDeviceRegistrySnapshot,
  RegisterAssistantDeviceRequest,
  ReissueAssistantDeviceCredentialRequest,
  CreateAssistantActionRequest,
  QuickLaunchSnapshot,
  SettingsSectionTarget,
  UpdateAssistantControlSettingsRequest,
  UpdateAssistantFocusRequest,
  UpdateAssistantActionRequest,
  UpdateAgendaItemRequest,
} from '../shared/types';

function subscribe(channel: string, callback: (data: any) => void) {
  const listener = (_event: Electron.IpcRendererEvent, data: any) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  // Attention Spine 原生磁贴窗口
  getAssistantTileSnapshot: () => ipcRenderer.invoke('assistantTile:getSnapshot'),
  updateAssistantTile: (patch: AssistantTileUpdateRequest) => ipcRenderer.invoke('assistantTile:update', patch),
  onAssistantTileSnapshot: (callback: (data: AssistantTileSnapshot) => void) => subscribe('assistant-tile-snapshot', callback),
  // 桌面运行异常由渲染进程回报；维护操作集中在系统托盘。
  reportRendererError: (data: any) => ipcRenderer.invoke('desktopRuntime:reportRendererError', data),
  // 主动提醒与快捷执行
  getAssistantControlSnapshot: () => ipcRenderer.invoke('assistantControl:getSnapshot'),
  updateAssistantControlSettings: (patch: UpdateAssistantControlSettingsRequest) => ipcRenderer.invoke('assistantControl:updateSettings', patch),
  snoozeAssistantReminder: (request: AssistantReminderSnoozeRequest) => ipcRenderer.invoke('assistantControl:snooze', request),
  dismissAssistantReminder: (reminderId: string) => ipcRenderer.invoke('assistantControl:dismissReminder', reminderId),
  executeAssistantReminderAction: (request: AssistantReminderActionRequest) => ipcRenderer.invoke('assistantControl:executeReminderAction', request),
  executeAssistantQuickAction: (action: AssistantQuickActionKey) => ipcRenderer.invoke('assistantControl:executeQuickAction', action),
  getQuickLaunchSnapshot: () => ipcRenderer.invoke('quickLaunch:getSnapshot'),
  executeQuickLaunchItem: (itemId: string) => ipcRenderer.invoke('quickLaunch:execute', itemId),
  openSettingsSection: (section: SettingsSectionTarget) => ipcRenderer.invoke('settings:openSection', section),
  onQuickLaunchSnapshot: (callback: (data: QuickLaunchSnapshot) => void) => subscribe('quick-launch-snapshot', callback),
  onAssistantControlSnapshot: (callback: (data: AssistantControlSnapshot) => void) => subscribe('assistant-control-snapshot', callback),
  onOpenAssistantCenter: (callback: (data: AssistantCenterOpenRequest) => void) => subscribe('assistant-control-open-center', callback),
  // 系统监控
  startMonitor: () => ipcRenderer.invoke('monitor:start'),
  stopMonitor: () => ipcRenderer.invoke('monitor:stop'),
  onSystemData: (callback: (data: any) => void) => subscribe('system-data', callback),
  // 布局持久化
  loadLayout: () => ipcRenderer.invoke('layout:load'),
  saveLayout: (items: any) => ipcRenderer.invoke('layout:save', items),
  // 磁贴文件操作
  saveWidget: (widget: any) => ipcRenderer.invoke('widget:save', widget),
  deleteWidget: (id: string) => ipcRenderer.invoke('widget:delete', id),
  listWidgets: () => ipcRenderer.invoke('widget:list'),
  // 全局面板设置
  loadPanelSettings: () => ipcRenderer.invoke('panel:loadSettings'),
  savePanelSettings: (settings: any) => ipcRenderer.invoke('panel:saveSettings', settings),
  // QQ Bridge
  startQQBridge: (config: any) => ipcRenderer.invoke('qq:start', config),
  stopQQBridge: () => ipcRenderer.invoke('qq:stop'),
  getQQBridgeStatus: () => ipcRenderer.invoke('qq:status'),
  sendQQMessage: (data: { type: string; id: number; content: string }) => ipcRenderer.invoke('qq:send', data),
  proxyImage: (url: string) => ipcRenderer.invoke('qq:proxyImage', url),
  getQQMessages: (data: { type: string; id: number; count: number }) => ipcRenderer.invoke('qq:getMessages', data),
  onQQMessage: (callback: (data: any) => void) => subscribe('qq-message', callback),
  // 图片操作
  saveImage: (data: { dataUrl: string; originalUrl: string; openFolder?: boolean }) =>
    ipcRenderer.invoke('image:save', data),
  copyImageToClipboard: (dataUrl: string) =>
    ipcRenderer.invoke('image:copyToClipboard', dataUrl),
  // 日历 ICS
  importICS: () => ipcRenderer.invoke('calendar:importICS'),
  exportICS: (content: string) => ipcRenderer.invoke('calendar:exportICS', content),
  // 系统通知
  showNotification: (data: { title: string; body: string }) => ipcRenderer.invoke('notification:show', data),
  // 任务计划
  startScheduler: (data: { ownerId: string; tasks: any[] }) => ipcRenderer.invoke('task:startScheduler', data),
  stopScheduler: (ownerId: string) => ipcRenderer.invoke('task:stopScheduler', ownerId),
  updateSchedulerTasks: (data: { ownerId: string; tasks: any[] }) => ipcRenderer.invoke('task:updateTasks', data),
  runTaskNow: (taskId: string) => ipcRenderer.invoke('task:runNow', taskId),
  killTask: (taskId: string) => ipcRenderer.invoke('task:kill', taskId),
  getTaskLogs: (data: { taskId?: string; limit?: number }) => ipcRenderer.invoke('task:getLogs', data),
  onTaskLog: (callback: (data: any) => void) => subscribe('task-log', callback),
  onTaskUpdate: (callback: (data: any) => void) => subscribe('task-update', callback),
  // 跨磁贴通信
  addCalendarEvent: (eventData: any) => ipcRenderer.invoke('crossWidget:addCalendarEvent', eventData),
  addLauncherItem: (itemData: any) => ipcRenderer.invoke('crossWidget:addLauncherItem', itemData),
  onCrossWidgetEvent: (callback: (data: any) => void) => subscribe('cross-widget-event', callback),
  // 快捷启动
  launchApp: (target: string) => ipcRenderer.invoke('launcher:exec', target),
  getAppIcon: (filePath: string) => ipcRenderer.invoke('launcher:getIcon', filePath),
  getFileInfo: (filePath: string) => ipcRenderer.invoke('launcher:getFileInfo', filePath),
  pickFile: () => ipcRenderer.invoke('launcher:pickFile'),
  // 插件系统
  listPlugins: () => ipcRenderer.invoke('plugin:list'),
  getPluginsDir: () => ipcRenderer.invoke('plugin:getDir'),
  reloadPlugins: () => ipcRenderer.invoke('plugin:reload'),
  // 存储路径
  getStoragePath: () => ipcRenderer.invoke('layout:getPath'),
  // 个人助理：统一日程
  getAgendaSnapshot: (options?: { upcomingCount?: number }) => ipcRenderer.invoke('agenda:getSnapshot', options),
  updateAgendaItem: (request: UpdateAgendaItemRequest) => ipcRenderer.invoke('agenda:updateItem', request),
  setAgendaItemHidden: (itemId: string, hidden: boolean) => ipcRenderer.invoke('agenda:setItemHidden', itemId, hidden),
  resetAgendaItem: (itemId: string) => ipcRenderer.invoke('agenda:resetItem', itemId),
  // 个人助理：本地行动收件箱
  getAssistantActionSnapshot: (options?: AssistantActionSnapshotOptions) => ipcRenderer.invoke('assistantAction:getSnapshot', options),
  queryAssistantActions: (request: AssistantActionQuery) => ipcRenderer.invoke('assistantAction:query', request),
  batchUpdateAssistantActions: (request: AssistantActionBatchRequest) => ipcRenderer.invoke('assistantAction:batchUpdate', request),
  createAssistantAction: (request: CreateAssistantActionRequest) => ipcRenderer.invoke('assistantAction:create', request),
  updateAssistantAction: (request: UpdateAssistantActionRequest) => ipcRenderer.invoke('assistantAction:update', request),
  updateAssistantFocus: (request: UpdateAssistantFocusRequest) => ipcRenderer.invoke('assistantAction:updateFocus', request),
  openAssistantActionTarget: (actionId: string) => ipcRenderer.invoke('assistantAction:openTarget', actionId),
  onAssistantActionSnapshot: (callback: (data: AssistantActionSnapshot) => void) => subscribe('assistant-action-snapshot', callback),
  // 个人助理：今日简报与设备投影
  getAssistantBriefSnapshot: (options?: AssistantBriefSnapshotOptions) => ipcRenderer.invoke('assistantBrief:getSnapshot', options),
  exportAssistantBriefSnapshot: (options?: AssistantBriefSnapshotOptions) => ipcRenderer.invoke('assistantBrief:export', options),
  getAssistantBriefRelayStatus: () => ipcRenderer.invoke('assistantBrief:getRelayStatus'),
  publishAssistantBriefSnapshot: (options?: AssistantBriefSnapshotOptions) => ipcRenderer.invoke('assistantBrief:publish', options),
  onAssistantBriefRelayStatus: (callback: (data: AssistantBriefRelayStatus) => void) => subscribe('assistant-brief-relay-status', callback),
  getAssistantBriefAutoSyncStatus: () => ipcRenderer.invoke('assistantBrief:getAutoSyncStatus'),
  setAssistantBriefAutoSyncPaused: (paused: boolean) => ipcRenderer.invoke('assistantBrief:setAutoSyncPaused', paused),
  onAssistantBriefAutoSyncStatus: (callback: (data: AssistantBriefAutoSyncStatus) => void) => subscribe('assistant-brief-auto-sync-status', callback),
  getAssistantDeviceRegistry: () => ipcRenderer.invoke('assistantDevice:getRegistry'),
  registerAssistantDevice: (request: RegisterAssistantDeviceRequest) => ipcRenderer.invoke('assistantDevice:register', request),
  reissueAssistantDeviceCredential: (request: ReissueAssistantDeviceCredentialRequest) => ipcRenderer.invoke('assistantDevice:reissue', request),
  revokeAssistantDevice: (deviceId: string) => ipcRenderer.invoke('assistantDevice:revoke', deviceId),
  copyAssistantDeviceCredential: (token: string) => ipcRenderer.invoke('assistantDevice:copyCredential', token),
  onAssistantDeviceRegistry: (callback: (data: AssistantDeviceRegistrySnapshot) => void) => subscribe('assistant-device-registry', callback),
  // QQ 本地运行时
  getQQRuntimeStatus: () => ipcRenderer.invoke('qqRuntime:getStatus'),
  switchQQRuntime: (data: { target: 'personal' | 'bot'; force?: boolean }) => ipcRenderer.invoke('qqRuntime:switchMode', data),
  onQQRuntimeStatus: (callback: (data: any) => void) => subscribe('qq-runtime-status', callback),
  // QQ 群信息聚合
  getAggregationSnapshot: (options?: any) => ipcRenderer.invoke('aggregation:getSnapshot', options),
  refreshAggregation: (options?: any) => ipcRenderer.invoke('aggregation:refresh', options),
  setAggregationFeedback: (data: any) => ipcRenderer.invoke('aggregation:setFeedback', data),
  onAggregationSnapshot: (callback: (data: any) => void) => subscribe('aggregation-snapshot', callback),
  // 配置与只读诊断
  getConfigurationSnapshot: (options?: any) => ipcRenderer.invoke('configuration:getSnapshot', options),
  savePersonalConfig: (draft: any) => ipcRenderer.invoke('configuration:save', draft),
  revealPersonalConfig: () => ipcRenderer.invoke('configuration:reveal'),
  // 聚合仿真实验室
  getAggregationSimulationDefaults: () => ipcRenderer.invoke('aggregationSimulator:getDefaults'),
  runAggregationSimulation: (request: any) => ipcRenderer.invoke('aggregationSimulator:run', request),
  importAggregationSimulationSource: () => ipcRenderer.invoke('aggregationSimulator:importSource'),
  exportAggregationSimulation: (data: any) => ipcRenderer.invoke('aggregationSimulator:export', data),
});
