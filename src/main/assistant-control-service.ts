import { createHash, randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';
import type {
  AgendaItem,
  AgendaSnapshot,
  AssistantAction,
  AssistantActionSnapshot,
  AssistantControlSettings,
  AssistantControlSnapshot,
  AssistantExecutionOperation,
  AssistantExecutionRecord,
  AssistantExecutionStatus,
  AssistantQuickActionStatus,
  AssistantReminderItem,
  AssistantReminderSettings,
  UpdateAssistantControlSettingsRequest,
} from '../shared/types';
import { isRecord, isSafeIdentifier, jsonByteLengthWithin, normalizeHttpUrl } from './security-policy';
import { ASSISTANT_GLOBAL_SHORTCUT_OPTIONS } from '../shared/types';
import { isAssistantExecutionTargetAllowed } from './assistant-execution-service';

const MAX_STATE_BYTES = 2 * 1024 * 1024;
const MAX_RECORDS = 2_000;
const MAX_EXECUTION_RECORDS = 240;
const RECORD_RETENTION_MS = 45 * 24 * 60 * 60 * 1000;
const EXECUTION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const REFRESH_INTERVAL_MS = 30_000;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export const DEFAULT_ASSISTANT_CONTROL_SETTINGS: AssistantControlSettings = {
  schemaVersion: 1,
  reminders: {
    enabled: true,
    agendaEnabled: true,
    agendaLeadMinutes: 15,
    actionsEnabled: true,
    actionLeadMinutes: 30,
    quietHoursEnabled: true,
    quietHoursStart: '22:30',
    quietHoursEnd: '07:30',
    defaultSnoozeMinutes: 10,
  },
  quickActions: {
    codexTarget: '',
    entertainmentUrl: 'https://www.bilibili.com/',
  },
  globalShortcut: {
    enabled: true,
    accelerator: ASSISTANT_GLOBAL_SHORTCUT_OPTIONS[0],
  },
};

interface ReminderRecord {
  id: string;
  source: 'agenda' | 'action';
  dueAt: string;
  updatedAt: string;
  deliveredAt?: string;
  snoozedUntil?: string;
  dismissed?: boolean;
}

interface PersistedAssistantControlState {
  schemaVersion: 1;
  settings: AssistantControlSettings;
  records: ReminderRecord[];
  executions?: AssistantExecutionRecord[];
}

interface AssistantControlDependencies {
  userDataPath: string;
  getAgendaSnapshot: (now: Date, upcomingCount: number) => Promise<AgendaSnapshot>;
  getActionSnapshot: (now: Date) => AssistantActionSnapshot;
  codexSearchRoots?: string[];
  getRuntimeWarnings?: () => string[];
}

interface CandidateSeed {
  id: string;
  source: 'agenda' | 'action';
  sourceId: string;
  title: string;
  dueAt: string;
  remindAt: string;
  expiresAt: string;
  location?: string;
  priority?: AssistantAction['priority'];
  canComplete: boolean;
  canOpenTarget: boolean;
}

export interface AssistantReminderNotification {
  title: string;
  body: string;
  item: AssistantReminderItem;
}

function cloneSettings(settings: AssistantControlSettings): AssistantControlSettings {
  return {
    schemaVersion: 1,
    reminders: { ...settings.reminders },
    quickActions: { ...settings.quickActions },
    globalShortcut: { ...settings.globalShortcut },
  };
}

function boundedInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(minimum, Math.min(maximum, Math.trunc(numeric))) : fallback;
}

function boundedText(value: unknown, maximumLength: number): string {
  return typeof value === 'string' && !value.includes('\0') ? value.trim().slice(0, maximumLength) : '';
}

