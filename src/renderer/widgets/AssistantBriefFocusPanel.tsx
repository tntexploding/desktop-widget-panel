import React, { useId } from 'react';
import type { AssistantBriefFocus } from '../../shared/types';

function relativeLabel(at: string | undefined, urgency: AssistantBriefFocus['urgency'], nowMs: number): string {
  if (!at) return '未安排时间';
  const value = new Date(at);
  const differenceMinutes = Math.round((value.getTime() - nowMs) / 60000);
  if (urgency === 'now') return '正在进行';
  if (differenceMinutes < 0) {
    const minutes = Math.abs(differenceMinutes);
    return minutes < 60 ? `已逾期 ${minutes} 分钟` : `已逾期 ${Math.floor(minutes / 60)} 小时`;
  }
  if (differenceMinutes < 60) return `${differenceMinutes} 分钟后`;
  if (differenceMinutes < 24 * 60) return `${Math.floor(differenceMinutes / 60)} 小时后`;
  return value.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short' });
}

function AssistantBriefFocusPanel({ focus, nowMs }: { focus: AssistantBriefFocus; nowMs: number }) {
  const headingId = useId();
  return (
    <section className={`assistant-brief-focus urgency-${focus.urgency}`} aria-labelledby={headingId}>
      <div className="assistant-brief-focus-label">
        <span>{focus.label}</span>
        {focus.kind !== 'none' && <em>{focus.kind === 'agenda' ? 'AGENDA' : 'ACTION'}</em>}
      </div>
      <h2 id={headingId}>{focus.title}</h2>
      <div className="assistant-brief-focus-meta">
        {focus.at && <time dateTime={focus.at}>{relativeLabel(focus.at, focus.urgency, nowMs)}</time>}
        {focus.location && <span>{focus.location}</span>}
        {focus.priority && <span>{focus.priority === 'high' ? '高优先级' : focus.priority === 'medium' ? '中优先级' : '低优先级'}</span>}
      </div>
    </section>
  );
}

export default AssistantBriefFocusPanel;
