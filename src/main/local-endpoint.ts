import * as net from 'net';

function stripIpv6Brackets(value: string): string {
  return value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value;
}

export function normalizeLoopbackHost(value: unknown): string | null {
  const raw = stripIpv6Brackets(String(value ?? '').trim().toLowerCase().replace(/\.$/, ''));
  if (!raw) return null;
  if (raw === '0.0.0.0') return '127.0.0.1';
  if (raw === '::') return '::1';
  if (raw === 'localhost' || raw === '::1') return raw;
  if (net.isIP(raw) === 4 && raw.split('.')[0] === '127') return raw;
  return null;
}

export function buildLoopbackHttpUrl(host: unknown, port: unknown): string | null {
  const normalizedHost = normalizeLoopbackHost(host);
  const normalizedPort = Number(port);
  if (!normalizedHost || !Number.isInteger(normalizedPort) || normalizedPort < 1 || normalizedPort > 65535) {
    return null;
  }
  const urlHost = net.isIP(normalizedHost) === 6 ? `[${normalizedHost}]` : normalizedHost;
  return `http://${urlHost}:${normalizedPort}`;
}

export function normalizeLoopbackHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (parsed.pathname && parsed.pathname !== '/') return null;
    const host = normalizeLoopbackHost(parsed.hostname);
    const port = parsed.port ? Number(parsed.port) : 80;
    return buildLoopbackHttpUrl(host, port);
  } catch {
    return null;
  }
}