export function normalizeAssistantControlSettings(value: unknown): AssistantControlSettings {
  const source = isRecord(value) ? value : {};
  const reminders = isRecord(source.reminders) ? source.reminders : {};
  const quickActions = isRecord(source.quickActions) ? source.quickActions : {};
  const globalShortcut = isRecord(source.globalShortcut) ? source.globalShortcut : {};
  const booleanValue = (key: keyof AssistantReminderSettings, fallback: boolean): boolean => (
    typeof reminders[key] === 'boolean' ? reminders[key] as boolean : fallback
  );
  const quietHoursStart = typeof reminders.quietHoursStart === 'string' && TIME_PATTERN.test(reminders.quietHoursStart)
    ? reminders.quietHoursStart
    : DEFAULT_ASSISTANT_CONTROL_SETTINGS.reminders.quietHoursStart;
  const quietHoursEnd = typeof reminders.quietHoursEnd === 'string' && TIME_PATTERN.test(reminders.quietHoursEnd)
    ? reminders.quietHoursEnd
    : DEFAULT_ASSISTANT_CONTROL_SETTINGS.reminders.quietHoursEnd;
  const codexTarget = boundedText(quickActions.codexTarget, 4096);
  const entertainmentUrl = normalizeHttpUrl(quickActions.entertainmentUrl, { httpsOnlyForRemote: true })
    || DEFAULT_ASSISTANT_CONTROL_SETTINGS.quickActions.entertainmentUrl;
  const shortcutAccelerator = ASSISTANT_GLOBAL_SHORTCUT_OPTIONS.find(
    (option) => option === globalShortcut.accelerator,
  ) || DEFAULT_ASSISTANT_CONTROL_SETTINGS.globalShortcut.accelerator;
  return {
    schemaVersion: 1,
    reminders: {
      enabled: booleanValue('enabled', DEFAULT_ASSISTANT_CONTROL_SETTINGS.reminders.enabled),
      agendaEnabled: booleanValue('agendaEnabled', DEFAULT_ASSISTANT_CONTROL_SETTINGS.reminders.agendaEnabled),
      agendaLeadMinutes: boundedInteger(reminders.agendaLeadMinutes, 15, 0, 240),
      actionsEnabled: booleanValue('actionsEnabled', DEFAULT_ASSISTANT_CONTROL_SETTINGS.reminders.actionsEnabled),
      actionLeadMinutes: boundedInteger(reminders.actionLeadMinutes, 30, 0, 7 * 24 * 60),
      quietHoursEnabled: booleanValue('quietHoursEnabled', DEFAULT_ASSISTANT_CONTROL_SETTINGS.reminders.quietHoursEnabled),
      quietHoursStart,
      quietHoursEnd,
      defaultSnoozeMinutes: boundedInteger(reminders.defaultSnoozeMinutes, 10, 5, 240),
    },
    quickActions: {
      codexTarget,
      entertainmentUrl,
    },
    globalShortcut: {
      enabled: typeof globalShortcut.enabled === 'boolean'
        ? globalShortcut.enabled
        : DEFAULT_ASSISTANT_CONTROL_SETTINGS.globalShortcut.enabled,
      accelerator: shortcutAccelerator,
    },
  };
}

function minutesSinceMidnight(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return (hours * 60) + minutes;
}

export function isQuietHoursActive(settings: AssistantReminderSettings, now = new Date()): boolean {
  if (!settings.quietHoursEnabled || !TIME_PATTERN.test(settings.quietHoursStart) || !TIME_PATTERN.test(settings.quietHoursEnd)) {
    return false;
  }
  const start = minutesSinceMidnight(settings.quietHoursStart);
  const end = minutesSinceMidnight(settings.quietHoursEnd);
  if (start === end) return false;
  const current = (now.getHours() * 60) + now.getMinutes();
  return start < end ? current >= start && current < end : current >= start || current < end;
}

function validIso(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 64) return undefined;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : undefined;
}

function normalizeRecord(value: unknown): ReminderRecord | null {
  if (!isRecord(value) || !isSafeIdentifier(value.id, 96) || (value.source !== 'agenda' && value.source !== 'action')) return null;
  const dueAt = validIso(value.dueAt);
  const updatedAt = validIso(value.updatedAt);
  if (!dueAt || !updatedAt) return null;
  return {
    id: value.id,
    source: value.source,
    dueAt,
    updatedAt,
    deliveredAt: validIso(value.deliveredAt),
    snoozedUntil: validIso(value.snoozedUntil),
    dismissed: value.dismissed === true || undefined,
  };
}

