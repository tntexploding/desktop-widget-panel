import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';
import type {
  AggregatedTopic,
  AggregationFeedbackRequest,
  AggregationGroupStatus,
  AggregationSnapshot,
  AggregationSnapshotOptions,
  AggregationState,
  QQRuntimeStatus,
} from '../shared/types';
import type { InformationAggregationConfig, InformationAggregationGroupConfig } from './personal-config';
import {
  buildAggregatedTopics,
  normalizeGroupMessage,
  updateAggregationFeedback,
} from './aggregation-engine';
import type {
  AggregationFeedbackState,
  NormalizedGroupMessage,
  QQMessageLike,
} from './aggregation-engine';
import { truncateText } from './security-policy';

export type AggregationGroupFetcher = (groupId: number, count: number) => Promise<QQMessageLike[]>;

interface PersistedAggregationState {
  version: 1;
  messages: NormalizedGroupMessage[];
  cursors: Record<string, { messageId: string; sentAt: string }>;
  feedback: AggregationFeedbackState;
  lastSyncAt?: string;
}

const MAX_STATE_BYTES = 25 * 1024 * 1024;
const MAX_CONFIGURED_GROUPS = 20;
const UNSAFE_MAP_KEYS = new Set(['__proto__', 'prototype', 'constructor']);

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function emptyFeedback(): AggregationFeedbackState {
  return { topics: {}, learnedKeywordWeights: {} };
}

function isValidGroupId(value: string): boolean {
  return /^\d{5,15}$/.test(value) && Number.isSafeInteger(Number(value));
}

