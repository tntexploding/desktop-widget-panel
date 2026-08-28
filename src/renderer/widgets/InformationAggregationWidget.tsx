import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AggregatedTopic,
  AggregationSnapshot,
  AggregationSnapshotOptions,
  WidgetSettings,
} from '../../shared/types';
import AggregationTopicCard from './AggregationTopicCard';
import { actionRequestFromTopic } from './assistant-action-utils';
import './InformationAggregationWidget.css';

interface AggregationWidgetSettings extends WidgetSettings {
  topicCount?: number;
  minimumScore?: number;
  showSummary?: boolean;
  showIgnored?: boolean;
}

function stateLabel(snapshot: AggregationSnapshot | null): string {
  switch (snapshot?.state) {
    case 'unconfigured': return '等待配置';
    case 'waiting_for_bot': return '等待 Bot';
    case 'syncing': return '正在同步';
    case 'ready': return '本地聚合就绪';
    case 'error': return '同步异常';
    default: return '正在读取';
  }
}

function formatLastSync(value?: string): string {
  if (!value) return '尚未同步';
  return `更新于 ${new Date(value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
}

function InformationAggregationWidget({ settings }: { settings?: AggregationWidgetSettings }) {
  const topicCount = Math.max(1, Math.min(12, settings?.topicCount ?? 6));
  const minimumScore = Math.max(0, Math.min(100, settings?.minimumScore ?? 20));
  const showSummary = settings?.showSummary !== false;
  const showIgnored = Boolean(settings?.showIgnored);
  const options = useMemo<AggregationSnapshotOptions>(() => ({
    limit: 30,
    minimumScore: 0,
    includeIgnored: true,
  }), []);
  const [snapshot, setSnapshot] = useState<AggregationSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pendingTopic, setPendingTopic] = useState('');
  const [pendingAction, setPendingAction] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadSnapshot = useCallback(async (force = false) => {
    if (!window.electronAPI?.getAggregationSnapshot) {
      setError('信息聚合仅在桌面应用中可用');
      setLoading(false);
      return;
    }
    if (force) setRefreshing(true);
    try {
      const result = force
        ? await window.electronAPI.refreshAggregation(options)
        : await window.electronAPI.getAggregationSnapshot(options);
      setSnapshot(result);
      setError('');
    } catch (loadError: any) {
      setError(loadError?.message || '读取聚合信息失败');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [options]);

  useEffect(() => {
    void loadSnapshot();
    const unsubscribe = window.electronAPI?.onAggregationSnapshot?.((nextSnapshot) => {
      setSnapshot(nextSnapshot);
      setLoading(false);
    });
    return () => unsubscribe?.();
  }, [loadSnapshot]);

  const visibleTopics = useMemo(() => (snapshot?.topics || [])
    .filter((topic) => topic.interestScore >= minimumScore)
    .filter((topic) => showIgnored || topic.feedback !== 'ignored')
    .slice(0, topicCount), [snapshot, minimumScore, showIgnored, topicCount]);

  const setFeedback = async (topic: AggregatedTopic, feedback: 'interested' | 'ignored' | 'clear') => {
    if (!window.electronAPI?.setAggregationFeedback) return;
    setPendingTopic(topic.id);
    setError('');
    try {
      const result = await window.electronAPI.setAggregationFeedback({
        topicId: topic.id,
        feedback,
        ...options,
      });
      setSnapshot(result);
    } catch (feedbackError: any) {
      setError(feedbackError?.message || '保存兴趣反馈失败');
    } finally {
      setPendingTopic('');
    }
  };

  const createAction = async (topic: AggregatedTopic) => {
    if (!window.electronAPI?.createAssistantAction) return;
    setPendingAction(topic.id);
    setError('');
    setNotice('');
    try {
      const result = await window.electronAPI.createAssistantAction(actionRequestFromTopic(topic, 'aggregation'));
      setNotice(result.created === false ? '该主题已经在行动收件箱中。' : '主题已转为本地行动。');
    } catch (actionError: any) {
      setError(actionError?.message || '主题转为行动失败');
    } finally {
      setPendingAction('');
    }
  };

  const requestBot = async () => {
    if (!window.electronAPI?.switchQQRuntime) return;
    setError('');
    try {
      const result = await window.electronAPI.switchQQRuntime({ target: 'bot' });
      if (!result.success) {
        setError(result.requiresForce
          ? '个人 QQ 未正常退出，请在 QQ 磁贴中确认强制切换。'
          : (result.error || '切换到 Bot 失败'));
      }
    } catch (switchError: any) {
      setError(switchError?.message || '切换到 Bot 失败');
    }
  };

  if (loading) {
    return (
      <div className="aggregation-widget aggregation-loading" aria-busy="true" aria-label="正在读取群聊聚合">
        <div className="aggregation-skeleton short" />
        <div className="aggregation-skeleton" />
        <div className="aggregation-skeleton" />
      </div>
    );
  }

  return (
    <section className="aggregation-widget" aria-label="QQ 群信息聚合" aria-live="polite" aria-busy={refreshing}>
      <div className="aggregation-toolbar">
        <div className="aggregation-state">
          <span className={`aggregation-state-dot state-${snapshot?.state || 'error'}`} aria-hidden="true" />
          <span>{stateLabel(snapshot)}</span>
          {snapshot?.stats.newMessagesInLastSync ? <strong>+{snapshot.stats.newMessagesInLastSync}</strong> : null}
        </div>
        <span className="aggregation-sync-time">{formatLastSync(snapshot?.stats.lastSyncAt)}</span>
        {snapshot?.state === 'waiting_for_bot' ? (
          <button type="button" className="aggregation-toolbar-button" onClick={() => void requestBot()}>切到 Bot</button>
        ) : (
          <button
            type="button"
            className="aggregation-toolbar-button"
            disabled={refreshing || snapshot?.state === 'unconfigured'}
            onClick={() => void loadSnapshot(true)}
          >
            {refreshing ? '同步中' : '刷新'}
          </button>
        )}
      </div>

      {(error || notice || snapshot?.message) && (
        <div className={`aggregation-notice${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>
          {error || notice || snapshot?.message}
        </div>
      )}

      {visibleTopics.length > 0 ? (
        <div className="aggregation-topic-list">
          {visibleTopics.map((topic) => (
            <AggregationTopicCard
              key={topic.id}
              topic={topic}
              showSummary={showSummary}
              pending={pendingTopic === topic.id}
              actionPending={pendingAction === topic.id}
              onFeedback={(current, feedback) => void setFeedback(current, feedback)}
              onCreateAction={(current) => void createAction(current)}
            />
          ))}
        </div>
      ) : (
        <div className="aggregation-empty" role="status">
          <strong>{snapshot?.state === 'unconfigured' ? '还没有关注群' : '暂时没有符合条件的主题'}</strong>
          <span>
            {snapshot?.state === 'unconfigured'
              ? '填写群号后，切换到 Bot 即会自动采集。'
              : `已保留 ${snapshot?.stats.retainedMessages || 0} 条本地消息，可降低兴趣分门槛查看更多。`}
          </span>
        </div>
      )}

      {snapshot && snapshot.groups.length > 0 && (
        <div className="aggregation-footer-status">
          {snapshot.stats.activeGroups} 个关注群 · {snapshot.stats.retainedMessages} 条本地消息
        </div>
      )}
    </section>
  );
}

export default InformationAggregationWidget;
