import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';
import { ASSISTANT_ACTION_SNAPSHOT_LIMIT } from '../shared/types';
import type {
  AssistantAction,
  AssistantActionMutationResult,
  AssistantActionPage,
  AssistantActionPriority,
  AssistantActionSnapshot,
  AssistantActionSnapshotOptions,
  AssistantActionSource,
  AssistantActionStatus,
  AssistantActionTarget,
  UpdateAssistantFocusRequest,
} from '../shared/types';
import { normalizeHttpUrl } from './security-policy';

interface PersistedAssistantActionStateV1 {
  version: 1;
  actions: unknown[];
}

interface PersistedAssistantActionStateV2 {
  version: 2;
  actions: unknown[];
  focus: {
    limit: number;
    activeActionId?: string;
  };
}

const MAX_ACTIONS = 2000;
const MAX_NOTES_LENGTH = 4000;
const MAX_STATE_BYTES = 50 * 1024 * 1024;
const DEFAULT_FOCUS_LIMIT = 3;
const MIN_FOCUS_LIMIT = 1;
const MAX_FOCUS_LIMIT = 5;
const MIN_PRIORITY_SCORE = 0;
const MAX_PRIORITY_SCORE = 100;
const LEGACY_PRIORITY_SCORES: Record<AssistantActionPriority, number> = {
  high: 80,
  medium: 50,
  low: 20,
};
const VALID_PRIORITIES = new Set<AssistantActionPriority>(['high', 'medium', 'low']);
const VALID_SOURCES = new Set<AssistantActionSource>(['manual', 'aggregation', 'aggregation-simulation']);
const VALID_STATUSES = new Set<AssistantActionStatus>(['open', 'done', 'dismissed']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requiredText(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}不能为空`);
  return value.trim().slice(0, maximum);
}

function optionalText(value: unknown, maximum: number): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return value.trim().slice(0, maximum);
}

function priorityScore(value: unknown, label = '行动综合优先级'): number {
  if (
    (typeof value !== 'number' && typeof value !== 'string')
    || (typeof value === 'string' && !value.trim())
  ) {
    throw new Error(`${label}必须是 ${MIN_PRIORITY_SCORE}–${MAX_PRIORITY_SCORE} 之间的数字`);
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < MIN_PRIORITY_SCORE || parsed > MAX_PRIORITY_SCORE) {
    throw new Error(`${label}必须是 ${MIN_PRIORITY_SCORE}–${MAX_PRIORITY_SCORE} 之间的数字`);
  }
  return Math.round(parsed * 1000) / 1000;
}

function priorityFromScore(score: number): AssistantActionPriority {
  if (score >= 66.667) return 'high';
  if (score >= 33.334) return 'medium';
  return 'low';
}

function focusLimit(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < MIN_FOCUS_LIMIT || parsed > MAX_FOCUS_LIMIT) {
    throw new Error(`当前关注数量必须是 ${MIN_FOCUS_LIMIT}–${MAX_FOCUS_LIMIT} 之间的整数`);
  }
  return parsed;
}

function isoDate(value: unknown, label: string, optional = false): string | undefined {
  if ((value === undefined || value === null || value === '') && optional) return undefined;
  const parsed = new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) throw new Error(`${label}不是有效时间`);
  return parsed.toISOString();
}

function actionTarget(value: unknown, strict = true): AssistantActionTarget | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value) || (value.type !== 'url' && value.type !== 'file') || typeof value.value !== 'string') {
    if (strict) throw new Error('行动目标格式无效');
    return undefined;
  }
  const targetValue = value.value.trim();
  if (!targetValue || targetValue.length > 2048) {
    if (strict) throw new Error('行动目标不能为空或超过 2048 个字符');
    return undefined;
  }
  if (value.type === 'url') {
    const normalized = normalizeHttpUrl(targetValue);
    if (!normalized) {
      if (strict) throw new Error('行动链接仅支持有效的 HTTP/HTTPS 地址');
      return undefined;
    }
    return { type: 'url', value: normalized };
  } else if (!path.isAbsolute(targetValue) || targetValue.includes('\0')) {
    if (strict) throw new Error('本地行动目标必须使用绝对路径');
    return undefined;
  }
  return { type: 'file', value: targetValue };
}

function persistedAction(value: unknown): AssistantAction | null {
  if (!isRecord(value)) return null;
  try {
    const id = requiredText(value.id, '行动 ID', 128);
    const title = requiredText(value.title, '行动标题', 240);
    if (!VALID_STATUSES.has(value.status as AssistantActionStatus)) return null;
    const legacyPriority = VALID_PRIORITIES.has(value.priority as AssistantActionPriority)
      ? value.priority as AssistantActionPriority
      : undefined;
    const score = value.priorityScore === undefined
      ? legacyPriority && LEGACY_PRIORITY_SCORES[legacyPriority]
      : priorityScore(value.priorityScore);
    if (score === undefined) return null;
    if (!VALID_SOURCES.has(value.source as AssistantActionSource)) return null;
    const createdAt = isoDate(value.createdAt, '创建时间');
    const updatedAt = isoDate(value.updatedAt, '更新时间');
    if (!createdAt || !updatedAt) return null;
    const status = value.status as AssistantActionStatus;
    const completedAt = status === 'done' ? isoDate(value.completedAt, '完成时间', true) : undefined;
    return {
      id,
      title,
      notes: optionalText(value.notes, MAX_NOTES_LENGTH),
      status,
      priority: priorityFromScore(score),
      priorityScore: score,
      source: value.source as AssistantActionSource,
      sourceId: optionalText(value.sourceId, 256),
      sourceLabel: optionalText(value.sourceLabel, 256),
      dueAt: isoDate(value.dueAt, '截止时间', true),
      target: actionTarget(value.target, false),
      createdAt,
      updatedAt,
      completedAt,
    };
  } catch {
    return null;
  }
}

function cloneAction(action: AssistantAction): AssistantAction {
  return { ...action, target: action.target ? { ...action.target } : undefined };
}

function compareActions(left: AssistantAction, right: AssistantAction): number {
  const statusOrder: Record<AssistantActionStatus, number> = { open: 0, done: 1, dismissed: 2 };
  const statusDifference = statusOrder[left.status] - statusOrder[right.status];
  if (statusDifference !== 0) return statusDifference;
  if (left.status === 'open') {
    const priorityDifference = right.priorityScore - left.priorityScore;
    if (priorityDifference !== 0) return priorityDifference;
    const leftDue = left.dueAt ? new Date(left.dueAt).getTime() : Number.POSITIVE_INFINITY;
    const rightDue = right.dueAt ? new Date(right.dueAt).getTime() : Number.POSITIVE_INFINITY;
    if (leftDue !== rightDue) return leftDue - rightDue;
  }
  const leftActivity = new Date(left.completedAt || left.updatedAt).getTime();
  const rightActivity = new Date(right.completedAt || right.updatedAt).getTime();
  return rightActivity - leftActivity;
}

export class AssistantActionService extends EventEmitter {
  private readonly statePath: string;
  private actions: AssistantAction[] = [];
  private activeActionId = '';
  private focusLimit = DEFAULT_FOCUS_LIMIT;
  private persistenceWarning = '';

  constructor(userDataPath: string) {
    super();
    this.statePath = path.join(userDataPath, 'panel-data', 'assistant-actions', 'state.json');
    this.loadPersistedState();
  }

  private loadPersistedState(): void {
    if (!fs.existsSync(this.statePath)) return;
    try {
      if (fs.statSync(this.statePath).size > MAX_STATE_BYTES) throw new Error('行动数据文件超过 50 MB 限制');
      const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8').replace(/^\uFEFF/, '')) as
        | Partial<PersistedAssistantActionStateV1>
        | Partial<PersistedAssistantActionStateV2>;
      if ((parsed.version !== 1 && parsed.version !== 2) || !Array.isArray(parsed.actions)) {
        throw new Error('行动数据版本或结构无效');
      }
      const seenIds = new Set<string>();
      const restored = parsed.actions
        .map(persistedAction)
        .filter((action): action is AssistantAction => Boolean(action))
        .sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime())
        .filter((action) => {
          if (seenIds.has(action.id)) return false;
          seenIds.add(action.id);
          return true;
        })
        .slice(0, MAX_ACTIONS);
      this.actions = restored;
      if (parsed.version === 2 && isRecord(parsed.focus)) {
        try {
          this.focusLimit = focusLimit(parsed.focus.limit);
        } catch {
          this.focusLimit = DEFAULT_FOCUS_LIMIT;
        }
        this.activeActionId = optionalText(parsed.focus.activeActionId, 128) || '';
      }
      this.activeActionId = this.normalizedActiveActionId(
        restored,
        this.focusLimit,
        this.activeActionId,
      );
      const ignoredCount = parsed.actions.length - restored.length;
      if (ignoredCount > 0) this.persistenceWarning = `已忽略 ${ignoredCount} 条损坏或超出上限的行动记录`;
    } catch (error: any) {
      this.persistenceWarning = `读取本地行动数据失败：${error.message}`;
    }
  }

  private boundedActions(actions: AssistantAction[]): AssistantAction[] {
    if (actions.length > MAX_ACTIONS) throw new Error(`事项已达到 ${MAX_ACTIONS} 条上限，请先从已删除列表永久清理记录`);
    return [...actions];
  }

  private sortedOpenActions(actions: AssistantAction[]): AssistantAction[] {
    return actions
      .filter((action) => action.status === 'open')
      .sort(compareActions);
  }

  private normalizedActiveActionId(
    actions: AssistantAction[],
    limit: number,
    activeActionId: string,
  ): string {
    if (!activeActionId) return '';
    const currentIds = new Set(
      this.sortedOpenActions(actions).slice(0, limit).map((action) => action.id),
    );
    return currentIds.has(activeActionId) ? activeActionId : '';
  }

  private persist(
    actions: AssistantAction[],
    nextFocus = { limit: this.focusLimit, activeActionId: this.activeActionId },
  ): void {
    const bounded = this.boundedActions(actions);
    const normalizedActiveActionId = this.normalizedActiveActionId(
      bounded,
      nextFocus.limit,
      nextFocus.activeActionId,
    );
    const serialized = JSON.stringify({
      version: 2,
      actions: bounded,
      focus: {
        limit: nextFocus.limit,
        activeActionId: normalizedActiveActionId || undefined,
      },
    }, null, 2);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_STATE_BYTES) {
      throw new Error('行动数据超过 50 MB 上限，请先完成或精简现有事项');
    }
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    const temporaryPath = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, serialized, 'utf8');
      try {
        fs.renameSync(temporaryPath, this.statePath);
      } catch (error: any) {
        if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
        fs.copyFileSync(temporaryPath, this.statePath);
      }
      this.actions = bounded;
      this.focusLimit = nextFocus.limit;
      this.activeActionId = normalizedActiveActionId;
      this.persistenceWarning = '';
    } finally {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
  }

  private emitSnapshot(): void {
    this.emit('snapshot', this.getSnapshot({ includeCompleted: true, limit: ASSISTANT_ACTION_SNAPSHOT_LIMIT }));
  }

  getSnapshot(options: AssistantActionSnapshotOptions = {}, now = new Date()): AssistantActionSnapshot {
    const nowMs = now.getTime();
    const limitValue = Number(options.limit);
    const limit = Number.isFinite(limitValue) ? Math.max(1, Math.min(ASSISTANT_ACTION_SNAPSHOT_LIMIT, Math.trunc(limitValue))) : 100;
    const open = this.actions.filter((action) => action.status === 'open');
    const sortedOpen = this.sortedOpenActions(this.actions);
    const currentActionIds = sortedOpen
      .slice(0, this.focusLimit)
      .map((action) => action.id);
    const queuedActionIds = sortedOpen
      .slice(this.focusLimit)
      .map((action) => action.id);
    const filtered = this.actions
      .filter((action) => options.includeCompleted === true || action.status !== 'done')
      .filter((action) => options.includeDismissed === true || action.status !== 'dismissed')
      .sort(compareActions)
      .slice(0, limit)
      .map(cloneAction);
    return {
      schemaVersion: 2,
      generatedAt: new Date(nowMs).toISOString(),
      actions: filtered,
      focus: {
        limit: this.focusLimit,
        activeActionId: this.activeActionId || undefined,
        currentActionIds,
        queuedActionIds,
      },
      counts: {
        open: open.length,
        unscheduled: open.filter((action) => !action.dueAt).length,
        scheduled: open.filter((action) => Boolean(action.dueAt)).length,
        overdue: open.filter((action) => Boolean(action.dueAt) && new Date(action.dueAt!).getTime() < nowMs).length,
        done: this.actions.filter((action) => action.status === 'done').length,
        dismissed: this.actions.filter((action) => action.status === 'dismissed').length,
        focused: currentActionIds.length,
        queued: queuedActionIds.length,
      },
      persistenceWarning: this.persistenceWarning || undefined,
    };
  }

  queryActions(request: unknown = {}, now = new Date()): AssistantActionPage {
    if (!isRecord(request)) throw new Error('事项查询参数无效');
    const status = request.status ?? 'open';
    const due = request.due ?? 'all';
    const query = request.query ?? '';
    const offset = request.offset ?? 0;
    const limit = request.limit ?? 20;
    if (!VALID_STATUSES.has(status as AssistantActionStatus)
      || typeof due !== 'string' || !['all', 'scheduled', 'unscheduled', 'overdue'].includes(due)
      || typeof query !== 'string' || query.length > 240
      || typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > MAX_ACTIONS
      || typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      throw new Error('事项筛选或分页参数无效');
    }
    const needle = query.trim().toLocaleLowerCase();
    const filtered = this.actions.filter(action => action.status === status)
      .filter(action => !needle || [action.title, action.notes, action.sourceLabel].filter(Boolean).join('\n').toLocaleLowerCase().includes(needle))
      .filter(action => due === 'all'
        || (due === 'unscheduled' && !action.dueAt)
        || (due === 'scheduled' && Boolean(action.dueAt))
        || (due === 'overdue' && action.status === 'open' && Boolean(action.dueAt) && Date.parse(action.dueAt!) < now.getTime()))
      .sort(compareActions);
    const pageOffset = Math.min(offset, Math.max(0, (Math.ceil(filtered.length / limit) - 1) * limit));
    return { actions: filtered.slice(pageOffset, pageOffset + limit).map(cloneAction), total: filtered.length, offset: pageOffset, limit };
  }

  batchUpdate(request: unknown): { snapshot: AssistantActionSnapshot } {
    if (!isRecord(request) || !Array.isArray(request.ids) || request.ids.length < 1 || request.ids.length > 100
      || request.ids.some(id => typeof id !== 'string' || !id || id.length > 128)
      || new Set(request.ids).size !== request.ids.length
      || typeof request.operation !== 'string' || !['complete', 'restore', 'dismiss', 'purge'].includes(request.operation)) {
      throw new Error('批量操作需要 1–100 个不重复的事项 ID 和有效操作');
    }
    const ids = new Set<string>(request.ids);
    const selected = this.actions.filter(action => ids.has(action.id));
    if (selected.length !== ids.size) throw new Error('部分事项已变化，请刷新列表后重试');
    if (request.operation === 'purge' && selected.some(action => action.status !== 'dismissed')) {
      throw new Error('只能永久删除已删除列表中的事项');
    }
    if (request.operation === 'complete' && selected.some(action => action.status !== 'open')) {
      throw new Error('只能完成待处理事项');
    }
    const now = new Date().toISOString();
    const status: AssistantActionStatus = request.operation === 'complete' ? 'done' : request.operation === 'restore' ? 'open' : 'dismissed';
    const actions = request.operation === 'purge'
      ? this.actions.filter(action => !ids.has(action.id))
      : this.actions.map(action => ids.has(action.id) ? {
        ...action, status, updatedAt: now, completedAt: status === 'done' ? action.completedAt || now : undefined,
      } : action);
    this.persist(actions);
    this.emitSnapshot();
    return { snapshot: this.getSnapshot({ includeCompleted: true, limit: ASSISTANT_ACTION_SNAPSHOT_LIMIT }) };
  }

  getReminderSnapshot(now = new Date()): AssistantActionSnapshot {
    return { ...this.getSnapshot({}, now), actions: this.sortedOpenActions(this.actions).map(cloneAction) };
  }

  getActionById(actionId: unknown): AssistantAction | null {
    if (typeof actionId !== 'string' || !actionId || actionId.length > 128) return null;
    const action = this.actions.find((candidate) => candidate.id === actionId);
    return action ? cloneAction(action) : null;
  }

  createAction(request: unknown): AssistantActionMutationResult {
    if (!isRecord(request)) throw new Error('行动创建参数无效');
    const source = request.source === undefined ? 'manual' : request.source;
    const priority = request.priority === undefined ? 'medium' : request.priority;
    if (!VALID_SOURCES.has(source as AssistantActionSource)) throw new Error('行动来源无效');
    if (!VALID_PRIORITIES.has(priority as AssistantActionPriority)) throw new Error('行动优先级无效');
    const score = Object.prototype.hasOwnProperty.call(request, 'priorityScore')
      ? priorityScore(request.priorityScore)
      : LEGACY_PRIORITY_SCORES[priority as AssistantActionPriority];
    const sourceId = optionalText(request.sourceId, 256);
    if (sourceId) {
      const existing = this.actions.find((action) => action.source === source && action.sourceId === sourceId && action.status !== 'dismissed');
      if (existing) {
        return { action: cloneAction(existing), snapshot: this.getSnapshot({ includeCompleted: true, limit: ASSISTANT_ACTION_SNAPSHOT_LIMIT }), created: false };
      }
    }
    const now = new Date().toISOString();
    const action: AssistantAction = {
      id: `action-${randomUUID()}`,
      title: requiredText(request.title, '行动标题', 240),
      notes: optionalText(request.notes, MAX_NOTES_LENGTH),
      status: 'open',
      priority: priorityFromScore(score),
      priorityScore: score,
      source: source as AssistantActionSource,
      sourceId,
      sourceLabel: optionalText(request.sourceLabel, 256),
      dueAt: isoDate(request.dueAt, '截止时间', true),
      target: actionTarget(request.target),
      createdAt: now,
      updatedAt: now,
    };
    this.persist([...this.actions, action]);
    this.emitSnapshot();
    return { action: cloneAction(action), snapshot: this.getSnapshot({ includeCompleted: true, limit: ASSISTANT_ACTION_SNAPSHOT_LIMIT }), created: true };
  }

  updateAction(request: unknown): AssistantActionMutationResult {
    if (!isRecord(request)) throw new Error('行动更新参数无效');
    const id = requiredText(request.id, '行动 ID', 128);
    const index = this.actions.findIndex((action) => action.id === id);
    if (index < 0) throw new Error('行动不存在或已被清理');
    const current = this.actions[index];
    const next: AssistantAction = cloneAction(current);
    if (Object.prototype.hasOwnProperty.call(request, 'title')) next.title = requiredText(request.title, '行动标题', 240);
    if (Object.prototype.hasOwnProperty.call(request, 'notes')) next.notes = optionalText(request.notes, MAX_NOTES_LENGTH);
    if (Object.prototype.hasOwnProperty.call(request, 'priority')) {
      if (!VALID_PRIORITIES.has(request.priority as AssistantActionPriority)) throw new Error('行动优先级无效');
      next.priority = request.priority as AssistantActionPriority;
      next.priorityScore = LEGACY_PRIORITY_SCORES[next.priority];
    }
    if (Object.prototype.hasOwnProperty.call(request, 'priorityScore')) {
      next.priorityScore = priorityScore(request.priorityScore);
      next.priority = priorityFromScore(next.priorityScore);
    }
    if (Object.prototype.hasOwnProperty.call(request, 'dueAt')) next.dueAt = isoDate(request.dueAt, '截止时间', true);
    if (Object.prototype.hasOwnProperty.call(request, 'target')) next.target = actionTarget(request.target);
    if (Object.prototype.hasOwnProperty.call(request, 'status')) {
      if (!VALID_STATUSES.has(request.status as AssistantActionStatus)) throw new Error('行动状态无效');
      next.status = request.status as AssistantActionStatus;
    }
    const now = new Date().toISOString();
    next.updatedAt = now;
    if (next.status === 'done') next.completedAt = current.status === 'done' ? current.completedAt || now : now;
    else next.completedAt = undefined;
    const actions = [...this.actions];
    actions[index] = next;
    this.persist(actions);
    this.emitSnapshot();
    return { action: cloneAction(next), snapshot: this.getSnapshot({ includeCompleted: true, limit: ASSISTANT_ACTION_SNAPSHOT_LIMIT }) };
  }

  updateFocus(request: unknown): AssistantActionSnapshot {
    if (!isRecord(request)) throw new Error('当前关注设置参数无效');
    const typedRequest = request as UpdateAssistantFocusRequest;
    const hasLimit = Object.prototype.hasOwnProperty.call(request, 'limit');
    const hasActiveActionId = Object.prototype.hasOwnProperty.call(request, 'activeActionId');
    if (!hasLimit && !hasActiveActionId) throw new Error('没有可更新的当前关注设置');

    const nextLimit = hasLimit ? focusLimit(typedRequest.limit) : this.focusLimit;
    let nextActiveActionId = this.activeActionId;
    if (hasActiveActionId) {
      if (typedRequest.activeActionId === null || typedRequest.activeActionId === '') {
        nextActiveActionId = '';
      } else {
        nextActiveActionId = requiredText(typedRequest.activeActionId, '正在进行的事项 ID', 128);
        const currentIds = new Set(
          this.sortedOpenActions(this.actions).slice(0, nextLimit).map((action) => action.id),
        );
        if (!currentIds.has(nextActiveActionId)) {
          throw new Error('只有当前关注中的事项可以标记为正在进行');
        }
      }
    }

    this.persist(this.actions, { limit: nextLimit, activeActionId: nextActiveActionId });
    this.emitSnapshot();
    return this.getSnapshot({ includeCompleted: true, limit: ASSISTANT_ACTION_SNAPSHOT_LIMIT });
  }
}
