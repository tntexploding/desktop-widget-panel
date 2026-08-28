import { createHash } from 'crypto';
import type {
  AggregationScoreExplanation,
  AggregationSimulationDefaults,
  AggregationSimulationFeedbackState,
  AggregationSimulationRequest,
  AggregationSimulationResult,
  AggregationSimulationTopic,
} from '../shared/types';
import type {
  InformationAggregationConfig,
  InformationAggregationGroupConfig,
} from './personal-config';
import {
  buildAggregatedTopics,
  extractQQMessageText,
  updateAggregationFeedback,
} from './aggregation-engine';
import type {
  AggregationFeedbackState,
  NormalizedGroupMessage,
} from './aggregation-engine';

const MAX_SOURCE_LENGTH = 200_000;
const MAX_MESSAGES = 1_000;

export const DEFAULT_SIMULATION_SOURCE = [
  '班级通知群 | 辅导员 | 通知：操作系统课程下周一改到 N楼329，请大家不要走错教室。',
  '班级通知群 | 林同学 | 操作系统还是上午 10:05 开始吗？',
  '班级通知群 | 辅导员 | 时间不变，只有教室调整，课前十分钟签到。',
  '开发学习群 | 阿北 | 我把 Codex 配合 React 重构的笔记整理好了。',
  '开发学习群 | 小周 | Codex 那部分有包含测试和代码审查流程吗？',
  '开发学习群 | 阿北 | 有，今晚会补充 TypeScript 测试示例和仓库链接。',
  '班级通知群 | 学习委员 | 作业截止时间是周五 22:00，记得在平台提交。',
  '班级通知群 | 陈同学 | 这次作业需要附实验报告吗？',
  '娱乐闲聊群 | 小白 | B站今晚有游戏发布会直播，八点开始。',
  '娱乐闲聊群 | 阿青 | 我主要想看新作演示，结束后一起聊聊。',
].join('\n');

interface ParsedMessage {
  groupId?: string;
  groupName: string;
  senderId?: string;
  senderName: string;
  text: string;
  sentAt?: string;
  messageId?: string;
}

interface ParsedSource {
  mode: 'json' | 'lines';
  messages: ParsedMessage[];
  rejectedEntries: string[];
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

function stableId(prefix: string, value: string): string {
  return `${prefix}-${createHash('sha1').update(value).digest('hex').slice(0, 10)}`;
}

function parseTimestamp(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value < 10_000_000_000 ? value * 1000 : value;
    const date = new Date(milliseconds);
    return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
  }
  if (typeof value === 'string' && value.trim()) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
  }
  return undefined;
}

function parseJsonSource(sourceText: string): ParsedSource {
  let parsed: unknown;
  try {
    parsed = JSON.parse(sourceText);
  } catch (error: any) {
    throw new Error(`JSON 解析失败：${error.message}`);
  }
  const entries = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === 'object' && Array.isArray((parsed as any).messages)
      ? (parsed as any).messages
      : []);
  if (entries.length === 0) {
    return {
      mode: 'json',
      messages: [],
      rejectedEntries: ['JSON 中没有找到消息数组；请使用数组或 { "messages": [...] }。'],
    };
  }

  const messages: ParsedMessage[] = [];
  const rejectedEntries: string[] = [];
  entries.slice(0, MAX_MESSAGES).forEach((entry: any, index: number) => {
    if (!entry || typeof entry !== 'object') {
      rejectedEntries.push(`第 ${index + 1} 项不是对象`);
      return;
    }
    const rawText = entry.text ?? entry.message ?? entry.content;
    const text = Array.isArray(rawText)
      ? extractQQMessageText(rawText)
      : cleanString(rawText);
    if (!text) {
      rejectedEntries.push(`第 ${index + 1} 项缺少 text/message/content`);
      return;
    }
    messages.push({
      groupId: cleanString(entry.groupId ?? entry.group_id),
      groupName: cleanString(entry.groupName ?? entry.group_name ?? entry.group) || '模拟群',
      senderId: cleanString(entry.senderId ?? entry.sender_id ?? entry.userId ?? entry.user_id),
      senderName: cleanString(entry.senderName ?? entry.sender_name ?? entry.sender ?? entry.nickname) || `成员 ${index + 1}`,
      text,
      sentAt: parseTimestamp(entry.sentAt ?? entry.sent_at ?? entry.time ?? entry.timestamp),
      messageId: cleanString(entry.messageId ?? entry.message_id ?? entry.id),
    });
  });
  if (entries.length > MAX_MESSAGES) rejectedEntries.push(`仅处理前 ${MAX_MESSAGES} 条消息`);
  return { mode: 'json', messages, rejectedEntries };
}