function displayGroupName(group: InformationAggregationGroupConfig): string {
  const name = typeof group.name === 'string' ? group.name.trim().slice(0, 120) : '';
  return name || `群 ${String(group.id).slice(0, 20)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function persistedMessage(value: unknown): NormalizedGroupMessage | null {
  if (!isRecord(value)) return null;
  const sentAt = new Date(String(value.sentAt || ''));
  const required = ['id', 'messageId', 'groupId', 'groupName', 'senderId', 'senderName', 'text'] as const;
  if (!Number.isFinite(sentAt.getTime()) || required.some((key) => typeof value[key] !== 'string')) return null;
  const text = String(value.text).slice(0, 10000);
  if (!text) return null;
  return {
    id: String(value.id).slice(0, 256),
    messageId: String(value.messageId).slice(0, 128),
    groupId: String(value.groupId).slice(0, 64),
    groupName: String(value.groupName).slice(0, 256),
    senderId: String(value.senderId).slice(0, 128),
    senderName: String(value.senderName).slice(0, 256),
    text,
    sentAt: sentAt.toISOString(),
  };
}

function persistedFeedback(value: unknown): AggregationFeedbackState {
  const result = emptyFeedback();
  if (!isRecord(value)) return result;
  if (isRecord(value.topics)) {
    for (const [topicId, entry] of Object.entries(value.topics).slice(0, 5000)) {
      if (UNSAFE_MAP_KEYS.has(topicId)) continue;
      if (!isRecord(entry) || (entry.value !== 'interested' && entry.value !== 'ignored')) continue;
      const updatedAt = new Date(String(entry.updatedAt || ''));
      result.topics[topicId.slice(0, 256)] = {
        value: entry.value,
        updatedAt: Number.isFinite(updatedAt.getTime()) ? updatedAt.toISOString() : new Date(0).toISOString(),
      };
    }
  }
  if (isRecord(value.learnedKeywordWeights)) {
    for (const [keyword, rawWeight] of Object.entries(value.learnedKeywordWeights).slice(0, 1000)) {
      if (UNSAFE_MAP_KEYS.has(keyword)) continue;
      const weight = Number(rawWeight);
      if (!keyword.trim() || !Number.isFinite(weight)) continue;
      result.learnedKeywordWeights[keyword.slice(0, 100)] = clamp(weight, -5, 5);
    }
  }
  return result;
}

export class InformationAggregationService extends EventEmitter {
  private readonly statePath: string;
  private messages: NormalizedGroupMessage[] = [];
  private cursors: PersistedAggregationState['cursors'] = {};
  private feedback = emptyFeedback();
  private topics: AggregatedTopic[] = [];
  private groupStates = new Map<string, AggregationGroupStatus>();
  private state: AggregationState = 'unconfigured';
  private stateMessage = '';
  private runtimeStatus?: QQRuntimeStatus;
  private lastSyncAt?: string;
  private newMessagesInLastSync = 0;
  private timer?: NodeJS.Timeout;
  private syncPromise?: Promise<void>;
  private persistenceWarning = '';

  constructor(
    private readonly config: InformationAggregationConfig | undefined,
    userDataPath: string,
    private readonly fetchGroupMessages: AggregationGroupFetcher,
    private readonly configWarnings: string[] = [],
  ) {
    super();
    this.statePath = path.join(userDataPath, 'panel-data', 'information-aggregation', 'state.json');
    this.initializeGroupStates();
    this.loadPersistedState();
    this.pruneMessages(new Date());
    this.rebuildTopics(new Date());
    this.updateAvailabilityState();
  }

  private activeGroups(): InformationAggregationGroupConfig[] {
    if (!this.config?.enabled) return [];
    return (this.config.groups || [])
      .filter((group) => group.enabled !== false && isValidGroupId(String(group.id)))
      .slice(0, MAX_CONFIGURED_GROUPS);
  }

  private initializeGroupStates(): void {
    for (const group of (this.config?.groups || []).slice(0, MAX_CONFIGURED_GROUPS)) {
      const groupId = String(group.id).slice(0, 64);
      this.groupStates.set(groupId, {
        id: groupId,
        name: displayGroupName(group),
        enabled: group.enabled !== false,
        priority: Number(group.priority) || 1,
        state: 'idle',
        retainedMessages: 0,
      });
    }
  }

  private loadPersistedState(): void {
    if (!fs.existsSync(this.statePath)) return;
    try {
      if (fs.statSync(this.statePath).size > MAX_STATE_BYTES) {
        throw new Error('缓存文件超过 25 MB 限制');
      }
      const parsed = JSON.parse(fs.readFileSync(this.statePath, 'utf8').replace(/^\uFEFF/, '')) as Partial<PersistedAggregationState>;
      if (parsed.version !== 1) return;
      if (Array.isArray(parsed.messages)) {
        const messages = parsed.messages.slice(-50000).map(persistedMessage).filter((message): message is NormalizedGroupMessage => Boolean(message));
        this.messages = messages;
        if (messages.length !== parsed.messages.length) {
          this.persistenceWarning = `已忽略 ${parsed.messages.length - messages.length} 条损坏的本地聚合消息`;
        }
      }
      if (isRecord(parsed.cursors)) {
        this.cursors = Object.fromEntries(Object.entries(parsed.cursors).slice(0, 100).flatMap(([groupId, cursor]) => {
          if (UNSAFE_MAP_KEYS.has(groupId) || !isValidGroupId(groupId)
            || !isRecord(cursor) || typeof cursor.messageId !== 'string' || typeof cursor.sentAt !== 'string'
            || !Number.isFinite(new Date(cursor.sentAt).getTime())) return [];
          return [[groupId, { messageId: cursor.messageId.slice(0, 128), sentAt: new Date(cursor.sentAt).toISOString() }]];
        }));
      }
      this.feedback = persistedFeedback(parsed.feedback);
      if (parsed.lastSyncAt && Number.isFinite(new Date(parsed.lastSyncAt).getTime())) this.lastSyncAt = new Date(parsed.lastSyncAt).toISOString();
    } catch (error: any) {
      this.persistenceWarning = `读取本地聚合数据失败：${error.message}`;
    }
  }

  private persistState(): void {
    try {
      fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
      let messages = this.messages;
      let persisted: PersistedAggregationState;
      let serialized = '';
      for (let attempt = 0; attempt < 12; attempt += 1) {
        persisted = { version: 1, messages, cursors: this.cursors, feedback: this.feedback, lastSyncAt: this.lastSyncAt };
        serialized = JSON.stringify(persisted, null, 2);
        if (Buffer.byteLength(serialized, 'utf8') <= MAX_STATE_BYTES) break;
        if (messages.length === 0) throw new Error('聚合状态元数据超过 25 MB 限制');
        const keepCount = Math.floor(messages.length * 0.75);
        messages = keepCount > 0 ? messages.slice(-keepCount) : [];
      }
      if (Buffer.byteLength(serialized, 'utf8') > MAX_STATE_BYTES) throw new Error('聚合状态超过 25 MB 限制');
      if (messages.length !== this.messages.length) {
        const removed = this.messages.length - messages.length;
        this.messages = messages;
        this.persistenceWarning = `本地聚合缓存达到 25 MB 上限，已清理最早的 ${removed} 条消息`;
        this.rebuildTopics(new Date());
      }
      const temporaryPath = `${this.statePath}.${process.pid}.tmp`;
      try {
        fs.writeFileSync(temporaryPath, serialized, { encoding: 'utf8', mode: 0o600 });
        try {
          fs.renameSync(temporaryPath, this.statePath);
        } catch (error: any) {
          if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
          fs.copyFileSync(temporaryPath, this.statePath);
        }
      } finally {
        if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
      }
    } catch (error: any) {
      this.state = 'error';
      this.stateMessage = `保存本地聚合数据失败：${error.message}`;
    }
  }

  private updateAvailabilityState(): void {
    if (!this.config?.enabled) {
      this.state = 'unconfigured';
      this.stateMessage = '信息聚合尚未启用';
      return;
    }
    if (this.activeGroups().length === 0) {
      this.state = 'unconfigured';
      const warning = this.configWarnings.find((item) => item.startsWith('informationAggregation'));
      this.stateMessage = warning || '请先在个人配置中填写需要关注的 QQ 群号';
      return;
    }
    if (this.runtimeStatus?.mode !== 'bot' || !this.runtimeStatus.components.napCat.apiHealthy) {
      this.state = 'waiting_for_bot';
      this.stateMessage = '切换到 Bot 后将自动同步关注群';
      return;
    }
    if (this.state !== 'syncing' && this.state !== 'error') {
      this.state = 'ready';
      this.stateMessage = '';
    }
  }

  private pruneMessages(now: Date): void {
    const retentionDays = clamp(this.config?.retentionDays ?? 7, 1, 90);
    const cutoff = now.getTime() - retentionDays * 24 * 60 * 60 * 1000;
    const maximum = clamp(this.config?.maxStoredMessages ?? 5000, 100, 50000);
    this.messages = this.messages
      .filter((message) => new Date(message.sentAt).getTime() >= cutoff)
      .sort((left, right) => new Date(left.sentAt).getTime() - new Date(right.sentAt).getTime())
      .slice(-maximum);
  }

  private rebuildTopics(now: Date): void {
    if (!this.config) {
      this.topics = [];
      return;
    }
    const lookbackHours = clamp(this.config.topicLookbackHours ?? 48, 1, 24 * 30);
    const cutoff = now.getTime() - lookbackHours * 60 * 60 * 1000;
    const recentMessages = this.messages.filter((message) => new Date(message.sentAt).getTime() >= cutoff);
    this.topics = buildAggregatedTopics(recentMessages, this.config.groups || [], {
      now,
      topicWindowMinutes: this.config.topicWindowMinutes ?? 120,
      maxTopics: this.config.maxTopics ?? 30,
      interests: this.config.interests || {
        positiveKeywords: [],
        negativeKeywords: [],
        announcementKeywords: [],
      },
      feedback: this.feedback,
    });
    this.refreshGroupCounters();
  }

  private refreshGroupCounters(): void {
    for (const group of (this.config?.groups || []).slice(0, MAX_CONFIGURED_GROUPS)) {
      const groupId = String(group.id);
      const retained = this.messages.filter((message) => message.groupId === groupId);
      const current = this.groupStates.get(groupId);
      this.groupStates.set(groupId, {
        id: groupId,
        name: displayGroupName(group),
        enabled: group.enabled !== false,
        priority: Number(group.priority) || 1,
        state: current?.state || 'idle',
        retainedMessages: retained.length,
        lastMessageAt: retained.at(-1)?.sentAt,
        error: current?.error,
      });
    }
  }

  private emitSnapshot(): void {
    // 广播完整主题集，具体磁贴再按各自显示阈值过滤。
    this.emit('snapshot', this.getSnapshot({ limit: 30, includeIgnored: true }));
  }

  setRuntimeStatus(status: QQRuntimeStatus): void {
    const wasReady = this.runtimeStatus?.mode === 'bot' && this.runtimeStatus.components.napCat.apiHealthy;
    const isReady = status.mode === 'bot' && status.components.napCat.apiHealthy;
    this.runtimeStatus = status;
    this.updateAvailabilityState();
    this.emitSnapshot();
    if (!wasReady && isReady && this.activeGroups().length > 0) void this.syncNow();
  }

  start(): void {
    if (this.timer || !this.config?.enabled) return;
    const interval = clamp(this.config.pollIntervalMs ?? 30000, 15000, 10 * 60 * 1000);
    this.timer = setInterval(() => {
      if (this.runtimeStatus?.mode === 'bot' && this.runtimeStatus.components.napCat.apiHealthy) {
        void this.syncNow();
      }
    }, interval);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.persistState();
  }

  private async performSync(): Promise<void> {
    this.updateAvailabilityState();
    if (this.state === 'unconfigured' || this.state === 'waiting_for_bot') {
      this.emitSnapshot();
      return;
    }

    this.state = 'syncing';
    this.stateMessage = '正在读取关注群的新消息…';
    this.newMessagesInLastSync = 0;
    this.emitSnapshot();

    const knownIds = new Set(this.messages.map((message) => message.id));
    const failures: string[] = [];
    let successfulGroups = 0;
    const historyCount = clamp(this.config?.historyCountPerGroup ?? 80, 10, 200);

    for (const group of this.activeGroups()) {
      const groupId = String(group.id);
      try {
        const fetched = await this.fetchGroupMessages(Number(groupId), historyCount);
        const normalized = fetched
          .map((message) => normalizeGroupMessage(message, group))
          .filter((message): message is NormalizedGroupMessage => Boolean(message))
          .sort((left, right) => new Date(left.sentAt).getTime() - new Date(right.sentAt).getTime());

        for (const message of normalized) {
          if (knownIds.has(message.id)) continue;
          knownIds.add(message.id);
          this.messages.push(message);
          this.newMessagesInLastSync += 1;
        }
        const latest = normalized.at(-1);
        if (latest) this.cursors[groupId] = { messageId: latest.messageId, sentAt: latest.sentAt };
        successfulGroups += 1;
        const current = this.groupStates.get(groupId);
        this.groupStates.set(groupId, {
          id: groupId,
          name: displayGroupName(group),
          enabled: true,
          priority: Number(group.priority) || 1,
          state: 'ready',
          retainedMessages: current?.retainedMessages || 0,
        });
      } catch (error: any) {
        const errorMessage = truncateText(error?.message || '读取失败', 500);
        failures.push(`${displayGroupName(group)}：${errorMessage}`);
        const current = this.groupStates.get(groupId);
        this.groupStates.set(groupId, {
          id: groupId,
          name: displayGroupName(group),
          enabled: true,
          priority: Number(group.priority) || 1,
          state: 'error',
          retainedMessages: current?.retainedMessages || 0,
          lastMessageAt: current?.lastMessageAt,
          error: errorMessage,
        });
      }
    }

    const now = new Date();
    this.lastSyncAt = now.toISOString();
    this.pruneMessages(now);
    this.rebuildTopics(now);
    if (successfulGroups > 0) {
      this.state = 'ready';
      this.stateMessage = failures.length > 0 ? `部分群同步失败：${failures.join('；')}` : '';
    } else {
      this.state = 'error';
      this.stateMessage = failures[0] || '没有群同步成功';
    }
    this.persistState();
    this.emitSnapshot();
  }

  async syncNow(options?: AggregationSnapshotOptions): Promise<AggregationSnapshot> {
    if (!this.syncPromise) {
      this.syncPromise = this.performSync().finally(() => {
        this.syncPromise = undefined;
      });
    }
    await this.syncPromise;
    return this.getSnapshot(options);
  }

  setFeedback(request: AggregationFeedbackRequest): AggregationSnapshot {
    const topic = this.topics.find((candidate) => candidate.id === request.topicId);
    if (!topic) throw new Error('该主题已过期，请刷新后重试');
    this.feedback = updateAggregationFeedback(this.feedback, topic, request.feedback);
    this.rebuildTopics(new Date());
    this.persistState();
    this.emitSnapshot();
    return this.getSnapshot(request);
  }

  getSnapshot(options: AggregationSnapshotOptions = {}): AggregationSnapshot {
    const limit = clamp(options.limit ?? 8, 1, 30);
    const minimumScore = clamp(options.minimumScore ?? 0, 0, 100);
    const includeIgnored = Boolean(options.includeIgnored);
    const topics = this.topics
      .filter((topic) => topic.interestScore >= minimumScore)
      .filter((topic) => includeIgnored || topic.feedback !== 'ignored')
      .slice(0, limit);
    const groups = [...this.groupStates.values()];
    const warning = this.configWarnings.find((item) => item.startsWith('informationAggregation'));

    return {
      generatedAt: new Date().toISOString(),
      state: this.state,
      message: this.stateMessage || warning || this.persistenceWarning || undefined,
      summaryMode: 'extractive-v1',
      groups,
      topics,
      stats: {
        configuredGroups: this.groupStates.size,
        activeGroups: this.activeGroups().length,
        retainedMessages: this.messages.length,
        visibleTopics: topics.length,
        newMessagesInLastSync: this.newMessagesInLastSync,
        lastSyncAt: this.lastSyncAt,
      },
    };
  }
}
