// ElectronAPI 完整类型（与 preload/index.ts 一一对应）
export interface ElectronAPI {
  platform: string;
  // 系统监控
  startMonitor: () => Promise<any>;
  stopMonitor: () => Promise<any>;
  onSystemData: (callback: (data: any) => void) => () => void;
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
  onQQMessage: (callback: (data: any) => void) => () => void;
  // 图片操作
  saveImage: (data: { dataUrl: string; originalUrl: string; openFolder?: boolean }) => Promise<any>;
  copyImageToClipboard: (dataUrl: string) => Promise<any>;
  // 日历 ICS
  importICS: () => Promise<any>;
  exportICS: (content: string) => Promise<any>;
  // 系统通知
  showNotification: (data: { title: string; body: string }) => Promise<any>;
  // 任务计划
  startScheduler: (data: { ownerId: string; tasks: any[] }) => Promise<any>;
  stopScheduler: (ownerId: string) => Promise<any>;
  updateSchedulerTasks: (data: { ownerId: string; tasks: any[] }) => Promise<any>;
  runTaskNow: (taskId: string) => Promise<any>;
  killTask: (taskId: string) => Promise<any>;
  getTaskLogs: (data: { taskId?: string; limit?: number }) => Promise<any>;
  onTaskLog: (callback: (data: any) => void) => () => void;
  onTaskUpdate: (callback: (data: any) => void) => () => void;
  // 跨磁贴通信
  addCalendarEvent: (eventData: any) => Promise<any>;
  addLauncherItem: (itemData: any) => Promise<any>;
  onCrossWidgetEvent: (callback: (data: any) => void) => () => void;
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
  // 个人助理：统一日程
  getAgendaSnapshot: (options?: { upcomingCount?: number }) => Promise<AgendaSnapshot>;
  // QQ 本地运行时
  getQQRuntimeStatus: () => Promise<QQRuntimeStatus>;
  switchQQRuntime: (data: { target: 'personal' | 'bot'; force?: boolean }) => Promise<QQRuntimeSwitchResult>;
  onQQRuntimeStatus: (callback: (data: QQRuntimeStatus) => void) => () => void;
  // QQ 群信息聚合
  getAggregationSnapshot: (options?: AggregationSnapshotOptions) => Promise<AggregationSnapshot>;
  refreshAggregation: (options?: AggregationSnapshotOptions) => Promise<AggregationSnapshot>;
  setAggregationFeedback: (data: AggregationFeedbackRequest) => Promise<AggregationSnapshot>;
  onAggregationSnapshot: (callback: (data: AggregationSnapshot) => void) => () => void;
  // 配置与只读诊断
  getConfigurationSnapshot: (options?: ConfigurationSnapshotOptions) => Promise<ConfigurationSnapshot>;
  savePersonalConfig: (draft: PersonalConfigDraft) => Promise<SavePersonalConfigResult>;
  revealPersonalConfig: () => Promise<{ success: boolean; error?: string }>;
  // 聚合仿真实验室（仅本地计算，不访问 QQ 或网络）
  getAggregationSimulationDefaults: () => Promise<AggregationSimulationDefaults>;
  runAggregationSimulation: (request: AggregationSimulationRequest) => Promise<AggregationSimulationResult>;
  importAggregationSimulationSource: () => Promise<AggregationSimulationImportResult>;
  exportAggregationSimulation: (data: AggregationSimulationExport) => Promise<AggregationSimulationExportResult>;
}

export interface AgendaItem {
  id: string;
  source: 'course' | 'manual';
  title: string;
  description?: string;
  start: string;
  end: string;
  location?: string;
  teacher?: string;
  weekday?: number;
  period?: string;
  week?: number;
  ongoing: boolean;
}

export interface AgendaSnapshot {
  generatedAt: string;
  term?: {
    id: string;
    label: string;
    weekOneMonday: string;
    currentWeek: number | null;
    phase: 'before' | 'active' | 'after';
  };
  next: AgendaItem | null;
  upcoming: AgendaItem[];
  warnings: string[];
}

export type QQRuntimeMode = 'personal' | 'bot' | 'stopped' | 'mixed' | 'transitioning' | 'error' | 'unconfigured';

export interface QQRuntimeStatus {
  mode: QQRuntimeMode;
  desiredMode?: 'personal' | 'bot';
  transitioning: boolean;
  updatedAt: string;
  message?: string;
  components: {
    personalQQ: { running: boolean; processCount: number };
    napCat: { running: boolean; processCount: number; apiHealthy: boolean };
    astrBot: { running: boolean; processCount: number; wsHealthy: boolean };
  };
}

export interface QQRuntimeSwitchResult {
  success: boolean;
  requiresForce?: boolean;
  error?: string;
  status: QQRuntimeStatus;
}

export type AggregationState = 'unconfigured' | 'waiting_for_bot' | 'syncing' | 'ready' | 'error';
export type AggregationInterestLevel = 'high' | 'medium' | 'low';
export type AggregationFeedback = 'interested' | 'ignored' | null;

export interface AggregationTopicSource {
  groupId: string;
  groupName: string;
  messageCount: number;
}

export interface AggregationTopicExcerpt {
  messageId: string;
  groupId: string;
  groupName: string;
  senderName: string;
  text: string;
  sentAt: string;
}

export interface AggregatedTopic {
  id: string;
  title: string;
  summary: string[];
  keywords: string[];
  sources: AggregationTopicSource[];
  excerpts: AggregationTopicExcerpt[];
  messageCount: number;
  participantCount: number;
  firstMessageAt: string;
  lastMessageAt: string;
  interestScore: number;
  interestLevel: AggregationInterestLevel;
  feedback: AggregationFeedback;
}

