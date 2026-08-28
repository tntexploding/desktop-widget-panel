import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { AgendaItem, AgendaSnapshot, WidgetSettings } from '../../shared/types';
import './AgendaWidget.css';

interface AgendaWidgetSettings extends WidgetSettings {
  upcomingCount?: number;
}

function isSameLocalDate(left: Date, right: Date): boolean {
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
}

function formatDay(date: Date, now: Date): string {
  if (isSameLocalDate(date, now)) return '今天';
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (isSameLocalDate(date, tomorrow)) return '明天';
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short' });
}

function formatTimeRange(item: AgendaItem, now: Date): string {
  const start = new Date(item.start);
  const end = new Date(item.end);
  const day = formatDay(start, now);
  const startTime = start.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  const endTime = end.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  return `${day} ${startTime}–${endTime}`;
}

function formatCountdown(item: AgendaItem, now: Date): string {
  if (item.ongoing) {
    const minutes = Math.max(1, Math.ceil((new Date(item.end).getTime() - now.getTime()) / 60000));
    return `进行中 · ${minutes} 分钟后结束`;
  }
  const minutes = Math.max(0, Math.floor((new Date(item.start).getTime() - now.getTime()) / 60000));
  if (minutes < 60) return `${minutes} 分钟后`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时后`;
  return `${Math.floor(hours / 24)} 天后`;
}

function termLabel(snapshot: AgendaSnapshot): string {
  if (!snapshot.term) return '未配置学期';
  if (snapshot.term.phase === 'before') {
    const date = new Date(`${snapshot.term.weekOneMonday}T00:00:00`);
    return `${date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })} 开学`;
  }
  if (snapshot.term.phase === 'after') return `${snapshot.term.label} · 已结束`;
  return `${snapshot.term.label} · 第 ${snapshot.term.currentWeek} 周`;
}

function AgendaWidget({ settings }: { settings?: AgendaWidgetSettings }) {
  const upcomingCount = Math.max(1, Math.min(8, settings?.upcomingCount ?? 4));
  const [snapshot, setSnapshot] = useState<AgendaSnapshot | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [now, setNow] = useState(() => new Date());

  const loadAgenda = useCallback(async () => {
    if (!window.electronAPI?.getAgendaSnapshot) {
      setError('统一日程仅在桌面应用中可用');
      setLoading(false);
      return;
    }
    try {
      const nextSnapshot = await window.electronAPI.getAgendaSnapshot({ upcomingCount });
      setSnapshot(nextSnapshot);
      setError('');
    } catch (loadError: any) {
      setError(loadError?.message || '日程读取失败');
    } finally {
      setLoading(false);
    }
  }, [upcomingCount]);

  useEffect(() => {
    void loadAgenda();
    const timer = window.setInterval(() => {
      setNow(new Date());
      void loadAgenda();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [loadAgenda]);

  const following = useMemo(() => snapshot?.upcoming.slice(1) || [], [snapshot]);

  if (loading) {
    return (
      <div className="agenda-widget agenda-loading" aria-busy="true" aria-label="正在读取日程">
        <div className="agenda-skeleton agenda-skeleton-short" />
        <div className="agenda-skeleton agenda-skeleton-title" />
        <div className="agenda-skeleton" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="agenda-widget agenda-state" role="alert">
        <span>{error}</span>
        <button type="button" className="agenda-retry" onClick={() => void loadAgenda()}>重试</button>
      </div>
    );
  }

  if (!snapshot?.next) {
    return (
      <div className="agenda-widget agenda-state" role="status">
        <span className="agenda-term">{snapshot ? termLabel(snapshot) : '统一日程'}</span>
        <strong>暂无后续安排</strong>
        {snapshot?.warnings[0] && <small>{snapshot.warnings[0]}</small>}
      </div>
    );
  }

  const next = snapshot.next;
  return (
    <section className="agenda-widget" aria-label="下一项日程" aria-live="polite">
      <div className="agenda-meta-row">
        <span className="agenda-term">{termLabel(snapshot)}</span>
        <span className={`agenda-source agenda-source-${next.source}`}>{next.source === 'course' ? '课程' : '日程'}</span>
      </div>

      <div className="agenda-next">
        <div className="agenda-countdown">{formatCountdown(next, now)}</div>
        <h2>{next.title}</h2>
        <div className="agenda-time">{formatTimeRange(next, now)}</div>
        {(next.location || next.teacher) && (
          <div className="agenda-details">
            {next.location && <span>{next.location}</span>}
            {next.teacher && <span>{next.teacher}</span>}
          </div>
        )}
      </div>

      {following.length > 0 && (
        <ol className="agenda-upcoming" aria-label="后续安排">
          {following.map((item) => (
            <li key={item.id}>
              <span className="agenda-upcoming-time">{formatTimeRange(item, now)}</span>
              <span className="agenda-upcoming-title">{item.title}</span>
              {item.location && <span className="agenda-upcoming-location">{item.location}</span>}
            </li>
          ))}
        </ol>
      )}

      {snapshot.warnings.length > 0 && (
        <div className="agenda-warning" title={snapshot.warnings.join('\n')} aria-label={`${snapshot.warnings.length} 条日程提示`}>
          {snapshot.warnings.length} 条待补充信息
        </div>
      )}
    </section>
  );
}

export default AgendaWidget;
