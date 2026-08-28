import React from 'react';
import type {
  AggregationSimulationResult,
  AggregationSimulationTopic,
} from '../../shared/types';

function signed(value: number): string {
  return `${value > 0 ? '+' : ''}${value}`;
}

function AggregationLabResults({ result, selectedId, busy, actionBusy, onSelect, onFeedback, onCreateAction, onResetLearning, onExport }: {
  result: AggregationSimulationResult | null;
  selectedId: string;
  busy: boolean;
  actionBusy: boolean;
  onSelect: (topicId: string) => void;
  onFeedback: (topic: AggregationSimulationTopic, feedback: 'interested' | 'ignored' | 'clear') => void;
  onCreateAction: (topic: AggregationSimulationTopic) => void;
  onResetLearning: () => void;
  onExport: () => void;
}) {
  if (!result) {
    return (
      <section className="aggregation-lab-results aggregation-lab-empty" aria-label="模拟结果">
        <strong>等待本地计算</strong>
        <span>载入样例或粘贴消息后运行模拟。</span>
      </section>
    );
  }
  const selected = result.topics.find((topic) => topic.id === selectedId) || result.topics[0];
  return (
    <section className="aggregation-lab-results" aria-labelledby="aggregation-lab-results-title" aria-busy={busy}>
      <div className="aggregation-lab-panel-heading">
        <div>
          <span>OUTPUT / LOCAL</span>
          <strong id="aggregation-lab-results-title">{result.topics.length} 个主题</strong>
        </div>
        <span>{result.messageCount} 消息 · 0 请求</span>
      </div>
      {result.warnings.length > 0 && <div className="aggregation-lab-warning">{result.warnings[0]}</div>}
      {result.topics.length === 0 ? (
        <div className="aggregation-lab-empty" role="status">
          <strong>没有形成主题</strong>
          <span>检查输入格式，或增加带正文的消息。</span>
        </div>
      ) : (
        <div className="aggregation-lab-output-grid">
          <ol className="aggregation-lab-topic-list" aria-label="模拟主题">
            {result.topics.map((topic, index) => (
              <li key={topic.id}>
                <button type="button" aria-current={selected?.id === topic.id} onClick={() => onSelect(topic.id)}>
                  <span className="aggregation-lab-rank">{String(index + 1).padStart(2, '0')}</span>
                  <span className="aggregation-lab-topic-copy">
                    <strong>{topic.title}</strong>
                    <small>{topic.messageCount} 条 · {topic.participantCount} 人 · {topic.sources.map((source) => source.groupName).join(' / ')}</small>
                  </span>
                  <em>{topic.interestScore}</em>
                </button>
              </li>
            ))}
          </ol>

          {selected && (
            <article className="aggregation-lab-detail" aria-label={`${selected.title} 评分解释`}>
              <header>
                <div>
                  <span>SCORE TRACE</span>
                  <strong>{selected.title}</strong>
                </div>
                <b>{selected.interestScore}<small>/100</small></b>
              </header>
              <div className="aggregation-lab-feedback" role="group" aria-label="模拟主题操作">
                <button
                  type="button"
                  disabled={busy || actionBusy}
                  onClick={() => onCreateAction(selected)}
                >{actionBusy ? '保存中' : '转为行动'}</button>
                <button
                  type="button"
                  aria-pressed={selected.feedback === 'interested'}
                  disabled={busy}
                  onClick={() => onFeedback(selected, selected.feedback === 'interested' ? 'clear' : 'interested')}
                >感兴趣</button>
                <button
                  type="button"
                  aria-pressed={selected.feedback === 'ignored'}
                  disabled={busy}
                  onClick={() => onFeedback(selected, selected.feedback === 'ignored' ? 'clear' : 'ignored')}
                >忽略</button>
              </div>
              <ul className="aggregation-score-factors">
                {selected.scoreExplanation.factors.map((factor) => (
                  <li key={factor.id} className={factor.value < 0 ? 'is-negative' : factor.value > 0 ? 'is-positive' : ''}>
                    <div><span>{factor.label}</span><strong>{signed(factor.value)}</strong></div>
                    <div className="aggregation-factor-track"><i style={{ '--factor-size': `${Math.min(100, Math.abs(factor.value) * 2.5)}%` } as React.CSSProperties} /></div>
                    <small>{factor.detail}</small>
                  </li>
                ))}
              </ul>
              <div className="aggregation-lab-excerpts">
                <span>聚类边界 / {selected.firstMessageAt.slice(11, 16)}–{selected.lastMessageAt.slice(11, 16)}</span>
                {selected.excerpts.map((excerpt) => <p key={`${excerpt.groupId}-${excerpt.messageId}`}><b>{excerpt.senderName}</b>{excerpt.text}</p>)}
              </div>
            </article>
          )}
        </div>
      )}
      <footer className="aggregation-lab-results-footer">
        <div className="aggregation-learned-keywords" aria-label="已学习关键词">
          <span>学习权重</span>
          {result.learnedKeywords.length === 0 ? <em>暂无</em> : result.learnedKeywords.slice(0, 5).map((item) => <b key={item.keyword}>{item.keyword} {signed(item.weight)}</b>)}
        </div>
        <button type="button" disabled={busy || result.learnedKeywords.length === 0} onClick={onResetLearning}>重置学习</button>
        <button type="button" onClick={onExport}>导出</button>
      </footer>
    </section>
  );
}

export default AggregationLabResults;
