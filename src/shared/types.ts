// ElectronAPI 完整类型（与 preload/index.ts 一一对应）
export interface ElectronAPI {
  platform: string;
  // 系统监控
  startMonitor: () => Promise<any>;
  stopMonitor: () => Promise<any>;
  onSystemData: (callback: (data: any) => void) => void;
  offSystemData: () => void;
  // 布局持久化
  loadLayout: () => Promise<any>;
  saveLayout: (items: any) => Promise<boolean>;
  // 磁贴文件操作
  saveWidget: (widget: any) => Promise<boolean>;
  deleteWidget: (id: string) => Promise<boolean>;
  listWidgets: () => Promise<any[]>;
  // 全局面板设置
  loadPanelSettings: () => Promise<any>;
  savePanelSettings: (settings: any) => Promise<boolean>;
  // QQ Bridge
  startQQBridge: (config: any) => Promise<any>;
  stopQQBridge: () => Promise<any>;
  getQQBridgeStatus: () => Promise<any>;
  sendQQMessage: (data: { type: string; id: number; content: string }) => Promise<any>;
  proxyImage: (url: string) => Promise<string>;
  getQQMessages: (data: { type: string; id: number; count: number }) => Promise<any>;
  onQQMessage: (callback: (data: any) => void) => void;
  offQQMessage: () => void;
  // 图片操作
  saveImage: (data: { dataUrl: string; originalUrl: string; openFolder?: boolean }) => Promise<any>;
  copyImageToClipboard: (dataUrl: string) => Promise<any>;
  // 日历 ICS
  importICS: () => Promise<any>;
  exportICS: (content: string) => Promise<any>;
  // 系统通知
  showNotification: (data: { title: string; body: string }) => Promise<any>;
  // 任务计划
  startScheduler: (tasks: any[]) => Promise<any>;
  stopScheduler: () => Promise<any>;
  updateSchedulerTasks: (tasks: any[]) => Promise<any>;
  runTaskNow: (taskId: string) => Promise<any>;
  killTask: (taskId: string) => Promise<any>;
  getTaskLogs: (data: { taskId?: string; limit?: number }) => Promise<any>;
  onTaskLog: (callback: (data: any) => void) => void;
  offTaskLog: () => void;
  onTaskUpdate: (callback: (data: any) => void) => void;
  offTaskUpdate: () => void;
  onTaskNotifyQQ: (callback: (data: any) => void) => void;
  offTaskNotifyQQ: () => void;
  // 跨磁贴通信
  addCalendarEvent: (eventData: any) => Promise<any>;
  addLauncherItem: (itemData: any) => Promise<any>;
  onCrossWidgetEvent: (callback: (data: any) => void) => void;
  offCrossWidgetEvent: () => void;
  // 快捷启动
  launchApp: (target: string) => Promise<any>;
  getAppIcon: (filePath: string) => Promise<any>;
  getFileInfo: (filePath: string) => Promise<any>;
  pickFile: () => Promise<any>;
  // 插件系统
  listPlugins: () => Promise<any[]>;
  getPluginsDir: () => Promise<string>;
  reloadPlugins: () => Promise<any[]>;
  // 存储路径
  getStoragePath: () => Promise<string>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

// Widget 配置
export interface WidgetConfig {
  id: string;
  type: string;
  title: string;
  // 网格位置和大小
  gridColumn: number;
  gridRow: number;
  colSpan: number;
  rowSpan: number;
  // 每个 widget 自己的设置
  settings: WidgetSettings;
}

// 统一的样式配置
export interface WidgetStyle {
  // 文字
  fontSize?: number;
  fontColor?: string;
  fontFamily?: string;
  // 容器
  bgColor?: string;
  bgOpacity?: number;       // 0~1，磁贴背景透明度
  bgImage?: string;         // 磁贴背景图片 URL/路径
  bgImageFit?: 'cover' | 'contain' | 'fill'; // 背景图片填充方式
  borderColor?: string;
  borderWidth?: number;
  // 强调色（用于进度条、图表等）
  accentColor?: string;
  // 标题栏
  headerBgColor?: string;
  titleColor?: string;
  // 发光效果
  glowEnabled?: boolean;
  glowColor?: string;       // 发光颜色
  glowIntensity?: number;   // 发光强度 0~1
}

// 全局面板设置
export interface PanelSettings {
  // 背景模式
  bgMode: 'grid' | 'image';
  // 网格模式
  gridColor?: string;       // 网格线颜色
  gridOpacity?: number;     // 网格线透明度 0~1
  gridLineWidth?: number;   // 网格线宽
  panelBgColor?: string;    // 面板背景色
  panelBgOpacity?: number;  // 面板背景透明度 0~1
  // 图片模式
  bgImage?: string;         // 背景图片 URL/路径
  bgImageFit?: 'cover' | 'contain' | 'fill';
  // 图片模式下磁贴的默认透明度
  widgetOpacityInImageMode?: number;
}

// 每个磁贴的设置 = 通用样式 + 类型专属配置
export interface WidgetSettings {
  style?: WidgetStyle;
  [key: string]: any;
}

// Widget 组件的 Props
export interface WidgetProps {
  settings: WidgetSettings;
}

// 默认全局设置
export const defaultPanelSettings: PanelSettings = {
  bgMode: 'grid',
  gridColor: '#0078c8',
  gridOpacity: 0.12,
  gridLineWidth: 1.5,
  panelBgColor: '#000c18',
  panelBgOpacity: 0.97,
  bgImage: '',
  bgImageFit: 'cover',
  widgetOpacityInImageMode: 0.6,
};