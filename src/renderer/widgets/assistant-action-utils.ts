import type {
  AggregatedTopic,
  AssistantActionSource,
  CreateAssistantActionRequest,
} from '../../shared/types';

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
    priorityScore: topic.interestScore,
    source,
    sourceId: topic.id,
    sourceLabel: sourceLabel || groupNames || '信息聚合',
  };
}
