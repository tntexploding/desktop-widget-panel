import { createHash } from 'crypto';
import type {
  AggregatedTopic,
  AggregationFeedback,
  AggregationScoreExplanation,
  AggregationScoreFactor,
  AggregationTopicExcerpt,
  AggregationTopicSource,
} from '../shared/types';
import type {
  InformationAggregationGroupConfig,
  InformationAggregationConfig,
} from './personal-config';

export interface QQMessageLike {
  messageId: number;
  time: number;
  senderId: number;
  senderName: string;
  content: Array<{
    type: string;
    text?: string;
    url?: string;
    faceId?: string;
    qq?: string;
    raw?: string;
  }> | string;
}

export interface NormalizedGroupMessage {
  id: string;
  messageId: string;
  groupId: string;
  groupName: string;
  senderId: string;
  senderName: string;
  text: string;
  sentAt: string;
}

export interface AggregationFeedbackState {
  topics: Record<string, {
    value: Exclude<AggregationFeedback, null>;
    updatedAt: string;
  }>;
  learnedKeywordWeights: Record<string, number>;
}

export interface BuildTopicOptions {
  now: Date;
  topicWindowMinutes: number;
  maxTopics: number;
  interests: InformationAggregationConfig['interests'];
  feedback: AggregationFeedbackState;
  onScore?: (topicId: string, explanation: AggregationScoreExplanation) => void;
}

interface PreparedMessage {
  message: NormalizedGroupMessage;
  tokens: Set<string>;
  configuredMatches: Set<string>;
  isAnnouncement: boolean;
  sentAtMs: number;
}

interface TopicCluster {
  messages: PreparedMessage[];
  tokenCounts: Map<string, number>;
  groupIds: Set<string>;
  configuredMatches: Set<string>;
  firstAt: number;
  lastAt: number;
  hasAnnouncement: boolean;
}

const STOPWORDS = new Set([
  '这个', '那个', '一个', '我们', '你们', '他们', '自己', '什么', '怎么', '可以', '不是', '就是', '还是',
  '然后', '现在', '已经', '没有', '需要', '感觉', '应该', '可能', '因为', '所以', '但是', '如果', '还有',
  '一下', '这样', '那样', '这里', '那里', '今天', '明天', '昨天', '时候', '问题', '东西', '大家', '老师',
  '哈哈', '好的', '收到', '谢谢', '嗯嗯', '啊啊', '看看', '知道', '确实', '好像', '的话', '进行', '相关',
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'have', 'you', 'are', 'not', 'http', 'https',
]);

const MEDIA_ONLY_PATTERN = /^(?:\[(?:图片|表情|回复)\]\s*)+$/;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function boundedMessageText(value: string): string {
  return Array.from(normalizeWhitespace(value)).slice(0, 10_000).join('');
}

function normalizeKeyword(value: string): string {
  return normalizeWhitespace(value).toLocaleLowerCase('zh-CN');
}

function configuredKeywords(interests: InformationAggregationConfig['interests']): string[] {
  return [...new Set([
    ...(interests.positiveKeywords || []),
    ...(interests.negativeKeywords || []),
    ...(interests.announcementKeywords || []),
  ].map(normalizeKeyword).filter(Boolean))];
}

function normalizedKeywordSet(values: string[] | undefined): string[] {
  return [...new Set((values || []).map(normalizeKeyword).filter(Boolean))];
}

export function extractQQMessageText(content: QQMessageLike['content']): string {
  if (typeof content === 'string') return boundedMessageText(content.replace(/\[CQ:[^\]]+\]/g, ' '));
  if (!Array.isArray(content)) return '';
  return boundedMessageText(content.slice(0, 1000).map((segment) => {
    switch (segment.type) {
      case 'text': return String(segment.text || '').slice(0, 10_000);
      case 'image': return '[图片]';
      case 'face': return '[表情]';
      case 'at': return segment.qq ? `@${segment.qq}` : '@成员';
      case 'reply': return '[回复]';
      default: return segment.raw ? `[${segment.raw}]` : '';
    }
  }).join(' '));
}

