import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, ReactNode, SVGProps } from 'react';
import {
  AGENDA_OVERVIEW_ITEM_LIMIT,
  ASSISTANT_GLOBAL_SHORTCUT_OPTIONS,
} from '../../shared/types';
import type {
  AgendaItem,
  AgendaSnapshot,
  AssistantControlSettings,
  AssistantControlSnapshot,
  AssistantThemeMode,
  ConfigurationConnectionKind,
  ConfigurationConnectionTestResult,
  ConfigurationPathKind,
  ConfigurationSnapshot,
  DiagnosticCheckStatus,
  ManualAgendaEvent,
  ManualAgendaEventsSnapshot,
  ManualAgendaRecurrence,
  PersonalConfigDraft,
  QuickLaunchItemConfig,
  QuickLaunchItemType,
  QQRuntimeStatus,
  SettingsSectionTarget,
  UpdateAgendaItemRequest,
} from '../../shared/types';
import {
  BellIcon,
  BlockedIcon,
  CheckIcon,
  ChevronIcon,
  EditIcon,
  EyeIcon,
  FolderIcon,
  InformationIcon,
  LocalSourceIcon,
  OverviewIcon,
  PlusIcon,
  RefreshIcon,
  RelayIcon,
  SaveIcon,
  ScheduleIcon,
  TrashIcon,
  WarningIcon,
} from './SettingsIcons';
import './SettingsApp.css';

type SettingsSection = 'overview' | 'agenda' | 'schedule' | 'assistant' | 'information' | 'qq' | 'relay';
type SettingsIcon = ComponentType<SVGProps<SVGSVGElement>>;

interface NavigationItem {
  id: SettingsSection;
  title: string;
  description: string;
  icon: SettingsIcon;
}

interface ValidationIssue {
  section: SettingsSection;
  message: string;
}

interface ToastState {
  tone: 'success' | 'warning' | 'critical';
  message: string;
}

interface ManualEventForm {
  id?: string;
  title: string;
  description: string;
  start: string;
  end: string;
  recurrence: ManualAgendaRecurrence;
}

const NAVIGATION: NavigationItem[] = [
  { id: 'overview', title: '总览', description: '当前状态与待处理项', icon: OverviewIcon },
  { id: 'agenda', title: '日程管理', description: '未来安排与逐项编辑', icon: ScheduleIcon },
  { id: 'schedule', title: '日程来源', description: '周期时间表与人工安排', icon: ScheduleIcon },
  { id: 'assistant', title: '提醒与入口', description: '通知、静默与快捷键', icon: BellIcon },
  { id: 'information', title: '信息来源', description: '关注范围与筛选规则', icon: InformationIcon },
  { id: 'qq', title: '本机接入', description: 'QQ、NapCat 与 AstrBot', icon: LocalSourceIcon },
  { id: 'relay', title: '多端中继', description: '服务器连接与同步', icon: RelayIcon },
];

const DEFAULT_PERIODS: Record<string, { start: string; end: string }> = {
  '1-2': { start: '08:00', end: '09:45' },
  '3-4': { start: '10:05', end: '11:50' },
  '5-6': { start: '14:00', end: '15:45' },
  '7-8': { start: '16:05', end: '17:50' },
  '9-10': { start: '18:40', end: '20:25' },
  '11-12': { start: '20:45', end: '22:30' },
};

const RECURRENCE_LABELS: Record<ManualAgendaRecurrence, string> = {
  none: '不重复',
  daily: '每天',
  weekly: '每周',
  monthly: '每月',
  yearly: '每年',
};

const STATUS_LABELS: Record<DiagnosticCheckStatus, string> = {
  pass: '正常',
  warning: '需留意',
  fail: '需处理',
  skipped: '未启用',
};

function cloneValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function toLocalDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return [
    date.getFullYear(),
    '-',
    pad(date.getMonth() + 1),
    '-',
    pad(date.getDate()),
    'T',
    pad(date.getHours()),
    ':',
    pad(date.getMinutes()),
  ].join('');
}

function toIsoDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('日期和时间无效');
  return date.toISOString();
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '时间无效';
  return date.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function defaultManualEventForm(): ManualEventForm {
  const start = new Date();
  start.setMinutes(Math.ceil(start.getMinutes() / 15) * 15, 0, 0);
  if (start.getTime() <= Date.now()) start.setMinutes(start.getMinutes() + 15);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return {
    title: '',
    description: '',
    start: toLocalDateTime(start.toISOString()),
    end: toLocalDateTime(end.toISOString()),
    recurrence: 'none',
  };
}

function eventToForm(event: ManualAgendaEvent): ManualEventForm {
  return {
    id: event.id,
    title: event.title,
    description: event.description || '',
    start: toLocalDateTime(event.start),
    end: toLocalDateTime(event.end),
    recurrence: event.recurrence,
  };
}

function isMonday(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.getUTCDay() === 1;
}

function relayEndpointIsSafe(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const loopback = ['localhost', '127.0.0.1', '::1'].includes(hostname);
    return parsed.protocol === 'https:' || (parsed.protocol === 'http:' && loopback);
  } catch {
    return false;
  }
}

function validateSettings(
  draft: PersonalConfigDraft,
  assistant: AssistantControlSettings,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const quickLaunchItems = draft.quickLaunch.items;
  const quickLaunchIds = quickLaunchItems.map((item) => item.id.trim()).filter(Boolean);
  if (quickLaunchItems.length > 20) {
    issues.push({ section: 'assistant', message: '快速打开列表最多保留 20 项。' });
  }
  if (quickLaunchIds.length !== quickLaunchItems.length
    || quickLaunchIds.some((id) => !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id))) {
    issues.push({ section: 'assistant', message: '快速打开列表中存在无效标识。' });
  } else if (new Set(quickLaunchIds).size !== quickLaunchIds.length) {
    issues.push({ section: 'assistant', message: '快速打开列表中存在重复项目。' });
  }
  if (quickLaunchItems.some((item) => !item.label.trim())) {
    issues.push({ section: 'assistant', message: '每个快速打开项目都需要名称。' });
  }
  for (const item of quickLaunchItems) {
    if (item.type === 'url') {
      try {
        const target = new URL(item.target.trim());
        const hostname = target.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        const loopback = ['localhost', '127.0.0.1', '::1'].includes(hostname);
        if (target.username || target.password || (target.protocol !== 'https:' && !(target.protocol === 'http:' && loopback))) {
          throw new Error('unsafe');
        }
      } catch {
        issues.push({ section: 'assistant', message: `${item.label || '未命名项目'}需要有效的 HTTPS 链接。` });
      }
    } else if (item.type === 'application' && !item.target.trim()) {
      issues.push({ section: 'assistant', message: `${item.label || '未命名项目'}需要选择程序或快捷方式。` });
    } else if (item.target.trim() && !/\.(?:exe|lnk)$/i.test(item.target.trim())) {
      issues.push({ section: 'assistant', message: `${item.label || '未命名项目'}仅支持 exe 或 lnk 目标。` });
    }
  }
  const term = draft.agenda.term;
  if (term) {
    if (!isMonday(term.weekOneMonday)) {
      issues.push({ section: 'schedule', message: '第一周日期必须是有效的星期一。' });
    }
    if (!term.sourcePath.trim()) {
      issues.push({ section: 'schedule', message: '启用周期时间表时必须选择来源文件。' });
    }
    const periods = Object.entries(term.periods);
    if (periods.length === 0) {
      issues.push({ section: 'schedule', message: '周期时间表至少需要一个时间段。' });
    }
    if (periods.some(([name, period]) => !name.trim() || !/^\d{2}:\d{2}$/.test(period.start) || !/^\d{2}:\d{2}$/.test(period.end) || period.end <= period.start)) {
      issues.push({ section: 'schedule', message: '每个时间段都需要名称，并且结束时间必须晚于开始时间。' });
    }
  }

  const aggregation = draft.informationAggregation;
  if (aggregation.enabled) {
    const enabledGroups = aggregation.groups.filter((group) => group.enabled);
    if (enabledGroups.length === 0) {
      issues.push({ section: 'information', message: '启用信息聚合时至少需要一个已启用的关注群。' });
    }
    const ids = aggregation.groups.map((group) => group.id.trim()).filter(Boolean);
    if (ids.some((id) => !/^\d{5,15}$/.test(id))) {
      issues.push({ section: 'information', message: '群号必须由 5–15 位数字组成。' });
    }
    if (new Set(ids).size !== ids.length) {
      issues.push({ section: 'information', message: '关注群列表中存在重复群号。' });
    }
  }

  const runtime = draft.qqRuntime;
  if (runtime.enabled) {
    const requiredPaths = [
      runtime.astrBot.executable,
      runtime.napCat.launcherExecutable,
      runtime.napCat.quickLoginScript,
      runtime.napCat.configDir,
      runtime.personalQQ.executable,
    ];
    if (requiredPaths.some((value) => !value.trim())) {
      issues.push({ section: 'qq', message: '启用本机接入前，需要填写全部必需路径。' });
    }
    if (!['127.0.0.1', 'localhost', '::1'].includes(runtime.astrBot.healthHost.trim().toLowerCase())) {
      issues.push({ section: 'qq', message: '健康检查地址必须是本机回环地址。' });
    }
  }

  const relay = draft.briefRelay;
  if (relay.enabled) {
    if (!relayEndpointIsSafe(relay.endpoint)) {
      issues.push({ section: 'relay', message: '远程中继必须使用 HTTPS；仅本机联调可使用 HTTP。' });
    }
    const token = relay.writeToken.trim();
    const tokenValid = token.length >= 32
      && token.length <= 512
      && /^[A-Za-z0-9._~+/\-]+={0,2}$/.test(token)
      && !/^replace-with-/i.test(token);
    if ((token && !tokenValid) || (!relay.writeTokenConfigured && !tokenValid)) {
      issues.push({ section: 'relay', message: '中继令牌至少需要 32 个安全字符。' });
    }
  }

  return issues;
}

function mockConfigurationSnapshot(): ConfigurationSnapshot {
  const config: PersonalConfigDraft = {
    quickLaunch: {
      items: [
        { id: 'codex', label: 'Codex', type: 'codex', target: '' },
        { id: 'bilibili', label: 'Bilibili', type: 'url', target: 'https://www.bilibili.com/' },
      ],
    },
    agenda: {
      term: {
        id: 'current-cycle',
        label: '2026 秋季安排',
        timezone: 'Asia/Shanghai',
        utcOffset: '+08:00',
        weekOneMonday: '2026-08-31',
        sourcePath: 'D:\\Documents\\周期时间表.xls',
        sheetName: '',
        periods: cloneValue(DEFAULT_PERIODS),
      },
    },
    qqRuntime: {
      enabled: false,
      rollbackToPersonalOnBotFailure: true,
      astrBot: {
        executable: 'D:\\Apps\\AstrBot\\AstrBot.exe',
        installRoot: 'D:\\Apps\\AstrBot',
        healthHost: '127.0.0.1',
        healthPort: 6199,
        startupTimeoutMs: 45000,
        keepRunningInPersonalMode: true,
      },
      napCat: {
        installRoot: 'C:\\Program Files\\NapCatQQ Desktop',
        launcherExecutable: 'C:\\Program Files\\NapCatQQ Desktop\\NapCatWinBootMain.exe',
        quickLoginScript: 'D:\\Apps\\AstrBot\\start-napcat.bat',
        configDir: 'C:\\Program Files\\NapCatQQ Desktop\\config',
        startupTimeoutMs: 45000,
      },
      personalQQ: {
        executable: 'C:\\Program Files\\Tencent\\QQNT\\QQ.exe',
        processRoot: 'C:\\Program Files\\Tencent\\QQNT',
      },
    },
    informationAggregation: {
      enabled: false,
      pollIntervalMs: 30000,
      historyCountPerGroup: 80,
      retentionDays: 7,
      topicLookbackHours: 48,
      topicWindowMinutes: 120,
      maxStoredMessages: 5000,
      maxTopics: 30,
      groups: [
        { id: '123456789', name: '项目交流', enabled: true, priority: 1.5 },
        { id: '987654321', name: '日常信息', enabled: true, priority: 1 },
      ],
      interests: {
        positiveKeywords: ['发布', '活动', '工具'],
        negativeKeywords: ['闲聊'],
        announcementKeywords: ['通知', '变更'],
      },
    },
    briefRelay: {
      enabled: false,
      endpoint: 'https://assistant.example.com',
      writeToken: '',
      writeTokenConfigured: true,
      requestTimeoutMs: 10000,
      autoSync: { enabled: false, checkIntervalMs: 60000, pauseOnBattery: true },
    },
  };
  return {
    generatedAt: new Date().toISOString(),
    sourcePath: 'C:\\Users\\User\\AppData\\Roaming\\DesktopConsole\\personal-config.json',
    sourceKind: 'user-data',
    overallStatus: 'attention',
    counts: { pass: 5, warning: 2, fail: 0, skipped: 8 },
    checks: [
      { id: 'config-source', category: 'configuration', label: '个人配置文件', status: 'pass', summary: '已加载配置' },
      { id: 'agenda-source', category: 'agenda', label: '时间表来源', status: 'pass', summary: '文件可访问' },
      { id: 'aggregation-groups', category: 'aggregation', label: '关注范围', status: 'skipped', summary: '信息聚合未启用' },
      { id: 'qq-runtime-state', category: 'qq', label: '本机运行状态', status: 'warning', summary: '自动接入当前未运行' },
      { id: 'relay-endpoint', category: 'relay', label: '中继地址', status: 'skipped', summary: '多端中继未启用' },
    ],
    warnings: [],
    config,
    safety: { processMutation: false, networkScope: 'none' },
    restartRequired: false,
  };
}

