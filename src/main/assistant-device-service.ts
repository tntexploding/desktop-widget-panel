import { EventEmitter } from 'events';

import type {
  AssistantDeviceCredential,
  AssistantDeviceInfo,
  AssistantDeviceMutationResult,
  AssistantDeviceRegistrySnapshot,
  RegisterAssistantDeviceRequest,
  ReissueAssistantDeviceCredentialRequest,
} from '../shared/types';
import type { BriefRelayConfig } from './personal-config';
import {
  briefRelayDeviceCredentialUrl,
  briefRelayDeviceRevokeUrl,
  briefRelayDevicesUrl,
  isValidBriefRelayToken,
  normalizeBriefRelayBaseUrl,
} from './brief-relay-endpoint';
import { isRecord, isSafeIdentifier } from './security-policy';

const MAX_RESPONSE_BYTES = 512 * 1024;
const MAX_DEVICES = 1024;
const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const ASSISTANT_DEVICE_TOKEN_PATTERN = /^dcv1\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/;

interface AssistantDeviceServiceDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

class DeviceRequestError extends Error {
  constructor(message: string, readonly offline: boolean) {
    super(message);
  }
}

function validDateTime(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function deviceName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const normalized = value.normalize('NFKC').trim();
  return normalized && Array.from(normalized).length <= 64 && !/[\u0000-\u001f\u007f]/.test(normalized)
    ? normalized
    : '';
}

function expirationDays(value: unknown): number | null {
  return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 365 ? Number(value) : null;
}

function normalizeDevice(value: unknown): AssistantDeviceInfo | null {
  if (!isRecord(value)
    || typeof value.id !== 'string' || !DEVICE_ID_PATTERN.test(value.id)
    || !deviceName(value.name)
    || !['active', 'expired', 'revoked'].includes(String(value.status))
    || !validDateTime(value.createdAt)
    || !validDateTime(value.updatedAt)
    || !validDateTime(value.expiresAt)) return null;
  const revokedAt = value.revokedAt === undefined ? undefined : validDateTime(value.revokedAt) ? value.revokedAt : null;
  const lastSeenAt = value.lastSeenAt === undefined ? undefined : validDateTime(value.lastSeenAt) ? value.lastSeenAt : null;
  if (revokedAt === null || lastSeenAt === null) return null;
  return {
    id: value.id,
    name: deviceName(value.name),
    status: value.status as AssistantDeviceInfo['status'],
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    expiresAt: value.expiresAt,
    revokedAt,
    lastSeenAt,
  };
}

function normalizeDevicesResponse(value: unknown): AssistantDeviceInfo[] | null {
  if (!isRecord(value)
    || value.schemaId !== 'desktop-console.device-registry'
    || value.schemaVersion !== 1
    || !Array.isArray(value.devices)
    || value.devices.length > MAX_DEVICES) return null;
  const devices = value.devices.map(normalizeDevice);
  if (devices.some((device) => !device)) return null;
  const ids = new Set(devices.map((device) => device!.id));
  return ids.size === devices.length ? devices as AssistantDeviceInfo[] : null;
}

function normalizeCredentialResponse(value: unknown): { device: AssistantDeviceInfo; credential: AssistantDeviceCredential } | null {
  if (!isRecord(value)
    || value.schemaId !== 'desktop-console.device-credential'
    || value.schemaVersion !== 1
    || !isRecord(value.credential)) return null;
  const device = normalizeDevice(value.device);
  if (!device
    || typeof value.credential.token !== 'string'
    || !ASSISTANT_DEVICE_TOKEN_PATTERN.test(value.credential.token)
    || value.credential.expiresAt !== device.expiresAt) return null;
  return {
    device,
    credential: {
      deviceId: device.id,
      token: value.credential.token,
      expiresAt: device.expiresAt,
    },
  };
}

function normalizeMutationResponse(value: unknown): AssistantDeviceInfo | null {
  if (!isRecord(value)
    || value.schemaId !== 'desktop-console.device-mutation'
    || value.schemaVersion !== 1) return null;
  return normalizeDevice(value.device);
}

async function boundedResponseText(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) throw new DeviceRequestError('中继响应超过 512 KiB 安全上限', false);
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new DeviceRequestError('中继响应超过 512 KiB 安全上限', false);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
}