function explicitClockTime(value: string, now: Date): string | undefined {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (!match) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return undefined;
  const date = new Date(now);
  date.setHours(hours, minutes, 0, 0);
  if (date.getTime() - now.getTime() > 2 * 60 * 60 * 1000) date.setDate(date.getDate() - 1);
  return date.toISOString();
}

function parseLineSource(sourceText: string, now: Date): ParsedSource {
  const lines = sourceText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, MAX_MESSAGES);
  const messages: ParsedMessage[] = [];
  const rejectedEntries: string[] = [];
  lines.forEach((line, index) => {
    let groupName = '模拟群';
    let senderName = `成员 ${index + 1}`;
    let text = line;
    let sentAt: string | undefined;

    const timed = /^\[(\d{1,2}:\d{2})\]\s*(.+?)\s*[\/／]\s*(.+?)[：:]\s*(.+)$/.exec(line);
    const columns = /^([^|｜]+?)\s*[|｜]\s*([^|｜]+?)\s*[|｜]\s*(.+)$/.exec(line);
    const speaker = /^([^：:]{1,40})[：:]\s*(.+)$/.exec(line);
    if (timed) {
      sentAt = explicitClockTime(timed[1], now);
      groupName = timed[2].trim();
      senderName = timed[3].trim();
      text = timed[4].trim();
    } else if (columns) {
      groupName = columns[1].trim();
      senderName = columns[2].trim();
      text = columns[3].trim();
    } else if (speaker) {
      senderName = speaker[1].trim();
      text = speaker[2].trim();
    }

    if (!text) {
      rejectedEntries.push(`第 ${index + 1} 行没有正文`);
      return;
    }
    messages.push({ groupName, senderName, text, sentAt });
  });
  if (sourceText.split(/\r?\n/).filter((line) => line.trim()).length > MAX_MESSAGES) {
    rejectedEntries.push(`仅处理前 ${MAX_MESSAGES} 行`);
  }
  return { mode: 'lines', messages, rejectedEntries };
}

export function parseAggregationSimulationSource(sourceText: string, now = new Date()): ParsedSource {
  const trimmed = sourceText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return { mode: 'lines', messages: [], rejectedEntries: [] };
  if (trimmed.length > MAX_SOURCE_LENGTH) throw new Error(`输入过长，最多允许 ${MAX_SOURCE_LENGTH} 个字符`);
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) return parseJsonSource(trimmed);
  return parseLineSource(trimmed, now);
}

function normalizeParsedMessages(
  parsed: ParsedMessage[],
  now: Date,
  priorities: Record<string, number>,
): { messages: NormalizedGroupMessage[]; groups: InformationAggregationGroupConfig[] } {
  const groupMap = new Map<string, InformationAggregationGroupConfig>();
  const total = parsed.length;
  const messages = parsed.map((message, index) => {
    const groupName = message.groupName || '模拟群';
    const groupId = message.groupId || stableId('group', groupName);
    if (!groupMap.has(groupId)) {
      groupMap.set(groupId, {
        id: groupId,
        name: groupName,
        enabled: true,
        priority: clamp(Number(priorities[groupName] ?? priorities[groupId] ?? 1), 0.5, 5),
      });
    }
    const fallbackTime = new Date(now.getTime() - Math.max(0, total - index - 1) * 3 * 60 * 1000);
    const parsedTime = message.sentAt ? new Date(message.sentAt) : fallbackTime;
    const sentAt = Number.isFinite(parsedTime.getTime()) ? parsedTime : fallbackTime;
    const messageId = message.messageId || String(index + 1);
    return {
      id: `${groupId}:${messageId}`,
      messageId,
      groupId,
      groupName,
      senderId: message.senderId || stableId('sender', `${groupName}|${message.senderName}`),
      senderName: message.senderName,
      text: message.text,
      sentAt: sentAt.toISOString(),
    };
  });
  return { messages, groups: [...groupMap.values()] };
}

function emptyFeedback(): AggregationSimulationFeedbackState {
  return { topics: {}, learnedKeywordWeights: {} };
}