function mockAssistantSnapshot(): AssistantControlSnapshot {
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    settings: {
      schemaVersion: 1,
      reminders: {
        enabled: true,
        agendaEnabled: true,
        agendaLeadMinutes: 15,
        actionsEnabled: true,
        actionLeadMinutes: 30,
        quietHoursEnabled: true,
        quietHoursStart: '23:00',
        quietHoursEnd: '07:30',
        defaultSnoozeMinutes: 15,
      },
      quickActions: {
        codexTarget: '',
        entertainmentUrl: 'https://www.bilibili.com',
      },
      globalShortcut: {
        enabled: true,
        accelerator: 'Ctrl+Shift+Space',
      },
    },
    quietHoursActive: false,
    nextAgenda: null,
    actionCounts: { open: 3, scheduled: 2, unscheduled: 1, overdue: 0 },
    reminders: { pending: [], recent: [] },
    quickActions: {
      codex: { key: 'codex', label: 'Codex', available: true, configured: false, detail: '已自动识别' },
      entertainment: { key: 'entertainment', label: 'Bilibili', available: true, configured: true, detail: '已配置' },
    },
    executions: { recent: [] },
    warnings: [],
  };
}

function mockManualEvents(): ManualAgendaEventsSnapshot {
  const now = new Date();
  const later = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  later.setHours(16, 0, 0, 0);
  return {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    events: [{
      id: 'event-preview',
      title: '每周整理',
      description: '检查下一周安排并补充备注',
      start: later.toISOString(),
      end: new Date(later.getTime() + 45 * 60 * 1000).toISOString(),
      recurrence: 'weekly',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    }],
  };
}

function mockAgendaSnapshot(): AgendaSnapshot {
  const now = new Date();
  const firstStart = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  const secondStart = new Date(now.getTime() + 26 * 60 * 60 * 1000);
  const items: AgendaItem[] = [
    {
      id: 'agenda-preview-1',
      seriesId: 'agenda-preview-series-1',
      source: 'course',
      title: '项目讨论',
      start: firstStart.toISOString(),
      end: new Date(firstStart.getTime() + 90 * 60 * 1000).toISOString(),
      location: '线上会议',
      unifiedNote: '提前整理本周进展。',
      ongoing: false,
    },
    {
      id: 'agenda-preview-2',
      seriesId: 'agenda-preview-series-2',
      source: 'manual',
      title: '每周整理',
      start: secondStart.toISOString(),
      end: new Date(secondStart.getTime() + 45 * 60 * 1000).toISOString(),
      ongoing: false,
    },
  ];
  return {
    generatedAt: now.toISOString(),
    next: items[0],
    upcoming: items,
    hidden: [],
    warnings: [],
  };
}

function mockQQStatus(): QQRuntimeStatus {
  return {
    mode: 'stopped',
    transitioning: false,
    updatedAt: new Date().toISOString(),
    message: '本机组件当前均未运行',
    components: {
      personalQQ: { running: false, processCount: 0 },
      napCat: { running: false, processCount: 0, apiHealthy: false },
      astrBot: { running: false, processCount: 0, wsHealthy: false },
    },
  };
}

function StatusIcon({ status }: { status: DiagnosticCheckStatus | ConfigurationConnectionTestResult['status'] }) {
  if (status === 'pass' || status === 'ready') return <CheckIcon />;
  if (status === 'fail' || status === 'blocked') return <BlockedIcon />;
  if (status === 'warning' || status === 'attention') return <WarningIcon />;
  return <EyeIcon />;
}

function ToggleRow({
  title,
  description,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="settings-toggle-row">
      <span className="settings-row-copy">
        <strong>{title}</strong>
        <small>{description}</small>
      </span>
      <span className="settings-switch">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span aria-hidden="true" />
      </span>
    </label>
  );
}

