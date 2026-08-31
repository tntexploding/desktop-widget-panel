import React from 'react';
import type { AssistantAction } from '../../shared/types';

const PRIORITY_LABELS = { high: '高优先', medium: '中优先', low: '低优先' } as const;

function sourceLabel(action: AssistantAction): string {
  if (action.sourceLabel) return action.sourceLabel;
  if (action.source === 'aggregation') return '群聊聚合';
  if (action.source === 'aggregation-simulation') return '聚合实验室';
  return '手动记录';
}

function dateLabel(value: string, canBeOverdue: boolean): { text: string; overdue: boolean } {
  const date = new Date(value);
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const sameDay = (left: Date, right: Date) => left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth() && left.getDate() === right.getDate();
  const prefix = sameDay(date, now) ? '今天' : sameDay(date, tomorrow)
    ? '明天' : date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
  const overdue = canBeOverdue && date.getTime() < now.getTime();
  return {
    text: `${overdue ? '已逾期 · ' : ''}${prefix} ${date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
    overdue,
  };
}

function AssistantActionItem({ action, busy, focused, onComplete, onRestore, onPlanTomorrow, onAddToCalendar, onOpen }: {
  action: AssistantAction;
  busy: boolean;
  focused: boolean;
  onComplete: (action: AssistantAction) => void;
  onRestore: (action: AssistantAction) => void;
  onPlanTomorrow: (action: AssistantAction) => void;
  onAddToCalendar: (action: AssistantAction) => void;
  onOpen: (action: AssistantAction) => void;
}) {
  const due = action.dueAt ? dateLabel(action.dueAt, action.status === 'open') : null;
  return (
    <article
      role="listitem"
      className={`assistant-action-item priority-${action.priority}${action.status === 'done' ? ' is-done' : ''}${focused ? ' is-assistant-focused' : ''}`}
      data-assistant-action-id={action.id}
      tabIndex={-1}
    >
      <div className="assistant-action-item-copy">
        <header>
          <span className="assistant-action-priority">{PRIORITY_LABELS[action.priority]}</span>
          <h3>{action.title}</h3>
        </header>
        {action.notes && <p>{action.notes}</p>}
        <div className="assistant-action-meta">
          <span>{sourceLabel(action)}</span>
          {due && <time className={due.overdue ? 'is-overdue' : ''} dateTime={action.dueAt}>{due.text}</time>}
          {!due && action.status === 'open' && <span>未安排时间</span>}
          {action.completedAt && <time dateTime={action.completedAt}>完成于 {new Date(action.completedAt).toLocaleDateString('zh-CN')}</time>}
        </div>
      </div>
      <footer className="assistant-action-item-controls" aria-label={`${action.title} 的操作`}>
        {action.status === 'done' ? (
          <button type="button" disabled={busy} onClick={() => onRestore(action)}>恢复</button>
        ) : (
          <>
            {action.target && <button type="button" disabled={busy} onClick={() => onOpen(action)}>打开</button>}
            {action.dueAt ? (
              <button type="button" disabled={busy} onClick={() => onAddToCalendar(action)}>加入日程</button>
            ) : (
              <button type="button" disabled={busy} onClick={() => onPlanTomorrow(action)}>明早</button>
            )}
            <button type="button" className="is-complete" disabled={busy} onClick={() => onComplete(action)}>完成</button>
          </>
        )}
      </footer>
    </article>
  );
}

export default AssistantActionItem;