const REMOTE_ERRORS: Record<string, string> = {
  unauthorized: '中继拒绝设备管理令牌',
  invalid_json: '中继无法解析设备请求',
  invalid_device_name: '设备名称必须为 1–64 个可见字符',
  invalid_device_ttl: '凭据有效期必须为 1–365 天',
  device_name_conflict: '已有同名设备，请使用其他名称或重新签发现有设备',
  device_limit_reached: '中继的活跃设备数量已达到上限',
  device_history_limit_reached: '中继保留的设备历史已达到上限',
  device_not_found: '设备不存在或已被移除',
};

function parseBody(source: string): unknown {
  if (!source) return null;
  try { return JSON.parse(source); } catch { return null; }
}

export class AssistantDeviceService extends EventEmitter {
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private devices: AssistantDeviceInfo[] = [];
  private fetchedAt: string | undefined;
  private lastOfflineError = '';

  constructor(
    private readonly config: BriefRelayConfig | undefined,
    dependencies: AssistantDeviceServiceDependencies = {},
  ) {
    super();
    this.fetchImpl = dependencies.fetchImpl || globalThis.fetch;
    this.now = dependencies.now || (() => new Date());
  }

  private configuration(): { endpoint: string | null; enabled: boolean; configured: boolean } {
    const endpoint = normalizeBriefRelayBaseUrl(this.config?.endpoint);
    const enabled = this.config?.enabled === true;
    return { endpoint, enabled, configured: Boolean(endpoint && isValidBriefRelayToken(this.config?.writeToken)) };
  }

  private snapshot(error = '', connection: 'ready' | 'offline' | 'error' = 'ready'): AssistantDeviceRegistrySnapshot {
    const configuration = this.configuration();
    const state = !configuration.enabled
      ? 'disabled'
      : !configuration.configured ? 'unconfigured' : connection;
    return {
      enabled: configuration.enabled,
      configured: configuration.configured,
      state,
      endpoint: configuration.endpoint || undefined,
      fetchedAt: this.fetchedAt,
      devices: this.devices.map((device) => ({ ...device })),
      error: error || undefined,
    };
  }

  getCachedSnapshot(): AssistantDeviceRegistrySnapshot {
    return this.snapshot(this.lastOfflineError, this.lastOfflineError ? 'offline' : 'ready');
  }

  async getSnapshot(): Promise<AssistantDeviceRegistrySnapshot> {
    const configuration = this.configuration();
    if (!configuration.enabled || !configuration.configured || !configuration.endpoint) return this.snapshot();
    try {
      const response = await this.request(briefRelayDevicesUrl(configuration.endpoint), 'GET');
      const devices = normalizeDevicesResponse(response);
      if (!devices) throw new DeviceRequestError('中继设备列表响应格式无效', false);
      this.devices = devices;
      this.fetchedAt = this.now().toISOString();
      this.lastOfflineError = '';
      return this.emitSnapshot(this.snapshot());
    } catch (error) {
      const requestError = error instanceof DeviceRequestError
        ? error
        : new DeviceRequestError('无法连接设备中继；显示上次成功读取的设备列表', true);
      this.lastOfflineError = requestError.offline ? requestError.message : '';
      return this.emitSnapshot(this.snapshot(requestError.message, requestError.offline ? 'offline' : 'error'));
    }
  }

  async register(request: RegisterAssistantDeviceRequest): Promise<AssistantDeviceMutationResult> {
    const name = deviceName(request?.name);
    const expiresInDays = expirationDays(request?.expiresInDays);
    if (!name || !expiresInDays) return this.failure('设备名称或凭据有效期无效');
    return this.credentialMutation('register', undefined, { name, expiresInDays });
  }

  async reissue(request: ReissueAssistantDeviceCredentialRequest): Promise<AssistantDeviceMutationResult> {
    const expiresInDays = expirationDays(request?.expiresInDays);
    if (!isSafeIdentifier(request?.deviceId, 64) || !DEVICE_ID_PATTERN.test(request.deviceId) || !expiresInDays) {
      return this.failure('设备 ID 或凭据有效期无效');
    }
    return this.credentialMutation('reissue', request.deviceId, { expiresInDays });
  }

