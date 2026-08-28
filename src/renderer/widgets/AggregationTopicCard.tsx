import React from 'react';
import type { AggregatedTopic } from '../../shared/types';

interface Props {
  topic: AggregatedTopic;
  showSummary: boolean;
  pending: boolean;
  actionPending: boolean;
  onFeedback: (topic: AggregatedTopic, feedback: 'interested' | 'ignored' | 'clear') => void;
  onCreateAction: (topic: AggregatedTopic) => void;
}

function relativeTime(value: string): string {
  const time = new Date(value).getTime();
  const diffMinutes = Math.max(0, Math.floor((Date.now() - time) / 60000));
  if (diffMinutes < 1) return '刚刚';
  if (diffMinutes < 60) return `${diffMinutes} 分钟前`;
  if (diffMinutes < 24 * 60) return `${Math.floor(diffMinutes / 60)} 小时前`;
  return new Date(value).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

function interestLabel(topic: AggregatedTopic): string {
  if (topic.feedback === 'interested') return '已关注';
  if (topic.feedback === 'ignored') return '已忽略';
  if (topic.interestLevel === 'high') return '高相关';
  if (topic.interestLevel === 'medium') return '可关注';
  return '一般';
}

function AggregationTopicCard({ topic, showSummary, pending, actionPending, onFeedback, onCreateAction }: Props) {
  const interested = topic.feedback === 'interested';
  const ignored = topic.feedback === 'ignored';

  return (
    <article className={`aggregation-topic level-${topic.interestLevel}${ignored ? ' is-ignored' : ''}`}>
      <header className="aggregation-topic-header">
        <div className="aggregation-topic-heading">
          <span className="aggregation-score" aria-label={`兴趣分 ${topic.interestScore}`}>{topic.interestScore}</span>
          <h3>{topic.title}</h3>
        </div>
        <span className="aggregation-interest-label">{interestLabel(topic)}</span>
      </header>

      <div className="aggregation-topic-meta">
        <span>{topic.messageCount} 条 · {topic.participantCount} 人</span>
        <time dateTime={topic.lastMessageAt}>{relativeTime(topic.lastMessageAt)}</time>
        <span className="aggregation-source-names">{topic.sources.map((source) => source.groupName).join(' / ')}</span>
      </div>

      {showSummary && topic.summary.length > 0 && (
        <ul className="aggregation-summary" aria-label="主题摘要">
          {topic.summary.slice(0, 3).map((line, index) => <li key={`${topic.id}-${index}`}>{line}</li>)}
        </ul>
      )}

      <footer className="aggregation-topic-footer">
        <div className="aggregation-keywords" aria-label="主题关键词">
          {topic.keywords.slice(0, 4).map((keyword) => <span key={keyword}>{keyword}</span>)}
        </div>
        <div className="aggregation-feedback" role="group" aria-label="主题操作">
          <button type="button" disabled={actionPending} onClick={() => onCreateAction(topic)}>
            {actionPending ? '保存中' : '转行动'}
          </button>
          <button
            type="button"
            aria-pressed={interested}
            disabled={pending}
            onClick={() => onFeedback(topic, interested ? 'clear' : 'interested')}
          >
            {interested ? '取消关注' : '关注'}
          </button>
          <button
            type="button"
            aria-pressed={ignored}
            disabled={pending}
            onClick={() => onFeedback(topic, ignored ? 'clear' : 'ignored')}
          >
            {ignored ? '撤销忽略' : '忽略'}
          </button>
        </div>
      </footer>
    </article>
  );
}

export default AggregationTopicCard;
