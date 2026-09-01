import { createHash, randomUUID } from 'crypto';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';

import type {
  AssistantBriefAutoSyncEvent,
  AssistantBriefAutoSyncEventResult,
  AssistantBriefAutoSyncMutationResult,
  AssistantBriefAutoSyncState,
  AssistantBriefAutoSyncStatus,
  AssistantBriefAutoSyncTrigger,
  AssistantBriefPublishResult,
  AssistantBriefRelayStatus,
  AssistantBriefSnapshot,
} from '../shared/types';
import type { BriefRelayAutoSyncConfig } from './personal-config';

interface PersistedAutoSyncState {
  version: 1;
  paused: boolean;
  lastPublishedFingerprint?: string;
  lastCheckAt?: string;
  lastChangeAt?: string;
  lastSuccessAt?: string;
  nextRetryAt?: string;
  consecutiveFailures: number;
  lastErrorCode?: string;
  history: AssistantBriefAutoSyncEvent[];
}

interface AssistantBriefAutoSyncDependencies {
  getSnapshot: () => Promise<AssistantBriefSnapshot>;
  publish: (snapshot: AssistantBriefSnapshot, signal?: AbortSignal) => Promise<AssistantBriefPublishResult>;
  getRelayStatus: () => AssistantBriefRelayStatus;
  isNetworkOnline: () => boolean;
  isOnBatteryPower: () => boolean;
  now?: () => Date;
  random?: () => number;
  scheduleTimer?: (callback: () => void, delayMs: number) => unknown;
  cancelTimer?: (timer: unknown) => void;
}

