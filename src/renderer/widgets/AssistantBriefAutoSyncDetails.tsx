import React from 'react';
import type {
  AssistantBriefAutoSyncEvent,
  AssistantBriefAutoSyncState,
  AssistantBriefAutoSyncStatus,
} from '../../shared/types';

const STATE_LABELS: Record<AssistantBriefAutoSyncState, string> = {
  disabled: '自动同步关闭',
  paused: '自动同步已暂停',
  blocked: '等待中继配置',
  idle: '自动同步待命',
  checking: '检查本地变化',
  syncing: '自动同步中',
  'waiting-network': '等待网络恢复',
  'waiting-power': '电池供电时暂停',
  'retry-wait': '等待自动重试',
};

const RESULT_LABELS: Record<AssistantBriefAutoSyncEvent['result'], string> = {
  published: '同步成功',
  failed: '同步失败',
  'deferred-network': '网络不可用，已延后',
  'deferred-power': '电池供电，已延后',
  paused: '自动同步已暂停',
  resumed: '自动同步已恢复',
};

const TRIGGER_LABELS: Record<AssistantBriefAutoSyncEvent['trigger'], string> = {
  startup: '启动',
  schedule: '定时',
  change: '内容变化',
  retry: '重试',
  manual: '手动',
};

const ERROR_LABELS: Record<string, string> = {
  authentication: '凭据被拒绝',
  busy: '发布器忙碌',
  conflict: '版本冲突',
  network: '网络失败',
  snapshot: '生成简报失败',
  storage: '本地队列不可写',
  timeout: '请求超时',
  validation: '安全契约校验失败',
  unknown: '未知错误',
};

function clockLabel(value?: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function nextRunLabel(status: AssistantBriefAutoSyncStatus): string {
  if (status.state === 'retry-wait' && status.nextRetryAt) return `重试 ${clockLabel(status.nextRetryAt)}`;
  if (status.nextCheckAt) return `检查 ${clockLabel(status.nextCheckAt)}`;
  return `${Math.round(status.checkIntervalMs / 1000)} 秒检查`;
}

function eventLabel(event: AssistantBriefAutoSyncEvent): string {
  const revision = event.revision ? ` · R${event.revision}` : '';
  const error = event.errorCode ? ` · ${ERROR_LABELS[event.errorCode] || '已记录错误'}` : '';
  return `${RESULT_LABELS[event.result]}${revision}${error}`;
}

function AssistantBriefAutoSyncDetails({ status }: { status: AssistantBriefAutoSyncStatus | null }) {
  if (!status?.enabled) return null;
  return (
    <details className={`assistant-brief-auto-details auto-${status.state}`}>
      <summary>
        <span aria-hidden="true">AUTO</span>
        <strong role="status">{STATE_LABELS[status.state]}</strong>
        <small>{nextRunLabel(status)}</small>
      </summary>
      <div className="assistant-brief-auto-body">
        <p>
          仅在显示内容变化时上传；离线时等待
          {status.pauseOnBattery ? '，电池供电时暂停' : ''}。连续失败 {status.consecutiveFailures} 次。
        </p>
        <h3>最近同步记录</h3>
        {status.history.length > 0 ? (
          <ol aria-label="最近同步记录">
            {status.history.slice(0, 6).map((event, index) => (
              <li key={`${event.at}-${event.result}-${index}`}>
                <time dateTime={event.at}>{clockLabel(event.at)}</time>
                <span>{eventLabel(event)}</span>
                <small>{TRIGGER_LABELS[event.trigger]}</small>
              </li>
            ))}
          </ol>
        ) : (
          <p className="assistant-brief-auto-empty" role="status">尚无同步记录；首次内容检查后会显示结果。</p>
        )}
      </div>
    </details>
  );
}

export { STATE_LABELS as ASSISTANT_BRIEF_AUTO_STATE_LABELS };
export default AssistantBriefAutoSyncDetails;
