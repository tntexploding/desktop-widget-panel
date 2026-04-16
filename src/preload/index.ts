import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  // 系统监控
  startMonitor: () => ipcRenderer.invoke('monitor:start'),
  stopMonitor: () => ipcRenderer.invoke('monitor:stop'),
  onSystemData: (callback: (data: any) => void) => {
    ipcRenderer.on('system-data', (_event, data) => callback(data));
  },
  offSystemData: () => {
    ipcRenderer.removeAllListeners('system-data');
  },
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
  onQQMessage: (callback: (data: any) => void) => {
    ipcRenderer.on('qq-message', (_event, data) => callback(data));
  },
  offQQMessage: () => {
    ipcRenderer.removeAllListeners('qq-message');
  },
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
  startScheduler: (tasks: any[]) => ipcRenderer.invoke('task:startScheduler', tasks),
  stopScheduler: () => ipcRenderer.invoke('task:stopScheduler'),
  updateSchedulerTasks: (tasks: any[]) => ipcRenderer.invoke('task:updateTasks', tasks),
  runTaskNow: (taskId: string) => ipcRenderer.invoke('task:runNow', taskId),
  killTask: (taskId: string) => ipcRenderer.invoke('task:kill', taskId),
  getTaskLogs: (data: { taskId?: string; limit?: number }) => ipcRenderer.invoke('task:getLogs', data),
  onTaskLog: (callback: (data: any) => void) => {
    ipcRenderer.on('task-log', (_event, data) => callback(data));
  },
  offTaskLog: () => {
    ipcRenderer.removeAllListeners('task-log');
  },
  onTaskUpdate: (callback: (data: any) => void) => {
    ipcRenderer.on('task-update', (_event, data) => callback(data));
  },
  offTaskUpdate: () => {
    ipcRenderer.removeAllListeners('task-update');
  },
  onTaskNotifyQQ: (callback: (data: any) => void) => {
    ipcRenderer.on('task-notify-qq', (_event, data) => callback(data));
  },
  offTaskNotifyQQ: () => {
    ipcRenderer.removeAllListeners('task-notify-qq');
  },
  // 跨磁贴通信
  addCalendarEvent: (eventData: any) => ipcRenderer.invoke('crossWidget:addCalendarEvent', eventData),
  addLauncherItem: (itemData: any) => ipcRenderer.invoke('crossWidget:addLauncherItem', itemData),
  onCrossWidgetEvent: (callback: (data: any) => void) => {
    ipcRenderer.on('cross-widget-event', (_event, data) => callback(data));
  },
  offCrossWidgetEvent: () => {
    ipcRenderer.removeAllListeners('cross-widget-event');
  },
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
});