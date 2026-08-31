import { randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';
import type {
  AssistantAction,
  AssistantActionMutationResult,
  AssistantActionPriority,
  AssistantActionSnapshot,
  AssistantActionSnapshotOptions,
  AssistantActionSource,
  AssistantActionStatus,
  AssistantActionTarget,
} from '../shared/types';
import { normalizeHttpUrl } from './security-policy';

interface PersistedAssistantActionState {
  version: 1;
  actions: AssistantAction[];
}

const MAX_ACTIONS = 2000;
const MAX_NOTES_LENGTH = 4000;
const MAX_STATE_BYTES = 50 * 1024 * 1024;
const PRIORITY_ORDER: Record<AssistantActionPriority, number> = { high: 0, medium: 1, low: 2 };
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
    if (!VALID_PRIORITIES.has(value.priority as AssistantActionPriority)) return null;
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
      priority: value.priority as AssistantActionPriority,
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

function compareActions(left: AssistantAction, right: AssistantAction, nowMs: number): number {
  const statusOrder: Record<AssistantActionStatus, number> = { open: 0, done: 1, dismissed: 2 };
  const statusDifference = statusOrder[left.status] - statusOrder[right.status];
  if (statusDifference !== 0) return statusDifference;
  if (left.status === 'open') {
    const leftDue = left.dueAt ? new Date(left.dueAt).getTime() : Number.POSITIVE_INFINITY;
    const rightDue = right.dueAt ? new Date(right.dueAt).getTime() : Number.POSITIVE_INFINITY;
    const overdueDifference = Number(rightDue < nowMs) - Number(leftDue < nowMs);
    if (overdueDifference !== 0) return overdueDifference;
    const priorityDifference = PRIORITY_ORDER[left.priority] - PRIORITY_ORDER[right.priority];
    if (priorityDifference !== 0) return priorityDifference;
    if (leftDue !== rightDue) return leftDue - rightDue;
  }
  const leftActivity = new Date(left.completedAt || left.updatedAt).getTime();
  const rightActivity = new Date(right.completedAt || right.updatedAt).getTime();
  return rightActivity - leftActivity;
}

export class AssistantActionService extends EventEmitter {
  private readonly statePath: string;
  private actions: AssistantAction[] = [];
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
      const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8').replace(/^\uFEFF/, '')) as Partial<PersistedAssistantActionState>;
      if (parsed.version !== 1 || !Array.isArray(parsed.actions)) throw new Error('行动数据版本或结构无效');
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
      const ignoredCount = parsed.actions.length - restored.length;
      if (ignoredCount > 0) this.persistenceWarning = `已忽略 ${ignoredCount} 条损坏或超出上限的行动记录`;
    } catch (error: any) {
      this.persistenceWarning = `读取本地行动数据失败：${error.message}`;
    }
  }

  private boundedActions(actions: AssistantAction[]): AssistantAction[] {
    const open = actions.filter((action) => action.status === 'open');
    if (open.length > MAX_ACTIONS) throw new Error(`待处理行动已达到 ${MAX_ACTIONS} 条上限`);
    const archived = actions
      .filter((action) => action.status !== 'open')
      .sort((left, right) => new Date(right.updatedAt).getTime() - new Date(left.updatedAt).getTime());
    return [...open, ...archived.slice(0, MAX_ACTIONS - open.length)];
  }

  private persist(actions: AssistantAction[]): void {
    const bounded = this.boundedActions(actions);
    const serialized = JSON.stringify({ version: 1, actions: bounded }, null, 2);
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
      this.persistenceWarning = '';
    } finally {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
  }

  private emitSnapshot(): void {
    this.emit('snapshot', this.getSnapshot({ includeCompleted: true, limit: 500 }));
  }

  getSnapshot(options: AssistantActionSnapshotOptions = {}, now = new Date()): AssistantActionSnapshot {
    const nowMs = now.getTime();
    const limitValue = Number(options.limit);
    const limit = Number.isFinite(limitValue) ? Math.max(1, Math.min(500, Math.trunc(limitValue))) : 100;
    const open = this.actions.filter((action) => action.status === 'open');
    const filtered = this.actions
      .filter((action) => options.includeCompleted === true || action.status !== 'done')
      .filter((action) => options.includeDismissed === true || action.status !== 'dismissed')
      .sort((left, right) => compareActions(left, right, nowMs))
      .slice(0, limit)
      .map(cloneAction);
    return {
      schemaVersion: 1,
      generatedAt: new Date(nowMs).toISOString(),
      actions: filtered,
      counts: {
        open: open.length,
        unscheduled: open.filter((action) => !action.dueAt).length,
        scheduled: open.filter((action) => Boolean(action.dueAt)).length,
        overdue: open.filter((action) => Boolean(action.dueAt) && new Date(action.dueAt!).getTime() < nowMs).length,
        done: this.actions.filter((action) => action.status === 'done').length,
        dismissed: this.actions.filter((action) => action.status === 'dismissed').length,
      },
      persistenceWarning: this.persistenceWarning || undefined,
    };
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
    const sourceId = optionalText(request.sourceId, 256);
    if (sourceId) {
      const existing = this.actions.find((action) => action.source === source && action.sourceId === sourceId && action.status !== 'dismissed');
      if (existing) {
        return { action: cloneAction(existing), snapshot: this.getSnapshot({ includeCompleted: true, limit: 500 }), created: false };
      }
    }
    const now = new Date().toISOString();
    const action: AssistantAction = {
      id: `action-${randomUUID()}`,
      title: requiredText(request.title, '行动标题', 240),
      notes: optionalText(request.notes, MAX_NOTES_LENGTH),
      status: 'open',
      priority: priority as AssistantActionPriority,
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
    return { action: cloneAction(action), snapshot: this.getSnapshot({ includeCompleted: true, limit: 500 }), created: true };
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
    return { action: cloneAction(next), snapshot: this.getSnapshot({ includeCompleted: true, limit: 500 }) };
  }
}