const EXECUTION_OPERATIONS = new Set<AssistantExecutionOperation>([
  'complete-action',
  'open-action-target',
  'show-source',
  'open-codex',
  'open-entertainment',
]);

function normalizeExecutionRecord(value: unknown): AssistantExecutionRecord | null {
  if (!isRecord(value)
    || !isSafeIdentifier(value.id, 96)
    || !EXECUTION_OPERATIONS.has(value.operation as AssistantExecutionOperation)
    || (value.status !== 'success' && value.status !== 'failed')) return null;
  const occurredAt = validIso(value.occurredAt);
  if (!occurredAt) return null;
  const source = value.source === 'agenda' || value.source === 'action' ? value.source : undefined;
  const sourceId = isSafeIdentifier(value.sourceId, 256) ? value.sourceId : undefined;
  const failureCode = isSafeIdentifier(value.failureCode, 64) ? value.failureCode : undefined;
  return {
    id: value.id,
    operation: value.operation as AssistantExecutionOperation,
    status: value.status as AssistantExecutionStatus,
    source,
    sourceId,
    occurredAt,
    failureCode: value.status === 'failed' ? failureCode : undefined,
  };
}

function reminderId(source: 'agenda' | 'action', sourceId: string, dueAt: string, leadMinutes: number): string {
  const digest = createHash('sha256').update(`${source}|${sourceId}|${dueAt}|${leadMinutes}`).digest('hex').slice(0, 32);
  return `reminder-${digest}`;
}

function relativeDetail(seed: CandidateSeed, now: Date): string {
  const due = new Date(seed.dueAt);
  const differenceMinutes = Math.round((due.getTime() - now.getTime()) / 60_000);
  const time = due.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (seed.source === 'agenda') {
    if (differenceMinutes <= 0) return `正在进行 · ${time}`;
    if (differenceMinutes < 60) return `${differenceMinutes} 分钟后开始 · ${time}`;
    return `${due.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })} ${time}`;
  }
  if (differenceMinutes < 0) return `已逾期 ${Math.max(1, Math.abs(differenceMinutes))} 分钟`;
  if (differenceMinutes === 0) return '现在到期';
  if (differenceMinutes < 60) return `${differenceMinutes} 分钟后到期`;
  return `${due.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })} ${time} 到期`;
}

function agendaSeed(item: AgendaItem, leadMinutes: number): CandidateSeed | null {
  const start = new Date(item.start);
  const end = new Date(item.end);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) return null;
  const dueAt = start.toISOString();
  return {
    id: reminderId('agenda', item.id, dueAt, leadMinutes),
    source: 'agenda',
    sourceId: item.id,
    title: item.title.slice(0, 240),
    dueAt,
    remindAt: new Date(start.getTime() - (leadMinutes * 60_000)).toISOString(),
    expiresAt: end.toISOString(),
    location: item.location?.slice(0, 240),
    canComplete: false,
    canOpenTarget: false,
  };
}

function actionSeed(action: AssistantAction, leadMinutes: number): CandidateSeed | null {
  if (action.status !== 'open' || !action.dueAt) return null;
  const due = new Date(action.dueAt);
  if (!Number.isFinite(due.getTime())) return null;
  const dueAt = due.toISOString();
  return {
    id: reminderId('action', action.id, dueAt, leadMinutes),
    source: 'action',
    sourceId: action.id,
    title: action.title.slice(0, 240),
    dueAt,
    remindAt: new Date(due.getTime() - (leadMinutes * 60_000)).toISOString(),
    expiresAt: new Date(due.getTime() + (7 * 24 * 60 * 60_000)).toISOString(),
    priority: action.priority,
    canComplete: true,
    canOpenTarget: isAssistantExecutionTargetAllowed(action.target),
  };
}

function launchableCodexFile(value: string): boolean {
  try {
    if (!value || !path.isAbsolute(value) || !['.exe', '.lnk'].includes(path.extname(value).toLowerCase())) return false;
    const stat = fs.lstatSync(value);
    return !stat.isSymbolicLink() && stat.isFile();
  } catch {
    return false;
  }
}