function buildTopics(
  messages: NormalizedGroupMessage[],
  groups: InformationAggregationGroupConfig[],
  request: AggregationSimulationRequest,
  now: Date,
  feedback: AggregationFeedbackState,
): AggregationSimulationTopic[] {
  const explanations = new Map<string, AggregationScoreExplanation>();
  const topics = buildAggregatedTopics(messages, groups, {
    now,
    topicWindowMinutes: clamp(Number(request.topicWindowMinutes) || 120, 10, 1440),
    maxTopics: clamp(Number(request.maxTopics) || 20, 1, 100),
    interests: request.interests,
    feedback,
    onScore: (topicId, explanation) => explanations.set(topicId, explanation),
  });
  return topics.map((topic) => ({
    ...topic,
    scoreExplanation: explanations.get(topic.id) || { rawScore: topic.interestScore, finalScore: topic.interestScore, factors: [] },
  }));
}

export function runAggregationSimulation(request: AggregationSimulationRequest): AggregationSimulationResult {
  if (!request || typeof request !== 'object' || typeof request.sourceText !== 'string') {
    throw new Error('模拟请求缺少消息文本');
  }
  if (!request.interests || !Array.isArray(request.interests.positiveKeywords)
    || !Array.isArray(request.interests.negativeKeywords)
    || !Array.isArray(request.interests.announcementKeywords)) {
    throw new Error('模拟请求的兴趣规则格式无效');
  }
  if (request.feedbackAction
    && (!request.feedbackAction.topicId
      || !['interested', 'ignored', 'clear'].includes(request.feedbackAction.feedback))) {
    throw new Error('模拟反馈参数无效');
  }
  const requestedNow = request.now ? new Date(request.now) : new Date();
  const now = Number.isFinite(requestedNow.getTime()) ? requestedNow : new Date();
  const parsed = parseAggregationSimulationSource(request.sourceText, now);
  const normalized = normalizeParsedMessages(parsed.messages, now, request.groupPriorities || {});
  let feedback: AggregationFeedbackState = request.feedback
    ? {
      topics: { ...request.feedback.topics },
      learnedKeywordWeights: { ...request.feedback.learnedKeywordWeights },
    }
    : emptyFeedback();
  let topics = buildTopics(normalized.messages, normalized.groups, request, now, feedback);
  const warnings: string[] = [];

  if (request.feedbackAction) {
    const selected = topics.find((topic) => topic.id === request.feedbackAction?.topicId);
    if (selected) {
      feedback = updateAggregationFeedback(feedback, selected, request.feedbackAction.feedback, now);
      topics = buildTopics(normalized.messages, normalized.groups, request, now, feedback);
    } else {
      warnings.push('反馈目标已不在当前模拟结果中，未更新学习权重。');
    }
  }
  if (normalized.messages.length === 0) warnings.push('没有可用于聚合的消息。');
  if (normalized.messages.length > 0 && topics.length === normalized.messages.length) {
    warnings.push('当前消息大多各自成题；可增加重复关键词或扩大主题时间窗。');
  }
  if (parsed.rejectedEntries.length > 0) warnings.push(`${parsed.rejectedEntries.length} 项输入未被采用。`);

  return {
    generatedAt: now.toISOString(),
    sourceName: request.sourceName?.trim() || '未命名模拟',
    parseMode: parsed.mode,
    messageCount: normalized.messages.length,
    rejectedEntries: parsed.rejectedEntries,
    warnings,
    topics,
    feedback,
    learnedKeywords: Object.entries(feedback.learnedKeywordWeights)
      .map(([keyword, weight]) => ({ keyword, weight }))
      .sort((left, right) => Math.abs(right.weight) - Math.abs(left.weight) || left.keyword.localeCompare(right.keyword, 'zh-CN')),
    safety: { localOnly: true, networkRequests: 0 },
  };
}

export function createAggregationSimulationDefaults(
  config?: InformationAggregationConfig,
): AggregationSimulationDefaults {
  const interests = config?.interests || {
    positiveKeywords: ['课程', '作业', 'Codex', '编程'],
    negativeKeywords: ['广告', '拼单'],
    announcementKeywords: ['通知', '截止', '调整', '考试', '报名'],
  };
  return {
    sourceText: DEFAULT_SIMULATION_SOURCE,
    sourceName: '内置示例：课程、开发与娱乐',
    topicWindowMinutes: clamp(config?.topicWindowMinutes ?? 120, 10, 1440),
    maxTopics: clamp(config?.maxTopics ?? 20, 1, 100),
    interests: {
      positiveKeywords: [...(interests.positiveKeywords || [])],
      negativeKeywords: [...(interests.negativeKeywords || [])],
      announcementKeywords: [...(interests.announcementKeywords || [])],
    },
    groupPriorities: Object.fromEntries((config?.groups || []).map((group) => [group.name || String(group.id), group.priority || 1])),
  };
}
