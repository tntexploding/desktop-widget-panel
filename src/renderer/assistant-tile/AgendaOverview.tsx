import { useId, useMemo } from 'react';
import { AGENDA_OVERVIEW_ITEM_LIMIT } from '../../shared/types';
import type { AgendaItem } from '../../shared/types';

interface AgendaOverviewProps {
  items: AgendaItem[];
  now: Date;
  onEdit: (itemId: string) => void;
}

interface AgendaDayGroup {
  date: Date;
  id: string;
  items: AgendaItem[];
}

function sameLocalDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function localDayId(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function dayHeading(date: Date, now: Date): string {
  const options: Intl.DateTimeFormatOptions = {
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  };
  if (date.getFullYear() !== now.getFullYear()) options.year = 'numeric';
  const calendarDate = date.toLocaleDateString('zh-CN', options);
  if (sameLocalDay(date, now)) return `今天 · ${calendarDate}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (sameLocalDay(date, tomorrow)) return `明天 · ${calendarDate}`;
  return calendarDate;
}

function timeText(date: Date): string {
  return date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function groupByLocalDay(items: AgendaItem[]): AgendaDayGroup[] {
  const groups = new Map<string, AgendaDayGroup>();
  [...items]
    .sort((left, right) => new Date(left.start).getTime() - new Date(right.start).getTime())
    .forEach((item) => {
      const date = new Date(item.start);
      const id = localDayId(date);
      const group = groups.get(id);
      if (group) group.items.push(item);
      else groups.set(id, { date, id, items: [item] });
    });
  return [...groups.values()];
}

function itemMetadata(item: AgendaItem): string {
  return [
    item.source === 'course' ? '导入项' : '本地项',
    item.location,
    item.teacher,
    item.ongoing ? '进行中' : '',
    item.customized ? '已自定义' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

function AgendaOverview({ items, now, onEdit }: AgendaOverviewProps) {
  const headingId = useId();
  const groups = useMemo(() => groupByLocalDay(items), [items]);
  const countText =
    items.length >= AGENDA_OVERVIEW_ITEM_LIMIT
      ? `接下来 ${AGENDA_OVERVIEW_ITEM_LIMIT} 项`
      : `${items.length} 项`;

  return (
    <section aria-labelledby={headingId} className="agenda-overview">
      <header className="agenda-overview-heading">
        <div>
          <h2 id={headingId}>未来总览</h2>
          <p>按日期浏览，并直接编辑每一次安排。</p>
        </div>
        <span>{countText}</span>
      </header>

      {groups.length === 0 ? (
        <p className="agenda-overview-empty" role="status">
          暂无可编辑的未来安排。
        </p>
      ) : (
        <div className="agenda-overview-groups">
          {groups.map((group) => {
            const groupHeadingId = `${headingId}-${group.id}`;
            return (
              <section
                aria-labelledby={groupHeadingId}
                className="agenda-overview-day"
                key={group.id}
              >
                <header className="agenda-overview-day-heading">
                  <h3 id={groupHeadingId}>{dayHeading(group.date, now)}</h3>
                  <span>{group.items.length} 项</span>
                </header>
                <ol>
                  {group.items.map((item) => {
                    const start = new Date(item.start);
                    const end = new Date(item.end);
                    return (
                      <li key={item.id}>
                        <div className="agenda-overview-time">
                          <time dateTime={item.start}>{timeText(start)}</time>
                          <span aria-hidden="true">–</span>
                          <span className="visually-hidden">至</span>
                          <time dateTime={item.end}>{timeText(end)}</time>
                        </div>
                        <div className="agenda-overview-copy">
                          <strong>{item.title}</strong>
                          <span>{itemMetadata(item)}</span>
                          {item.unifiedNote && (
                            <small className="agenda-overview-note">
                              <span>统一备注</span>
                              <span>{item.unifiedNote}</span>
                            </small>
                          )}
                          {item.note && (
                            <small className="agenda-overview-note">
                              <span>本次备注</span>
                              <span>{item.note}</span>
                            </small>
                          )}
                        </div>
                        <button
                          aria-label={`编辑 ${item.title}，${dayHeading(start, now)} ${timeText(start)}`}
                          className="agenda-edit-button"
                          onClick={() => onEdit(item.id)}
                          type="button"
                        >
                          编辑
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default AgendaOverview;