const STATE_FILE_MAX_BYTES = 64 * 1024;
const HISTORY_LIMIT = 12;
const INITIAL_DELAY_MS = 5_000;
const CHANGE_DEBOUNCE_MS = 3_000;
const ENVIRONMENT_DEBOUNCE_MS = 500;
const RETRY_INITIAL_MS = 15_000;
const RETRY_MAX_MS = 15 * 60_000;
const FINGERPRINT_PATTERN = /^sha256-[a-f0-9]{64}$/;
const ERROR_CODE_PATTERN = /^[a-z][a-z0-9-]{0,39}$/;
const EVENT_RESULTS = new Set<AssistantBriefAutoSyncEventResult>([
  'published',
  'failed',
  'deferred-network',
  'deferred-power',
  'paused',
  'resumed',
]);
const EVENT_TRIGGERS = new Set<AssistantBriefAutoSyncTrigger>([
  'startup',
  'schedule',
  'change',
  'retry',
  'manual',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validDateTime(value: unknown): value is string {
  return typeof value === 'string'
    && value.length <= 40
    && Number.isFinite(Date.parse(value));
}

function clampInteger(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const numeric = Number(value);
  return Math.max(minimum, Math.min(maximum, Number.isFinite(numeric) ? Math.trunc(numeric) : fallback));
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  const serialized = JSON.stringify(value);
  if (typeof serialized !== 'string') throw new Error('自动同步指纹包含无法序列化的值');
  return serialized;
}

export function assistantBriefContentFingerprint(snapshot: AssistantBriefSnapshot): string {
  const { generatedAt: _generatedAt, freshness: _freshness, topics, ...content } = snapshot;
  const { lastSyncAt: _lastSyncAt, ...topicContent } = topics;
  const semanticContent = { ...content, topics: topicContent };
  return `sha256-${createHash('sha256').update(stableStringify(semanticContent)).digest('hex')}`;
}

export function assistantBriefRetryDelay(failureCount: number, randomValue = Math.random()): number {
  const exponent = Math.max(0, Math.min(16, Math.trunc(failureCount) - 1));
  const base = Math.min(RETRY_MAX_MS, RETRY_INITIAL_MS * (2 ** exponent));
  const boundedRandom = Math.max(0, Math.min(1, Number.isFinite(randomValue) ? randomValue : 0.5));
  return Math.min(RETRY_MAX_MS, Math.max(1_000, Math.round(base * (0.8 + boundedRandom * 0.4))));
}

function cleanEvent(value: unknown): AssistantBriefAutoSyncEvent | null {
  if (!isRecord(value)
    || !validDateTime(value.at)
    || !EVENT_TRIGGERS.has(value.trigger as AssistantBriefAutoSyncTrigger)
    || !EVENT_RESULTS.has(value.result as AssistantBriefAutoSyncEventResult)) return null;
  const revision = Number.isSafeInteger(value.revision) && Number(value.revision) > 0
    ? Number(value.revision)
    : undefined;
  const errorCode = typeof value.errorCode === 'string' && ERROR_CODE_PATTERN.test(value.errorCode)
    ? value.errorCode
    : undefined;
  return {
    at: value.at,
    trigger: value.trigger as AssistantBriefAutoSyncTrigger,
    result: value.result as AssistantBriefAutoSyncEventResult,
    revision,
    errorCode,
  };
}

function emptyPersistedState(): PersistedAutoSyncState {
  return { version: 1, paused: false, consecutiveFailures: 0, history: [] };
}

function readPersistedState(filePath: string): PersistedAutoSyncState {
  try {
    if (!fs.existsSync(filePath)) return emptyPersistedState();
    const stat = fs.lstatSync(filePath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > STATE_FILE_MAX_BYTES) return emptyPersistedState();
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
    if (!isRecord(parsed) || parsed.version !== 1) return emptyPersistedState();
    return {
      version: 1,
      paused: parsed.paused === true,
      lastPublishedFingerprint: typeof parsed.lastPublishedFingerprint === 'string'
        && FINGERPRINT_PATTERN.test(parsed.lastPublishedFingerprint)
        ? parsed.lastPublishedFingerprint
        : undefined,
      lastCheckAt: validDateTime(parsed.lastCheckAt) ? parsed.lastCheckAt : undefined,
      lastChangeAt: validDateTime(parsed.lastChangeAt) ? parsed.lastChangeAt : undefined,
      lastSuccessAt: validDateTime(parsed.lastSuccessAt) ? parsed.lastSuccessAt : undefined,
      nextRetryAt: validDateTime(parsed.nextRetryAt) ? parsed.nextRetryAt : undefined,
      consecutiveFailures: clampInteger(parsed.consecutiveFailures, 0, 0, 1000),
      lastErrorCode: typeof parsed.lastErrorCode === 'string' && ERROR_CODE_PATTERN.test(parsed.lastErrorCode)
        ? parsed.lastErrorCode
        : undefined,
      history: (Array.isArray(parsed.history) ? parsed.history : [])
        .map(cleanEvent)
        .filter((event): event is AssistantBriefAutoSyncEvent => Boolean(event))
        .slice(0, HISTORY_LIMIT),
    };
  } catch {
    return emptyPersistedState();
  }
}

function normalizeConfig(value: BriefRelayAutoSyncConfig | undefined): BriefRelayAutoSyncConfig {
  return {
    enabled: value?.enabled === true,
    checkIntervalMs: clampInteger(value?.checkIntervalMs, 60_000, 30_000, 900_000),
    pauseOnBattery: value?.pauseOnBattery !== false,
  };
}

function classifyPublishError(message?: string): string {
  const value = String(message || '').toLocaleLowerCase();
  if (value.includes('超时')) return 'timeout';
  if (value.includes('令牌') || value.includes('unauthorized') || value.includes('401')) return 'authentication';
  if (value.includes('display-safe') || value.includes('契约') || value.includes('格式') || value.includes('大小')) return 'validation';
  if (value.includes('已有更新') || value.includes('冲突') || value.includes('过旧') || value.includes('时钟')) return 'conflict';
  if (value.includes('队列') || value.includes('保存') || value.includes('写入')) return 'storage';
  if (value.includes('正在发布')) return 'busy';
  return 'network';
}

export class AssistantBriefAutoSync extends EventEmitter {
  private readonly config: BriefRelayAutoSyncConfig;
  private readonly statePath: string;
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly scheduleTimer: (callback: () => void, delayMs: number) => unknown;
  private readonly cancelScheduledTimer: (timer: unknown) => void;
  private persisted: PersistedAutoSyncState;
  private runtimeState: AssistantBriefAutoSyncState;
  private timer?: unknown;
  private nextCheckAt?: string;
  private activeController?: AbortController;
  private runPromise?: Promise<AssistantBriefAutoSyncStatus>;
  private pendingTrigger?: AssistantBriefAutoSyncTrigger;
  private operationGeneration = 0;
  private started = false;

  constructor(
    config: BriefRelayAutoSyncConfig | undefined,
    userDataPath: string,
    private readonly dependencies: AssistantBriefAutoSyncDependencies,
  ) {
    super();
    this.config = normalizeConfig(config);
    this.statePath = path.join(userDataPath, 'panel-data', 'assistant-brief-auto-sync-state.json');
    this.now = dependencies.now || (() => new Date());
    this.random = dependencies.random || Math.random;
    this.scheduleTimer = dependencies.scheduleTimer || ((callback, delayMs) => setTimeout(callback, delayMs));
    this.cancelScheduledTimer = dependencies.cancelTimer || ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
    this.persisted = readPersistedState(this.statePath);
    this.runtimeState = this.initialRuntimeState();
  }

  getStatus(): AssistantBriefAutoSyncStatus {
    return {
      enabled: this.config.enabled,
      paused: this.persisted.paused,
      state: this.runtimeState,
      checkIntervalMs: this.config.checkIntervalMs,
      pauseOnBattery: this.config.pauseOnBattery,
      consecutiveFailures: this.persisted.consecutiveFailures,
      lastCheckAt: this.persisted.lastCheckAt,
      lastChangeAt: this.persisted.lastChangeAt,
      lastSuccessAt: this.persisted.lastSuccessAt,
      nextCheckAt: this.nextCheckAt,
      nextRetryAt: this.persisted.nextRetryAt,
      lastErrorCode: this.persisted.lastErrorCode,
      history: this.persisted.history.map((event) => ({ ...event })),
    };
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.runtimeState = this.initialRuntimeState();
    if (this.runtimeState === 'disabled' || this.runtimeState === 'paused') {
      this.emitStatus();
      return;
    }
    if (this.runtimeState === 'blocked') {
      this.schedule(this.config.checkIntervalMs, 'schedule');
      return;
    }
    const retryAt = this.persisted.nextRetryAt ? Date.parse(this.persisted.nextRetryAt) : Number.NaN;
    if (Number.isFinite(retryAt) && retryAt > this.now().getTime()) {
      this.runtimeState = 'retry-wait';
      this.schedule(retryAt - this.now().getTime(), 'retry');
      return;
    }
    this.persisted.nextRetryAt = undefined;
    this.schedule(INITIAL_DELAY_MS, 'startup');
  }

  stop(): void {
    this.started = false;
    this.operationGeneration += 1;
    this.pendingTrigger = undefined;
    this.clearTimer();
    this.activeController?.abort();
    this.activeController = undefined;
  }

  notifyLocalChange(): void {
    if (!this.canSchedule()) return;
    this.scheduleRespectingRetry(CHANGE_DEBOUNCE_MS, 'change');
  }

  notifyEnvironmentChange(): void {
    if (!this.canSchedule()) return;
    this.schedule(ENVIRONMENT_DEBOUNCE_MS, this.persisted.consecutiveFailures > 0 ? 'retry' : 'schedule');
  }

  async setPaused(paused: boolean): Promise<AssistantBriefAutoSyncMutationResult> {
    if (!this.config.enabled) {
      return { success: false, error: '后台自动同步尚未在配置中启用', status: this.getStatus() };
    }
    if (this.persisted.paused === paused) return { success: true, status: this.getStatus() };

    const previous = { ...this.persisted, history: this.persisted.history.map((event) => ({ ...event })) };
    this.persisted.paused = paused;
    this.persisted.nextRetryAt = paused ? undefined : this.persisted.nextRetryAt;
    this.appendEvent('manual', paused ? 'paused' : 'resumed');
    if (paused) {
      this.operationGeneration += 1;
      this.pendingTrigger = undefined;
      this.clearTimer();
      this.activeController?.abort();
      this.runtimeState = 'paused';
    }
    if (!this.persistState()) {
      if (!paused) {
        this.persisted = previous;
        this.runtimeState = 'paused';
      }
      this.emitStatus();
      return { success: false, error: '无法保存自动同步暂停状态', status: this.getStatus() };
    }
    if (!paused) {
      this.runtimeState = this.relayReady() ? 'idle' : 'blocked';
      if (this.started) this.schedule(0, 'manual');
    } else {
      this.emitStatus();
    }
    return { success: true, status: this.getStatus() };
  }

  runCheck(trigger: AssistantBriefAutoSyncTrigger = 'manual'): Promise<AssistantBriefAutoSyncStatus> {
    if (this.runPromise) {
      if (this.canSchedule()) this.pendingTrigger = trigger;
      return this.runPromise;
    }
    const generation = this.operationGeneration;
    this.runPromise = this.performCheck(trigger, generation).finally(() => {
      this.runPromise = undefined;
      const pendingTrigger = this.pendingTrigger;
      this.pendingTrigger = undefined;
      if (pendingTrigger && this.canSchedule()) this.scheduleRespectingRetry(0, pendingTrigger);
    });
    return this.runPromise;
  }

  recordManualPublish(snapshot: AssistantBriefSnapshot, result: AssistantBriefPublishResult): void {
    const at = this.now().toISOString();
    this.persisted.lastCheckAt = at;
    if (result.success) {
      this.persisted.lastPublishedFingerprint = assistantBriefContentFingerprint(snapshot);
      this.persisted.lastSuccessAt = at;
      this.persisted.nextRetryAt = undefined;
      this.persisted.consecutiveFailures = 0;
      this.persisted.lastErrorCode = undefined;
      this.appendEvent('manual', 'published', result.status.revision);
      if (this.canSchedule()) {
        this.runtimeState = 'idle';
        this.schedule(this.config.checkIntervalMs, 'schedule');
      }
    } else {
      this.persisted.lastErrorCode = classifyPublishError(result.error);
      this.appendEvent('manual', 'failed', undefined, this.persisted.lastErrorCode);
      if (this.canSchedule()) this.scheduleRetry();
    }
    this.persistState();
    this.emitStatus();
  }

  private async performCheck(
    trigger: AssistantBriefAutoSyncTrigger,
    generation: number,
  ): Promise<AssistantBriefAutoSyncStatus> {
    this.clearTimer();
    this.persisted.nextRetryAt = undefined;
    if (!this.started || !this.config.enabled) {
      this.runtimeState = 'disabled';
      this.emitStatus();
      return this.getStatus();
    }
    if (this.persisted.paused) {
      this.runtimeState = 'paused';
      this.emitStatus();
      return this.getStatus();
    }
    if (!this.relayReady()) {
      this.runtimeState = 'blocked';
      this.schedule(this.config.checkIntervalMs, 'schedule');
      return this.getStatus();
    }

    const checkedAt = this.now().toISOString();
    this.persisted.lastCheckAt = checkedAt;
    if (!this.dependencies.isNetworkOnline()) {
      this.runtimeState = 'waiting-network';
      if (this.appendDeferredEvent(trigger, 'deferred-network')) this.persistState();
      this.schedule(this.config.checkIntervalMs, 'schedule');
      return this.getStatus();
    }
    if (this.config.pauseOnBattery && this.dependencies.isOnBatteryPower()) {
      this.runtimeState = 'waiting-power';
      if (this.appendDeferredEvent(trigger, 'deferred-power')) this.persistState();
      this.schedule(this.config.checkIntervalMs, 'schedule');
      return this.getStatus();
    }

    this.runtimeState = 'checking';
    this.emitStatus();
    let snapshot: AssistantBriefSnapshot;
    try {
      snapshot = await this.dependencies.getSnapshot();
    } catch {
      this.handleFailure(trigger, 'snapshot');
      return this.getStatus();
    }
    if (generation !== this.operationGeneration || !this.started || this.persisted.paused) return this.getStatus();
    if (snapshot.topics.state === 'syncing') {
      this.schedule(CHANGE_DEBOUNCE_MS, 'change');
      return this.getStatus();
    }

    const fingerprint = assistantBriefContentFingerprint(snapshot);
    const relayStatus = this.dependencies.getRelayStatus();
    if (fingerprint === this.persisted.lastPublishedFingerprint && !relayStatus.pending) {
      this.persisted.nextRetryAt = undefined;
      this.persisted.consecutiveFailures = 0;
      this.persisted.lastErrorCode = undefined;
      this.runtimeState = 'idle';
      this.schedule(this.config.checkIntervalMs, 'schedule');
      return this.getStatus();
    }

    if (fingerprint !== this.persisted.lastPublishedFingerprint) this.persisted.lastChangeAt = checkedAt;
    this.runtimeState = 'syncing';
    this.activeController = new AbortController();
    this.emitStatus();
    let result: AssistantBriefPublishResult;
    try {
      result = await this.dependencies.publish(snapshot, this.activeController.signal);
    } catch {
      result = { success: false, error: '自动同步发布调用失败', status: this.dependencies.getRelayStatus() };
    } finally {
      this.activeController = undefined;
    }
    if (generation !== this.operationGeneration || !this.started || this.persisted.paused) return this.getStatus();

    if (result.success) {
      this.persisted.lastPublishedFingerprint = fingerprint;
      this.persisted.lastSuccessAt = this.now().toISOString();
      this.persisted.nextRetryAt = undefined;
      this.persisted.consecutiveFailures = 0;
      this.persisted.lastErrorCode = undefined;
      this.appendEvent(trigger, 'published', result.status.revision);
      this.runtimeState = 'idle';
      this.persistState();
      this.schedule(this.config.checkIntervalMs, 'schedule');
    } else {
      this.handleFailure(trigger, classifyPublishError(result.error));
    }
    return this.getStatus();
  }

  private handleFailure(trigger: AssistantBriefAutoSyncTrigger, errorCode: string): void {
    this.persisted.consecutiveFailures = Math.min(1000, this.persisted.consecutiveFailures + 1);
    this.persisted.lastErrorCode = ERROR_CODE_PATTERN.test(errorCode) ? errorCode : 'unknown';
    this.appendEvent(trigger, 'failed', undefined, this.persisted.lastErrorCode);
    this.scheduleRetry();
    this.persistState();
    this.emitStatus();
  }

  private scheduleRetry(): void {
    const failures = Math.max(1, this.persisted.consecutiveFailures || 1);
    this.persisted.consecutiveFailures = failures;
    const delay = assistantBriefRetryDelay(failures, this.random());
    this.persisted.nextRetryAt = new Date(this.now().getTime() + delay).toISOString();
    this.runtimeState = 'retry-wait';
    if (this.started && !this.persisted.paused) this.schedule(delay, 'retry');
  }

  private scheduleRespectingRetry(
    fallbackDelayMs: number,
    fallbackTrigger: AssistantBriefAutoSyncTrigger,
  ): void {
    const retryAt = this.persisted.nextRetryAt ? Date.parse(this.persisted.nextRetryAt) : Number.NaN;
    if (this.persisted.consecutiveFailures > 0 && Number.isFinite(retryAt)) {
      this.runtimeState = 'retry-wait';
      this.schedule(Math.max(0, retryAt - this.now().getTime()), 'retry');
      return;
    }
    this.schedule(fallbackDelayMs, fallbackTrigger);
  }

  private appendDeferredEvent(
    trigger: AssistantBriefAutoSyncTrigger,
    result: 'deferred-network' | 'deferred-power',
  ): boolean {
    if (this.persisted.history[0]?.result === result) return false;
    this.appendEvent(trigger, result);
    return true;
  }

  private appendEvent(
    trigger: AssistantBriefAutoSyncTrigger,
    result: AssistantBriefAutoSyncEventResult,
    revision?: number,
    errorCode?: string,
  ): void {
    this.persisted.history = [{
      at: this.now().toISOString(),
      trigger,
      result,
      revision: Number.isSafeInteger(revision) && Number(revision) > 0 ? revision : undefined,
      errorCode: errorCode && ERROR_CODE_PATTERN.test(errorCode) ? errorCode : undefined,
    }, ...this.persisted.history].slice(0, HISTORY_LIMIT);
  }

  private initialRuntimeState(): AssistantBriefAutoSyncState {
    if (!this.config.enabled) return 'disabled';
    if (this.persisted.paused) return 'paused';
    return this.relayReady() ? 'idle' : 'blocked';
  }

  private relayReady(): boolean {
    const status = this.dependencies.getRelayStatus();
    return status.enabled && status.configured;
  }

  private canSchedule(): boolean {
    return this.started && this.config.enabled && !this.persisted.paused;
  }

  private schedule(delayMs: number, trigger: AssistantBriefAutoSyncTrigger): void {
    if (!this.canSchedule()) {
      this.emitStatus();
      return;
    }
    this.clearTimer();
    const delay = Math.max(0, Math.min(RETRY_MAX_MS, Math.trunc(delayMs)));
    this.nextCheckAt = new Date(this.now().getTime() + delay).toISOString();
    this.timer = this.scheduleTimer(() => {
      this.timer = undefined;
      this.nextCheckAt = undefined;
      void this.runCheck(trigger);
    }, delay);
    this.emitStatus();
  }

  private clearTimer(): void {
    if (this.timer !== undefined) this.cancelScheduledTimer(this.timer);
    this.timer = undefined;
    this.nextCheckAt = undefined;
  }

  private persistState(): boolean {
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
      if (fs.existsSync(this.statePath)) {
        const destination = fs.lstatSync(this.statePath);
        if (destination.isSymbolicLink() || !destination.isFile()) return false;
      }
      const temporaryPath = `${this.statePath}.${process.pid}.${randomUUID()}.tmp`;
      try {
        const serialized = `${JSON.stringify(this.persisted, null, 2)}\n`;
        if (Buffer.byteLength(serialized) > STATE_FILE_MAX_BYTES) throw new Error('自动同步状态超过安全上限');
        fs.writeFileSync(temporaryPath, serialized, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        try {
          fs.renameSync(temporaryPath, this.statePath);
        } catch (error: any) {
          if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
          const destination = fs.lstatSync(this.statePath);
          if (destination.isSymbolicLink() || !destination.isFile()) throw new Error('自动同步状态目标无效');
          fs.copyFileSync(temporaryPath, this.statePath);
        }
      } finally {
        if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
      }
      return true;
    } catch {
      return false;
    }
  }

  private emitStatus(): void {
    this.emit('status', this.getStatus());
  }
}