function Field({
  label,
  hint,
  children,
  wide = false,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label className={'settings-field' + (wide ? ' settings-field--wide' : '')}>
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

function PathField({
  label,
  value,
  hint,
  disabled,
  onChange,
  onBrowse,
}: {
  label: string;
  value: string;
  hint?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onBrowse: () => void;
}) {
  return (
    <Field label={label} hint={hint} wide>
      <span className="settings-path-control">
        <input
          type="text"
          value={value}
          disabled={disabled}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
        <button type="button" className="settings-button settings-button--quiet" disabled={disabled} onClick={onBrowse}>
          <FolderIcon />
          <span>选择</span>
        </button>
      </span>
    </Field>
  );
}

function SettingsGroup({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="settings-group">
      <header className="settings-group__header">
        <span>
          <h2>{title}</h2>
          {description ? <p>{description}</p> : null}
        </span>
        {action}
      </header>
      <div className="settings-group__body">{children}</div>
    </section>
  );
}

function ConnectionResult({ result }: { result?: ConfigurationConnectionTestResult }) {
  if (!result) return null;
  const statusLabel = result.status === 'ready' ? '检查通过' : result.status === 'attention' ? '需要留意' : '检查未通过';
  return (
    <div className={'settings-connection-result is-' + result.status} role={result.success ? 'status' : 'alert'}>
      <StatusIcon status={result.status} />
      <span>
        <strong>{statusLabel} · {result.summary}</strong>
        {result.details.length > 0 ? (
          <ul>{result.details.map((detail) => <li key={detail}>{detail}</li>)}</ul>
        ) : null}
        <small>
          安全范围：不改变进程；{result.safety.networkScope === 'none'
            ? '不访问网络'
            : result.safety.networkScope === 'localhost-only'
              ? '仅检查本机回环接口'
              : '仅访问草稿中填写的中继地址'}
        </small>
      </span>
    </div>
  );
}

function OverviewSection({
  snapshot,
  draft,
  assistant,
  qqStatus,
  dirty,
  onRefresh,
  onReveal,
  busy,
}: {
  snapshot: ConfigurationSnapshot;
  draft: PersonalConfigDraft;
  assistant: AssistantControlSettings;
  qqStatus: QQRuntimeStatus;
  dirty: boolean;
  onRefresh: () => void;
  onReveal: () => void;
  busy: boolean;
}) {
  const statusLabel = snapshot.overallStatus === 'ready'
    ? '设置已经就绪'
    : snapshot.overallStatus === 'attention'
      ? '有几项可以稍后完善'
      : '需要先处理关键设置';
  const statusDetail = snapshot.overallStatus === 'ready'
    ? '已启用的来源通过基础校验，保存后的更改会立即生效。'
    : snapshot.overallStatus === 'attention'
      ? '未启用的来源不会产生连接；现有日程与本地功能仍可使用。'
      : '下方诊断列出了阻止来源正常工作的设置。';
  const sourceRows = [
    {
      label: '周期时间表',
      state: draft.agenda.term ? '已配置' : '未启用',
      detail: draft.agenda.term?.label || '人工安排仍可独立使用',
      active: Boolean(draft.agenda.term),
    },
    {
      label: '主动提醒',
      state: assistant.reminders.enabled ? '已启用' : '已暂停',
      detail: assistant.reminders.enabled ? '按提醒与静默规则运行' : '不会弹出主动提醒',
      active: assistant.reminders.enabled,
    },
    {
      label: '群信息聚合',
      state: draft.informationAggregation.enabled ? '已启用' : '未启用',
      detail: draft.informationAggregation.enabled
        ? String(draft.informationAggregation.groups.filter((group) => group.enabled).length) + ' 个关注群'
        : '不会读取 QQ 群消息',
      active: draft.informationAggregation.enabled,
    },
    {
      label: '多端中继',
      state: draft.briefRelay.enabled ? '已启用' : '未启用',
      detail: draft.briefRelay.enabled ? '连接到指定服务器' : '不会访问远程中继',
      active: draft.briefRelay.enabled,
    },
  ];

  return (
    <>
      <section className={'settings-hero is-' + snapshot.overallStatus}>
        <span className="settings-hero__icon"><StatusIcon status={snapshot.overallStatus} /></span>
        <div>
          <p className="settings-eyebrow">设置状态</p>
          <h2>{statusLabel}</h2>
          <p>{statusDetail}</p>
        </div>
        <dl>
          <div><dt>正常</dt><dd>{snapshot.counts.pass}</dd></div>
          <div><dt>留意</dt><dd>{snapshot.counts.warning}</dd></div>
          <div><dt>阻止</dt><dd>{snapshot.counts.fail}</dd></div>
        </dl>
      </section>

      {dirty ? (
        <div className="settings-inline-alert is-attention" role="status">
          <WarningIcon />
          <span><strong>有尚未保存的更改</strong><small>总览中的诊断仍基于上次保存的设置。</small></span>
        </div>
      ) : null}

      <SettingsGroup title="来源概况" description="只有明确启用的来源才会参与后台工作。">
        <div className="settings-source-list">
          {sourceRows.map((source) => (
            <div className="settings-source-row" key={source.label}>
              <span className={'settings-state-dot' + (source.active ? ' is-active' : '')} aria-hidden="true" />
              <span><strong>{source.label}</strong><small>{source.detail}</small></span>
              <span className="settings-source-state">{source.state}</span>
            </div>
          ))}
        </div>
      </SettingsGroup>

      <SettingsGroup
        title="配置诊断"
        description="检查文件、路径、来源参数和个人数据隔离。"
        action={(
          <button id="settings-agenda-refresh" type="button" className="settings-button settings-button--quiet" disabled={busy} onClick={onRefresh}>
            <RefreshIcon />
            <span>重新检查</span>
          </button>
        )}
      >
        <div className="settings-check-list">
          {snapshot.checks.map((check) => (
            <div className={'settings-check-row is-' + check.status} key={check.id}>
              <StatusIcon status={check.status} />
              <span>
                <strong>{check.label}</strong>
                <small>{check.summary}</small>
                {check.recommendation ? <em>{check.recommendation}</em> : null}
              </span>
              <span className="settings-check-status">{STATUS_LABELS[check.status]}</span>
            </div>
          ))}
        </div>
      </SettingsGroup>

      <SettingsGroup title="个人配置位置" description="配置保存在本机；凭据不会在诊断结果中回显。">
        <div className="settings-config-location">
          <span>
            <strong>{snapshot.sourcePath || '首次保存时创建个人配置'}</strong>
            <small>来源类型：{snapshot.sourceKind === 'user-data'
              ? '应用数据目录'
              : snapshot.sourceKind === 'project-local'
                ? '项目本地文件'
                : snapshot.sourceKind === 'environment'
                  ? '外部指定文件'
                  : '内置空配置'}</small>
          </span>
          <button type="button" className="settings-button settings-button--quiet" onClick={onReveal}>
            <FolderIcon />
            <span>打开位置</span>
          </button>
        </div>
        <p className="settings-safety-note">
          <EyeIcon />
          <span>打开本页不会切换 QQ 模式或启用任何来源。当前本机状态：{qqStatus.transitioning ? '正在切换' : qqStatus.message || qqStatus.mode}。</span>
        </p>
      </SettingsGroup>
    </>
  );
}

function agendaDayKey(value: string): string {
  const date = new Date(value);
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

function agendaDayLabel(value: string): string {
  const date = new Date(value);
  return date.toLocaleDateString('zh-CN', {
    year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  });
}

function agendaTimeRange(item: AgendaItem): string {
  const options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false };
  return `${new Date(item.start).toLocaleTimeString('zh-CN', options)}–${new Date(item.end).toLocaleTimeString('zh-CN', options)}`;
}

function agendaItemMetadata(item: AgendaItem): string {
  return [
    item.source === 'course' ? '导入项' : '人工项',
    item.location,
    item.teacher,
    item.customized ? '已自定义' : '',
    item.unifiedNote ? '有统一备注' : '',
  ].filter(Boolean).join(' · ');
}

function AgendaManagementSection({
  snapshot,
  busy,
  onRefresh,
  onEdit,
  onRestore,
}: {
  snapshot: AgendaSnapshot;
  busy: boolean;
  onRefresh: () => void;
  onEdit: (item: AgendaItem) => void;
  onRestore: (itemId: string) => void;
}) {
  const groups = useMemo(() => {
    const grouped = new Map<string, AgendaItem[]>();
    snapshot.upcoming.forEach((item) => {
      const key = agendaDayKey(item.start);
      grouped.set(key, [...(grouped.get(key) || []), item]);
    });
    return [...grouped.entries()];
  }, [snapshot.upcoming]);

  return (
    <>
      <div className="settings-section-intro">
        <p className="settings-eyebrow">未来安排</p>
        <h2>日程管理</h2>
        <p>集中浏览未来条目，并编辑单次内容或整个循环共享的统一备注。</p>
      </div>

      {snapshot.warnings.length > 0 ? (
        <div className="settings-inline-alert is-attention" role="status">
          <WarningIcon />
          <span><strong>日程包含提示</strong><small>{snapshot.warnings[0]}</small></span>
        </div>
      ) : null}

      <SettingsGroup
        title="未来安排"
        description={`显示接下来 ${snapshot.upcoming.length} 项；编辑后立即保存到本机。`}
        action={(
          <button type="button" className="settings-button settings-button--quiet" disabled={busy} onClick={onRefresh}>
            <RefreshIcon />
            <span>{busy ? '刷新中…' : '刷新'}</span>
          </button>
        )}
      >
        {groups.length > 0 ? (
          <div className="settings-agenda-list">
            {groups.map(([day, items]) => (
              <section className="settings-agenda-day" key={day} aria-labelledby={`agenda-day-${day}`}>
                <header>
                  <h3 id={`agenda-day-${day}`}>{agendaDayLabel(items[0].start)}</h3>
                  <span>{items.length} 项</span>
                </header>
                <div>
                  {items.map((item) => (
                    <button type="button" className="settings-agenda-row" key={item.id} onClick={() => onEdit(item)}>
                      <time dateTime={item.start}>{agendaTimeRange(item)}</time>
                      <span>
                        <strong>{item.title}</strong>
                        <small>{agendaItemMetadata(item) || '无附加信息'}</small>
                        {item.unifiedNote ? <small>统一备注 · {item.unifiedNote}</small> : null}
                        {item.note ? <small>本次备注 · {item.note}</small> : null}
                      </span>
                      <span className="settings-row-action"><EditIcon /><span>编辑</span></span>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="settings-empty-state">
            <ScheduleIcon />
            <span><strong>暂无未来安排</strong><small>可以在“日程来源”中导入周期时间表或添加人工日程。</small></span>
          </div>
        )}
      </SettingsGroup>

      {snapshot.hidden.length > 0 ? (
        <SettingsGroup title="已隐藏条目" description="恢复后，条目会重新出现在日程与提醒中。">
          <div className="settings-hidden-agenda-list">
            {snapshot.hidden.map((item) => (
              <div className="settings-hidden-agenda-row" key={item.id}>
                <span>
                  <strong>{item.title}</strong>
                  <small>{formatDateTime(item.start)} · {agendaTimeRange(item)}</small>
                </span>
                <button type="button" className="settings-button settings-button--quiet" disabled={busy} onClick={() => onRestore(item.id)}>
                  恢复
                </button>
              </div>
            ))}
          </div>
        </SettingsGroup>
      ) : null}
    </>
  );
}

function defaultTermDraft(): NonNullable<PersonalConfigDraft['agenda']['term']> {
  const today = new Date();
  const weekday = today.getDay() || 7;
  today.setDate(today.getDate() - weekday + 1);
  const monday = [today.getFullYear(), pad(today.getMonth() + 1), pad(today.getDate())].join('-');
  return {
    id: 'cycle-' + today.getFullYear(),
    label: '当前周期',
    timezone: 'Asia/Shanghai',
    utcOffset: '+08:00',
    weekOneMonday: monday,
    sourcePath: '',
    sheetName: '',
    periods: cloneValue(DEFAULT_PERIODS),
  };
}

function ScheduleSection({
  draft,
  events,
  connection,
  busy,
  onChange,
  onPickPath,
  onTest,
  onCreateEvent,
  onEditEvent,
}: {
  draft: PersonalConfigDraft;
  events: ManualAgendaEventsSnapshot;
  connection?: ConfigurationConnectionTestResult;
  busy: boolean;
  onChange: (draft: PersonalConfigDraft) => void;
  onPickPath: (kind: ConfigurationPathKind) => Promise<string | null>;
  onTest: () => void;
  onCreateEvent: () => void;
  onEditEvent: (event: ManualAgendaEvent) => void;
}) {
  const term = draft.agenda.term;
  const setTerm = (next: NonNullable<PersonalConfigDraft['agenda']['term']> | null) => {
    onChange({ ...draft, agenda: { term: next } });
  };
  const updateTerm = (patch: Partial<NonNullable<PersonalConfigDraft['agenda']['term']>>) => {
    if (!term) return;
    setTerm({ ...term, ...patch });
  };
  const renamePeriod = (oldName: string, nextName: string) => {
    if (!term) return;
    const entries = Object.entries(term.periods).map(([name, period]) => (
      [name === oldName ? nextName : name, period] as const
    ));
    updateTerm({ periods: Object.fromEntries(entries) });
  };
  const updatePeriod = (name: string, field: 'start' | 'end', value: string) => {
    if (!term) return;
    updateTerm({
      periods: {
        ...term.periods,
        [name]: { ...term.periods[name], [field]: value },
      },
    });
  };
  const removePeriod = (name: string) => {
    if (!term) return;
    updateTerm({ periods: Object.fromEntries(Object.entries(term.periods).filter(([key]) => key !== name)) });
  };
  const addPeriod = () => {
    if (!term) return;
    let index = Object.keys(term.periods).length + 1;
    let name = '时段 ' + index;
    while (term.periods[name]) {
      index += 1;
      name = '时段 ' + index;
    }
    updateTerm({ periods: { ...term.periods, [name]: { start: '09:00', end: '10:00' } } });
  };

  return (
    <>
      <div className="settings-section-intro">
        <p className="settings-eyebrow">时间与周期</p>
        <h2>日程来源</h2>
        <p>导入固定周期安排，并在同一处维护单次或周期的人工日程。</p>
      </div>

      <SettingsGroup title="周期时间表" description="读取本地表格生成未来安排；关闭后不会删除人工日程。">
        <ToggleRow
          title="启用本地时间表"
          description="保存后立即重新载入；不会修改原始文件。"
          checked={Boolean(term)}
          onChange={(checked) => setTerm(checked ? defaultTermDraft() : null)}
        />
        {term ? (
          <div className="settings-form-grid settings-form-grid--schedule">
            <Field label="时间表名称">
              <input type="text" value={term.label} onChange={(event) => updateTerm({ label: event.target.value })} />
            </Field>
            <Field label="第一周周一" hint="用于把周期周次映射到实际日期">
              <input type="date" value={term.weekOneMonday} onChange={(event) => updateTerm({ weekOneMonday: event.target.value })} />
            </Field>
            <PathField
              label="来源文件"
              value={term.sourcePath}
              hint="支持旧版 .xls；当前不会修改该文件"
              onChange={(value) => updateTerm({ sourcePath: value })}
              onBrowse={() => {
                void onPickPath('schedule-file').then((value) => {
                  if (value) updateTerm({ sourcePath: value });
                });
              }}
            />
            <details className="settings-disclosure settings-field--wide">
              <summary><span>解析与时间段</span><small>工作表、时区和导入行匹配</small><ChevronIcon /></summary>
              <div className="settings-disclosure__body">
                <div className="settings-form-grid">
                  <Field label="工作表名称" hint="留空时自动选择第一个工作表">
                    <input type="text" value={term.sheetName} onChange={(event) => updateTerm({ sheetName: event.target.value })} />
                  </Field>
                  <Field label="时区">
                    <input type="text" value={term.timezone} onChange={(event) => updateTerm({ timezone: event.target.value })} />
                  </Field>
                  <Field label="UTC 偏移">
                    <input type="text" value={term.utcOffset} onChange={(event) => updateTerm({ utcOffset: event.target.value })} />
                  </Field>
                  <Field label="内部标识">
                    <input type="text" value={term.id} onChange={(event) => updateTerm({ id: event.target.value })} />
                  </Field>
                </div>
                <div className="settings-period-heading">
                  <span><strong>时间段映射</strong><small>名称需与来源文件中的时间段一致。</small></span>
                  <button type="button" className="settings-button settings-button--quiet" onClick={addPeriod}>
                    <PlusIcon />
                    <span>添加时间段</span>
                  </button>
                </div>
                <div className="settings-period-list">
                  {Object.entries(term.periods).map(([name, period], index) => (
                    <div className="settings-period-row" key={String(index)}>
                      <input aria-label="时间段名称" type="text" value={name} onChange={(event) => renamePeriod(name, event.target.value)} />
                      <input aria-label={name + '开始时间'} type="time" value={period.start} onChange={(event) => updatePeriod(name, 'start', event.target.value)} />
                      <span aria-hidden="true">—</span>
                      <input aria-label={name + '结束时间'} type="time" value={period.end} onChange={(event) => updatePeriod(name, 'end', event.target.value)} />
                      <button type="button" className="settings-icon-button" aria-label={'删除' + name} onClick={() => removePeriod(name)}>
                        <TrashIcon />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </details>
            <div className="settings-test-row settings-field--wide">
              <span>
                <strong>读取检查</strong>
                <small>只读取当前草稿中的文件，不保存设置。</small>
              </span>
              <button type="button" className="settings-button settings-button--secondary" disabled={busy} onClick={onTest}>
                <EyeIcon />
                <span>{busy ? '检查中…' : '测试读取'}</span>
              </button>
            </div>
            <ConnectionResult result={connection} />
          </div>
        ) : (
          <div className="settings-empty-state">
            <ScheduleIcon />
            <span><strong>当前只使用人工日程</strong><small>需要固定周期安排时再启用本地时间表。</small></span>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup
        title="人工日程"
        description="单次和周期日程统一保存；周期日程的说明由每次发生共享。"
        action={(
          <button id="settings-add-manual-event" type="button" className="settings-button settings-button--primary" onClick={onCreateEvent}>
            <PlusIcon />
            <span>添加日程</span>
          </button>
        )}
      >
        {events.warning ? (
          <div className="settings-inline-alert is-critical" role="alert">
            <BlockedIcon />
            <span><strong>读取人工日程时遇到问题</strong><small>{events.warning}</small></span>
          </div>
        ) : null}
        {events.events.length > 0 ? (
          <div className="settings-event-list">
            {events.events.map((event) => (
              <button type="button" className="settings-event-row" key={event.id} onClick={() => onEditEvent(event)}>
                <span className="settings-event-date">{formatDateTime(event.start)}</span>
                <span>
                  <strong>{event.title}</strong>
                  <small>{RECURRENCE_LABELS[event.recurrence]}{event.description ? ' · ' + event.description : ''}</small>
                </span>
                <span className="settings-row-action"><EditIcon /><span>编辑</span></span>
              </button>
            ))}
          </div>
        ) : (
          <div className="settings-empty-state">
            <ScheduleIcon />
            <span><strong>还没有人工日程</strong><small>待处理事项在桌面“事项”中记录；这里维护带起止时间的安排。</small></span>
          </div>
        )}
      </SettingsGroup>
    </>
  );
}

function QuickLaunchSettings({
  items,
  busy,
  onChange,
  onPickPath,
}: {
  items: QuickLaunchItemConfig[];
  busy: boolean;
  onChange: (items: QuickLaunchItemConfig[]) => void;
  onPickPath: (kind: ConfigurationPathKind) => Promise<string | null>;
}) {
  const updateItem = (index: number, patch: Partial<QuickLaunchItemConfig>) => {
    onChange(items.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  };
  const addItem = () => {
    if (items.length >= 20) return;
    let suffix = items.length + 1;
    let id = `quick-${Date.now().toString(36)}-${suffix}`;
    while (items.some((item) => item.id === id)) {
      suffix += 1;
      id = `quick-${Date.now().toString(36)}-${suffix}`;
    }
    onChange([...items, { id, label: '新入口', type: 'url', target: 'https://' }]);
  };
  const changeType = (index: number, type: QuickLaunchItemType) => {
    const item = items[index];
    const target = type === 'url'
      ? (item.type === 'url' ? item.target : 'https://')
      : item.type === 'url' ? '' : item.target;
    updateItem(index, { type, target });
  };

  return (
    <SettingsGroup
      title="快速打开"
      description="三点菜单中的二级列表；名称和目标保存在个人配置文件中。"
      action={(
        <button type="button" className="settings-button settings-button--primary" disabled={busy || items.length >= 20} onClick={addItem}>
          <PlusIcon />
          <span>添加入口</span>
        </button>
      )}
    >
      {items.length > 0 ? (
        <div className="settings-quick-launch-list">
          {items.map((item, index) => (
            <div className="settings-quick-launch-row" key={item.id} role="group" aria-label={`编辑 ${item.label || '未命名入口'}`}>
              <Field label="名称">
                <input
                  type="text"
                  maxLength={80}
                  value={item.label}
                  onChange={(event) => updateItem(index, { label: event.target.value })}
                />
              </Field>
              <Field label="类型">
                <select value={item.type} onChange={(event) => changeType(index, event.target.value as QuickLaunchItemType)}>
                  <option value="codex">Codex</option>
                  <option value="application">程序或快捷方式</option>
                  <option value="url">网页</option>
                </select>
              </Field>
              <Field
                label={item.type === 'url' ? '链接' : '目标'}
                hint={item.type === 'codex' ? '留空时自动识别 Codex' : undefined}
              >
                {item.type === 'url' ? (
                  <input
                    type="url"
                    spellCheck={false}
                    value={item.target}
                    onChange={(event) => updateItem(index, { target: event.target.value })}
                  />
                ) : (
                  <span className="settings-path-control">
                    <input
                      type="text"
                      spellCheck={false}
                      value={item.target}
                      onChange={(event) => updateItem(index, { target: event.target.value })}
                    />
                    <button
                      type="button"
                      className="settings-button settings-button--quiet"
                      disabled={busy}
                      onClick={() => {
                        void onPickPath('shortcut').then((value) => {
                          if (value) updateItem(index, { target: value });
                        });
                      }}
                    >
                      <FolderIcon />
                      <span>选择</span>
                    </button>
                  </span>
                )}
              </Field>
              <button
                type="button"
                className="settings-icon-button"
                aria-label={`移除 ${item.label || '未命名入口'}`}
                disabled={busy}
                onClick={() => onChange(items.filter((_candidate, itemIndex) => itemIndex !== index))}
              >
                <TrashIcon />
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="settings-empty-state">
          <PlusIcon />
          <span><strong>快速打开列表为空</strong><small>添加程序、快捷方式或网页后，它们会出现在桌面磁贴的三点菜单中。</small></span>
        </div>
      )}
    </SettingsGroup>
  );
}

function AssistantSection({
  settings,
  quickLaunch,
  busy,
  onChange,
  onQuickLaunchChange,
  onPickPath,
}: {
  settings: AssistantControlSettings;
  quickLaunch: QuickLaunchItemConfig[];
  busy: boolean;
  onChange: (settings: AssistantControlSettings) => void;
  onQuickLaunchChange: (items: QuickLaunchItemConfig[]) => void;
  onPickPath: (kind: ConfigurationPathKind) => Promise<string | null>;
}) {
  const updateReminders = (patch: Partial<AssistantControlSettings['reminders']>) => {
    onChange({ ...settings, reminders: { ...settings.reminders, ...patch } });
  };
  const updateShortcut = (patch: Partial<AssistantControlSettings['globalShortcut']>) => {
    onChange({ ...settings, globalShortcut: { ...settings.globalShortcut, ...patch } });
  };

  return (
    <>
      <div className="settings-section-intro">
        <p className="settings-eyebrow">注意力管理</p>
        <h2>提醒与入口</h2>
        <p>决定助手何时打断你，以及从其他应用快速回到常用操作的方式。</p>
      </div>

      <SettingsGroup title="主动提醒" description="普通更新保持安静；只有到达提醒时间的事项才进入通知。">
        <ToggleRow
          title="启用主动提醒"
          description="关闭后仍会显示日程，但不会弹出提醒通知。"
          checked={settings.reminders.enabled}
          onChange={(checked) => updateReminders({ enabled: checked })}
        />
        <div className="settings-nested-block">
          <ToggleRow
            title="日程提醒"
            description="来自周期时间表和人工日程。"
            checked={settings.reminders.agendaEnabled}
            disabled={!settings.reminders.enabled}
            onChange={(checked) => updateReminders({ agendaEnabled: checked })}
          />
          <Field label="提前时间">
            <select
              value={settings.reminders.agendaLeadMinutes}
              disabled={!settings.reminders.enabled || !settings.reminders.agendaEnabled}
              onChange={(event) => updateReminders({ agendaLeadMinutes: Number(event.target.value) })}
            >
              {[0, 5, 10, 15, 30, 60].map((value) => (
                <option key={value} value={value}>{value === 0 ? '准时' : '提前 ' + value + ' 分钟'}</option>
              ))}
            </select>
          </Field>
        </div>
        <div className="settings-nested-block">
          <ToggleRow
            title="待办提醒"
            description="只提醒明确设置了时间的待处理事项。"
            checked={settings.reminders.actionsEnabled}
            disabled={!settings.reminders.enabled}
            onChange={(checked) => updateReminders({ actionsEnabled: checked })}
          />
          <Field label="提前时间">
            <select
              value={settings.reminders.actionLeadMinutes}
              disabled={!settings.reminders.enabled || !settings.reminders.actionsEnabled}
              onChange={(event) => updateReminders({ actionLeadMinutes: Number(event.target.value) })}
            >
              {[0, 10, 15, 30, 60, 120, 1440].map((value) => (
                <option key={value} value={value}>{value === 1440 ? '提前 1 天' : value === 0 ? '准时' : '提前 ' + value + ' 分钟'}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="默认延后时间" hint="在提醒中选择“稍后”时使用">
          <select
            value={settings.reminders.defaultSnoozeMinutes}
            onChange={(event) => updateReminders({ defaultSnoozeMinutes: Number(event.target.value) })}
          >
            {[5, 10, 15, 30, 60, 120].map((value) => <option key={value} value={value}>{value} 分钟</option>)}
          </select>
        </Field>
      </SettingsGroup>

      <SettingsGroup title="静默时段" description="静默期间不弹出通知；结束后仍有效的提醒会补发。">
        <ToggleRow
          title="启用每日静默"
          description="适用于跨越午夜的时段。"
          checked={settings.reminders.quietHoursEnabled}
          disabled={!settings.reminders.enabled}
          onChange={(checked) => updateReminders({ quietHoursEnabled: checked })}
        />
        <div className="settings-form-grid">
          <Field label="开始">
            <input
              type="time"
              value={settings.reminders.quietHoursStart}
              disabled={!settings.reminders.quietHoursEnabled}
              onChange={(event) => updateReminders({ quietHoursStart: event.target.value })}
            />
          </Field>
          <Field label="结束">
            <input
              type="time"
              value={settings.reminders.quietHoursEnd}
              disabled={!settings.reminders.quietHoursEnabled}
              onChange={(event) => updateReminders({ quietHoursEnd: event.target.value })}
            />
          </Field>
        </div>
      </SettingsGroup>

      <SettingsGroup title="全局快速入口" description="在其他应用前台时，也能唤起桌面助手并聚焦快速记录。">
        <ToggleRow
          title="启用全局快捷键"
          description="若组合被其他程序占用，保存后会给出明确提示。"
          checked={settings.globalShortcut.enabled}
          onChange={(checked) => updateShortcut({ enabled: checked })}
        />
        <Field label="快捷键组合">
          <select
            value={settings.globalShortcut.accelerator}
            disabled={!settings.globalShortcut.enabled}
            onChange={(event) => updateShortcut({
              accelerator: event.target.value as AssistantControlSettings['globalShortcut']['accelerator'],
            })}
          >
            {ASSISTANT_GLOBAL_SHORTCUT_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </Field>
      </SettingsGroup>

      <QuickLaunchSettings
        items={quickLaunch}
        busy={busy}
        onChange={onQuickLaunchChange}
        onPickPath={onPickPath}
      />
    </>
  );
}

function keywordText(values: string[]): string {
  return values.join('，');
}

function parseKeywordText(value: string): string[] {
  return value
    .split(/[，,\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 100);
}

function InformationSection({
  draft,
  connection,
  busy,
  onChange,
  onTest,
}: {
  draft: PersonalConfigDraft;
  connection?: ConfigurationConnectionTestResult;
  busy: boolean;
  onChange: (draft: PersonalConfigDraft) => void;
  onTest: () => void;
}) {
  const aggregation = draft.informationAggregation;
  const update = (patch: Partial<PersonalConfigDraft['informationAggregation']>) => {
    onChange({ ...draft, informationAggregation: { ...aggregation, ...patch } });
  };
  const updateInterests = (patch: Partial<PersonalConfigDraft['informationAggregation']['interests']>) => {
    update({ interests: { ...aggregation.interests, ...patch } });
  };
  const updateGroup = (index: number, patch: Partial<PersonalConfigDraft['informationAggregation']['groups'][number]>) => {
    update({ groups: aggregation.groups.map((group, groupIndex) => groupIndex === index ? { ...group, ...patch } : group) });
  };
  const removeGroup = (index: number) => {
    update({ groups: aggregation.groups.filter((_group, groupIndex) => groupIndex !== index) });
  };
  const addGroup = () => {
    if (aggregation.groups.length >= 20) return;
    update({
      groups: [...aggregation.groups, {
        id: '',
        name: '新关注群',
        enabled: true,
        priority: 1,
      }],
    });
  };

  return (
    <>
      <div className="settings-section-intro">
        <p className="settings-eyebrow">外围注意力</p>
        <h2>信息来源</h2>
        <p>限定需要关注的群聊与主题线索。保存配置不会自动切换到 Bot 模式。</p>
      </div>

      <SettingsGroup title="群信息聚合" description="默认关闭；启用后仅在本机接入可用时按间隔读取目标群。">
        <ToggleRow
          title="启用信息聚合"
          description="需要本机 QQ 自动接入已配置并运行。"
          checked={aggregation.enabled}
          onChange={(checked) => update({ enabled: checked })}
        />
        <p className="settings-safety-note">
          <EyeIcon />
          <span>本页只管理范围与规则。实际读取、同步和模式切换仍由你明确触发或由已启用的后台策略执行。</span>
        </p>
      </SettingsGroup>

      <SettingsGroup
        title="关注群"
        description="建议先添加 3–5 个；名称只用于本地识别。"
        action={(
          <button
            type="button"
            className="settings-button settings-button--quiet"
            disabled={aggregation.groups.length >= 20}
            onClick={addGroup}
          >
            <PlusIcon />
            <span>添加群</span>
          </button>
        )}
      >
        {aggregation.groups.length > 0 ? (
          <div className="settings-group-editor">
            {aggregation.groups.map((group, index) => (
              <div className="settings-group-row" key={String(index)}>
                <label className="settings-checkbox-cell">
                  <input
                    type="checkbox"
                    checked={group.enabled}
                    aria-label={'启用' + (group.name || '该群')}
                    onChange={(event) => updateGroup(index, { enabled: event.target.checked })}
                  />
                </label>
                <Field label="群号">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={group.id}
                    placeholder="5–15 位数字"
                    onChange={(event) => updateGroup(index, { id: event.target.value.replace(/\D/g, '').slice(0, 15) })}
                  />
                </Field>
                <Field label="本地名称">
                  <input type="text" value={group.name} onChange={(event) => updateGroup(index, { name: event.target.value })} />
                </Field>
                <Field label="优先级">
                  <select value={group.priority} onChange={(event) => updateGroup(index, { priority: Number(event.target.value) })}>
                    <option value={0.5}>较低</option>
                    <option value={1}>普通</option>
                    <option value={1.5}>较高</option>
                    <option value={2}>重点</option>
                  </select>
                </Field>
                <button
                  type="button"
                  className="settings-icon-button"
                  aria-label={'删除' + (group.name || '该群')}
                  onClick={() => removeGroup(index)}
                >
                  <TrashIcon />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="settings-empty-state">
            <InformationIcon />
            <span><strong>尚未指定关注群</strong><small>真实接入前再填写群号也可以。</small></span>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup title="主题线索" description="关键词参与主题排序，不会直接触发自动回复或发送消息。">
        <div className="settings-form-grid">
          <Field label="希望优先看到" hint="用逗号分隔，最多 100 个">
            <textarea
              rows={3}
              value={keywordText(aggregation.interests.positiveKeywords)}
              onChange={(event) => updateInterests({ positiveKeywords: parseKeywordText(event.target.value) })}
            />
          </Field>
          <Field label="希望降低权重" hint="普通噪声或不感兴趣的主题">
            <textarea
              rows={3}
              value={keywordText(aggregation.interests.negativeKeywords)}
              onChange={(event) => updateInterests({ negativeKeywords: parseKeywordText(event.target.value) })}
            />
          </Field>
          <Field label="通知型线索" hint="用于识别可能需要查看的信息" wide>
            <textarea
              rows={2}
              value={keywordText(aggregation.interests.announcementKeywords)}
              onChange={(event) => updateInterests({ announcementKeywords: parseKeywordText(event.target.value) })}
            />
          </Field>
        </div>
      </SettingsGroup>

      <SettingsGroup title="读取与保留" description="控制本机读取频率和历史数据上限。">
        <details className="settings-disclosure" open={false}>
          <summary><span>高级来源参数</span><small>通常保持默认即可</small><ChevronIcon /></summary>
          <div className="settings-disclosure__body settings-form-grid">
            <Field label="轮询间隔（秒）">
              <input
                type="number"
                min={15}
                max={600}
                value={Math.round(aggregation.pollIntervalMs / 1000)}
                onChange={(event) => update({ pollIntervalMs: Number(event.target.value) * 1000 })}
              />
            </Field>
            <Field label="每群读取条数">
              <input type="number" min={10} max={200} value={aggregation.historyCountPerGroup} onChange={(event) => update({ historyCountPerGroup: Number(event.target.value) })} />
            </Field>
            <Field label="本地保留天数">
              <input type="number" min={1} max={90} value={aggregation.retentionDays} onChange={(event) => update({ retentionDays: Number(event.target.value) })} />
            </Field>
            <Field label="主题回看小时">
              <input type="number" min={1} max={720} value={aggregation.topicLookbackHours} onChange={(event) => update({ topicLookbackHours: Number(event.target.value) })} />
            </Field>
            <Field label="主题合并窗口（分钟）">
              <input type="number" min={10} max={1440} value={aggregation.topicWindowMinutes} onChange={(event) => update({ topicWindowMinutes: Number(event.target.value) })} />
            </Field>
            <Field label="最多保留消息">
              <input type="number" min={100} max={50000} value={aggregation.maxStoredMessages} onChange={(event) => update({ maxStoredMessages: Number(event.target.value) })} />
            </Field>
            <Field label="最多展示主题">
              <input type="number" min={1} max={100} value={aggregation.maxTopics} onChange={(event) => update({ maxTopics: Number(event.target.value) })} />
            </Field>
          </div>
        </details>
        <div className="settings-test-row">
          <span>
            <strong>本机接入检查</strong>
            <small>仅检查草稿中的路径、进程与回环接口，不启用来源。</small>
          </span>
          <button type="button" className="settings-button settings-button--secondary" disabled={busy} onClick={onTest}>
            <EyeIcon />
            <span>{busy ? '检查中…' : '检查本机接入'}</span>
          </button>
        </div>
        <ConnectionResult result={connection} />
      </SettingsGroup>
    </>
  );
}

function QQSection({
  draft,
  status,
  connection,
  busy,
  onChange,
  onPickPath,
  onTest,
}: {
  draft: PersonalConfigDraft;
  status: QQRuntimeStatus;
  connection?: ConfigurationConnectionTestResult;
  busy: boolean;
  onChange: (draft: PersonalConfigDraft) => void;
  onPickPath: (kind: ConfigurationPathKind) => Promise<string | null>;
  onTest: () => void;
}) {
  const runtime = draft.qqRuntime;
  const update = (patch: Partial<PersonalConfigDraft['qqRuntime']>) => {
    onChange({ ...draft, qqRuntime: { ...runtime, ...patch } });
  };
  const updateAstrBot = (patch: Partial<PersonalConfigDraft['qqRuntime']['astrBot']>) => {
    update({ astrBot: { ...runtime.astrBot, ...patch } });
  };
  const updateNapCat = (patch: Partial<PersonalConfigDraft['qqRuntime']['napCat']>) => {
    update({ napCat: { ...runtime.napCat, ...patch } });
  };
  const updatePersonal = (patch: Partial<PersonalConfigDraft['qqRuntime']['personalQQ']>) => {
    update({ personalQQ: { ...runtime.personalQQ, ...patch } });
  };
  const modeLabel = status.mode === 'personal'
    ? '个人模式运行中'
    : status.mode === 'bot'
      ? '自动模式运行中'
      : status.mode === 'mixed'
        ? '检测到模式冲突'
        : status.mode === 'transitioning'
          ? '正在切换模式'
          : status.mode === 'error'
            ? '状态检查失败'
            : status.mode === 'unconfigured'
              ? '尚未配置'
              : '组件当前均未运行';

  return (
    <>
      <div className="settings-section-intro">
        <p className="settings-eyebrow">本机来源适配</p>
        <h2>QQ 本机接入</h2>
        <p>配置个人客户端、NapCat 与 AstrBot 的位置。模式切换仍只保留在系统托盘。</p>
      </div>

      <section className={'settings-runtime-summary is-' + (status.mode === 'mixed' || status.mode === 'error' ? 'blocked' : 'neutral')}>
        <LocalSourceIcon />
        <span>
          <strong>{modeLabel}</strong>
          <small>{status.message || '最近检查：' + new Date(status.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</small>
        </span>
        <div className="settings-runtime-components" aria-label="本机组件状态">
          <span>{status.components.personalQQ.running ? '●' : '○'} QQ · {status.components.personalQQ.processCount}</span>
          <span>{status.components.napCat.running ? '●' : '○'} NapCat · {status.components.napCat.processCount}</span>
          <span>{status.components.astrBot.running ? '●' : '○'} AstrBot · {status.components.astrBot.processCount}</span>
        </div>
      </section>

      <SettingsGroup title="运行时管理" description="启用后允许托盘执行个人模式与自动模式之间的显式切换。">
        <ToggleRow
          title="启用 QQ 运行时管理"
          description="保存本项不会立即启动、停止或切换任何进程。"
          checked={runtime.enabled}
          onChange={(checked) => update({ enabled: checked })}
        />
        <ToggleRow
          title="自动模式启动失败时回到个人模式"
          description="避免自动组件异常后长期占用登录状态。"
          checked={runtime.rollbackToPersonalOnBotFailure}
          disabled={!runtime.enabled}
          onChange={(checked) => update({ rollbackToPersonalOnBotFailure: checked })}
        />
        <p className="settings-safety-note">
          <WarningIcon />
          <span>个人客户端与自动组件可能互相挤占登录。所有模式切换都要求在托盘中明确执行，本设置页不会代替你切换。</span>
        </p>
      </SettingsGroup>

      <SettingsGroup title="个人客户端" description="切换到个人模式时使用的本机程序。">
        <PathField
          label="程序路径"
          value={runtime.personalQQ.executable}
          disabled={busy}
          onChange={(value) => updatePersonal({ executable: value })}
          onBrowse={() => {
            void onPickPath('executable').then((value) => {
              if (value) updatePersonal({ executable: value });
            });
          }}
        />
        <PathField
          label="安装目录"
          value={runtime.personalQQ.processRoot}
          hint="用于识别属于该客户端的进程"
          disabled={busy}
          onChange={(value) => updatePersonal({ processRoot: value })}
          onBrowse={() => {
            void onPickPath('directory').then((value) => {
              if (value) updatePersonal({ processRoot: value });
            });
          }}
        />
      </SettingsGroup>

      <SettingsGroup title="NapCat" description="自动模式中的 QQ 适配层。">
        <PathField
          label="安装目录"
          value={runtime.napCat.installRoot}
          disabled={busy}
          onChange={(value) => updateNapCat({ installRoot: value })}
          onBrowse={() => {
            void onPickPath('directory').then((value) => {
              if (value) updateNapCat({ installRoot: value });
            });
          }}
        />
        <PathField
          label="启动程序"
          value={runtime.napCat.launcherExecutable}
          disabled={busy}
          onChange={(value) => updateNapCat({ launcherExecutable: value })}
          onBrowse={() => {
            void onPickPath('executable').then((value) => {
              if (value) updateNapCat({ launcherExecutable: value });
            });
          }}
        />
        <PathField
          label="快速登录脚本"
          value={runtime.napCat.quickLoginScript}
          disabled={busy}
          onChange={(value) => updateNapCat({ quickLoginScript: value })}
          onBrowse={() => {
            void onPickPath('script').then((value) => {
              if (value) updateNapCat({ quickLoginScript: value });
            });
          }}
        />
        <PathField
          label="配置目录"
          value={runtime.napCat.configDir}
          hint="用于只读发现已启用的本机 OneBot HTTP 配置"
          disabled={busy}
          onChange={(value) => updateNapCat({ configDir: value })}
          onBrowse={() => {
            void onPickPath('directory').then((value) => {
              if (value) updateNapCat({ configDir: value });
            });
          }}
        />
        <Field label="启动等待（秒）">
          <input
            type="number"
            min={5}
            max={180}
            value={Math.round(runtime.napCat.startupTimeoutMs / 1000)}
            onChange={(event) => updateNapCat({ startupTimeoutMs: Number(event.target.value) * 1000 })}
          />
        </Field>
      </SettingsGroup>

      <SettingsGroup title="AstrBot" description="负责接收本机 OneBot 事件的自动化服务。">
        <PathField
          label="程序路径"
          value={runtime.astrBot.executable}
          disabled={busy}
          onChange={(value) => updateAstrBot({ executable: value })}
          onBrowse={() => {
            void onPickPath('executable').then((value) => {
              if (value) updateAstrBot({ executable: value });
            });
          }}
        />
        <PathField
          label="安装目录"
          value={runtime.astrBot.installRoot}
          disabled={busy}
          onChange={(value) => updateAstrBot({ installRoot: value })}
          onBrowse={() => {
            void onPickPath('directory').then((value) => {
              if (value) updateAstrBot({ installRoot: value });
            });
          }}
        />
        <div className="settings-form-grid">
          <Field label="健康检查地址" hint="仅允许本机回环地址">
            <input type="text" value={runtime.astrBot.healthHost} onChange={(event) => updateAstrBot({ healthHost: event.target.value })} />
          </Field>
          <Field label="健康检查端口">
            <input type="number" min={1} max={65535} value={runtime.astrBot.healthPort} onChange={(event) => updateAstrBot({ healthPort: Number(event.target.value) })} />
          </Field>
          <Field label="启动等待（秒）">
            <input type="number" min={5} max={180} value={Math.round(runtime.astrBot.startupTimeoutMs / 1000)} onChange={(event) => updateAstrBot({ startupTimeoutMs: Number(event.target.value) * 1000 })} />
          </Field>
        </div>
        <ToggleRow
          title="个人模式下保留 AstrBot"
          description="只保留不占用 QQ 登录的后台服务。"
          checked={runtime.astrBot.keepRunningInPersonalMode}
          onChange={(checked) => updateAstrBot({ keepRunningInPersonalMode: checked })}
        />
      </SettingsGroup>

      <SettingsGroup title="只读接入检查" description="根据当前草稿检查路径、进程和本机回环接口。">
        <div className="settings-test-row">
          <span>
            <strong>不会改变当前模式</strong>
            <small>检查不会启动、停止或登录 QQ，也不会保存草稿。</small>
          </span>
          <button type="button" className="settings-button settings-button--secondary" disabled={busy} onClick={onTest}>
            <EyeIcon />
            <span>{busy ? '检查中…' : '开始检查'}</span>
          </button>
        </div>
        <ConnectionResult result={connection} />
      </SettingsGroup>
    </>
  );
}

function RelaySection({
  draft,
  connection,
  busy,
  onChange,
  onTest,
}: {
  draft: PersonalConfigDraft;
  connection?: ConfigurationConnectionTestResult;
  busy: boolean;
  onChange: (draft: PersonalConfigDraft) => void;
  onTest: () => void;
}) {
  const relay = draft.briefRelay;
  const update = (patch: Partial<PersonalConfigDraft['briefRelay']>) => {
    onChange({ ...draft, briefRelay: { ...relay, ...patch } });
  };
  const updateAutoSync = (patch: Partial<PersonalConfigDraft['briefRelay']['autoSync']>) => {
    update({ autoSync: { ...relay.autoSync, ...patch } });
  };

  return (
    <>
      <div className="settings-section-intro">
        <p className="settings-eyebrow">设备互联</p>
        <h2>多端中继</h2>
        <p>把桌面助手的只读简报投影到你控制的服务器与其他设备。</p>
      </div>

      <SettingsGroup title="中继连接" description="默认关闭；远程地址强制使用 HTTPS，本机联调除外。">
        <ToggleRow
          title="启用多端中继"
          description="启用连接能力，但是否自动同步由下方单独控制。"
          checked={relay.enabled}
          onChange={(checked) => update({ enabled: checked })}
        />
        <Field label="服务地址" hint="示例：https://assistant.example.com" wide>
          <input
            type="url"
            value={relay.endpoint}
            placeholder="https://"
            spellCheck={false}
            onChange={(event) => update({ endpoint: event.target.value })}
          />
        </Field>
        <Field
          label="写入令牌"
          hint={relay.writeTokenConfigured && !relay.writeToken
            ? '已安全保存；留空可继续使用现有令牌'
            : '32–512 个安全字符，保存后不再回显'}
          wide
        >
          <input
            type="password"
            value={relay.writeToken}
            placeholder={relay.writeTokenConfigured ? '已配置 · 输入内容可替换' : '填写服务端对应令牌'}
            autoComplete="new-password"
            spellCheck={false}
            onChange={(event) => update({ writeToken: event.target.value })}
          />
        </Field>
        <Field label="请求超时（秒）">
          <input
            type="number"
            min={3}
            max={60}
            value={Math.round(relay.requestTimeoutMs / 1000)}
            onChange={(event) => update({ requestTimeoutMs: Number(event.target.value) * 1000 })}
          />
        </Field>
        <p className="settings-safety-note">
          <EyeIcon />
          <span>令牌只写入个人配置，不会进入诊断结果、界面回显或项目示例文件。</span>
        </p>
      </SettingsGroup>

      <SettingsGroup title="后台同步" description="使用有界检查间隔；网络或电源条件不合适时会等待。">
        <ToggleRow
          title="自动同步简报"
          description="本地信息变化后，按检查间隔发布最新只读简报。"
          checked={relay.autoSync.enabled}
          disabled={!relay.enabled}
          onChange={(checked) => updateAutoSync({ enabled: checked })}
        />
        <Field label="检查间隔">
          <select
            value={relay.autoSync.checkIntervalMs}
            disabled={!relay.enabled || !relay.autoSync.enabled}
            onChange={(event) => updateAutoSync({ checkIntervalMs: Number(event.target.value) })}
          >
            <option value={30000}>30 秒</option>
            <option value={60000}>1 分钟</option>
            <option value={120000}>2 分钟</option>
            <option value={300000}>5 分钟</option>
            <option value={900000}>15 分钟</option>
          </select>
        </Field>
        <ToggleRow
          title="电池供电时暂停"
          description="减少移动设备上的网络与电量消耗。"
          checked={relay.autoSync.pauseOnBattery}
          disabled={!relay.enabled || !relay.autoSync.enabled}
          onChange={(checked) => updateAutoSync({ pauseOnBattery: checked })}
        />
      </SettingsGroup>

      <SettingsGroup title="只读连接检查" description="验证地址与令牌，但不会发布简报、创建设备或启用同步。">
        <div className="settings-test-row">
          <span>
            <strong>读取设备列表</strong>
            <small>只访问草稿中填写的中继地址。</small>
          </span>
          <button type="button" className="settings-button settings-button--secondary" disabled={busy} onClick={onTest}>
            <EyeIcon />
            <span>{busy ? '连接中…' : '测试连接'}</span>
          </button>
        </div>
        <ConnectionResult result={connection} />
      </SettingsGroup>
    </>
  );
}

function ManualEventDialog({
  form,
  busy,
  deleteArmed,
  onChange,
  onCancel,
  onSubmit,
  onDelete,
  onArmDelete,
}: {
  form: ManualEventForm;
  busy: boolean;
  deleteArmed: boolean;
  onChange: (form: ManualEventForm) => void;
  onCancel: () => void;
  onSubmit: () => void;
  onDelete: () => void;
  onArmDelete: () => void;
}) {
  const dialogRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const keepFocusInside = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
      )].filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener('keydown', keepFocusInside);
    return () => dialog.removeEventListener('keydown', keepFocusInside);
  }, []);

  return (
    <div className="settings-dialog-backdrop">
      <form
        ref={dialogRef}
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-event-dialog-title"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <header>
          <span>
            <p className="settings-eyebrow">人工日程</p>
            <h2 id="manual-event-dialog-title">{form.id ? '编辑日程' : '添加日程'}</h2>
          </span>
          <button type="button" className="settings-text-button" disabled={busy} onClick={onCancel}>取消</button>
        </header>
        <div className="settings-dialog__body">
          <Field label="标题" wide>
            <input
              autoFocus
              type="text"
              maxLength={240}
              value={form.title}
              onChange={(event) => onChange({ ...form, title: event.target.value })}
            />
          </Field>
          <div className="settings-form-grid">
            <Field label="开始">
              <input type="datetime-local" value={form.start} onChange={(event) => onChange({ ...form, start: event.target.value })} />
            </Field>
            <Field label="结束">
              <input type="datetime-local" value={form.end} onChange={(event) => onChange({ ...form, end: event.target.value })} />
            </Field>
            <Field label="重复方式">
              <select value={form.recurrence} onChange={(event) => onChange({ ...form, recurrence: event.target.value as ManualAgendaRecurrence })}>
                {Object.entries(RECURRENCE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
          </div>
          <Field label="统一说明" hint="周期日程的每次发生都会共享这段说明" wide>
            <textarea
              rows={4}
              maxLength={4000}
              value={form.description}
              onChange={(event) => onChange({ ...form, description: event.target.value })}
            />
          </Field>
        </div>
        <footer>
          {form.id ? (
            <button
              type="button"
              className={'settings-button ' + (deleteArmed ? 'settings-button--danger' : 'settings-button--quiet')}
              disabled={busy}
              onClick={deleteArmed ? onDelete : onArmDelete}
            >
              <TrashIcon />
              <span>{deleteArmed ? '再次确认删除' : '删除日程'}</span>
            </button>
          ) : <span />}
          <button type="submit" className="settings-button settings-button--primary" disabled={busy}>
            <SaveIcon />
            <span>{busy ? '保存中…' : '保存日程'}</span>
          </button>
        </footer>
      </form>
    </div>
  );
}

function AgendaItemDialog({
  item,
  busy,
  onCancel,
  onSave,
  onHide,
  onReset,
}: {
  item: AgendaItem;
  busy: boolean;
  onCancel: () => void;
  onSave: (request: UpdateAgendaItemRequest) => Promise<boolean>;
  onHide: (itemId: string) => Promise<boolean>;
  onReset: (itemId: string) => Promise<boolean>;
}) {
  const dialogRef = useRef<HTMLFormElement>(null);
  const [title, setTitle] = useState(item.title);
  const [start, setStart] = useState(toLocalDateTime(item.start));
  const [end, setEnd] = useState(toLocalDateTime(item.end));
  const [location, setLocation] = useState(item.location || '');
  const [relatedPeople, setRelatedPeople] = useState(item.teacher || '');
  const [note, setNote] = useState(item.note || '');
  const [unifiedNote, setUnifiedNote] = useState(item.unifiedNote || '');
  const [error, setError] = useState('');
  const [deleteArmed, setDeleteArmed] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    const keepFocusInside = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const focusable = [...dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled])',
      )].filter((element) => element.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    dialog.addEventListener('keydown', keepFocusInside);
    return () => dialog.removeEventListener('keydown', keepFocusInside);
  }, []);

  const submit = async () => {
    if (!title.trim()) {
      setError('标题不能为空。');
      return;
    }
    let normalizedStart: string;
    let normalizedEnd: string;
    try {
      normalizedStart = toIsoDateTime(start);
      normalizedEnd = toIsoDateTime(end);
    } catch {
      setError('请填写有效的开始和结束时间。');
      return;
    }
    if (new Date(normalizedEnd).getTime() <= new Date(normalizedStart).getTime()) {
      setError('结束时间必须晚于开始时间。');
      return;
    }
    setError('');
    await onSave({
      id: item.id,
      title: title.trim(),
      start: normalizedStart,
      end: normalizedEnd,
      location,
      teacher: relatedPeople,
      note,
      unifiedNote,
    });
  };

  return (
    <div className="settings-dialog-backdrop">
      <form
        ref={dialogRef}
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="agenda-item-dialog-title"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <header>
          <span>
            <p className="settings-eyebrow">日程管理</p>
            <h2 id="agenda-item-dialog-title">编辑安排</h2>
          </span>
          <button type="button" className="settings-text-button" disabled={busy} onClick={onCancel}>取消</button>
        </header>
        <div className="settings-dialog__body">
          <Field label="标题" wide>
            <input autoFocus type="text" maxLength={240} value={title} onChange={(event) => setTitle(event.target.value)} />
          </Field>
          <div className="settings-form-grid">
            <Field label="开始">
              <input type="datetime-local" value={start} onChange={(event) => setStart(event.target.value)} />
            </Field>
            <Field label="结束">
              <input type="datetime-local" value={end} onChange={(event) => setEnd(event.target.value)} />
            </Field>
            <Field label="地点">
              <input type="text" maxLength={256} value={location} onChange={(event) => setLocation(event.target.value)} />
            </Field>
            <Field label="相关人员">
              <input type="text" maxLength={256} value={relatedPeople} onChange={(event) => setRelatedPeople(event.target.value)} />
            </Field>
          </div>
          <Field label="本次备注" hint="只影响当前这一次安排" wide>
            <textarea rows={3} maxLength={4000} value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <Field label="统一备注" hint="同一循环或导入系列中的所有条目共享" wide>
            <textarea rows={3} maxLength={4000} value={unifiedNote} onChange={(event) => setUnifiedNote(event.target.value)} />
          </Field>
          {error ? <div className="settings-inline-alert is-critical" role="alert"><BlockedIcon /><span>{error}</span></div> : null}
        </div>
        <footer>
          <span className="settings-dialog__secondary-actions">
            {item.customized ? (
              <button type="button" className="settings-button settings-button--quiet" disabled={busy} onClick={() => void onReset(item.id)}>
                恢复本次内容
              </button>
            ) : null}
            <button
              type="button"
              className={'settings-button ' + (deleteArmed ? 'settings-button--danger' : 'settings-button--quiet')}
              disabled={busy}
              onClick={() => {
                if (deleteArmed) void onHide(item.id);
                else setDeleteArmed(true);
              }}
            >
              <TrashIcon />
              <span>{deleteArmed ? '再次确认删除' : '删除条目'}</span>
            </button>
          </span>
          <button type="submit" className="settings-button settings-button--primary" disabled={busy || !title.trim()}>
            <SaveIcon />
            <span>{busy ? '保存中…' : '保存更改'}</span>
          </button>
        </footer>
      </form>
    </div>
  );
}

function applyTheme(theme: AssistantThemeMode): void {
  if (theme === 'system') {
    document.documentElement.removeAttribute('data-theme');
    return;
  }
  document.documentElement.setAttribute('data-theme', theme);
}

function SettingsApp() {
  const query = useMemo(() => new URLSearchParams(window.location.search), []);
  const preview = query.get('preview') === '1';
  const requestedSection = query.get('section') as SettingsSection | null;
  const [activeSection, setActiveSection] = useState<SettingsSection>(
    NAVIGATION.some((item) => item.id === requestedSection) ? requestedSection! : 'overview',
  );
  const [snapshot, setSnapshot] = useState<ConfigurationSnapshot | null>(null);
  const [draft, setDraft] = useState<PersonalConfigDraft | null>(null);
  const [savedDraft, setSavedDraft] = useState<PersonalConfigDraft | null>(null);
  const [assistantSnapshot, setAssistantSnapshot] = useState<AssistantControlSnapshot | null>(null);
  const [assistantDraft, setAssistantDraft] = useState<AssistantControlSettings | null>(null);
  const [savedAssistantDraft, setSavedAssistantDraft] = useState<AssistantControlSettings | null>(null);
  const [manualEvents, setManualEvents] = useState<ManualAgendaEventsSnapshot | null>(null);
  const [agendaSnapshot, setAgendaSnapshot] = useState<AgendaSnapshot | null>(null);
  const [qqStatus, setQQStatus] = useState<QQRuntimeStatus | null>(null);
  const [connectionResults, setConnectionResults] = useState<Partial<Record<ConfigurationConnectionKind, ConfigurationConnectionTestResult>>>({});
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [loadError, setLoadError] = useState('');
  const [toast, setToast] = useState<ToastState | null>(null);
  const [eventForm, setEventForm] = useState<ManualEventForm | null>(null);
  const [selectedAgendaItem, setSelectedAgendaItem] = useState<AgendaItem | null>(null);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const dialogReturnFocusRef = useRef<HTMLElement | null>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  const rememberDialogTrigger = useCallback(() => {
    dialogReturnFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  }, []);

  const closeManualEventDialog = useCallback(() => {
    const returnTarget = dialogReturnFocusRef.current;
    setEventForm(null);
    setDeleteArmed(false);
    window.requestAnimationFrame(() => {
      const fallback = document.getElementById('settings-add-manual-event');
      if (returnTarget?.isConnected) returnTarget.focus();
      else fallback?.focus();
      dialogReturnFocusRef.current = null;
    });
  }, []);

  const closeAgendaItemDialog = useCallback(() => {
    const returnTarget = dialogReturnFocusRef.current;
    setSelectedAgendaItem(null);
    window.requestAnimationFrame(() => {
      if (returnTarget?.isConnected) returnTarget.focus();
      else document.getElementById('settings-agenda-refresh')?.focus();
      dialogReturnFocusRef.current = null;
    });
  }, []);

  useEffect(() => {
    document.title = '设置与来源 · DesktopConsole';
    const forcedTheme = query.get('theme');
    if (forcedTheme === 'light' || forcedTheme === 'dark') applyTheme(forcedTheme);

    let cancelled = false;
    const load = async () => {
      if (preview) {
        const previewSnapshot = mockConfigurationSnapshot();
        const previewAssistant = mockAssistantSnapshot();
        if (!forcedTheme) applyTheme('dark');
        if (cancelled) return;
        setSnapshot(previewSnapshot);
        setDraft(cloneValue(previewSnapshot.config));
        setSavedDraft(cloneValue(previewSnapshot.config));
        setAssistantSnapshot(previewAssistant);
        setAssistantDraft(cloneValue(previewAssistant.settings));
        setSavedAssistantDraft(cloneValue(previewAssistant.settings));
        setManualEvents(mockManualEvents());
        setAgendaSnapshot(mockAgendaSnapshot());
        setQQStatus(mockQQStatus());
        if (query.get('state') === 'error') {
          setConnectionResults({
            relay: {
              kind: 'relay',
              success: false,
              status: 'blocked',
              summary: '无法连接到中继服务',
              details: ['连接超时，请检查服务器地址与防火墙。', '未改变远端数据。'],
              safety: { processMutation: false, networkScope: 'configured-endpoint' },
            },
          });
        }
        return;
      }

      const api = window.settingsAPI;
      if (!api) throw new Error('设置窗口桥接未加载，请重新启动应用后重试。');
      const [theme, configResult, assistantResult, eventsResult, agendaResult, runtimeResult] = await Promise.all([
        api.getTheme(),
        api.getConfigurationSnapshot(),
        api.getAssistantControlSnapshot(),
        api.getManualAgendaEvents(),
        api.getAgendaSnapshot({ upcomingCount: AGENDA_OVERVIEW_ITEM_LIMIT }),
        api.getQQRuntimeStatus(),
      ]);
      if (cancelled) return;
      if (!forcedTheme) applyTheme(theme);
      setSnapshot(configResult);
      setDraft(cloneValue(configResult.config));
      setSavedDraft(cloneValue(configResult.config));
      setAssistantSnapshot(assistantResult);
      setAssistantDraft(cloneValue(assistantResult.settings));
      setSavedAssistantDraft(cloneValue(assistantResult.settings));
      setManualEvents(eventsResult);
      setAgendaSnapshot(agendaResult);
      setQQStatus(runtimeResult);
    };
    void load().catch((error: Error) => {
      if (!cancelled) setLoadError(error.message || '无法加载设置');
    });
    return () => {
      cancelled = true;
    };
  }, [preview, query]);

  useEffect(() => {
    if (preview || !window.settingsAPI) return undefined;
    return window.settingsAPI.onQQRuntimeStatus((next) => setQQStatus(next));
  }, [preview]);

  useEffect(() => {
    if (preview || !window.settingsAPI) return undefined;
    return window.settingsAPI.onNavigate((section: SettingsSectionTarget) => {
      setActiveSection(section);
    });
  }, [preview]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 7000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    const report = (message: string, stack?: string, source?: string) => {
      void window.settingsAPI?.reportRendererError({ message, stack, source });
    };
    const onError = (event: ErrorEvent) => report(event.message || 'Settings renderer error', event.error?.stack, event.filename);
    const onRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      report(reason instanceof Error ? reason.message : String(reason), reason instanceof Error ? reason.stack : undefined, 'unhandledrejection');
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  const configDirty = Boolean(draft && savedDraft && JSON.stringify(draft) !== JSON.stringify(savedDraft));
  const assistantDirty = Boolean(assistantDraft && savedAssistantDraft && JSON.stringify(assistantDraft) !== JSON.stringify(savedAssistantDraft));
  const dirty = configDirty || assistantDirty;

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        document.getElementById('settings-save-all')?.click();
      }
      if (event.key === 'Escape' && !busy) {
        if (eventForm) closeManualEventDialog();
        else if (selectedAgendaItem) closeAgendaItemDialog();
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [eventForm, selectedAgendaItem, busy, closeManualEventDialog, closeAgendaItemDialog]);

  useEffect(() => {
    const backgroundElements = [sidebarRef.current, mainRef.current].filter(
      (element): element is HTMLElement => Boolean(element),
    );
    if (!eventForm && !selectedAgendaItem) {
      backgroundElements.forEach((element) => element.removeAttribute('inert'));
      return undefined;
    }
    backgroundElements.forEach((element) => element.setAttribute('inert', ''));
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      backgroundElements.forEach((element) => element.removeAttribute('inert'));
      document.body.style.overflow = previousOverflow;
    };
  }, [eventForm, selectedAgendaItem]);

  const saveAll = async () => {
    const api = window.settingsAPI;
    if (!draft || !assistantDraft || !snapshot || busy || (!preview && !api)) return;
    const issues = validateSettings(draft, assistantDraft);
    setValidationIssues(issues);
    if (issues.length > 0) {
      setActiveSection(issues[0].section);
      setToast({ tone: 'critical', message: issues[0].message });
      return;
    }
    if (preview) {
      const nextDraft = cloneValue(draft);
      const nextAssistant = cloneValue(assistantDraft);
      setSavedDraft(nextDraft);
      setSavedAssistantDraft(nextAssistant);
      setSnapshot({ ...snapshot, config: cloneValue(nextDraft), restartRequired: false });
      setValidationIssues([]);
      setToast({ tone: 'success', message: '设置已保存并立即生效。' });
      return;
    }
    if (!api) return;
    setBusy('save');
    let personalSaved = false;
    try {
      if (configDirty) {
        const result = await api.savePersonalConfig(draft);
        setSnapshot(result.snapshot);
        if (!result.success) throw new Error(result.error || '保存来源设置失败');
        personalSaved = true;
        setDraft(cloneValue(result.snapshot.config));
        setSavedDraft(cloneValue(result.snapshot.config));
        const [nextAgenda, nextEvents] = await Promise.all([
          api.getAgendaSnapshot({ upcomingCount: AGENDA_OVERVIEW_ITEM_LIMIT }),
          api.getManualAgendaEvents(),
        ]);
        setAgendaSnapshot(nextAgenda);
        setManualEvents(nextEvents);
      }
      if (assistantDirty) {
        const result = await api.updateAssistantControlSettings({
          reminders: assistantDraft.reminders,
          quickActions: assistantDraft.quickActions,
          globalShortcut: assistantDraft.globalShortcut,
        });
        setAssistantSnapshot(result);
        setAssistantDraft(cloneValue(result.settings));
        setSavedAssistantDraft(cloneValue(result.settings));
        if (result.warnings.length > 0) {
          setToast({ tone: 'warning', message: '设置已保存；' + result.warnings[0] });
        } else {
          setToast({ tone: 'success', message: '设置已保存并立即生效。' });
        }
      } else {
        setToast({ tone: 'success', message: '来源设置已保存并立即生效。' });
      }
      setValidationIssues([]);
    } catch (error) {
      const message = error instanceof Error ? error.message : '保存设置失败';
      setToast({
        tone: personalSaved ? 'warning' : 'critical',
        message: personalSaved ? '来源设置已保存，但提醒设置未能保存：' + message : message,
      });
    } finally {
      setBusy(null);
    }
  };

  const discardChanges = () => {
    if (savedDraft) setDraft(cloneValue(savedDraft));
    if (savedAssistantDraft) setAssistantDraft(cloneValue(savedAssistantDraft));
    setValidationIssues([]);
    setConnectionResults({});
    setToast({ tone: 'success', message: '已撤销尚未保存的更改。' });
  };

  const pickPath = async (kind: ConfigurationPathKind): Promise<string | null> => {
    if (preview) return null;
    if (!window.settingsAPI || busy) return null;
    setBusy('path');
    try {
      const result = await window.settingsAPI.pickConfigurationPath(kind);
      if (!result.success && !result.cancelled) {
        setToast({ tone: 'critical', message: result.error || '无法选择路径' });
      }
      return result.path || null;
    } finally {
      setBusy(null);
    }
  };

  const runConnectionTest = async (kind: ConfigurationConnectionKind) => {
    if (!draft || busy) return;
    setBusy('test-' + kind);
    try {
      const result = preview
        ? {
            kind,
            success: true,
            status: 'ready' as const,
            summary: kind === 'agenda' ? '时间表可读取' : kind === 'qq' ? '本机路径检查完成' : '中继连接成功',
            details: [kind === 'qq' ? '检查未启动、停止或切换任何进程' : '检查未改变来源数据'],
            safety: {
              processMutation: false as const,
              networkScope: kind === 'agenda' ? 'none' as const : kind === 'qq' ? 'localhost-only' as const : 'configured-endpoint' as const,
            },
          }
        : await window.settingsAPI!.testConfigurationConnection(kind, draft);
      setConnectionResults((current) => ({ ...current, [kind]: result }));
    } catch (error) {
      setToast({ tone: 'critical', message: error instanceof Error ? error.message : '检查失败' });
    } finally {
      setBusy(null);
    }
  };

  const refreshDiagnostics = async () => {
    if (preview || !window.settingsAPI || busy) {
      setToast({ tone: 'success', message: '预览中的诊断状态已刷新。' });
      return;
    }
    setBusy('refresh');
    try {
      const [nextSnapshot, nextStatus] = await Promise.all([
        window.settingsAPI.getConfigurationSnapshot(),
        window.settingsAPI.getQQRuntimeStatus(),
      ]);
      setSnapshot(nextSnapshot);
      setQQStatus(nextStatus);
      setToast({ tone: 'success', message: '已重新检查保存中的配置。' });
    } catch (error) {
      setToast({ tone: 'critical', message: error instanceof Error ? error.message : '重新检查失败' });
    } finally {
      setBusy(null);
    }
  };

  const revealConfiguration = async () => {
    if (preview) {
      setToast({ tone: 'success', message: '预览模式不会打开本机目录。' });
      return;
    }
    const result = await window.settingsAPI?.revealPersonalConfig();
    if (!result?.success) setToast({ tone: 'critical', message: result?.error || '无法打开配置位置' });
  };

  const submitManualEvent = async () => {
    if (!eventForm || !manualEvents || busy) return;
    if (!eventForm.title.trim()) {
      setToast({ tone: 'critical', message: '日程标题不能为空。' });
      return;
    }
    let start: string;
    let end: string;
    try {
      start = toIsoDateTime(eventForm.start);
      end = toIsoDateTime(eventForm.end);
    } catch (error) {
      setToast({ tone: 'critical', message: error instanceof Error ? error.message : '日程时间无效' });
      return;
    }
    if (new Date(end).getTime() < new Date(start).getTime()) {
      setToast({ tone: 'critical', message: '结束时间不能早于开始时间。' });
      return;
    }
    setBusy('event');
    try {
      if (preview) {
        const now = new Date().toISOString();
        const nextEvent: ManualAgendaEvent = {
          id: eventForm.id || 'event-preview-' + Date.now(),
          title: eventForm.title.trim(),
          description: eventForm.description.trim() || undefined,
          start,
          end,
          recurrence: eventForm.recurrence,
          createdAt: manualEvents.events.find((event) => event.id === eventForm.id)?.createdAt || now,
          updatedAt: now,
        };
        setManualEvents({
          ...manualEvents,
          generatedAt: now,
          events: [
            ...manualEvents.events.filter((event) => event.id !== nextEvent.id),
            nextEvent,
          ].sort((left, right) => left.start.localeCompare(right.start)),
        });
      } else if (window.settingsAPI) {
        const request = {
          title: eventForm.title,
          description: eventForm.description,
          start,
          end,
          recurrence: eventForm.recurrence,
        };
        const result = eventForm.id
          ? await window.settingsAPI.updateManualAgendaEvent({ ...request, id: eventForm.id })
          : await window.settingsAPI.createManualAgendaEvent(request);
        setManualEvents(result.events);
        setAgendaSnapshot(result.agenda);
        const nextAssistant = await window.settingsAPI.getAssistantControlSnapshot();
        setAssistantSnapshot(nextAssistant);
      }
      closeManualEventDialog();
      setToast({ tone: 'success', message: eventForm.id ? '日程已更新。' : '日程已添加。' });
    } catch (error) {
      setToast({ tone: 'critical', message: error instanceof Error ? error.message : '保存日程失败' });
    } finally {
      setBusy(null);
    }
  };

  const deleteManualEvent = async () => {
    if (!eventForm?.id || !manualEvents || busy) return;
    setBusy('event');
    try {
      if (preview) {
        setManualEvents({
          ...manualEvents,
          generatedAt: new Date().toISOString(),
          events: manualEvents.events.filter((event) => event.id !== eventForm.id),
        });
      } else if (window.settingsAPI) {
        const result = await window.settingsAPI.deleteManualAgendaEvent(eventForm.id);
        setManualEvents(result.events);
        setAgendaSnapshot(result.agenda);
        const nextAssistant = await window.settingsAPI.getAssistantControlSnapshot();
        setAssistantSnapshot(nextAssistant);
      }
      closeManualEventDialog();
      setToast({ tone: 'success', message: '日程已删除。' });
    } catch (error) {
      setToast({ tone: 'critical', message: error instanceof Error ? error.message : '删除日程失败' });
    } finally {
      setBusy(null);
    }
  };

  const refreshAgenda = async () => {
    if (!agendaSnapshot || busy) return;
    if (preview) {
      setAgendaSnapshot({ ...agendaSnapshot, generatedAt: new Date().toISOString() });
      setToast({ tone: 'success', message: '日程已刷新。' });
      return;
    }
    if (!window.settingsAPI) return;
    setBusy('agenda-refresh');
    try {
      setAgendaSnapshot(await window.settingsAPI.getAgendaSnapshot({ upcomingCount: AGENDA_OVERVIEW_ITEM_LIMIT }));
      setToast({ tone: 'success', message: '日程已刷新。' });
    } catch (error) {
      setToast({ tone: 'critical', message: error instanceof Error ? error.message : '无法刷新日程' });
    } finally {
      setBusy(null);
    }
  };

  const updateAgendaItem = async (request: UpdateAgendaItemRequest): Promise<boolean> => {
    if (!agendaSnapshot || busy) return false;
    setBusy('agenda-item');
    try {
      if (preview) {
        const selected = agendaSnapshot.upcoming.find((item) => item.id === request.id);
        const nextItems = agendaSnapshot.upcoming.map((item) => {
          const shared = selected && item.seriesId === selected.seriesId
            ? { unifiedNote: request.unifiedNote?.trim() || undefined }
            : {};
          return item.id === request.id
            ? {
                ...item,
                ...shared,
                title: request.title,
                start: request.start,
                end: request.end,
                location: request.location?.trim() || undefined,
                teacher: request.teacher?.trim() || undefined,
                note: request.note?.trim() || undefined,
                customized: true,
              }
            : { ...item, ...shared };
        });
        setAgendaSnapshot({
          ...agendaSnapshot,
          generatedAt: new Date().toISOString(),
          next: nextItems[0] || null,
          upcoming: nextItems,
        });
      } else if (window.settingsAPI) {
        const result = await window.settingsAPI.updateAgendaItem(request);
        setAgendaSnapshot(result.snapshot);
      }
      closeAgendaItemDialog();
      setToast({ tone: 'success', message: '日程与备注已保存。' });
      return true;
    } catch (error) {
      setToast({ tone: 'critical', message: error instanceof Error ? error.message : '无法保存日程' });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const hideAgendaItem = async (itemId: string): Promise<boolean> => {
    if (!agendaSnapshot || busy) return false;
    setBusy('agenda-item');
    try {
      if (preview) {
        const item = agendaSnapshot.upcoming.find((candidate) => candidate.id === itemId);
        const upcoming = agendaSnapshot.upcoming.filter((candidate) => candidate.id !== itemId);
        setAgendaSnapshot({
          ...agendaSnapshot,
          generatedAt: new Date().toISOString(),
          next: upcoming[0] || null,
          upcoming,
          hidden: item ? [...agendaSnapshot.hidden, { ...item, hidden: true }] : agendaSnapshot.hidden,
        });
      } else if (window.settingsAPI) {
        const result = await window.settingsAPI.setAgendaItemHidden(itemId, true);
        setAgendaSnapshot(result.snapshot);
      }
      closeAgendaItemDialog();
      setToast({ tone: 'success', message: '条目已隐藏，可在本页恢复。' });
      return true;
    } catch (error) {
      setToast({ tone: 'critical', message: error instanceof Error ? error.message : '无法隐藏条目' });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const resetAgendaItem = async (itemId: string): Promise<boolean> => {
    if (!agendaSnapshot || busy) return false;
    setBusy('agenda-item');
    try {
      if (preview) {
        setAgendaSnapshot({
          ...agendaSnapshot,
          generatedAt: new Date().toISOString(),
          upcoming: agendaSnapshot.upcoming.map((item) => item.id === itemId
            ? { ...item, note: undefined, customized: false }
            : item),
        });
      } else if (window.settingsAPI) {
        const result = await window.settingsAPI.resetAgendaItem(itemId);
        setAgendaSnapshot(result.snapshot);
      }
      closeAgendaItemDialog();
      setToast({ tone: 'success', message: '已恢复本次条目的原始内容。' });
      return true;
    } catch (error) {
      setToast({ tone: 'critical', message: error instanceof Error ? error.message : '无法恢复条目' });
      return false;
    } finally {
      setBusy(null);
    }
  };

  const restoreAgendaItem = async (itemId: string) => {
    if (!agendaSnapshot || busy) return;
    setBusy('agenda-item');
    try {
      if (preview) {
        const item = agendaSnapshot.hidden.find((candidate) => candidate.id === itemId);
        const upcoming = item
          ? [...agendaSnapshot.upcoming, { ...item, hidden: false }]
              .sort((left, right) => left.start.localeCompare(right.start))
          : agendaSnapshot.upcoming;
        setAgendaSnapshot({
          ...agendaSnapshot,
          generatedAt: new Date().toISOString(),
          next: upcoming[0] || null,
          upcoming,
          hidden: agendaSnapshot.hidden.filter((candidate) => candidate.id !== itemId),
        });
      } else if (window.settingsAPI) {
        const result = await window.settingsAPI.setAgendaItemHidden(itemId, false);
        setAgendaSnapshot(result.snapshot);
      }
      setToast({ tone: 'success', message: '条目已恢复。' });
    } catch (error) {
      setToast({ tone: 'critical', message: error instanceof Error ? error.message : '无法恢复条目' });
    } finally {
      setBusy(null);
    }
  };

  if (loadError) {
    return (
      <main className="settings-fallback">
        <BlockedIcon />
        <h1>无法打开设置</h1>
        <p>{loadError}</p>
        <button type="button" className="settings-button settings-button--primary" onClick={() => window.location.reload()}>
          <RefreshIcon />
          <span>重新载入</span>
        </button>
      </main>
    );
  }

  if (!snapshot || !draft || !assistantDraft || !manualEvents || !agendaSnapshot || !qqStatus) {
    return (
      <main className="settings-fallback" aria-busy="true">
        <span className="settings-loading-mark" aria-hidden="true" />
        <h1>正在载入设置</h1>
        <p>读取本机配置与状态，不会启用任何来源。</p>
      </main>
    );
  }

  const activeItem = NAVIGATION.find((item) => item.id === activeSection) || NAVIGATION[0];
  const activeIssues = validationIssues.filter((issue) => issue.section === activeSection);
  const sectionBusy = Boolean(busy);
  let sectionContent: ReactNode;
  if (activeSection === 'overview') {
    sectionContent = (
      <OverviewSection
        snapshot={snapshot}
        draft={draft}
        assistant={assistantDraft}
        qqStatus={qqStatus}
        dirty={dirty}
        busy={sectionBusy}
        onRefresh={() => void refreshDiagnostics()}
        onReveal={() => void revealConfiguration()}
      />
    );
  } else if (activeSection === 'agenda') {
    sectionContent = (
      <AgendaManagementSection
        snapshot={agendaSnapshot}
        busy={busy === 'agenda-refresh' || busy === 'agenda-item'}
        onRefresh={() => void refreshAgenda()}
        onEdit={(item) => {
          rememberDialogTrigger();
          setSelectedAgendaItem(item);
        }}
        onRestore={(itemId) => void restoreAgendaItem(itemId)}
      />
    );
  } else if (activeSection === 'schedule') {
    sectionContent = (
      <ScheduleSection
        draft={draft}
        events={manualEvents}
        connection={connectionResults.agenda}
        busy={busy === 'test-agenda'}
        onChange={setDraft}
        onPickPath={pickPath}
        onTest={() => void runConnectionTest('agenda')}
        onCreateEvent={() => {
          rememberDialogTrigger();
          setDeleteArmed(false);
          setEventForm(defaultManualEventForm());
        }}
        onEditEvent={(event) => {
          rememberDialogTrigger();
          setDeleteArmed(false);
          setEventForm(eventToForm(event));
        }}
      />
    );
  } else if (activeSection === 'assistant') {
    sectionContent = (
      <AssistantSection
        settings={assistantDraft}
        quickLaunch={draft.quickLaunch.items}
        busy={sectionBusy}
        onChange={setAssistantDraft}
        onQuickLaunchChange={(items) => setDraft({ ...draft, quickLaunch: { items } })}
        onPickPath={pickPath}
      />
    );
  } else if (activeSection === 'information') {
    sectionContent = (
      <InformationSection
        draft={draft}
        connection={connectionResults.qq}
        busy={busy === 'test-qq'}
        onChange={setDraft}
        onTest={() => void runConnectionTest('qq')}
      />
    );
  } else if (activeSection === 'qq') {
    sectionContent = (
      <QQSection
        draft={draft}
        status={qqStatus}
        connection={connectionResults.qq}
        busy={busy === 'test-qq'}
        onChange={setDraft}
        onPickPath={pickPath}
        onTest={() => void runConnectionTest('qq')}
      />
    );
  } else {
    sectionContent = (
      <RelaySection
        draft={draft}
        connection={connectionResults.relay}
        busy={busy === 'test-relay'}
        onChange={setDraft}
        onTest={() => void runConnectionTest('relay')}
      />
    );
  }

  const navStatus = (section: SettingsSection): string => {
    if (section === 'agenda') return `${agendaSnapshot.upcoming.length} 项`;
    if (section === 'schedule') return draft.agenda.term ? '已配置' : '未启用';
    if (section === 'assistant') return assistantDraft.reminders.enabled ? '已启用' : '已暂停';
    if (section === 'information') return draft.informationAggregation.enabled ? '已启用' : '未启用';
    if (section === 'qq') return draft.qqRuntime.enabled ? '已启用' : '未启用';
    if (section === 'relay') return draft.briefRelay.enabled ? '已启用' : '未启用';
    return snapshot.overallStatus === 'ready' ? '正常' : snapshot.overallStatus === 'blocked' ? '需处理' : '需留意';
  };

  return (
    <div className="settings-app">
      <aside ref={sidebarRef} className="settings-sidebar" aria-hidden={eventForm || selectedAgendaItem ? true : undefined}>
        <header className="settings-brand">
          <span className="settings-brand__mark" aria-hidden="true"><OverviewIcon /></span>
          <span><strong>DesktopConsole</strong><small>个人桌面助手</small></span>
        </header>
        <nav aria-label="设置分类">
          {NAVIGATION.map((item) => {
            const Icon = item.icon;
            return (
              <button
                type="button"
                key={item.id}
                className={activeSection === item.id ? 'is-active' : ''}
                aria-current={activeSection === item.id ? 'page' : undefined}
                onClick={() => setActiveSection(item.id)}
              >
                <Icon />
                <span><strong>{item.title}</strong><small>{item.description}</small></span>
                <em>{navStatus(item.id)}</em>
              </button>
            );
          })}
        </nav>
        <footer>
          <span className="settings-state-dot" aria-hidden="true" />
          <span><strong>本地优先</strong><small>来源默认不连接</small></span>
        </footer>
      </aside>

      <main ref={mainRef} className="settings-main" aria-hidden={eventForm || selectedAgendaItem ? true : undefined}>
        <form
          className="settings-main-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void saveAll();
          }}
        >
          <header className="settings-topbar">
            <span>
              <h1>设置与来源</h1>
              <p>{activeItem.title} · {activeItem.description}</p>
            </span>
            <span className={'settings-save-state' + (dirty ? ' is-dirty' : '')}>
              <span aria-hidden="true" />
              {dirty ? '有未保存更改' : '更改已保存'}
            </span>
          </header>

          <div className="settings-scroll" id="settings-content">
            <div className="settings-content">
              {activeIssues.length > 0 ? (
                <div className="settings-inline-alert is-critical" role="alert">
                  <BlockedIcon />
                  <span>
                    <strong>请先修正本页设置</strong>
                    <small>{activeIssues.map((issue) => issue.message).join(' ')}</small>
                  </span>
                </div>
              ) : null}
              {assistantSnapshot && assistantSnapshot.warnings.length > 0 && activeSection === 'assistant' ? (
                <div className="settings-inline-alert is-attention" role="status">
                  <WarningIcon />
                  <span><strong>快捷入口提示</strong><small>{assistantSnapshot.warnings[0]}</small></span>
                </div>
              ) : null}
              {sectionContent}
            </div>
          </div>

          <footer className="settings-savebar">
            <span>
              <strong>{dirty ? '更改尚未应用' : '当前设置已应用'}</strong>
              <small>{dirty ? '保存后相关服务会立即重新载入，无需重启。' : '连接测试与路径选择不会改变已保存设置。'}</small>
            </span>
            <div>
              <button type="button" className="settings-button settings-button--quiet" disabled={!dirty || sectionBusy} onClick={discardChanges}>
                撤销更改
              </button>
              <button
                id="settings-save-all"
                type="submit"
                className="settings-button settings-button--primary"
                disabled={!dirty || sectionBusy}
              >
                <SaveIcon />
                <span>{busy === 'save' ? '保存中…' : '保存全部更改'}</span>
              </button>
            </div>
          </footer>
        </form>
      </main>

      {toast ? (
        <div className={'settings-toast is-' + toast.tone} role={toast.tone === 'critical' ? 'alert' : 'status'}>
          <StatusIcon status={toast.tone === 'success' ? 'pass' : toast.tone === 'warning' ? 'warning' : 'fail'} />
          <span>{toast.message}</span>
          <button type="button" aria-label="关闭提示" onClick={() => setToast(null)}>×</button>
        </div>
      ) : null}

      {eventForm ? (
        <ManualEventDialog
          form={eventForm}
          busy={busy === 'event'}
          deleteArmed={deleteArmed}
          onChange={(next) => {
            setDeleteArmed(false);
            setEventForm(next);
          }}
          onCancel={() => {
            closeManualEventDialog();
          }}
          onSubmit={() => void submitManualEvent()}
          onDelete={() => void deleteManualEvent()}
          onArmDelete={() => setDeleteArmed(true)}
        />
      ) : null}
      {selectedAgendaItem ? (
        <AgendaItemDialog
          item={selectedAgendaItem}
          busy={busy === 'agenda-item'}
          onCancel={closeAgendaItemDialog}
          onSave={updateAgendaItem}
          onHide={hideAgendaItem}
          onReset={resetAgendaItem}
        />
      ) : null}
    </div>
  );
}

export default SettingsApp;
