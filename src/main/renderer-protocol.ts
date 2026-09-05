import { protocol } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import {
  APP_RENDERER_HOST,
  APP_RENDERER_SCHEME,
  isSupportedImageBuffer,
  LOCAL_IMAGE_HOST,
  LOCAL_IMAGE_SCHEME,
  MAX_IMAGE_BYTES,
  resolveContainedPath,
  resolveSafeLocalFilePath,
} from './security-policy';

const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
};

let protocolsRegistered = false;

function plainResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function rendererRoot(): string {
  return path.resolve(__dirname, '../renderer');
}

function resolveLocalImageTarget(value: string): string | null {
  try {
    const candidate = value.startsWith('file:') ? fileURLToPath(new URL(value)) : value;
    return resolveSafeLocalFilePath(candidate);
  } catch {
    return null;
  }
}

async function handleRendererRequest(request: Request): Promise<Response> {
  if (!['GET', 'HEAD'].includes(request.method)) return plainResponse('Method not allowed', 405);
  try {
    const requestUrl = new URL(request.url);
    if (requestUrl.hostname !== APP_RENDERER_HOST || requestUrl.username || requestUrl.password || requestUrl.port) {
      return plainResponse('Not found', 404);
    }
    const requestPath = ['/', '/settings', '/settings/'].includes(requestUrl.pathname)
      ? '/index.html'
      : requestUrl.pathname;
    const targetPath = resolveContainedPath(rendererRoot(), requestPath);
    if (!targetPath || !fs.existsSync(targetPath)) return plainResponse('Not found', 404);
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink() || !stat.isFile()) return plainResponse('Not found', 404);
    const body = request.method === 'HEAD' ? null : await fs.promises.readFile(targetPath);
    const extension = path.extname(targetPath).toLowerCase();
    const contentType = extension === '.html' ? 'text/html; charset=utf-8'
      : extension === '.js' ? 'text/javascript; charset=utf-8'
        : extension === '.css' ? 'text/css; charset=utf-8'
          : extension === '.json' ? 'application/json; charset=utf-8'
            : IMAGE_MIME_BY_EXTENSION[extension] || 'application/octet-stream';
    return new Response(body, {
      status: 200,
      headers: {
        'Cache-Control': 'no-cache',
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return plainResponse('Bad request', 400);
  }
}

async function handleLocalImageRequest(request: Request): Promise<Response> {
  if (request.method !== 'GET') return plainResponse('Method not allowed', 405);
  try {
    const requestUrl = new URL(request.url);
    if (requestUrl.hostname !== LOCAL_IMAGE_HOST || requestUrl.username || requestUrl.password || requestUrl.port) {
      return plainResponse('Not found', 404);
    }
    const encodedTarget = requestUrl.pathname.replace(/^\/+/, '');
    if (!encodedTarget || encodedTarget.length > 8192) return plainResponse('Not found', 404);
    const targetPath = resolveLocalImageTarget(decodeURIComponent(encodedTarget));
    if (!targetPath || !fs.existsSync(targetPath)) return plainResponse('Not found', 404);
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size <= 0 || stat.size > MAX_IMAGE_BYTES) {
      return plainResponse('Unsupported image', 415);
    }
    const mimeType = IMAGE_MIME_BY_EXTENSION[path.extname(targetPath).toLowerCase()];
    if (!mimeType) return plainResponse('Unsupported image', 415);
    const buffer = await fs.promises.readFile(targetPath);
    if (!isSupportedImageBuffer(buffer, mimeType)) return plainResponse('Unsupported image', 415);
    return new Response(buffer, {
      status: 200,
      headers: {
        'Cache-Control': 'private, max-age=60',
        'Content-Type': mimeType,
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return plainResponse('Bad request', 400);
  }
}

export function registerRendererProtocols(): void {
  if (protocolsRegistered) return;
  protocol.handle(APP_RENDERER_SCHEME, handleRendererRequest);
  protocol.handle(LOCAL_IMAGE_SCHEME, handleLocalImageRequest);
  protocolsRegistered = true;
}