export interface AggregationGroupStatus {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  state: 'idle' | 'ready' | 'error';
  retainedMessages: number;
  lastMessageAt?: string;
  error?: string;
}

export interface AggregationStats {
  configuredGroups: number;
  activeGroups: number;
  retainedMessages: number;
  visibleTopics: number;
  newMessagesInLastSync: number;
  lastSyncAt?: string;
}

export interface AggregationSnapshot {
  generatedAt: string;
  state: AggregationState;
  message?: string;
  summaryMode: 'extractive-v1';
  groups: AggregationGroupStatus[];
  topics: AggregatedTopic[];
  stats: AggregationStats;
}

export interface AggregationSnapshotOptions {
  limit?: number;
  minimumScore?: number;
  includeIgnored?: boolean;
}

export interface AggregationFeedbackRequest extends AggregationSnapshotOptions {
  topicId: string;
  feedback: 'interested' | 'ignored' | 'clear';
}

export type DiagnosticCheckStatus = 'pass' | 'warning' | 'fail' | 'skipped';
export type DiagnosticCategory = 'configuration' | 'agenda' | 'qq' | 'aggregation' | 'privacy';

export interface DiagnosticCheck {
  id: string;
  category: DiagnosticCategory;
  label: string;
  status: DiagnosticCheckStatus;
  summary: string;
  detail?: string;
  recommendation?: string;
}

export interface PersonalConfigDraft {
  agenda: {
    term: {
      id: string;
      label: string;
      timezone: string;
      utcOffset: string;
      weekOneMonday: string;
      sourcePath: string;
      sheetName: string;
      periods: Record<string, { start: string; end: string }>;
    } | null;
  };
  qqRuntime: {
    enabled: boolean;
    rollbackToPersonalOnBotFailure: boolean;
    astrBot: {
      executable: string;
      installRoot: string;
      healthHost: string;
      healthPort: number;
      startupTimeoutMs: number;
      keepRunningInPersonalMode: boolean;
    };
    napCat: {
      installRoot: string;
      launcherExecutable: string;
      quickLoginScript: string;
      configDir: string;
      startupTimeoutMs: number;
    };
    personalQQ: {
      executable: string;
      processRoot: string;
    };
  };
  informationAggregation: {
    enabled: boolean;
    pollIntervalMs: number;
    historyCountPerGroup: number;
    retentionDays: number;
    topicLookbackHours: number;
    topicWindowMinutes: number;
    maxStoredMessages: number;
    maxTopics: number;
    groups: Array<{
      id: string;
      name: string;
      enabled: boolean;
      priority: number;
    }>;
    interests: {
      positiveKeywords: string[];
      negativeKeywords: string[];
      announcementKeywords: string[];
    };
  };
}

export interface ConfigurationSnapshotOptions {
  probeRuntime?: boolean;
}

export interface ConfigurationSnapshot {
  generatedAt: string;
  sourcePath: string | null;
  sourceKind: 'project-local' | 'user-data' | 'environment' | 'missing';
  overallStatus: 'ready' | 'attention' | 'blocked';
  counts: Record<DiagnosticCheckStatus, number>;
  checks: DiagnosticCheck[];
  warnings: string[];
  config: PersonalConfigDraft;
  safety: {
    processMutation: false;
    networkScope: 'none' | 'localhost-only';
  };
  restartRequired: boolean;
}

export interface SavePersonalConfigResult {
  success: boolean;
  error?: string;
  snapshot: ConfigurationSnapshot;
  restartRequired: boolean;
}

export interface AggregationScoreFactor {
  id: 'base' | 'priority' | 'positive' | 'negative' | 'announcement' | 'volume' | 'participants' | 'recency' | 'learned' | 'feedback';
  label: string;
  value: number;
  detail: string;
}

export interface AggregationScoreExplanation {
  rawScore: number;
  finalScore: number;
  factors: AggregationScoreFactor[];
}

export interface AggregationSimulationFeedbackState {
  topics: Record<string, {
    value: 'interested' | 'ignored';
    updatedAt: string;
  }>;
  learnedKeywordWeights: Record<string, number>;
}

export interface AggregationSimulationRequest {
  sourceText: string;
  sourceName?: string;
  now?: string;
  topicWindowMinutes: number;
  maxTopics: number;
  interests: {
    positiveKeywords: string[];
    negativeKeywords: string[];
    announcementKeywords: string[];
  };
  groupPriorities?: Record<string, number>;
  feedback?: AggregationSimulationFeedbackState;
  feedbackAction?: {
    topicId: string;
    feedback: 'interested' | 'ignored' | 'clear';
  };
}

export interface AggregationSimulationTopic extends AggregatedTopic {
  scoreExplanation: AggregationScoreExplanation;
}

export interface AggregationSimulationResult {
  generatedAt: string;
  sourceName: string;
  parseMode: 'json' | 'lines';
  messageCount: number;
  rejectedEntries: string[];
  warnings: string[];
  topics: AggregationSimulationTopic[];
  feedback: AggregationSimulationFeedbackState;
  learnedKeywords: Array<{ keyword: string; weight: number }>;
  safety: {
    localOnly: true;
    networkRequests: 0;
  };
}

export interface AggregationSimulationDefaults {
  sourceText: string;
  sourceName: string;
  topicWindowMinutes: number;
  maxTopics: number;
  interests: AggregationSimulationRequest['interests'];
  groupPriorities: Record<string, number>;
}

export interface AggregationSimulationImportResult {
  success: boolean;
  cancelled?: boolean;
  error?: string;
  sourceName?: string;
  sourceText?: string;
}

export interface AggregationSimulationExport {
  request: AggregationSimulationRequest;
  result: AggregationSimulationResult;
}

export interface AggregationSimulationExportResult {
  success: boolean;
  cancelled?: boolean;
  error?: string;
  filePath?: string;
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
