import { BrowserWindow } from 'electron';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { normalizeLoopbackHost, normalizeLoopbackHttpUrl } from './local-endpoint';

// ===== 配置 =====
export interface QQBridgeConfig {
  napcatApiUrl: string;    // NapCat HTTP Server 地址，由本地配置自动发现或由磁贴显式填写
  accessToken?: string;
  checkpointPath?: string;
}

// ===== 消息结构 =====
export interface QQMessage {
  messageId: number;
  time: number;
  senderId: number;
  senderName: string;
  senderAvatar: string;
  content: MessageSegment[];
  messageType: 'private' | 'group';
  groupId?: number;
}

let currentConfig: QQBridgeConfig | null = null;

// 已知的最新消息 ID（用于去重）
const lastMessageIds: Map<string, number> = new Map();
let loadedCheckpointPath: string | null = null;
let checkpointSaveTimer: NodeJS.Timeout | undefined;
const MAX_API_RESPONSE_BYTES = 5 * 1024 * 1024;
const API_TIMEOUT_MS = 5000;
const MAX_CHECKPOINT_BYTES = 1024 * 1024;
const MAX_CHECKPOINTS = 1000;

function loadCheckpoints(filePath?: string) {
  if (!filePath || loadedCheckpointPath === filePath) return;
  loadedCheckpointPath = filePath;
  try {
    if (!fs.existsSync(filePath)) return;
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_CHECKPOINT_BYTES) throw new Error('检查点文件超过 1 MB 限制');
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('检查点文件结构无效');
    for (const [key, value] of Object.entries(parsed).slice(0, MAX_CHECKPOINTS)) {
      if (!/^(?:group|private)_\d{1,20}$/.test(key)) continue;
      const messageId = Number(value);
      if (Number.isFinite(messageId) && messageId > 0) lastMessageIds.set(key, messageId);
    }
  } catch (error: any) {
    console.warn('[QQ Bridge] failed to load checkpoints:', error.message);
  }
}

function persistCheckpoints() {
  const filePath = currentConfig?.checkpointPath || loadedCheckpointPath;
  if (!filePath) return;
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const entries = [...lastMessageIds.entries()].slice(-MAX_CHECKPOINTS);
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, JSON.stringify(Object.fromEntries(entries), null, 2), { encoding: 'utf8', mode: 0o600 });
      try {
        fs.renameSync(temporaryPath, filePath);
      } catch (error: any) {
        if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
        fs.copyFileSync(temporaryPath, filePath);
      }
    } finally {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
  } catch (error: any) {
    console.warn('[QQ Bridge] failed to persist checkpoints:', error.message);
  }
}

function scheduleCheckpointSave() {
  if (checkpointSaveTimer) clearTimeout(checkpointSaveTimer);
  checkpointSaveTimer = setTimeout(() => {
    checkpointSaveTimer = undefined;
    persistCheckpoints();
  }, 250);
}

export function startQQBridge(config: QQBridgeConfig) {
  const napcatApiUrl = normalizeLoopbackHttpUrl(config.napcatApiUrl);
  if (!napcatApiUrl) throw new Error('NapCat 地址必须是本机 HTTP 回环地址');
  if (config.accessToken !== undefined && (typeof config.accessToken !== 'string' || config.accessToken.length > 1024)) {
    throw new Error('NapCat 访问令牌格式无效');
  }
  const normalizedConfig = { ...config, napcatApiUrl };
  const unchanged = currentConfig?.napcatApiUrl === normalizedConfig.napcatApiUrl
    && currentConfig?.accessToken === config.accessToken
    && currentConfig?.checkpointPath === config.checkpointPath;
  if (currentConfig?.checkpointPath !== normalizedConfig.checkpointPath) {
    persistCheckpoints();
    lastMessageIds.clear();
    loadedCheckpointPath = null;
  }
  currentConfig = normalizedConfig;
  loadCheckpoints(normalizedConfig.checkpointPath);
  if (!unchanged) console.log(`[QQ Bridge] NapCat URL: ${normalizedConfig.napcatApiUrl}`);
}

