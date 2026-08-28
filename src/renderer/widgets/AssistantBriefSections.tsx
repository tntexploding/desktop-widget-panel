import React from 'react';
import type { AssistantBriefSnapshot } from '../../shared/types';

function timeLabel(value: string): string {
  const date = new Date(value);
  return date.toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function topicEmptyLabel(state: AssistantBriefSnapshot['topics']['state']): string {
  if (state === 'unconfigured') return '真实群聊保持未接入';
  if (state === 'waiting_for_bot') return 'Bot 未运行，仅读取本地缓存';
  if (state === 'syncing') return '正在整理本地主题';
  if (state === 'error') return '主题缓存当前不可用';
  return '暂无达到兴趣阈值的主题';
}

function AssistantBriefSections({ snapshot }: { snapshot: AssistantBriefSnapshot }) {
  const nextAgenda = snapshot.agenda.next;
  return (
    <div className="assistant-brief-sections">
      <section className="assistant-brief-section assistant-brief-section-agenda" aria-label="日程">
        <header>
          <h3>日程</h3>
          <span>{snapshot.agenda.term?.currentWeek ? `第 ${snapshot.agenda.term.currentWeek} 周` : '本地日程'}</span>
        </header>
        {nextAgenda ? (
          <div className="assistant-brief-next-agenda">
            <strong>{nextAgenda.title}</strong>
            <time dateTime={nextAgenda.start}>{nextAgenda.ongoing ? '进行中' : timeLabel(nextAgenda.start)}</time>
            {nextAgenda.location && <span>{nextAgenda.location}</span>}
          </div>
        ) : <p className="assistant-brief-empty-copy">近期没有课程或手动日程</p>}
        {snapshot.agenda.upcoming.length > 0 && (
          <ul className="assistant-brief-upcoming" aria-label="后续日程">
            {snapshot.agenda.upcoming.map((item) => (
              <li key={item.id}><time dateTime={item.start}>{timeLabel(item.start)}</time><span>{item.title}</span></li>
            ))}
          </ul>
        )}
      </section>

      <section className="assistant-brief-section assistant-brief-section-actions" aria-label="行动">
        <header>
          <h3>行动</h3>
          <span>{snapshot.actions.counts.open} 待处理 · {snapshot.actions.counts.overdue} 逾期</span>
        </header>
        {snapshot.actions.items.length > 0 ? (
          <ul className="assistant-brief-action-list" aria-label="优先行动">
            {snapshot.actions.items.map((action) => (
              <li key={action.id} className={`priority-${action.priority}`}>
                <i aria-hidden="true" />
                <span>{action.title}</span>
                <small>{action.overdue ? '逾期' : action.dueAt ? timeLabel(action.dueAt) : '未安排'}</small>
              </li>
            ))}
          </ul>
        ) : <p className="assistant-brief-empty-copy">行动收件箱已清空</p>}
      </section>

      <section className="assistant-brief-section assistant-brief-section-topics" aria-label="主题">
        <header>
          <h3>主题</h3>
          <span>{snapshot.topics.items.length} 条高相关</span>
        </header>
        {snapshot.topics.items.length > 0 ? (
          <ul className="assistant-brief-topic-list" aria-label="高相关主题">
            {snapshot.topics.items.map((topic) => (
              <li key={topic.id}>
                <b>{topic.interestScore}</b>
                <span>{topic.title}</span>
                <small>{topic.messageCount} 条 · {topic.participantCount} 人</small>
              </li>
            ))}
          </ul>
        ) : <p className="assistant-brief-empty-copy">{topicEmptyLabel(snapshot.topics.state)}</p>}
      </section>
    </div>
  );
}

export default AssistantBriefSections;