export function normalizeGroupMessage(
  message: QQMessageLike,
  group: InformationAggregationGroupConfig,
): NormalizedGroupMessage | null {
  const sentAt = new Date(Number(message.time) * 1000);
  const text = extractQQMessageText(message.content);
  if (!Number.isFinite(sentAt.getTime()) || !text) return null;
  const messageId = String(message.messageId).slice(0, 128);
  return {
    id: `${group.id}:${messageId}`,
    messageId,
    groupId: String(group.id),
    groupName: String(group.name || `群 ${group.id}`).slice(0, 256),
    senderId: String(message.senderId || '').slice(0, 128),
    senderName: (normalizeWhitespace(String(message.senderName || '')).slice(0, 256) || String(message.senderId || '未知成员').slice(0, 128)),
    text,
    sentAt: sentAt.toISOString(),
  };
}

export function tokenizeAggregationText(text: string, explicitKeywords: string[] = []): string[] {
  const normalized = normalizeKeyword(text)
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/@[0-9]+/g, ' ')
    .replace(/[\[\]【】（）(){}<>《》“”"'`~!！?？,，。；;：:\\/|+=*_—-]+/g, ' ');
  const tokens = new Set<string>();

  for (const keyword of explicitKeywords) {
    const normalizedExplicit = normalizeKeyword(keyword);
    if (normalizedExplicit && normalized.includes(normalizedExplicit)) tokens.add(normalizedExplicit);
  }

  const Segmenter = (Intl as any).Segmenter;
  if (Segmenter) {
    const segmenter = new Segmenter('zh-CN', { granularity: 'word' });
    for (const segment of segmenter.segment(normalized)) {
      if (!segment.isWordLike) continue;
      const token = normalizeKeyword(segment.segment);
      const hasChinese = /[\u3400-\u9fff]/.test(token);
      if ((hasChinese ? token.length >= 2 : token.length >= 3) && !/^\d+$/.test(token) && !STOPWORDS.has(token)) {
        tokens.add(token);
      }
    }
  } else {
    for (const part of normalized.match(/[\u3400-\u9fff]{2,}|[a-z][a-z0-9._-]{2,}/g) || []) {
      if (!STOPWORDS.has(part)) tokens.add(part);
    }
  }

  return [...tokens];
}

function intersectionSize(left: Set<string>, right: Set<string>): number {
  let count = 0;
  for (const token of left) if (right.has(token)) count += 1;
  return count;
}

function clusterSimilarity(message: PreparedMessage, cluster: TopicCluster): number {
  const clusterTokens = new Set(cluster.tokenCounts.keys());
  const shared = intersectionSize(message.tokens, clusterTokens);
  if (shared === 0) return 0;
  return shared / Math.max(1, Math.min(message.tokens.size, clusterTokens.size));
}

function shouldJoinCluster(message: PreparedMessage, cluster: TopicCluster, windowMs: number): number {
  const gap = message.sentAtMs - cluster.lastAt;
  if (gap < 0 || gap > windowMs) return -1;
  const sameGroup = cluster.groupIds.has(message.message.groupId);
  const sharedTokens = intersectionSize(message.tokens, new Set(cluster.tokenCounts.keys()));
  const sharedConfigured = intersectionSize(message.configuredMatches, cluster.configuredMatches);
  const similarity = clusterSimilarity(message, cluster);
  const temporalAdjacency = sameGroup && gap <= 3 * 60 * 1000 && message.tokens.size <= 3;

  if (sharedConfigured > 0) return 2 + similarity;
  if (sameGroup && sharedTokens >= 1 && similarity >= 0.28) return 1 + similarity;
  if (!sameGroup && sharedTokens >= 2 && similarity >= 0.5) return similarity;
  if (temporalAdjacency) return 0.35;
  return -1;
}

function addToCluster(cluster: TopicCluster, message: PreparedMessage): void {
  cluster.messages.push(message);
  cluster.groupIds.add(message.message.groupId);
  cluster.lastAt = Math.max(cluster.lastAt, message.sentAtMs);
  cluster.firstAt = Math.min(cluster.firstAt, message.sentAtMs);
  cluster.hasAnnouncement ||= message.isAnnouncement;
  for (const token of message.tokens) {
    cluster.tokenCounts.set(token, (cluster.tokenCounts.get(token) || 0) + 1);
  }
  for (const keyword of message.configuredMatches) cluster.configuredMatches.add(keyword);
}

function createCluster(message: PreparedMessage): TopicCluster {
  const cluster: TopicCluster = {
    messages: [],
    tokenCounts: new Map(),
    groupIds: new Set(),
    configuredMatches: new Set(),
    firstAt: message.sentAtMs,
    lastAt: message.sentAtMs,
    hasAnnouncement: false,
  };
  addToCluster(cluster, message);
  return cluster;
}

function rankKeywords(cluster: TopicCluster, interests: InformationAggregationConfig['interests']): string[] {
  const positive = new Set((interests.positiveKeywords || []).map(normalizeKeyword));
  const announcements = new Set((interests.announcementKeywords || []).map(normalizeKeyword));
  return [...cluster.tokenCounts.entries()]
    .filter(([token]) => token && !STOPWORDS.has(token) && !/^\d+$/.test(token))
    .sort(([leftToken, leftCount], [rightToken, rightCount]) => {
      const leftBoost = (positive.has(leftToken) ? 4 : 0) + (announcements.has(leftToken) ? 2 : 0);
      const rightBoost = (positive.has(rightToken) ? 4 : 0) + (announcements.has(rightToken) ? 2 : 0);
      return (rightCount + rightBoost) - (leftCount + leftBoost) || rightToken.length - leftToken.length;
    })
    .slice(0, 5)
    .map(([token]) => token);
}

function cleanTitleText(text: string): string {
  return normalizeWhitespace(text)
    .replace(/@[0-9]+/g, '')
    .replace(/\[(?:图片|表情|回复)\]/g, '')
    .replace(/^[：:，,。.!！?？\s]+/, '')
    .trim();
}

function truncateText(text: string, limit: number): string {
  const values = Array.from(normalizeWhitespace(text));
  return values.length <= limit ? values.join('') : `${values.slice(0, limit).join('')}…`;
}

function selectRepresentativeMessages(cluster: TopicCluster): PreparedMessage[] {
  return [...cluster.messages]
    .sort((left, right) => {
      const leftScore = (left.isAnnouncement ? 20 : 0) + Math.min(left.tokens.size, 8) + Math.min(left.message.text.length / 20, 3);
      const rightScore = (right.isAnnouncement ? 20 : 0) + Math.min(right.tokens.size, 8) + Math.min(right.message.text.length / 20, 3);
      return rightScore - leftScore || right.sentAtMs - left.sentAtMs;
    });
}

function buildTitle(cluster: TopicCluster, keywords: string[]): string {
  const representatives = selectRepresentativeMessages(cluster);
  const candidate = cleanTitleText(representatives[0]?.message.text || '');
  if (candidate && Array.from(candidate).length <= 36) return candidate;
  const firstSentence = candidate.split(/[。！？!?；;]/)[0];
  if (firstSentence && Array.from(firstSentence).length >= 4) return truncateText(firstSentence, 36);
  if (keywords.length > 0) return `${keywords.slice(0, 3).join(' · ')}相关讨论`;
  return '信息聚合新主题';
}

function buildExcerpts(cluster: TopicCluster): AggregationTopicExcerpt[] {
  const selected: PreparedMessage[] = [];
  const seenText = new Set<string>();
  for (const message of selectRepresentativeMessages(cluster)) {
    const text = cleanTitleText(message.message.text);
    if (!text || seenText.has(text)) continue;
    seenText.add(text);
    selected.push(message);
    if (selected.length >= 3) break;
  }
  return selected.map(({ message }) => ({
    messageId: message.messageId,
    groupId: message.groupId,
    groupName: message.groupName,
    senderName: message.senderName,
    text: truncateText(cleanTitleText(message.text), 88),
    sentAt: message.sentAt,
  }));
}

function topicId(cluster: TopicCluster): string {
  const first = [...cluster.messages].sort((left, right) => left.sentAtMs - right.sentAtMs)[0].message;
  return `topic-${createHash('sha1').update(`${first.groupId}|${first.messageId}`).digest('hex').slice(0, 14)}`;
}

function scoreTopic(
  cluster: TopicCluster,
  id: string,
  keywords: string[],
  groups: Map<string, InformationAggregationGroupConfig>,
  options: BuildTopicOptions,
): AggregationScoreExplanation {
  const fullText = normalizeKeyword(cluster.messages.map((item) => item.message.text).join('\n'));
  const sourcePriorities = [...cluster.groupIds].map((idValue) => clamp(groups.get(idValue)?.priority ?? 1, 0.5, 5));
  const averagePriority = sourcePriorities.reduce((sum, value) => sum + value, 0) / Math.max(1, sourcePriorities.length);
  const positiveMatches = normalizedKeywordSet(options.interests.positiveKeywords)
    .filter((keyword) => fullText.includes(keyword)).length;
  const negativeMatches = normalizedKeywordSet(options.interests.negativeKeywords)
    .filter((keyword) => fullText.includes(keyword)).length;
  const participants = new Set(cluster.messages.map((item) => `${item.message.groupId}:${item.message.senderId}`)).size;
  const ageHours = Math.max(0, (options.now.getTime() - cluster.lastAt) / 3600000);
  const recency = clamp(12 - (ageHours / 2), 0, 12);
  const learned = keywords.reduce((sum, keyword) => sum + (options.feedback.learnedKeywordWeights[keyword] || 0), 0);
  const feedback = options.feedback.topics[id]?.value;

  const factors: AggregationScoreFactor[] = [
    { id: 'base', label: '基础分', value: 8, detail: '每个可用主题的起始分' },
    {
      id: 'priority',
      label: '群优先级',
      value: (averagePriority - 1) * 8,
      detail: `来源群平均优先级 ${averagePriority.toFixed(1)}`,
    },
    {
      id: 'positive',
      label: '兴趣关键词',
      value: Math.min(positiveMatches * 18, 36),
      detail: positiveMatches > 0 ? `命中 ${positiveMatches} 个正向关键词` : '未命中正向关键词',
    },
    {
      id: 'negative',
      label: '降权关键词',
      value: -Math.min(negativeMatches * 25, 50),
      detail: negativeMatches > 0 ? `命中 ${negativeMatches} 个降权关键词` : '未命中降权关键词',
    },
    {
      id: 'announcement',
      label: '公告信号',
      value: cluster.hasAnnouncement ? 14 : 0,
      detail: cluster.hasAnnouncement ? '包含通知类关键词' : '未检测到通知类关键词',
    },
    {
      id: 'volume',
      label: '讨论热度',
      value: Math.min(Math.log2(cluster.messages.length + 1) * 7, 18),
      detail: `${cluster.messages.length} 条消息`,
    },
    {
      id: 'participants',
      label: '参与人数',
      value: Math.min(participants * 2.5, 10),
      detail: `${participants} 位参与者`,
    },
    {
      id: 'recency',
      label: '时效性',
      value: recency,
      detail: ageHours < 0.1 ? '刚刚发生' : `距最后消息 ${ageHours.toFixed(1)} 小时`,
    },
    {
      id: 'learned',
      label: '学习权重',
      value: clamp(learned * 6, -24, 24),
      detail: learned === 0 ? '暂无已学习关键词影响' : `关键词累计权重 ${learned > 0 ? '+' : ''}${learned}`,
    },
    {
      id: 'feedback',
      label: '主题反馈',
      value: feedback === 'interested' ? 35 : feedback === 'ignored' ? -100 : 0,
      detail: feedback === 'interested' ? '已标记感兴趣' : feedback === 'ignored' ? '已标记忽略' : '尚未反馈',
    },
  ];
  const rawScore = factors.reduce((sum, factor) => sum + factor.value, 0);
  return {
    rawScore: Math.round(rawScore * 10) / 10,
    finalScore: Math.round(clamp(rawScore, 0, 100)),
    factors: factors.map((factor) => ({ ...factor, value: Math.round(factor.value * 10) / 10 })),
  };
}

function buildTopic(
  cluster: TopicCluster,
  groups: Map<string, InformationAggregationGroupConfig>,
  options: BuildTopicOptions,
): AggregatedTopic {
  const id = topicId(cluster);
  const keywords = rankKeywords(cluster, options.interests);
  const excerpts = buildExcerpts(cluster);
  const sourceCounts = new Map<string, number>();
  for (const item of cluster.messages) {
    sourceCounts.set(item.message.groupId, (sourceCounts.get(item.message.groupId) || 0) + 1);
  }
  const sources: AggregationTopicSource[] = [...sourceCounts.entries()]
    .map(([groupId, messageCount]) => ({
      groupId,
      groupName: groups.get(groupId)?.name || cluster.messages.find((item) => item.message.groupId === groupId)?.message.groupName || `群 ${groupId}`,
      messageCount,
    }))
    .sort((left, right) => right.messageCount - left.messageCount);
  const scoreExplanation = scoreTopic(cluster, id, keywords, groups, options);
  options.onScore?.(id, scoreExplanation);
  const interestScore = scoreExplanation.finalScore;
  const feedback = options.feedback.topics[id]?.value || null;

  return {
    id,
    title: buildTitle(cluster, keywords),
    summary: excerpts.map((excerpt) => `${excerpt.senderName}：${excerpt.text}`),
    keywords,
    sources,
    excerpts,
    messageCount: cluster.messages.length,
    participantCount: new Set(cluster.messages.map((item) => `${item.message.groupId}:${item.message.senderId}`)).size,
    firstMessageAt: new Date(cluster.firstAt).toISOString(),
    lastMessageAt: new Date(cluster.lastAt).toISOString(),
    interestScore,
    interestLevel: interestScore >= 65 ? 'high' : interestScore >= 35 ? 'medium' : 'low',
    feedback,
  };
}

export function buildAggregatedTopics(
  messages: NormalizedGroupMessage[],
  groupConfigs: InformationAggregationGroupConfig[],
  options: BuildTopicOptions,
): AggregatedTopic[] {
  const groups = new Map(groupConfigs.map((group) => [String(group.id), group]));
  const allConfiguredKeywords = configuredKeywords(options.interests);
  const announcements = (options.interests.announcementKeywords || []).map(normalizeKeyword).filter(Boolean);
  const prepared = messages
    .map((message): PreparedMessage | null => {
      const sentAtMs = new Date(message.sentAt).getTime();
      if (!Number.isFinite(sentAtMs) || !message.text || MEDIA_ONLY_PATTERN.test(message.text)) return null;
      const normalizedText = normalizeKeyword(message.text);
      const matches = new Set(allConfiguredKeywords.filter((keyword) => normalizedText.includes(keyword)));
      const tokens = new Set(tokenizeAggregationText(message.text, allConfiguredKeywords));
      return {
        message,
        tokens,
        configuredMatches: matches,
        isAnnouncement: announcements.some((keyword) => normalizedText.includes(keyword)),
        sentAtMs,
      };
    })
    .filter((value): value is PreparedMessage => Boolean(value))
    .sort((left, right) => left.sentAtMs - right.sentAtMs);

  const clusters: TopicCluster[] = [];
  const windowMs = clamp(options.topicWindowMinutes, 10, 1440) * 60 * 1000;
  for (const message of prepared) {
    let selected: TopicCluster | undefined;
    let bestScore = -1;
    for (let index = clusters.length - 1; index >= 0; index -= 1) {
      const cluster = clusters[index];
      if (message.sentAtMs - cluster.lastAt > windowMs) break;
      const score = shouldJoinCluster(message, cluster, windowMs);
      if (score > bestScore) {
        bestScore = score;
        selected = cluster;
      }
    }
    if (selected && bestScore >= 0) addToCluster(selected, message);
    else clusters.push(createCluster(message));
  }

  return clusters
    .map((cluster) => buildTopic(cluster, groups, options))
    .sort((left, right) => right.interestScore - left.interestScore
      || new Date(right.lastMessageAt).getTime() - new Date(left.lastMessageAt).getTime())
    .slice(0, clamp(options.maxTopics, 1, 100));
}

export function updateAggregationFeedback(
  current: AggregationFeedbackState,
  topic: AggregatedTopic,
  next: 'interested' | 'ignored' | 'clear',
  now = new Date(),
): AggregationFeedbackState {
  const topics = { ...current.topics };
  const learnedKeywordWeights = { ...current.learnedKeywordWeights };
  const previous = topics[topic.id]?.value || null;
  const previousValue = previous === 'interested' ? 1 : previous === 'ignored' ? -1 : 0;
  const nextValue = next === 'interested' ? 1 : next === 'ignored' ? -1 : 0;
  const delta = nextValue - previousValue;

  for (const keyword of topic.keywords.slice(0, 5)) {
    const updated = clamp((learnedKeywordWeights[keyword] || 0) + delta, -5, 5);
    if (updated === 0) delete learnedKeywordWeights[keyword];
    else learnedKeywordWeights[keyword] = updated;
  }

  if (next === 'clear') delete topics[topic.id];
  else topics[topic.id] = { value: next, updatedAt: now.toISOString() };
  return { topics, learnedKeywordWeights };
}
