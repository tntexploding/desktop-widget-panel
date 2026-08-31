import { normalizeLoopbackHost } from './local-endpoint';

const BRIEF_RELAY_TOKEN_PATTERN = /^[A-Za-z0-9._~+\/-]+={0,2}$/;

export function isValidBriefRelayToken(value: unknown): value is string {
  return typeof value === 'string'
    && value.length >= 32
    && value.length <= 512
    && BRIEF_RELAY_TOKEN_PATTERN.test(value)
    && !/^replace-with-/i.test(value);
}

export function normalizeBriefRelayBaseUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (hostname === '0.0.0.0' || hostname === '::') return null;
    const isSecure = parsed.protocol === 'https:';
    const isLoopbackDevelopment = parsed.protocol === 'http:' && Boolean(normalizeLoopbackHost(parsed.hostname));
    if (!isSecure && !isLoopbackDevelopment) return null;
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${pathname}`;
  } catch {
    return null;
  }
}

export function briefRelayPublishUrl(baseUrl: string): string {
  return `${baseUrl}/api/v1/brief`;
}

export function briefRelayDevicesUrl(baseUrl: string): string {
  return `${baseUrl}/api/v1/devices`;
}

export function briefRelayDeviceCredentialUrl(baseUrl: string, deviceId: string): string {
  return `${briefRelayDevicesUrl(baseUrl)}/${encodeURIComponent(deviceId)}/credential`;
}

export function briefRelayDeviceRevokeUrl(baseUrl: string, deviceId: string): string {
  return `${briefRelayDevicesUrl(baseUrl)}/${encodeURIComponent(deviceId)}/revoke`;
}