export function findCodexTarget(configuredTarget: string, searchRoots: string[] = []): string | null {
  if (launchableCodexFile(configuredTarget)) return path.resolve(configuredTarget);
  const candidates: Array<{ target: string; modifiedAt: number }> = [];
  for (const rootValue of searchRoots.slice(0, 8)) {
    try {
      const root = path.resolve(rootValue);
      const rootStat = fs.lstatSync(root);
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) continue;
      for (const candidate of [path.join(root, 'codex.exe')]) {
        if (launchableCodexFile(candidate)) candidates.push({ target: candidate, modifiedAt: fs.statSync(candidate).mtimeMs });
      }
      for (const entry of fs.readdirSync(root, { withFileTypes: true }).slice(0, 128)) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        const candidate = path.join(root, entry.name, 'codex.exe');
        if (launchableCodexFile(candidate)) candidates.push({ target: candidate, modifiedAt: fs.statSync(candidate).mtimeMs });
      }
    } catch {
      // 单个不可读目录不会阻断其它候选位置。
    }
  }
  return candidates.sort((left, right) => right.modifiedAt - left.modifiedAt)[0]?.target || null;
}

function quickActionStatus(
  key: 'codex' | 'entertainment',
  available: boolean,
  configured: boolean,
  detail: string,
): AssistantQuickActionStatus {
  return { key, label: key === 'codex' ? 'Codex' : 'Bilibili', available, configured, detail };
}

export class AssistantControlService extends EventEmitter {
  private readonly statePath: string;
  private settings: AssistantControlSettings = cloneSettings(DEFAULT_ASSISTANT_CONTROL_SETTINGS);
  private records = new Map<string, ReminderRecord>();
  private executions: AssistantExecutionRecord[] = [];
  private persistenceWarning = '';
  private refreshTimer: NodeJS.Timeout | null = null;
  private refreshPromise: Promise<AssistantControlSnapshot> | null = null;
  private cachedSnapshot: AssistantControlSnapshot | null = null;

  constructor(private readonly dependencies: AssistantControlDependencies) {
    super();
    this.statePath = path.join(dependencies.userDataPath, 'panel-data', 'assistant-control', 'state.json');
    this.loadState();
  }

