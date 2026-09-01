import { createHash } from 'crypto';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';

import type {
  AssistantBriefPublishResult,
  AssistantBriefRelayStatus,
  AssistantBriefSnapshot,
} from '../shared/types';
import type { BriefRelayConfig } from './personal-config';
import { briefRelayPublishUrl, isValidBriefRelayToken, normalizeBriefRelayBaseUrl } from './brief-relay-endpoint';

interface PersistedRelayState {
  version: 1;
  pendingSnapshot?: AssistantBriefSnapshot;
  lastAttemptAt?: string;
  lastSuccessAt?: string;
  lastPublishedGeneratedAt?: string;
  revision?: number;
  etag?: string;
  error?: string;
}

interface RelayResponse {
  schemaId: 'desktop-console.brief-relay-response';
  schemaVersion: 1;
  revision: number;
  etag: string;
  generatedAt: string;
  receivedAt: string;
}

interface AssistantBriefRelayDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

const MAX_SNAPSHOT_BYTES = 262144;
const MAX_RESPONSE_BYTES = 65536;
const DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](\d{2}):(\d{2}))$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isValidDateTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_TIME_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = match[7] === undefined ? 0 : Number(match[7]);
  const offsetMinute = match[8] === undefined ? 0 : Number(match[8]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return month >= 1 && month <= 12
    && day >= 1 && day <= daysInMonth[month - 1]
    && hour <= 23 && minute <= 59 && second <= 59
    && offsetHour <= 23 && offsetMinute <= 59
    && Number.isFinite(Date.parse(value));
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isRecord(value)) {
    const fields = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${fields.join(',')}}`;
  }
  const serialized = JSON.stringify(value);
  if (typeof serialized !== 'string') throw new Error('设备简报包含无法序列化的值');
  return serialized;
}

const SAFE_PUBLISH_ERRORS = new Set([
  '中继响应超过 64 KiB 安全上限',
  '中继拒绝写入令牌',
  '中继无法解析简报 JSON',
  '中继拒绝了不符合 V1 契约的简报',
  '中继拒绝了超过大小限制的简报',
  '简报生成时间过旧，请刷新后重试',
  '简报生成时间晚于服务器时间，请检查时钟',
  '服务器已有更新简报，请刷新后重新发布',
  '相同生成时间对应不同内容，请刷新后重试',
  '中继成功响应格式无效',
]);

function cleanText(value: unknown, maximum = 300): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return Array.from(value.trim()).slice(0, maximum).join('');
}

function cleanDateTime(value: unknown): string | undefined {
  const text = cleanText(value, 40);
  return isValidDateTime(text) ? text : undefined;
}

function safePublishError(error: unknown): string {
  if (isRecord(error) && error.name === 'AbortError') return '发布超时；快照已保留，可稍后手动重试';
  const message = isRecord(error) ? cleanText(error.message) : undefined;
  if (message && (SAFE_PUBLISH_ERRORS.has(message) || /^中继返回 HTTP \d{3}$/.test(message))) return message;
  return '无法连接设备简报中继；快照已保留，可稍后手动重试';
}

function readPersistedState(filePath: string): PersistedRelayState {
  try {
    if (!fs.existsSync(filePath)) return { version: 1 };
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_SNAPSHOT_BYTES * 2) return { version: 1, error: '设备发布队列文件无效，已忽略' };
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
    if (!isRecord(parsed) || parsed.version !== 1) return { version: 1, error: '设备发布队列版本不受支持，已忽略' };
    return {
      version: 1,
      pendingSnapshot: isRecord(parsed.pendingSnapshot) ? parsed.pendingSnapshot as unknown as AssistantBriefSnapshot : undefined,
      lastAttemptAt: cleanDateTime(parsed.lastAttemptAt),
      lastSuccessAt: cleanDateTime(parsed.lastSuccessAt),
      lastPublishedGeneratedAt: cleanDateTime(parsed.lastPublishedGeneratedAt),
      revision: Number.isSafeInteger(parsed.revision) && Number(parsed.revision) > 0 ? Number(parsed.revision) : undefined,
      etag: typeof parsed.etag === 'string' && /^sha256-[a-f0-9]{64}$/.test(parsed.etag) ? parsed.etag : undefined,
      error: parsed.error ? '上次设备发布未完成；可手动重试' : undefined,
    };
  } catch {
    return { version: 1, error: '设备发布队列读取失败，已忽略' };
  }
}

function assertDisplaySafeSnapshot(snapshot: AssistantBriefSnapshot): void {
  if (snapshot.schemaId !== 'desktop-console.assistant-brief' || snapshot.schemaVersion !== 1
    || !isValidDateTime(snapshot.generatedAt)
    || snapshot.privacy?.projection !== 'display-safe-v1'
    || snapshot.privacy.readOnly !== true
    || snapshot.privacy.rawMessagesIncluded !== false
    || snapshot.privacy.groupIdentifiersIncluded !== false
    || snapshot.privacy.actionNotesIncluded !== false
    || snapshot.privacy.launchTargetsIncluded !== false
    || snapshot.privacy.credentialsIncluded !== false) {
    throw new Error('仅允许发布经过 display-safe-v1 投影的今日简报');
  }
}

function parseRelayResponse(value: unknown, expectedGeneratedAt: string, expectedEtag: string): RelayResponse | null {
  if (!isRecord(value) || value.schemaId !== 'desktop-console.brief-relay-response' || value.schemaVersion !== 1
    || !Number.isSafeInteger(value.revision) || Number(value.revision) < 1
    || value.etag !== expectedEtag
    || value.generatedAt !== expectedGeneratedAt || !isValidDateTime(value.generatedAt)
    || !isValidDateTime(value.receivedAt)) return null;
  return {
    schemaId: 'desktop-console.brief-relay-response',
    schemaVersion: 1,
    revision: Number(value.revision),
    etag: expectedEtag,
    generatedAt: expectedGeneratedAt,
    receivedAt: value.receivedAt,
  };
}

async function readBoundedResponseText(response: Response, maximumBytes: number): Promise<string> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw new Error('中继响应超过 64 KiB 安全上限');
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) throw new Error('中继响应超过 64 KiB 安全上限');
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
}

export class AssistantBriefRelay extends EventEmitter {
  private readonly statePath: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private state: PersistedRelayState;
  private publishing = false;

  constructor(
    private readonly config: BriefRelayConfig | undefined,
    userDataPath: string,
    dependencies: AssistantBriefRelayDependencies = {},
  ) {
    super();
    this.statePath = path.join(userDataPath, 'panel-data', 'assistant-brief-relay-state.json');
    this.fetchImpl = dependencies.fetchImpl || globalThis.fetch;
    this.now = dependencies.now || (() => new Date());
    this.state = readPersistedState(this.statePath);
  }

  getStatus(): AssistantBriefRelayStatus {
    const endpoint = normalizeBriefRelayBaseUrl(this.config?.endpoint);
    const enabled = this.config?.enabled === true;
    const configured = Boolean(endpoint && isValidBriefRelayToken(this.config?.writeToken));
    const state = !enabled
      ? 'disabled'
      : !configured
        ? 'unconfigured'
        : this.publishing
          ? 'publishing'
          : this.state.pendingSnapshot
            ? 'queued'
            : this.state.lastSuccessAt
              ? 'published'
              : 'ready';
    return {
      enabled,
      configured,
      state,
      endpoint: endpoint || undefined,
      pending: Boolean(this.state.pendingSnapshot),
      lastAttemptAt: this.state.lastAttemptAt,
      lastSuccessAt: this.state.lastSuccessAt,
      lastPublishedGeneratedAt: this.state.lastPublishedGeneratedAt,
      revision: this.state.revision,
      etag: this.state.etag,
      error: this.state.error,
    };
  }

  async publish(snapshot: AssistantBriefSnapshot, externalSignal?: AbortSignal): Promise<AssistantBriefPublishResult> {
    const endpoint = normalizeBriefRelayBaseUrl(this.config?.endpoint);
    if (this.config?.enabled !== true) return this.failure('设备简报中继尚未启用');
    if (!endpoint) return this.failure('设备简报中继地址无效；远程地址必须使用 HTTPS');
    if (!isValidBriefRelayToken(this.config.writeToken)) return this.failure('设备简报中继写入令牌无效');
    if (this.publishing) return this.failure('设备简报正在发布，请稍候');

    let body: string;
    let bodyHash: string;
    let expectedEtag: string;
    try {
      assertDisplaySafeSnapshot(snapshot);
      body = JSON.stringify(snapshot);
      if (Buffer.byteLength(body) > MAX_SNAPSHOT_BYTES) throw new Error('设备简报超过 256 KiB 发布上限');
      bodyHash = createHash('sha256').update(stableStringify(JSON.parse(body))).digest('hex');
      expectedEtag = `sha256-${bodyHash}`;
    } catch (error: any) {
      return this.failure(cleanText(error?.message) || '设备简报不符合发布安全契约');
    }

    const attemptedAt = this.now().toISOString();
    const previousState = this.state;
    this.state = { ...this.state, version: 1, pendingSnapshot: snapshot, lastAttemptAt: attemptedAt, error: undefined };
    try {
      this.persistState();
    } catch {
      this.state = previousState;
      return this.failure('无法保存本地发布队列；为避免丢失，本次未发送');
    }

    let publishError = '';
    this.publishing = true;
    this.emitStatus();
    try {
      const controller = new AbortController();
      const abortFromExternal = () => controller.abort();
      if (externalSignal?.aborted) controller.abort();
      else externalSignal?.addEventListener('abort', abortFromExternal, { once: true });
      const timeoutMs = Math.max(3000, Math.min(60000, Math.trunc(this.config.requestTimeoutMs || 10000)));
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response;
      let responseText: string;
      try {
        response = await this.fetchImpl(briefRelayPublishUrl(endpoint), {
          method: 'PUT',
          redirect: 'error',
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${this.config.writeToken}`,
            'Content-Type': 'application/json',
            'X-Desktop-Console-Schema': 'assistant-brief-v1',
            'X-Idempotency-Key': bodyHash,
          },
          body,
        });
        responseText = await readBoundedResponseText(response, MAX_RESPONSE_BYTES);
      } finally {
        clearTimeout(timeout);
        externalSignal?.removeEventListener('abort', abortFromExternal);
      }

      let responseBody: unknown = null;
      if (responseText) {
        try { responseBody = JSON.parse(responseText); } catch { /* handled below */ }
      }
      if (!response.ok) {
        const remoteCode = isRecord(responseBody) && typeof responseBody.error === 'string' ? responseBody.error : '';
        const safeMessages: Record<string, string> = {
          unauthorized: '中继拒绝写入令牌',
          invalid_json: '中继无法解析简报 JSON',
          invalid_brief: '中继拒绝了不符合 V1 契约的简报',
          payload_too_large: '中继拒绝了超过大小限制的简报',
          snapshot_expired: '简报生成时间过旧，请刷新后重试',
          snapshot_from_future: '简报生成时间晚于服务器时间，请检查时钟',
          stale_snapshot: '服务器已有更新简报，请刷新后重新发布',
          timestamp_conflict: '相同生成时间对应不同内容，请刷新后重试',
        };
        throw new Error(safeMessages[remoteCode] || `中继返回 HTTP ${response.status}`);
      }
      const relayResponse = parseRelayResponse(responseBody, snapshot.generatedAt, expectedEtag);
      if (!relayResponse) throw new Error('中继成功响应格式无效');

      this.state = {
        version: 1,
        lastAttemptAt: attemptedAt,
        lastSuccessAt: this.now().toISOString(),
        lastPublishedGeneratedAt: snapshot.generatedAt,
        revision: relayResponse.revision,
        etag: relayResponse.etag,
      };
      try {
        this.persistState();
      } catch {
        this.state = { ...this.state, error: '发布成功，但本地回执保存失败' };
      }
    } catch (error: any) {
      const externallyAborted = externalSignal?.aborted === true;
      publishError = externallyAborted
        ? '发布已取消；快照已保留，可恢复自动同步后重试'
        : safePublishError(error);
      this.state = {
        ...this.state,
        version: 1,
        pendingSnapshot: snapshot,
        error: externallyAborted ? undefined : publishError,
      };
      try {
        this.persistState();
      } catch {
        publishError = `${publishError}；本地队列状态更新失败`;
        this.state = { ...this.state, error: publishError };
      }
    } finally {
      this.publishing = false;
      this.emitStatus();
    }
    const status = this.getStatus();
    return publishError ? { success: false, error: publishError, status } : { success: true, status };
  }

  private failure(error: string): AssistantBriefPublishResult {
    return { success: false, error, status: this.getStatus() };
  }

  private emitStatus(): void {
    this.emit('status', this.getStatus());
  }

  private persistState(): void {
    fs.mkdirSync(path.dirname(this.statePath), { recursive: true });
    const temporaryPath = `${this.statePath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, `${JSON.stringify(this.state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      try {
        fs.renameSync(temporaryPath, this.statePath);
      } catch (error: any) {
        if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
        fs.copyFileSync(temporaryPath, this.statePath);
      }
    } finally {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
  }
}
