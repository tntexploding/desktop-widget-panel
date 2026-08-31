import { Buffer } from 'buffer';
import * as path from 'path';
import { normalizeLoopbackHost } from './local-endpoint';

const SAFE_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const POISON_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const IMAGE_DATA_URL_PATTERN = /^data:(image\/(?:png|jpeg|gif|webp|bmp|avif|x-icon));base64,([A-Za-z0-9+/]*={0,2})$/i;

export const APP_RENDERER_SCHEME = 'desktop-console';
export const APP_RENDERER_HOST = 'app';
export const LOCAL_IMAGE_SCHEME = 'desktop-console-image';
export const LOCAL_IMAGE_HOST = 'local';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function isSafeIdentifier(value: unknown, maximumLength = 128): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= maximumLength
    && SAFE_IDENTIFIER_PATTERN.test(value);
}

export function isSafeJsonValue(
  value: unknown,
  options: { maximumDepth?: number; maximumNodes?: number; maximumStringLength?: number } = {},
): boolean {
  const maximumDepth = options.maximumDepth ?? 20;
  const maximumNodes = options.maximumNodes ?? 20_000;
  const maximumStringLength = options.maximumStringLength ?? 2 * 1024 * 1024;
  let nodes = 0;

  const visit = (candidate: unknown, depth: number): boolean => {
    nodes += 1;
    if (nodes > maximumNodes || depth > maximumDepth) return false;
    if (candidate === null || candidate === undefined || typeof candidate === 'boolean') return true;
    if (typeof candidate === 'string') return candidate.length <= maximumStringLength;
    if (typeof candidate === 'number') return Number.isFinite(candidate);
    if (Array.isArray(candidate)) return candidate.every((item) => visit(item, depth + 1));
    if (!isRecord(candidate)) return false;
    return Object.entries(candidate).every(([key, item]) => (
      !POISON_KEYS.has(key) && key.length <= 256 && visit(item, depth + 1)
    ));
  };

  return visit(value, 0);
}

export function jsonByteLengthWithin(value: unknown, maximumBytes: number): boolean {
  if (!isSafeJsonValue(value)) return false;
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8') <= maximumBytes;
  } catch {
    return false;
  }
}

export function normalizeRendererDevServerUrl(value: unknown, isPackaged: boolean): string | null {
  if (isPackaged || typeof value !== 'string' || !value.trim() || value.length > 2048) return null;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'http:' || parsed.username || parsed.password || parsed.hash) return null;
    if (!normalizeLoopbackHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isTrustedRendererUrl(
  value: unknown,
  options: { isPackaged: boolean; devServerUrl?: unknown },
): boolean {
  if (typeof value !== 'string' || !value || value.length > 4096) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol === `${APP_RENDERER_SCHEME}:`) {
      return parsed.hostname === APP_RENDERER_HOST
        && !parsed.username
        && !parsed.password
        && !parsed.port;
    }
    if (options.isPackaged) return false;
    const normalizedDevServerUrl = normalizeRendererDevServerUrl(options.devServerUrl, false);
    if (!normalizedDevServerUrl) return false;
    return parsed.origin === new URL(normalizedDevServerUrl).origin;
  } catch {
    return false;
  }
}

export function resolveContainedPath(rootPath: string, requestPath: unknown): string | null {
  if (typeof requestPath !== 'string' || requestPath.length > 4096 || requestPath.includes('\0')) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  const relativePath = decoded.replace(/^[/\\]+/, '');
  if (!relativePath) return null;
  const root = path.resolve(rootPath);
  const candidate = path.resolve(root, relativePath);
  const relative = path.relative(root, candidate);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return candidate;
}

export function resolveSafeLocalFilePath(value: unknown, platform = process.platform): string | null {
  if (typeof value !== 'string' || !value || value.length > 4096 || value.includes('\0')) return null;
  if (platform === 'win32') {
    if (!/^[A-Za-z]:[\\/]/.test(value)) return null;
    return path.win32.resolve(value);
  }
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  return path.posix.resolve(value);
}

export function normalizeHttpUrl(
  value: unknown,
  options: { httpsOnlyForRemote?: boolean; maximumLength?: number } = {},
): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > (options.maximumLength ?? 4096)) return null;
  try {
    const parsed = new URL(value.trim());
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    if (options.httpsOnlyForRemote && parsed.protocol === 'http:' && !normalizeLoopbackHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export interface ParsedImageDataUrl {
  mimeType: string;
  extension: string;
  buffer: Buffer;
}

export function isSupportedImageBuffer(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 4) return false;
  switch (mimeType.toLowerCase()) {
    case 'image/png':
      return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'image/jpeg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/gif':
      return buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a';
    case 'image/webp':
      return buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF'
        && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'image/bmp':
      return buffer[0] === 0x42 && buffer[1] === 0x4d;
    case 'image/avif': {
      const header = buffer.subarray(0, Math.min(buffer.length, 64)).toString('ascii');
      return buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp' && /avif|avis/.test(header);
    }
    case 'image/x-icon':
      return buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00;
    default:
      return false;
  }
}

export function parseImageDataUrl(value: unknown, maximumBytes = MAX_IMAGE_BYTES): ParsedImageDataUrl | null {
  if (typeof value !== 'string' || value.length > Math.ceil(maximumBytes * 4 / 3) + 128) return null;
  const match = IMAGE_DATA_URL_PATTERN.exec(value);
  if (!match || match[2].length % 4 !== 0) return null;
  const paddingLength = match[2].endsWith('==') ? 2 : match[2].endsWith('=') ? 1 : 0;
  const expectedBytes = (match[2].length / 4) * 3 - paddingLength;
  if (expectedBytes <= 0 || expectedBytes > maximumBytes) return null;

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length !== expectedBytes) return null;
  const mimeType = match[1].toLowerCase();
  if (!isSupportedImageBuffer(buffer, mimeType)) return null;
  return {
    mimeType,
    extension: mimeType === 'image/jpeg' ? 'jpg' : mimeType.slice('image/'.length).replace('x-icon', 'ico'),
    buffer,
  };
}

export function truncateText(value: unknown, maximumLength: number): string {
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text.length <= maximumLength ? text : `${text.slice(0, Math.max(0, maximumLength - 1))}…`;
}