  private loadState(): void {
    if (!fs.existsSync(this.statePath)) return;
    try {
      const stat = fs.lstatSync(this.statePath);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_STATE_BYTES) throw new Error('助手控制数据文件无效或超过 2 MB');
      const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8').replace(/^\uFEFF/, '')) as Partial<PersistedAssistantControlState>;
      if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.records)) throw new Error('助手控制数据版本或结构无效');
      this.settings = normalizeAssistantControlSettings(parsed.settings);
      for (const value of parsed.records.slice(0, MAX_RECORDS * 2)) {
        const record = normalizeRecord(value);
        if (record && !this.records.has(record.id)) this.records.set(record.id, record);
      }
      if (Array.isArray(parsed.executions)) {
        const seenExecutionIds = new Set<string>();
        this.executions = parsed.executions
          .map(normalizeExecutionRecord)
          .filter((record): record is AssistantExecutionRecord => Boolean(record))
          .filter((record) => {
            if (seenExecutionIds.has(record.id)) return false;
            seenExecutionIds.add(record.id);
            return true;
          })
          .slice(0, MAX_EXECUTION_RECORDS);
      }
      if (parsed.records.length > this.records.size
        || (Array.isArray(parsed.executions) && parsed.executions.length > this.executions.length)) {
        this.persistenceWarning = '已忽略损坏、重复或超出上限的助手记录';
      }
    } catch (error: any) {
      this.persistenceWarning = `读取提醒设置失败，已使用安全默认值：${error?.message || '未知错误'}`;
    }
  }

  private prunedRecords(now = new Date()): ReminderRecord[] {
    const cutoff = now.getTime() - RECORD_RETENTION_MS;
    return [...this.records.values()]
      .filter((record) => new Date(record.updatedAt).getTime() >= cutoff)
      .sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime())
      .slice(0, MAX_RECORDS);
  }

  private prunedExecutions(now = new Date()): AssistantExecutionRecord[] {
    const cutoff = now.getTime() - EXECUTION_RETENTION_MS;
    return this.executions
      .filter((record) => new Date(record.occurredAt).getTime() >= cutoff)
      .sort((left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime())
      .slice(0, MAX_EXECUTION_RECORDS)
      .map((record) => ({ ...record }));
  }

  private persist(now = new Date()): void {
    const records = this.prunedRecords(now);
    const executions = this.prunedExecutions(now);
    const state: PersistedAssistantControlState = {
      schemaVersion: 1,
      settings: cloneSettings(this.settings),
      records,
      executions,
    };
    if (!jsonByteLengthWithin(state, MAX_STATE_BYTES)) throw new Error('助手控制状态超过 2 MB 限制');
    const directory = path.dirname(this.statePath);
    if (fs.existsSync(directory) && fs.lstatSync(directory).isSymbolicLink()) throw new Error('助手控制目录不能是符号链接');
    fs.mkdirSync(directory, { recursive: true });
    if (fs.existsSync(this.statePath)) {
      const stat = fs.lstatSync(this.statePath);
      if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('助手控制状态目标必须是普通文件');
    }
    const temporaryPath = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      try {
        fs.renameSync(temporaryPath, this.statePath);
      } catch (error: any) {
        if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
        fs.copyFileSync(temporaryPath, this.statePath);
      }
      this.records = new Map(records.map((record) => [record.id, record]));
      this.executions = executions;
      this.persistenceWarning = '';
    } finally {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
  }

  private codexTarget(): string | null {
    return findCodexTarget(this.settings.quickActions.codexTarget, this.dependencies.codexSearchRoots);
  }

  getResolvedCodexTarget(): string | null {
    return this.codexTarget();
  }

  getEntertainmentUrl(): string {
    return this.settings.quickActions.entertainmentUrl;
  }

  private createSnapshot(
    now: Date,
    agenda: AgendaSnapshot,
    actions: AssistantActionSnapshot,
    seeds: CandidateSeed[],
    warnings: string[],
  ): AssistantControlSnapshot {
    const nowMs = now.getTime();
    const items = seeds
      .filter((seed) => {
        const record = this.records.get(seed.id);
        return !record?.dismissed && new Date(seed.expiresAt).getTime() >= nowMs;
      })
      .map((seed): AssistantReminderItem => {
        const record = this.records.get(seed.id);
        const snoozedUntilMs = record?.snoozedUntil ? new Date(record.snoozedUntil).getTime() : 0;
        const deliveredAt = record?.deliveredAt;
        let status: AssistantReminderItem['status'] = 'upcoming';
        if (deliveredAt) status = 'delivered';
        else if (snoozedUntilMs > nowMs) status = 'snoozed';
        else if (nowMs >= Math.max(new Date(seed.remindAt).getTime(), snoozedUntilMs)) status = 'due';
        return {
          ...seed,
          detail: relativeDetail(seed, now),
          status,
          snoozedUntil: status === 'snoozed' ? record?.snoozedUntil : undefined,
          deliveredAt,
        };
      });
    const pending = items
      .filter((item) => item.status !== 'delivered')
      .sort((left, right) => new Date(left.snoozedUntil || left.remindAt).getTime() - new Date(right.snoozedUntil || right.remindAt).getTime())
      .slice(0, 12);
    const recent = items
      .filter((item) => item.status === 'delivered')
      .sort((left, right) => new Date(right.deliveredAt!).getTime() - new Date(left.deliveredAt!).getTime())
      .slice(0, 8);
    const codexTarget = this.codexTarget();
    const codexConfigured = Boolean(this.settings.quickActions.codexTarget);
    const configuredCodexAvailable = launchableCodexFile(this.settings.quickActions.codexTarget);
    const entertainmentConfigured = this.settings.quickActions.entertainmentUrl !== DEFAULT_ASSISTANT_CONTROL_SETTINGS.quickActions.entertainmentUrl;
    return {
      schemaVersion: 1,
      generatedAt: now.toISOString(),
      settings: cloneSettings(this.settings),
      quietHoursActive: isQuietHoursActive(this.settings.reminders, now),
      nextAgenda: agenda.next ? { ...agenda.next } : null,
      actionCounts: {
        open: actions.counts.open,
        scheduled: actions.counts.scheduled,
        unscheduled: actions.counts.unscheduled,
        overdue: actions.counts.overdue,
      },
      reminders: { pending, recent },
      quickActions: {
        codex: quickActionStatus(
          'codex',
          Boolean(codexTarget),
          codexConfigured,
          codexTarget
            ? (configuredCodexAvailable ? '使用已配置目标' : codexConfigured ? '已配置目标不可用，当前回退到自动识别' : '已自动识别 Codex')
            : '未找到 Codex，可在设置中指定可执行文件或快捷方式',
        ),
        entertainment: quickActionStatus(
          'entertainment',
          Boolean(normalizeHttpUrl(this.settings.quickActions.entertainmentUrl, { httpsOnlyForRemote: true })),
          entertainmentConfigured,
          entertainmentConfigured ? '使用已配置链接' : '使用默认链接',
        ),
      },
      executions: {
        recent: this.prunedExecutions(now).slice(0, 8),
      },
      warnings: [...new Set([
        this.persistenceWarning,
        ...warnings,
        ...agenda.warnings,
        ...(this.dependencies.getRuntimeWarnings?.() || []),
      ].filter(Boolean))],
    };
  }

  private async refreshInternal(now: Date, deliver: boolean): Promise<AssistantControlSnapshot> {
    const warnings: string[] = [];
    let agenda: AgendaSnapshot;
    let actions: AssistantActionSnapshot;
    try {
      agenda = await this.dependencies.getAgendaSnapshot(now, 20);
    } catch (error: any) {
      warnings.push(`提醒层读取日程失败：${error?.message || '未知错误'}`);
      agenda = { generatedAt: now.toISOString(), next: null, upcoming: [], hidden: [], warnings: [] };
    }
    try {
      actions = this.dependencies.getActionSnapshot(now);
    } catch (error: any) {
      warnings.push(`提醒层读取行动失败：${error?.message || '未知错误'}`);
      actions = {
        schemaVersion: 2,
        generatedAt: now.toISOString(),
        actions: [],
        focus: { limit: 3, currentActionIds: [], queuedActionIds: [] },
        counts: {
          open: 0,
          unscheduled: 0,
          scheduled: 0,
          overdue: 0,
          done: 0,
          dismissed: 0,
          focused: 0,
          queued: 0,
        },
      };
    }
    const seeds = [
      ...agenda.upcoming.map((item) => agendaSeed(item, this.settings.reminders.agendaLeadMinutes)).filter((item): item is CandidateSeed => Boolean(item)),
      ...actions.actions.map((action) => actionSeed(action, this.settings.reminders.actionLeadMinutes)).filter((item): item is CandidateSeed => Boolean(item)),
    ];
    let snapshot = this.createSnapshot(now, agenda, actions, seeds, warnings);
    const due = snapshot.reminders.pending.filter((item) => (
      item.status === 'due'
      && this.settings.reminders.enabled
      && !snapshot.quietHoursActive
      && (item.source === 'agenda' ? this.settings.reminders.agendaEnabled : this.settings.reminders.actionsEnabled)
    ));
    if (deliver && due.length > 0) {
      const previousRecords = new Map(this.records);
      const deliveredAt = now.toISOString();
      for (const item of due) {
        this.records.set(item.id, {
          id: item.id,
          source: item.source,
          dueAt: item.dueAt,
          updatedAt: deliveredAt,
          deliveredAt,
        });
      }
      try {
        this.persist(now);
        snapshot = this.createSnapshot(now, agenda, actions, seeds, warnings);
        for (const item of due) {
          const deliveredItem: AssistantReminderItem = {
            ...item,
            status: 'delivered',
            deliveredAt,
            snoozedUntil: undefined,
          };
          const title = item.source === 'agenda' ? '下一项日程' : '行动提醒';
          const body = [item.title, item.detail, item.location].filter(Boolean).join(' · ');
          this.emit('notification', { title, body, item: deliveredItem } satisfies AssistantReminderNotification);
        }
      } catch (error: any) {
        this.records = previousRecords;
        this.persistenceWarning = `提醒状态保存失败，本轮未发送：${error?.message || '未知错误'}`;
        snapshot = this.createSnapshot(now, agenda, actions, seeds, warnings);
      }
    }
    this.cachedSnapshot = snapshot;
    this.emit('snapshot', snapshot);
    return snapshot;
  }

  refresh(now = new Date(), deliver = false): Promise<AssistantControlSnapshot> {
    if (this.refreshPromise) return this.refreshPromise;
    this.refreshPromise = this.refreshInternal(now, deliver).finally(() => { this.refreshPromise = null; });
    return this.refreshPromise;
  }

  start(): void {
    if (this.refreshTimer) return;
    void this.refresh(new Date(), true);
    this.refreshTimer = setInterval(() => { void this.refresh(new Date(), true); }, REFRESH_INTERVAL_MS);
  }

  stop(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = null;
  }

  getCachedSnapshot(): AssistantControlSnapshot | null {
    return this.cachedSnapshot;
  }

  async updateSettings(patch: unknown, now = new Date()): Promise<AssistantControlSnapshot> {
    if (!isRecord(patch)) throw new Error('助手设置参数无效');
    if (patch.reminders !== undefined && !isRecord(patch.reminders)) throw new Error('提醒设置格式无效');
    if (patch.quickActions !== undefined && !isRecord(patch.quickActions)) throw new Error('快捷执行设置格式无效');
    if (patch.globalShortcut !== undefined && !isRecord(patch.globalShortcut)) throw new Error('全局入口设置格式无效');
    const reminderPatch = isRecord(patch.reminders) ? patch.reminders : {};
    const quickActionPatch = isRecord(patch.quickActions) ? patch.quickActions : {};
    const globalShortcutPatch = isRecord(patch.globalShortcut) ? patch.globalShortcut : {};
    if (Object.prototype.hasOwnProperty.call(reminderPatch, 'quietHoursStart') && !TIME_PATTERN.test(String(reminderPatch.quietHoursStart))) {
      throw new Error('静默开始时间必须为 HH:mm');
    }
    if (Object.prototype.hasOwnProperty.call(reminderPatch, 'quietHoursEnd') && !TIME_PATTERN.test(String(reminderPatch.quietHoursEnd))) {
      throw new Error('静默结束时间必须为 HH:mm');
    }
    if (Object.prototype.hasOwnProperty.call(quickActionPatch, 'codexTarget')) {
      const target = boundedText(quickActionPatch.codexTarget, 4096);
      if (target && !path.isAbsolute(target)) throw new Error('Codex 目标必须使用绝对路径');
      if (target && !['.exe', '.lnk'].includes(path.extname(target).toLowerCase())) {
        throw new Error('Codex 目标仅支持 exe 或 lnk 快捷方式');
      }
    }
    if (Object.prototype.hasOwnProperty.call(quickActionPatch, 'entertainmentUrl')
      && !normalizeHttpUrl(quickActionPatch.entertainmentUrl, { httpsOnlyForRemote: true })) {
      throw new Error('Bilibili 链接必须是 HTTPS 地址或本机 HTTP 地址');
    }
    if (Object.prototype.hasOwnProperty.call(globalShortcutPatch, 'accelerator')
      && (typeof globalShortcutPatch.accelerator !== 'string'
        || !(ASSISTANT_GLOBAL_SHORTCUT_OPTIONS as readonly string[]).includes(globalShortcutPatch.accelerator))) {
      throw new Error('全局快捷键不在允许的组合中');
    }
    if (Object.prototype.hasOwnProperty.call(globalShortcutPatch, 'enabled')
      && typeof globalShortcutPatch.enabled !== 'boolean') {
      throw new Error('全局快捷键启用状态无效');
    }
    const merged: AssistantControlSettings = {
      schemaVersion: 1,
      reminders: { ...this.settings.reminders, ...reminderPatch },
      quickActions: { ...this.settings.quickActions, ...quickActionPatch },
      globalShortcut: { ...this.settings.globalShortcut, ...globalShortcutPatch },
    } as AssistantControlSettings;
    const previousSettings = this.settings;
    this.settings = normalizeAssistantControlSettings(merged);
    try {
      this.persist(now);
    } catch (error) {
      this.settings = previousSettings;
      throw error;
    }
    return this.refresh(now, false);
  }

  async findReminder(reminderIdValue: unknown, now = new Date()): Promise<AssistantReminderItem | null> {
    if (!isSafeIdentifier(reminderIdValue, 96)) return null;
    const snapshot = await this.refresh(now, false);
    const item = [...snapshot.reminders.pending, ...snapshot.reminders.recent]
      .find((candidate) => candidate.id === reminderIdValue);
    return item ? { ...item } : null;
  }

  async recordExecution(
    operation: AssistantExecutionOperation,
    status: AssistantExecutionStatus,
    context: { source?: 'agenda' | 'action'; sourceId?: string; failureCode?: string } = {},
    now = new Date(),
  ): Promise<AssistantControlSnapshot> {
    if (!EXECUTION_OPERATIONS.has(operation)) throw new Error('助手执行类型无效');
    if (status !== 'success' && status !== 'failed') throw new Error('助手执行状态无效');
    const source = context.source === 'agenda' || context.source === 'action' ? context.source : undefined;
    const sourceId = isSafeIdentifier(context.sourceId, 256) ? context.sourceId : undefined;
    const failureCode = status === 'failed' && isSafeIdentifier(context.failureCode, 64) ? context.failureCode : undefined;
    const previousExecutions = this.executions;
    this.executions = [{
      id: `execution-${randomUUID()}`,
      operation,
      status,
      source,
      sourceId,
      occurredAt: now.toISOString(),
      failureCode,
    }, ...this.executions];
    try {
      this.persist(now);
    } catch (error) {
      this.executions = previousExecutions;
      this.persistenceWarning = '动作已经执行，但脱敏执行记录保存失败；请检查应用数据目录';
      throw error;
    }
    return this.refresh(now, false);
  }

  async snooze(reminderIdValue: unknown, minutesValue: unknown, now = new Date()): Promise<AssistantControlSnapshot> {
    if (!isSafeIdentifier(reminderIdValue, 96)) throw new Error('提醒 ID 无效');
    const snapshot = await this.refresh(now, false);
    const item = [...snapshot.reminders.pending, ...snapshot.reminders.recent].find((candidate) => candidate.id === reminderIdValue);
    if (!item) throw new Error('提醒已过期或对应事项已变化');
    const minutes = boundedInteger(minutesValue, this.settings.reminders.defaultSnoozeMinutes, 5, 240);
    const previousRecord = this.records.get(item.id);
    this.records.set(item.id, {
      id: item.id,
      source: item.source,
      dueAt: item.dueAt,
      updatedAt: now.toISOString(),
      snoozedUntil: new Date(now.getTime() + (minutes * 60_000)).toISOString(),
    });
    try {
      this.persist(now);
    } catch (error) {
      if (previousRecord) this.records.set(item.id, previousRecord);
      else this.records.delete(item.id);
      throw error;
    }
    return this.refresh(now, false);
  }

  async dismiss(reminderIdValue: unknown, now = new Date()): Promise<AssistantControlSnapshot> {
    if (!isSafeIdentifier(reminderIdValue, 96)) throw new Error('提醒 ID 无效');
    const snapshot = await this.refresh(now, false);
    const item = [...snapshot.reminders.pending, ...snapshot.reminders.recent].find((candidate) => candidate.id === reminderIdValue);
    if (!item) throw new Error('提醒已过期或对应事项已变化');
    const previousRecord = this.records.get(item.id);
    this.records.set(item.id, {
      id: item.id,
      source: item.source,
      dueAt: item.dueAt,
      updatedAt: now.toISOString(),
      dismissed: true,
    });
    try {
      this.persist(now);
    } catch (error) {
      if (previousRecord) this.records.set(item.id, previousRecord);
      else this.records.delete(item.id);
      throw error;
    }
    return this.refresh(now, false);
  }
}
