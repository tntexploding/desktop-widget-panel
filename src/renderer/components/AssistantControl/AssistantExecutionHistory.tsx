import React from 'react';
import type { AssistantExecutionRecord } from '../../../shared/types';

const OPERATION_LABELS: Record<AssistantExecutionRecord['operation'], string> = {
  'complete-action': '完成行动',
  'open-action-target': '打开行动目标',
  'show-source': '定位来源',
  'open-codex': '打开 Codex',
  'open-entertainment': '打开娱乐入口',
};

function executionTime(value: string): string {
  const date = new Date(value);
  const now = new Date();
  const elapsedMinutes = Math.max(0, Math.floor((now.getTime() - date.getTime()) / 60_000));
  if (elapsedMinutes < 1) return '刚刚';
  if (elapsedMinutes < 60) return `${elapsedMinutes} 分钟前`;
  if (elapsedMinutes < 24 * 60) return `${Math.floor(elapsedMinutes / 60)} 小时前`;
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
}

function AssistantExecutionHistory({ records }: { records: AssistantExecutionRecord[] }) {
  return (
    <details className="assistant-execution-history">
      <summary>
        <span><strong>最近执行</strong><small>仅记录动作类型、来源 ID、时间与结果</small></span>
        <span>{records.length} 条</span>
      </summary>
      {records.length > 0 ? (
        <ol>
          {records.slice(0, 8).map((record) => (
            <li key={record.id} className={record.status === 'success' ? 'is-success' : 'is-failed'}>
              <span className="assistant-execution-state">{record.status === 'success' ? '完成' : '失败'}</span>
              <strong>{OPERATION_LABELS[record.operation]}</strong>
              <small>{[record.source === 'agenda' ? '日程' : record.source === 'action' ? '行动' : '', executionTime(record.occurredAt)].filter(Boolean).join(' · ')}</small>
            </li>
          ))}
        </ol>
      ) : (
        <div className="assistant-execution-empty" role="status">还没有执行记录。</div>
      )}
    </details>
  );
}

export default AssistantExecutionHistory;
