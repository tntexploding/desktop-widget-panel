import * as dns from 'dns';
import * as http from 'http';
import * as https from 'https';
import * as net from 'net';
import { isSupportedImageBuffer, MAX_IMAGE_BYTES } from './security-policy';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif',
  'image/x-icon',
]);
const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 10_000;

const protectedNetworks = new net.BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) protectedNetworks.addSubnet(network, prefix, 'ipv4');
for (const [network, prefix] of [
  ['::', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48],
  ['100::', 64], ['2001:db8::', 32], ['2001:10::', 28], ['fc00::', 7],
  ['fe80::', 10], ['fec0::', 10], ['ff00::', 8],
] as const) protectedNetworks.addSubnet(network, prefix, 'ipv6');

export function isPublicNetworkAddress(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const address = value.split('%')[0];
  const family = net.isIP(address);
  if (family === 4) return !protectedNetworks.check(address, 'ipv4');
  if (family === 6) {
    if (/^::ffff:/i.test(address)) return false;
    return !protectedNetworks.check(address, 'ipv6');
  }
  return false;
}

export function validateRemoteImageUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return null;
  try {
    const parsed = new URL(value.trim());
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) return null;
    if (net.isIP(hostname) && !isPublicNetworkAddress(hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function resolvePublicAddress(hostname: string): Promise<{ address: string; family: 4 | 6 }> {
  const addresses = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some((entry) => !isPublicNetworkAddress(entry.address))) {
    throw new Error('图片地址解析到非公网网络，已拒绝访问');
  }
  const selected = addresses[0];
  return { address: selected.address, family: selected.family as 4 | 6 };
}

async function requestImage(url: URL, redirectsRemaining: number): Promise<string> {
  const resolved = await resolvePublicAddress(url.hostname);
  const transport = url.protocol === 'https:' ? https : http;

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const finishError = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const request = transport.request({
      protocol: url.protocol,
      hostname: resolved.address,
      family: resolved.family,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      servername: url.protocol === 'https:' ? url.hostname : undefined,
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        Host: url.host,
        'User-Agent': 'DesktopConsole/0.1 image-proxy',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8',
      },
    }, (response) => {
      const statusCode = response.statusCode || 0;
      if (statusCode >= 300 && statusCode < 400 && response.headers.location) {
        response.resume();
        if (redirectsRemaining <= 0) {
          finishError(new Error('图片重定向次数过多'));
          return;
        }
        const redirected = validateRemoteImageUrl(new URL(response.headers.location, url).toString());
        if (!redirected) {
          finishError(new Error('图片重定向地址不安全'));
          return;
        }
        void requestImage(redirected, redirectsRemaining - 1).then(resolve, finishError);
        return;
      }
      if (statusCode < 200 || statusCode >= 300) {
        response.resume();
        finishError(new Error(`图片请求失败：HTTP ${statusCode}`));
        return;
      }

      const rawContentType = Array.isArray(response.headers['content-type'])
        ? response.headers['content-type'][0]
        : response.headers['content-type'];
      const mimeType = String(rawContentType || '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_IMAGE_MIME_TYPES.has(mimeType)) {
        response.resume();
        finishError(new Error('远程响应不是受支持的图片类型'));
        return;
      }
      const contentLength = Number(response.headers['content-length']);
      if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_BYTES) {
        response.resume();
        finishError(new Error('图片超过 10 MB 限制'));
        return;
      }

      const chunks: Buffer[] = [];
      let receivedBytes = 0;
      response.on('data', (chunk: Buffer) => {
        receivedBytes += chunk.length;
        if (receivedBytes > MAX_IMAGE_BYTES) {
          response.destroy(new Error('图片超过 10 MB 限制'));
          return;
        }
        chunks.push(chunk);
      });
      response.once('error', finishError);
      response.once('end', () => {
        if (settled) return;
        const buffer = Buffer.concat(chunks, receivedBytes);
        if (buffer.length === 0) {
          finishError(new Error('图片响应为空'));
          return;
        }
        if (!isSupportedImageBuffer(buffer, mimeType)) {
          finishError(new Error('图片内容与声明的类型不匹配'));
          return;
        }
        settled = true;
        resolve(`data:${mimeType};base64,${buffer.toString('base64')}`);
      });
    });
    request.once('timeout', () => request.destroy(new Error('图片请求超时')));
    request.once('error', finishError);
    request.end();
  });
}

export async function fetchImageAsDataUrl(value: unknown): Promise<string> {
  const url = validateRemoteImageUrl(value);
  if (!url) throw new Error('图片地址无效或指向受保护的本地网络');
  return requestImage(url, MAX_REDIRECTS);
}