export function stopQQBridge() {
  if (checkpointSaveTimer) clearTimeout(checkpointSaveTimer);
  checkpointSaveTimer = undefined;
  persistCheckpoints();
  currentConfig = null;
  console.log('[QQ Bridge] stopped');
}

// ===== 调用 NapCat HTTP API =====
function callNapCatAPI(endpoint: string, payload?: any): Promise<any> {
  if (!currentConfig) return Promise.reject(new Error('QQ Bridge 未配置'));

  const urlObj = new URL(endpoint, `${currentConfig.napcatApiUrl}/`);
  const isPost = payload !== undefined;
  const postData = isPost ? JSON.stringify(payload) : '';

  return new Promise((resolve, reject) => {
    const headers: http.OutgoingHttpHeaders = {};
    if (isPost) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(postData);
    }
    if (currentConfig?.accessToken) {
      headers.Authorization = `Bearer ${currentConfig.accessToken}`;
    }

    const options: http.RequestOptions = {
      hostname: normalizeLoopbackHost(urlObj.hostname) || '127.0.0.1',
      port: urlObj.port,
      path: urlObj.pathname + urlObj.search,
      method: isPost ? 'POST' : 'GET',
      headers,
      timeout: API_TIMEOUT_MS,
    };

    const req = http.request(options, (res) => {
      let data = '';
      let receivedBytes = 0;
      res.on('data', (chunk: Buffer) => {
        receivedBytes += chunk.length;
        if (receivedBytes > MAX_API_RESPONSE_BYTES) {
          req.destroy(new Error('NapCat 响应超过 5 MB 限制'));
          return;
        }
        data += chunk.toString('utf8');
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          resolve(parsed);
        } catch {
          resolve({ raw: data });
        }
      });
    });

    req.on('error', (e) => {
      console.error(`[QQ Bridge] API error ${endpoint}:`, e.message);
      reject(e);
    });
    req.on('timeout', () => req.destroy(new Error('NapCat 请求超时')));

    if (isPost) req.write(postData);
    req.end();
  });
}

// 消息段结构（传给渲染进程）
export interface MessageSegment {
  type: 'text' | 'image' | 'face' | 'at' | 'reply' | 'other';
  text?: string;
  url?: string;       // 图片 URL
  faceId?: string;
  qq?: string;        // @的QQ号
  raw?: string;       // 原始类型名
}

// 解析 OneBot 消息段为结构化数组
function parseMessageSegments(message: any): MessageSegment[] {
  if (typeof message === 'string') return [{ type: 'text', text: message }];
  if (!Array.isArray(message)) return [{ type: 'text', text: String(message || '') }];

  return message.map((seg: any): MessageSegment => {
    if (seg.type === 'text') return { type: 'text', text: seg.data?.text || '' };
    if (seg.type === 'image') {
      const imgUrl = seg.data?.url || seg.data?.file || '';
      return { type: 'image', url: imgUrl };
    }
    if (seg.type === 'face') return { type: 'face', faceId: String(seg.data?.id || '') };
    if (seg.type === 'at') return { type: 'at', qq: String(seg.data?.qq || '') };
    if (seg.type === 'reply') return { type: 'reply' };
    return { type: 'other', raw: seg.type };
  });
}

