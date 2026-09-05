export const AGENDA_OVERVIEW_ITEM_LIMIT = 60;

// ElectronAPI 完整类型（与 preload/index.ts 一一对应）
export interface ElectronAPI {
  platform: string;
  // Attention Spine 原生磁贴窗口
  getAssistantTileSnapshot: () => Promise<AssistantTileSnapshot>;
  updateAssistantTile: (patch: AssistantTileUpdateRequest) => Promise<AssistantTileSnapshot>;
  onAssistantTileSnapshot: (callback: (data: AssistantTileSnapshot) => void) => () => void;
  // 桌面运行异常由渲染进程回报；维护操作集中在系统托盘。
  reportRendererError: (data: { message: string; stack?: string; source?: string }) => Promise<{ success: boolean }>;
  // 主动提醒与快捷执行
  getAssistantControlSnapshot: () => Promise<AssistantControlSnapshot>;
  updateAssistantControlSettings: (patch: UpdateAssistantControlSettingsRequest) => Promise<AssistantControlSnapshot>;
  snoozeAssistantReminder: (request: AssistantReminderSnoozeRequest) => Promise<AssistantReminderMutationResult>;
  dismissAssistantReminder: (reminderId: string) => Promise<AssistantReminderMutationResult>;
  executeAssistantReminderAction: (request: AssistantReminderActionRequest) => Promise<AssistantReminderActionResult>;
  executeAssistantQuickAction: (action: AssistantQuickActionKey) => Promise<AssistantQuickActionResult>;
  getQuickLaunchSnapshot: () => Promise<QuickLaunchSnapshot>;
  executeQuickLaunchItem: (itemId: string) => Promise<QuickLaunchResult>;
  openSettingsSection: (section: SettingsSectionTarget) => Promise<{ success: boolean; error?: string }>;
  onQuickLaunchSnapshot: (callback: (data: QuickLaunchSnapshot) => void) => () => void;
  onAssistantControlSnapshot: (callback: (data: AssistantControlSnapshot) => void) => () => void;
  onOpenAssistantCenter: (callback: (data: AssistantCenterOpenRequest) => void) => () => void;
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
  updateAgendaItem: (request: UpdateAgendaItemRequest) => Promise<AgendaItemMutationResult>;
  setAgendaItemHidden: (itemId: string, hidden: boolean) => Promise<AgendaItemMutationResult>;
  resetAgendaItem: (itemId: string) => Promise<AgendaItemMutationResult>;
  // 个人助理：本地行动收件箱
  getAssistantActionSnapshot: (options?: AssistantActionSnapshotOptions) => Promise<AssistantActionSnapshot>;
  queryAssistantActions: (request: AssistantActionQuery) => Promise<AssistantActionPage>;
  batchUpdateAssistantActions: (request: AssistantActionBatchRequest) => Promise<{ snapshot: AssistantActionSnapshot }>;
  createAssistantAction: (request: CreateAssistantActionRequest) => Promise<AssistantActionMutationResult>;
  updateAssistantAction: (request: UpdateAssistantActionRequest) => Promise<AssistantActionMutationResult>;
  updateAssistantFocus: (request: UpdateAssistantFocusRequest) => Promise<AssistantActionSnapshot>;
  openAssistantActionTarget: (actionId: string) => Promise<AssistantActionTargetOpenResult>;
  onAssistantActionSnapshot: (callback: (data: AssistantActionSnapshot) => void) => () => void;
  // 个人助理：今日简报与设备只读投影
  getAssistantBriefSnapshot: (options?: AssistantBriefSnapshotOptions) => Promise<AssistantBriefSnapshot>;
  exportAssistantBriefSnapshot: (options?: AssistantBriefSnapshotOptions) => Promise<AssistantBriefExportResult>;
  getAssistantBriefRelayStatus: () => Promise<AssistantBriefRelayStatus>;
  publishAssistantBriefSnapshot: (options?: AssistantBriefSnapshotOptions) => Promise<AssistantBriefPublishResult>;
  onAssistantBriefRelayStatus: (callback: (data: AssistantBriefRelayStatus) => void) => () => void;
  getAssistantBriefAutoSyncStatus: () => Promise<AssistantBriefAutoSyncStatus>;
  setAssistantBriefAutoSyncPaused: (paused: boolean) => Promise<AssistantBriefAutoSyncMutationResult>;
  onAssistantBriefAutoSyncStatus: (callback: (data: AssistantBriefAutoSyncStatus) => void) => () => void;
  getAssistantDeviceRegistry: () => Promise<AssistantDeviceRegistrySnapshot>;
  registerAssistantDevice: (request: RegisterAssistantDeviceRequest) => Promise<AssistantDeviceMutationResult>;
  reissueAssistantDeviceCredential: (request: ReissueAssistantDeviceCredentialRequest) => Promise<AssistantDeviceMutationResult>;
  revokeAssistantDevice: (deviceId: string) => Promise<AssistantDeviceMutationResult>;
  copyAssistantDeviceCredential: (token: string) => Promise<{ success: boolean; error?: string }>;
  onAssistantDeviceRegistry: (callback: (data: AssistantDeviceRegistrySnapshot) => void) => () => void;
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

export type ConfigurationPathKind =
  | 'schedule-file'
  | 'executable'
  | 'shortcut'
  | 'script'
  | 'directory';

export interface ConfigurationPathPickerResult {
  success: boolean;
  cancelled?: boolean;
  path?: string;
  error?: string;
}

export type ConfigurationConnectionKind = 'agenda' | 'qq' | 'relay';

export interface ConfigurationConnectionTestResult {
  kind: ConfigurationConnectionKind;
  success: boolean;
  status: 'ready' | 'attention' | 'blocked';
  summary: string;
  details: string[];
  safety: {
    processMutation: false;
    networkScope: 'none' | 'localhost-only' | 'configured-endpoint';
  };
}

export interface SettingsAPI {
  reportRendererError: (
    data: { message: string; stack?: string; source?: string },
  ) => Promise<{ success: boolean }>;
  getTheme: () => Promise<AssistantThemeMode>;
  getConfigurationSnapshot: (
    options?: ConfigurationSnapshotOptions,
  ) => Promise<ConfigurationSnapshot>;
  savePersonalConfig: (draft: PersonalConfigDraft) => Promise<SavePersonalConfigResult>;
  revealPersonalConfig: () => Promise<{ success: boolean; error?: string }>;
  pickConfigurationPath: (
    kind: ConfigurationPathKind,
  ) => Promise<ConfigurationPathPickerResult>;
  testConfigurationConnection: (
    kind: ConfigurationConnectionKind,
    draft: PersonalConfigDraft,
  ) => Promise<ConfigurationConnectionTestResult>;
  getAssistantControlSnapshot: () => Promise<AssistantControlSnapshot>;
  updateAssistantControlSettings: (
    patch: UpdateAssistantControlSettingsRequest,
  ) => Promise<AssistantControlSnapshot>;
  getAgendaSnapshot: (options?: { upcomingCount?: number }) => Promise<AgendaSnapshot>;
  updateAgendaItem: (request: UpdateAgendaItemRequest) => Promise<AgendaItemMutationResult>;
  setAgendaItemHidden: (itemId: string, hidden: boolean) => Promise<AgendaItemMutationResult>;
  resetAgendaItem: (itemId: string) => Promise<AgendaItemMutationResult>;
  getManualAgendaEvents: () => Promise<ManualAgendaEventsSnapshot>;
  createManualAgendaEvent: (
    request: CreateManualAgendaEventRequest,
  ) => Promise<ManualAgendaEventMutationResult>;
  updateManualAgendaEvent: (
    request: UpdateManualAgendaEventRequest,
  ) => Promise<ManualAgendaEventMutationResult>;
  deleteManualAgendaEvent: (eventId: string) => Promise<ManualAgendaEventMutationResult>;
  getQQRuntimeStatus: () => Promise<QQRuntimeStatus>;
  onQQRuntimeStatus: (callback: (data: QQRuntimeStatus) => void) => () => void;
  onNavigate: (callback: (section: SettingsSectionTarget) => void) => () => void;
}

export type SettingsSectionTarget = 'agenda' | 'assistant';

export type AssistantTileSize = 'collapsed' | 'compact' | 'expanded';
export type AssistantThemeMode = 'system' | 'light' | 'dark';

export interface AssistantTilePlacement {
  size: AssistantTileSize;
  x: number;
  y: number;
}

export interface AssistantTilePreferences {
  schemaVersion: 1;
  theme: AssistantThemeMode;
  placements: Record<string, AssistantTilePlacement>;
}

export interface AssistantTileSnapshot {
  schemaVersion: 1;
  displayId: number;
  size: AssistantTileSize;
  theme: AssistantThemeMode;
}

export interface AssistantTileUpdateRequest {
  size?: AssistantTileSize;
  theme?: AssistantThemeMode;
}

export interface DesktopRuntimeSettings {
  schemaVersion: 1;
  launchAtLogin: boolean;
  startHidden: boolean;
  closeToTray: boolean;
  alwaysOnTop: boolean;
  restoreOnCrash: boolean;
  automaticDailyBackup: boolean;
  onboardingVersion: number;
}

export interface DesktopRuntimeSession {
  schemaVersion: 1;
  cleanExit: boolean;
  startedAt: string;
  endedAt?: string;
  appVersion: string;
  pid: number;
}

export interface DesktopRuntimeSnapshot {
  appName: string;
  appVersion: string;
  packaged: boolean;
  singleInstance: true;
  settings: DesktopRuntimeSettings;
  onboardingRequired: boolean;
  launchAtLogin: {
    supported: boolean;
    enabled: boolean;
    reason?: string;
  };
  session: {
    previousExit: 'first-run' | 'clean' | 'unclean' | 'unknown';
    startedAt: string;
  };
  backup: {
    count: number;
    latestCreatedAt?: string;
    latestPath?: string;
  };
  paths: {
    dataDirectory: string;
    backupDirectory: string;
    logFile: string;
  };
  warnings: string[];
}

export interface DesktopRuntimeUpdateResult {
  success: boolean;
  snapshot: DesktopRuntimeSnapshot;
  error?: string;
}

export interface DesktopBackupResult {
  success: boolean;
  backupPath?: string;
  createdAt?: string;
  fileCount?: number;
  totalBytes?: number;
  warnings?: string[];
  error?: string;
}

export interface AgendaItem {
  id: string;
  seriesId: string;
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
  note?: string;
  unifiedNote?: string;
  customized?: boolean;
  hidden?: boolean;
  ongoing: boolean;
}

export interface UpdateAgendaItemRequest {
  id: string;
  title: string;
  start: string;
  end: string;
  location?: string;
  teacher?: string;
  note?: string;
  unifiedNote?: string;
}

export interface AgendaItemMutationResult {
  item: AgendaItem | null;
  snapshot: AgendaSnapshot;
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
  hidden: AgendaItem[];
  warnings: string[];
}

export type ManualAgendaRecurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface ManualAgendaEvent {
  id: string;
  title: string;
  description?: string;
  start: string;
  end: string;
  recurrence: ManualAgendaRecurrence;
  createdAt: string;
  updatedAt: string;
}

export interface CreateManualAgendaEventRequest {
  title: string;
  description?: string;
  start: string;
  end: string;
  recurrence: ManualAgendaRecurrence;
}

export interface UpdateManualAgendaEventRequest extends CreateManualAgendaEventRequest {
  id: string;
}

export interface ManualAgendaEventsSnapshot {
  schemaVersion: 1;
  generatedAt: string;
  events: ManualAgendaEvent[];
  warning?: string;
}

export interface ManualAgendaEventMutationResult {
  event: ManualAgendaEvent | null;
  events: ManualAgendaEventsSnapshot;
  agenda: AgendaSnapshot;
}

export interface AssistantReminderSettings {
  enabled: boolean;
  agendaEnabled: boolean;
  agendaLeadMinutes: number;
  actionsEnabled: boolean;
  actionLeadMinutes: number;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  defaultSnoozeMinutes: number;
}

export interface AssistantQuickActionSettings {
  codexTarget: string;
  entertainmentUrl: string;
}

export type QuickLaunchItemType = 'codex' | 'application' | 'url';

export interface QuickLaunchItemConfig {
  id: string;
  label: string;
  type: QuickLaunchItemType;
  target: string;
}

export interface QuickLaunchItemStatus {
  id: string;
  label: string;
  type: QuickLaunchItemType;
  available: boolean;
  detail: string;
}

export interface QuickLaunchSnapshot {
  generatedAt: string;
  items: QuickLaunchItemStatus[];
}

export interface QuickLaunchResult {
  success: boolean;
  error?: string;
}

export const ASSISTANT_GLOBAL_SHORTCUT_OPTIONS = [
  'Ctrl+Shift+Space',
  'Ctrl+Alt+Space',
  'Ctrl+Shift+A',
  'Alt+Shift+A',
] as const;

export type AssistantGlobalShortcutAccelerator = typeof ASSISTANT_GLOBAL_SHORTCUT_OPTIONS[number];

export interface AssistantGlobalShortcutSettings {
  enabled: boolean;
  accelerator: AssistantGlobalShortcutAccelerator;
}

export interface AssistantControlSettings {
  schemaVersion: 1;
  reminders: AssistantReminderSettings;
  quickActions: AssistantQuickActionSettings;
  globalShortcut: AssistantGlobalShortcutSettings;
}

export interface UpdateAssistantControlSettingsRequest {
  reminders?: Partial<AssistantReminderSettings>;
  quickActions?: Partial<AssistantQuickActionSettings>;
  globalShortcut?: Partial<AssistantGlobalShortcutSettings>;
}

export type AssistantReminderSource = 'agenda' | 'action';
export type AssistantReminderStatus = 'upcoming' | 'due' | 'snoozed' | 'delivered';

export interface AssistantReminderItem {
  id: string;
  source: AssistantReminderSource;
  sourceId: string;
  title: string;
  dueAt: string;
  remindAt: string;
  expiresAt: string;
  detail: string;
  status: AssistantReminderStatus;
  location?: string;
  priority?: AssistantActionPriority;
  canComplete: boolean;
  canOpenTarget: boolean;
  snoozedUntil?: string;
  deliveredAt?: string;
}

export type AssistantExecutionOperation =
  | 'complete-action'
  | 'open-action-target'
  | 'show-source'
  | 'open-codex'
  | 'open-entertainment';

export type AssistantExecutionStatus = 'success' | 'failed';

export interface AssistantExecutionRecord {
  id: string;
  operation: AssistantExecutionOperation;
  status: AssistantExecutionStatus;
  source?: AssistantReminderSource;
  sourceId?: string;
  occurredAt: string;
  failureCode?: string;
}

export interface AssistantQuickActionStatus {
  key: AssistantQuickActionKey;
  label: string;
  available: boolean;
  configured: boolean;
  detail: string;
}

export interface AssistantControlSnapshot {
  schemaVersion: 1;
  generatedAt: string;
  settings: AssistantControlSettings;
  quietHoursActive: boolean;
  nextAgenda: AgendaItem | null;
  actionCounts: Pick<AssistantActionSnapshot['counts'], 'open' | 'scheduled' | 'unscheduled' | 'overdue'>;
  reminders: {
    pending: AssistantReminderItem[];
    recent: AssistantReminderItem[];
  };
  quickActions: {
    codex: AssistantQuickActionStatus;
    entertainment: AssistantQuickActionStatus;
  };
  executions: {
    recent: AssistantExecutionRecord[];
  };
  warnings: string[];
}

export interface AssistantReminderSnoozeRequest {
  reminderId: string;
  minutes?: number;
}

export interface AssistantReminderMutationResult {
  success: boolean;
  error?: string;
  snapshot: AssistantControlSnapshot;
}

export type AssistantReminderAction = 'complete' | 'open-target' | 'show-source';

export interface AssistantReminderActionRequest {
  reminderId: string;
  action: AssistantReminderAction;
}

export interface AssistantSourceNavigation {
  widgetType: 'agenda' | 'assistantActions';
  sourceId: string;
}

export interface AssistantReminderActionResult {
  success: boolean;
  error?: string;
  snapshot: AssistantControlSnapshot;
  navigation?: AssistantSourceNavigation;
}

export type AssistantQuickActionKey = 'codex' | 'entertainment';

export interface AssistantQuickActionResult {
  success: boolean;
  error?: string;
}

export interface AssistantCenterOpenRequest {
  focus?: 'capture' | 'reminders' | 'overview';
  reminderId?: string;
}

export const ASSISTANT_ACTION_SNAPSHOT_LIMIT = 500;

export type AssistantActionStatus = 'open' | 'done' | 'dismissed';
export type AssistantActionPriority = 'high' | 'medium' | 'low';
export type AssistantActionSource = 'manual' | 'aggregation' | 'aggregation-simulation';

export interface AssistantActionTarget {
  type: 'url' | 'file';
  value: string;
}

export interface AssistantAction {
  id: string;
  title: string;
  notes?: string;
  status: AssistantActionStatus;
  priority: AssistantActionPriority;
  priorityScore: number;
  source: AssistantActionSource;
  sourceId?: string;
  sourceLabel?: string;
  dueAt?: string;
  target?: AssistantActionTarget;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface CreateAssistantActionRequest {
  title: string;
  notes?: string;
  priority?: AssistantActionPriority;
  priorityScore?: number;
  source?: AssistantActionSource;
  sourceId?: string;
  sourceLabel?: string;
  dueAt?: string;
  target?: AssistantActionTarget;
}

export interface UpdateAssistantActionRequest {
  id: string;
  title?: string;
  notes?: string;
  status?: AssistantActionStatus;
  priority?: AssistantActionPriority;
  priorityScore?: number;
  dueAt?: string | null;
  target?: AssistantActionTarget | null;
}

export interface UpdateAssistantFocusRequest {
  limit?: number;
  activeActionId?: string | null;
}

export interface AssistantActionQuery {
  status?: AssistantActionStatus;
  query?: string;
  due?: 'all' | 'scheduled' | 'unscheduled' | 'overdue';
  offset?: number;
  limit?: number;
}

export interface AssistantActionPage {
  actions: AssistantAction[];
  total: number;
  offset: number;
  limit: number;
}

export interface AssistantActionBatchRequest {
  ids: string[];
  operation: 'complete' | 'restore' | 'dismiss' | 'purge';
}

export interface AssistantActionSnapshotOptions {
  includeCompleted?: boolean;
  includeDismissed?: boolean;
  limit?: number;
}

export interface AssistantActionSnapshot {
  schemaVersion: 2;
  generatedAt: string;
  actions: AssistantAction[];
  focus: {
    limit: number;
    activeActionId?: string;
    currentActionIds: string[];
    queuedActionIds: string[];
  };
  counts: {
    open: number;
    unscheduled: number;
    scheduled: number;
    overdue: number;
    done: number;
    dismissed: number;
    focused: number;
    queued: number;
  };
  persistenceWarning?: string;
}

export interface AssistantActionMutationResult {
  action: AssistantAction;
  snapshot: AssistantActionSnapshot;
  created?: boolean;
}

export interface AssistantActionTargetOpenResult {
  success: boolean;
  error?: string;
}

export type AssistantBriefProfile = 'desktop' | 'compact';
export type AssistantBriefUrgency = 'now' | 'overdue' | 'soon' | 'later' | 'clear';

export interface AssistantBriefSnapshotOptions {
  profile?: AssistantBriefProfile;
  upcomingLimit?: number;
  actionLimit?: number;
  topicLimit?: number;
  minimumTopicScore?: number;
}

export interface AssistantBriefAgendaItem {
  id: string;
  source: AgendaItem['source'];
  title: string;
  start: string;
  end: string;
  location?: string;
  ongoing: boolean;
}

export interface AssistantBriefActionItem {
  id: string;
  title: string;
  priority: AssistantActionPriority;
  source: AssistantActionSource;
  dueAt?: string;
  overdue: boolean;
  canOpen: boolean;
}

export interface AssistantBriefTopicItem {
  id: string;
  title: string;
  interestScore: number;
  interestLevel: AggregationInterestLevel;
  messageCount: number;
  participantCount: number;
  sourceCount: number;
  lastMessageAt: string;
}

export interface AssistantBriefFocus {
  kind: 'agenda' | 'action' | 'none';
  id?: string;
  title: string;
  label: string;
  urgency: AssistantBriefUrgency;
  at?: string;
  endAt?: string;
  location?: string;
  priority?: AssistantActionPriority;
}

export interface AssistantBriefSnapshot {
  schemaId: 'desktop-console.assistant-brief';
  schemaVersion: 1;
  profile: AssistantBriefProfile;
  generatedAt: string;
  focus: AssistantBriefFocus;
  agenda: {
    term?: {
      label: string;
      currentWeek: number | null;
      phase: 'before' | 'active' | 'after';
    };
    next: AssistantBriefAgendaItem | null;
    upcoming: AssistantBriefAgendaItem[];
    warningCount: number;
  };
  actions: {
    items: AssistantBriefActionItem[];
    counts: Pick<AssistantActionSnapshot['counts'], 'open' | 'scheduled' | 'unscheduled' | 'overdue' | 'done'>;
    warningCount: number;
  };
  topics: {
    state: AggregationState;
    items: AssistantBriefTopicItem[];
    configuredGroupCount: number;
    activeGroupCount: number;
    retainedMessageCount: number;
    lastSyncAt?: string;
  };
  freshness: {
    agendaAt: string;
    actionsAt: string;
    topicsAt: string;
  };
  privacy: {
    projection: 'display-safe-v1';
    readOnly: true;
    rawMessagesIncluded: false;
    groupIdentifiersIncluded: false;
    actionNotesIncluded: false;
    launchTargetsIncluded: false;
    credentialsIncluded: false;
    topicTitlesMayContainExtractedText: true;
    containsPersonalSchedule: true;
    containsUserAuthoredTitles: true;
  };
}

export interface AssistantBriefExportResult {
  success: boolean;
  cancelled?: boolean;
  error?: string;
  filePath?: string;
  snapshot?: AssistantBriefSnapshot;
}

export type AssistantBriefRelayState = 'disabled' | 'unconfigured' | 'ready' | 'publishing' | 'queued' | 'published';

export interface AssistantBriefRelayStatus {
  enabled: boolean;
  configured: boolean;
  state: AssistantBriefRelayState;
  endpoint?: string;
  pending: boolean;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastPublishedGeneratedAt?: string;
  revision?: number;
  etag?: string;
  error?: string;
}

export interface AssistantBriefPublishResult {
  success: boolean;
  error?: string;
  status: AssistantBriefRelayStatus;
}

export type AssistantBriefAutoSyncState =
  | 'disabled'
  | 'paused'
  | 'blocked'
  | 'idle'
  | 'checking'
  | 'syncing'
  | 'waiting-network'
  | 'waiting-power'
  | 'retry-wait';

export type AssistantBriefAutoSyncTrigger = 'startup' | 'schedule' | 'change' | 'retry' | 'manual';

export type AssistantBriefAutoSyncEventResult =
  | 'published'
  | 'failed'
  | 'deferred-network'
  | 'deferred-power'
  | 'paused'
  | 'resumed';

export interface AssistantBriefAutoSyncEvent {
  at: string;
  trigger: AssistantBriefAutoSyncTrigger;
  result: AssistantBriefAutoSyncEventResult;
  revision?: number;
  errorCode?: string;
}

export interface AssistantBriefAutoSyncStatus {
  enabled: boolean;
  paused: boolean;
  state: AssistantBriefAutoSyncState;
  checkIntervalMs: number;
  pauseOnBattery: boolean;
  consecutiveFailures: number;
  lastCheckAt?: string;
  lastChangeAt?: string;
  lastSuccessAt?: string;
  nextCheckAt?: string;
  nextRetryAt?: string;
  lastErrorCode?: string;
  history: AssistantBriefAutoSyncEvent[];
}

export interface AssistantBriefAutoSyncMutationResult {
  success: boolean;
  error?: string;
  status: AssistantBriefAutoSyncStatus;
}

export type AssistantDeviceStatus = 'active' | 'expired' | 'revoked';
export type AssistantDeviceRegistryState = 'disabled' | 'unconfigured' | 'ready' | 'offline' | 'error';

export interface AssistantDeviceInfo {
  id: string;
  name: string;
  status: AssistantDeviceStatus;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  revokedAt?: string;
  lastSeenAt?: string;
}

export interface AssistantDeviceRegistrySnapshot {
  enabled: boolean;
  configured: boolean;
  state: AssistantDeviceRegistryState;
  endpoint?: string;
  fetchedAt?: string;
  devices: AssistantDeviceInfo[];
  error?: string;
}

export interface RegisterAssistantDeviceRequest {
  name: string;
  expiresInDays: number;
}

export interface ReissueAssistantDeviceCredentialRequest {
  deviceId: string;
  expiresInDays: number;
}

export interface AssistantDeviceCredential {
  deviceId: string;
  token: string;
  expiresAt: string;
}

export interface AssistantDeviceMutationResult {
  success: boolean;
  error?: string;
  snapshot: AssistantDeviceRegistrySnapshot;
  credential?: AssistantDeviceCredential;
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
export type DiagnosticCategory = 'configuration' | 'agenda' | 'qq' | 'aggregation' | 'relay' | 'privacy';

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
  quickLaunch: {
    items: QuickLaunchItemConfig[];
  };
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
  briefRelay: {
    enabled: boolean;
    endpoint: string;
    writeToken: string;
    writeTokenConfigured: boolean;
    requestTimeoutMs: number;
    autoSync: {
      enabled: boolean;
      checkIntervalMs: number;
      pauseOnBattery: boolean;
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
    settingsAPI?: SettingsAPI;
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
