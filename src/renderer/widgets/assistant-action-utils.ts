import type {
  AggregatedTopic,
  AssistantActionPriority,
  AssistantActionSource,
  CreateAssistantActionRequest,
} from '../../shared/types';

function priorityFromScore(score: number): AssistantActionPriority {
  if (score >= 70) return 'high';
  if (score >= 40) return 'medium';
  return 'low';
}

export function actionRequestFromTopic(
  topic: AggregatedTopic,
  source: Extract<AssistantActionSource, 'aggregation' | 'aggregation-simulation'>,
  sourceLabel?: string,
): CreateAssistantActionRequest {
  const groupNames = topic.sources.map((item) => item.groupName).filter(Boolean).join(' / ');
  const notes = [
    ...topic.summary.slice(0, 3),
    topic.keywords.length > 0 ? `关键词：${topic.keywords.slice(0, 6).join('、')}` : '',
  ].filter(Boolean).join('\n');
  return {
    title: topic.title,
    notes,
    priority: priorityFromScore(topic.interestScore),
    source,
    sourceId: topic.id,
    sourceLabel: sourceLabel || groupNames || '信息聚合',
  };
}