// 获取群聊历史消息。严格版本供后台聚合使用，调用失败时保留错误语义。
export async function fetchGroupMessagesStrict(groupId: number, count: number): Promise<QQMessage[]> {
  const safeCount = Math.max(1, Math.min(200, Math.trunc(Number(count) || 20)));
  const result = await callNapCatAPI('/get_group_msg_history', {
    group_id: groupId,
    count: safeCount,
  });
  const successful = result.status === 'ok' || result.retcode === 0;
  if (!successful || !Array.isArray(result.data?.messages)) {
    throw new Error(result.message || result.wording || `NapCat 返回异常状态：${result.status || 'unknown'}`);
  }
  return result.data.messages.map((msg: any) => ({
    messageId: msg.message_id || 0,
    time: msg.time || Math.floor(Date.now() / 1000),
    senderId: msg.sender?.user_id || msg.user_id || 0,
    senderName: msg.sender?.card || msg.sender?.nickname || String(msg.sender?.user_id || ''),
    senderAvatar: `https://q1.qlogo.cn/g?b=qq&nk=${msg.sender?.user_id || 0}&s=100`,
    content: parseMessageSegments(msg.message),
    messageType: 'group' as const,
    groupId,
  })).slice(-safeCount);
}

export async function getGroupMessages(groupId: number, count: number): Promise<QQMessage[]> {
  try {
    return await fetchGroupMessagesStrict(groupId, count);
  } catch (e) {
    console.error('[QQ Bridge] get group messages error:', e);
    return [];
  }
}

// 获取私聊历史消息
export async function getPrivateMessages(userId: number, count: number): Promise<QQMessage[]> {
  try {
    const safeCount = Math.max(1, Math.min(200, Math.trunc(Number(count) || 20)));
    const result = await callNapCatAPI('/get_friend_msg_history', {
      user_id: userId,
      count: safeCount,
    });

    if (result.status === 'ok' && result.data?.messages) {
      return result.data.messages.map((msg: any) => ({
        messageId: msg.message_id || 0,
        time: msg.time || Math.floor(Date.now() / 1000),
        senderId: msg.sender?.user_id || msg.user_id || 0,
        senderName: msg.sender?.nickname || String(msg.sender?.user_id || ''),
        senderAvatar: `https://q1.qlogo.cn/g?b=qq&nk=${msg.sender?.user_id || 0}&s=100`,
        content: parseMessageSegments(msg.message),
        messageType: 'private' as const,
      })).slice(-safeCount);
    }

    return [];
  } catch (e) {
    console.error('[QQ Bridge] get private messages error:', e);
    return [];
  }
}

// 发送消息
export async function sendMessage(type: 'group' | 'private', targetId: number, content: string): Promise<any> {
  const endpoint = type === 'group' ? '/send_group_msg' : '/send_private_msg';
  const payload = type === 'group'
    ? { group_id: targetId, message: buildMessageSegments(content) }
    : { user_id: targetId, message: buildMessageSegments(content) };

  return callNapCatAPI(endpoint, payload);
}

// 构建 OneBot 消息段
function buildMessageSegments(content: string): any[] {
  const segments: any[] = [];
  const regex = /\[emoji:(\d+)\]/g;
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', data: { text: content.slice(lastIndex, match.index) } });
    }
    segments.push({ type: 'face', data: { id: match[1] } });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < content.length) {
    segments.push({ type: 'text', data: { text: content.slice(lastIndex) } });
  }

  return segments.length > 0 ? segments : [{ type: 'text', data: { text: content } }];
}

// 轮询检查新消息并广播
export async function pollMessages(type: 'group' | 'private', targetId: number, count: number): Promise<QQMessage[]> {
  const messages = type === 'group'
    ? await getGroupMessages(targetId, count)
    : await getPrivateMessages(targetId, count);

  const key = `${type}_${targetId}`;
  const lastId = lastMessageIds.get(key) || 0;

  // 找出新消息
  const newMessages = messages.filter(m => m.messageId > lastId);
  if (newMessages.length > 0) {
    lastMessageIds.set(key, Math.max(...newMessages.map(m => m.messageId)));
    scheduleCheckpointSave();

    // 广播新消息给所有窗口
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        for (const msg of newMessages) {
          win.webContents.send('qq-message', { key, message: msg });
        }
      }
    }
  }

  return messages;
}
