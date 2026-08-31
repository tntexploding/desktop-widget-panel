import React from 'react';
import type { AssistantReminderAction, AssistantReminderItem } from '../../../shared/types';

interface AssistantReminderListProps {
  pending: AssistantReminderItem[];
  recent: AssistantReminderItem[];
  defaultSnoozeMinutes: number;
  busyId: string;
  onSnooze: (item: AssistantReminderItem) => void;
  onDismiss: (item: AssistantReminderItem) => void;
  onExecute: (item: AssistantReminderItem, action: AssistantReminderAction) => void;
}

function reminderStatus(item: AssistantReminderItem): string {
  if (item.status === 'due') return '现在提醒';
  if (item.status === 'snoozed' && item.snoozedUntil) {
    return `稍后至 ${new Date(item.snoozedUntil).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
  }
  if (item.status === 'delivered') return '已通知';
  return '已排程';
}

function ReminderRow({
  item,
  busy,
  defaultSnoozeMinutes,
  onSnooze,
  onDismiss,
  onExecute,
}: {
  item: AssistantReminderItem;
  busy: boolean;
  defaultSnoozeMinutes: number;
  onSnooze: (item: AssistantReminderItem) => void;
  onDismiss: (item: AssistantReminderItem) => void;
  onExecute: (item: AssistantReminderItem, action: AssistantReminderAction) => void;
}) {
  const actionable = item.status === 'due' || item.status === 'delivered';
  return (
    <li className={`assistant-reminder-row status-${item.status}`} data-reminder-id={item.id}>
      <span className="assistant-reminder-marker" aria-hidden="true" />
      <div className="assistant-reminder-copy">
        <div>
          <span className="assistant-reminder-source">{item.source === 'agenda' ? '日程' : '行动'}</span>
          <span className="assistant-reminder-state">{reminderStatus(item)}</span>
        </div>
        <strong>{item.title}</strong>
        <small>{[item.detail, item.location].filter(Boolean).join(' · ')}</small>
      </div>
      <div className="assistant-reminder-actions" aria-label={`${item.title} 的提醒操作`}>
        {actionable && item.canComplete && <button type="button" className="is-primary" disabled={busy} onClick={() => onExecute(item, 'complete')}>完成</button>}
        {actionable && item.canOpenTarget && <button type="button" disabled={busy} onClick={() => onExecute(item, 'open-target')}>打开目标</button>}
        <button type="button" disabled={busy} onClick={() => onExecute(item, 'show-source')}>{item.source === 'agenda' ? '查看日程' : '定位行动'}</button>
        {actionable && <button type="button" disabled={busy} onClick={() => onSnooze(item)}>稍后 {defaultSnoozeMinutes} 分钟</button>}
        {actionable && <button type="button" className="is-quiet" disabled={busy} onClick={() => onDismiss(item)}>本次忽略</button>}
      </div>
    </li>
  );
}

function AssistantReminderList({
  pending,
  recent,
  defaultSnoozeMinutes,
  busyId,
  onSnooze,
  onDismiss,
  onExecute,
}: AssistantReminderListProps) {
  const visibleItems = [
    ...pending.filter((item) => item.status === 'due'),
    ...recent,
    ...pending.filter((item) => item.status !== 'due'),
  ].slice(0, 8);
  return (
    <section className="assistant-reminders" aria-labelledby="assistant-reminders-title">
      <div className="assistant-section-heading assistant-section-heading-inline">
        <div>
          <span>REMINDERS / 03</span>
          <h3 id="assistant-reminders-title">提醒队列</h3>
        </div>
        <p>{pending.length} 项待触发 · {recent.length} 项最近已通知</p>
      </div>
      {visibleItems.length > 0 ? (
        <ol className="assistant-reminder-list">
          {visibleItems.map((item) => (
            <ReminderRow
              key={`${item.id}-${item.status}`}
              item={item}
              busy={busyId === item.id}
              defaultSnoozeMinutes={defaultSnoozeMinutes}
              onSnooze={onSnooze}
              onDismiss={onDismiss}
              onExecute={onExecute}
            />
          ))}
        </ol>
      ) : (
        <div className="assistant-reminder-empty" role="status">
          <strong>当前没有需要提醒的事项</strong>
          <span>有时间的日程与行动会自动进入这里。</span>
        </div>
      )}
    </section>
  );
}

export default AssistantReminderList;
