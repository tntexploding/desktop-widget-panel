import { useState } from 'react';
import type { AggregatedTopic, AggregationFeedback, AggregationSnapshot } from '../../shared/types';
import { BellIcon, CheckIcon, ClockIcon, WarningIcon } from './icons';

interface MonitoringPanelProps {
  error: string;
  snapshot: AggregationSnapshot | null;
  onCreateAction: (topic: AggregatedTopic) => Promise<boolean>;
  onFeedback: (
    topicId: string,
    feedback: Exclude<AggregationFeedback, null> | 'clear',
  ) => Promise<boolean>;
  onRefresh: () => Promise<boolean>;
}

const STATE_LABELS: Record<AggregationSnapshot['state'], string> = {
  unconfigured: '等待配置',
  waiting_for_bot: '等待来源',
  syncing: '正在同步',
  ready: '监控已就绪',
  error: '同步异常',
};

function lastAttemptLabel(value?: string): string {
  if (!value) return '尚未尝试';
  return `尝试于 ${new Date(value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

function MonitoringPanel({
  error,
  snapshot,
  onCreateAction,
  onFeedback,
  onRefresh,
}: MonitoringPanelProps) {
  const [pending, setPending] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    await onRefresh();
    setRefreshing(false);
  };

  const mutateTopic = async (key: string, operation: () => Promise<boolean>) => {
    setPending(key);
    await operation();
    setPending('');
  };

  return (
    <div className="monitoring-panel" aria-busy={refreshing || Boolean(pending)}>
      <div className="panel-intro">
        <BellIcon />
        <div>
          <h1>信息监控</h1>
          <p>关注的信息会在这里汇总，不直接打断当前工作。</p>
        </div>
      </div>

      <div className={`monitoring-status state-${error ? 'error' : snapshot?.state || 'syncing'}`}>
        <span className="monitoring-state-icon" aria-hidden="true">
          {error || snapshot?.state === 'error' ? (
            <WarningIcon />
          ) : snapshot?.state === 'syncing' ? (
            <ClockIcon />
          ) : (
            <CheckIcon />
          )}
        </span>
        <div>
          <strong>
            {error ? '读取失败' : snapshot ? STATE_LABELS[snapshot.state] : '正在读取'}
          </strong>
          <span>{lastAttemptLabel(snapshot?.stats.lastSyncAt)}</span>
        </div>
        <button
          disabled={
            refreshing ||
            !snapshot ||
            snapshot.state === 'unconfigured' ||
            snapshot.state === 'waiting_for_bot'
          }
          onClick={() => void refresh()}
          type="button"
        >
          {refreshing ? '同步中…' : '刷新'}
        </button>
      </div>

      {(error || snapshot?.message) && (
        <div
          className={
            error || snapshot?.state === 'error'
              ? 'critical-message monitoring-message'
              : 'info-message monitoring-message'
          }
          role={error || snapshot?.state === 'error' ? 'alert' : 'status'}
        >
          {error || snapshot?.message}
        </div>
      )}

      {!snapshot && !error ? (
        <div
          aria-busy="true"
          aria-label="正在读取信息监控"
          className="expanded-loading"
          role="status"
        >
          <span />
          <span />
          <span />
        </div>
      ) : !error && (snapshot?.topics.length || 0) > 0 ? (
        <div className="topic-list" aria-label="监控主题">
          {snapshot?.topics.slice(0, 8).map((topic) => (
            <article className={`topic-row interest-${topic.interestLevel}`} key={topic.id}>
              <header>
                <strong>{topic.title}</strong>
                <span>{topic.sources.map((source) => source.groupName).join('、')}</span>
              </header>
              {topic.summary.slice(0, 2).map((line) => (
                <p key={line}>{line}</p>
              ))}
              <div className="topic-meta">
                <span>{topic.messageCount} 条内容</span>
                <span>兴趣度 {Math.round(topic.interestScore)}</span>
              </div>
              <footer>
                <button
                  aria-pressed={topic.feedback === 'interested'}
                  disabled={Boolean(pending)}
                  onClick={() =>
                    void mutateTopic(topic.id, () =>
                      onFeedback(
                        topic.id,
                        topic.feedback === 'interested' ? 'clear' : 'interested',
                      ),
                    )
                  }
                  type="button"
                >
                  感兴趣
                </button>
                <button
                  aria-pressed={topic.feedback === 'ignored'}
                  disabled={Boolean(pending)}
                  onClick={() =>
                    void mutateTopic(topic.id, () =>
                      onFeedback(topic.id, topic.feedback === 'ignored' ? 'clear' : 'ignored'),
                    )
                  }
                  type="button"
                >
                  忽略
                </button>
                <button
                  disabled={Boolean(pending)}
                  onClick={() => void mutateTopic(topic.id, () => onCreateAction(topic))}
                  type="button"
                >
                  转为事项
                </button>
              </footer>
            </article>
          ))}
        </div>
      ) : !error ? (
        <div className="panel-empty" role="status">
          <strong>{snapshot?.state === 'unconfigured' ? '尚未配置来源' : '暂时没有新主题'}</strong>
          <span>
            {snapshot?.state === 'unconfigured'
              ? '配置来源后，汇总内容会出现在这里。'
              : '普通更新会保持安静，有内容时再局部提示。'}
          </span>
        </div>
      ) : null}

      {snapshot && snapshot.groups.length > 0 && (
        <div className="monitoring-footer">
          {snapshot.stats.activeGroups} 个活跃来源 · {snapshot.stats.retainedMessages} 条本地记录
        </div>
      )}
    </div>
  );
}

export default MonitoringPanel;