  async revoke(deviceId: unknown): Promise<AssistantDeviceMutationResult> {
    if (!isSafeIdentifier(deviceId, 64) || !DEVICE_ID_PATTERN.test(deviceId)) return this.failure('设备 ID 无效');
    const configuration = this.configuration();
    if (!configuration.enabled || !configuration.configured || !configuration.endpoint) return this.failure('设备中继尚未配置');
    try {
      const response = await this.request(briefRelayDeviceRevokeUrl(configuration.endpoint, deviceId), 'POST');
      const device = normalizeMutationResponse(response);
      if (!device) throw new DeviceRequestError('中继设备吊销响应格式无效', false);
      this.mergeDevice(device);
      this.fetchedAt = this.now().toISOString();
      this.lastOfflineError = '';
      return { success: true, snapshot: this.emitSnapshot(this.snapshot()) };
    } catch (error) {
      return this.mutationFailure(error);
    }
  }

  private async credentialMutation(
    operation: 'register' | 'reissue',
    deviceId: string | undefined,
    body: Record<string, unknown>,
  ): Promise<AssistantDeviceMutationResult> {
    const configuration = this.configuration();
    if (!configuration.enabled || !configuration.configured || !configuration.endpoint) return this.failure('设备中继尚未配置');
    const url = operation === 'register'
      ? briefRelayDevicesUrl(configuration.endpoint)
      : briefRelayDeviceCredentialUrl(configuration.endpoint, deviceId!);
    try {
      const response = await this.request(url, 'POST', body);
      const parsed = normalizeCredentialResponse(response);
      if (!parsed) throw new DeviceRequestError('中继凭据响应格式无效', false);
      this.mergeDevice(parsed.device);
      this.fetchedAt = this.now().toISOString();
      this.lastOfflineError = '';
      return { success: true, snapshot: this.emitSnapshot(this.snapshot()), credential: parsed.credential };
    } catch (error) {
      return this.mutationFailure(error);
    }
  }

  private mergeDevice(device: AssistantDeviceInfo): void {
    this.devices = [device, ...this.devices.filter((candidate) => candidate.id !== device.id)]
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
  }

  private mutationFailure(error: unknown): AssistantDeviceMutationResult {
    const requestError = error instanceof DeviceRequestError
      ? error
      : new DeviceRequestError('无法连接设备中继；设备状态没有改变', true);
    this.lastOfflineError = requestError.offline ? requestError.message : '';
    return {
      success: false,
      error: requestError.message,
      snapshot: this.emitSnapshot(this.snapshot(requestError.message, requestError.offline ? 'offline' : 'ready')),
    };
  }

  private failure(error: string): AssistantDeviceMutationResult {
    return { success: false, error, snapshot: this.snapshot(error) };
  }

  private emitSnapshot(snapshot: AssistantDeviceRegistrySnapshot): AssistantDeviceRegistrySnapshot {
    this.emit('snapshot', snapshot);
    return snapshot;
  }

  private async request(url: string, method: 'GET' | 'POST', body?: Record<string, unknown>): Promise<unknown> {
    if (!this.config || !isValidBriefRelayToken(this.config.writeToken)) throw new DeviceRequestError('设备中继尚未配置', false);
    const controller = new AbortController();
    const timeoutMs = Math.max(3000, Math.min(60000, Math.trunc(this.config.requestTimeoutMs || 10000)));
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetchImpl(url, {
        method,
        redirect: 'error',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${this.config.writeToken}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await boundedResponseText(response);
      const parsed = parseBody(text);
      if (!response.ok) {
        const code = isRecord(parsed) && typeof parsed.error === 'string' ? parsed.error : '';
        throw new DeviceRequestError(REMOTE_ERRORS[code] || `中继返回 HTTP ${response.status}`, false);
      }
      return parsed;
    } catch (error: any) {
      if (error instanceof DeviceRequestError) throw error;
      if (error?.name === 'AbortError') throw new DeviceRequestError('设备中继请求超时；显示上次成功读取的设备列表', true);
      throw new DeviceRequestError('无法连接设备中继；显示上次成功读取的设备列表', true);
    } finally {
      clearTimeout(timeout);
    }
  }
}
