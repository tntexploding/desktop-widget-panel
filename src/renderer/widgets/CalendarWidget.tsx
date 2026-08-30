import React, { useState, useEffect, useCallback, useId, useMemo, useRef } from 'react';
import { WidgetSettings } from '../../shared/types';
import './CalendarWidget.css';

// ===== 数据结构 =====
type RecurrenceType = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'persistent';

interface CalendarEvent {
  id: string;
  title: string;
  description: string;
  start: string;   // ISO datetime string
  end: string;
  color: string;
  allDay: boolean;
  // 重复
  recurrence: RecurrenceType;  // 'persistent' = 无定期，持续提醒
  // 提醒（分钟数，0=准时，-1=不提醒）
  reminder: number;
  // 已触发的提醒时间戳（防止重复通知）
  notifiedAt?: string[];
}

interface CalendarSettings extends WidgetSettings {
  events?: CalendarEvent[];
  icsPath?: string;
}

type ViewMode = 'today' | 'week' | 'all';

const EVENT_COLORS = ['#00d4ff', '#52e8a0', '#e8a735', '#ff6b6b', '#b47aff', '#ff8c42'];

const RECURRENCE_LABELS: Record<RecurrenceType, string> = {
  none: '不重复',
  daily: '每天',
  weekly: '每周',
  monthly: '每月',
  yearly: '每年',
  persistent: '无定期（持续）',
};

const REMINDER_OPTIONS = [
  { value: -1, label: '不提醒' },
  { value: 0, label: '准时' },
  { value: 5, label: '5 分钟前' },
  { value: 15, label: '15 分钟前' },
  { value: 30, label: '30 分钟前' },
  { value: 60, label: '1 小时前' },
  { value: 1440, label: '1 天前' },
];

const defaultForm = (): Omit<CalendarEvent, 'id'> => ({
  title: '',
  description: '',
  start: toLocalDatetimeStr(new Date()),
  end: toLocalDatetimeStr(new Date(Date.now() + 3600000)),
  color: EVENT_COLORS[0],
  allDay: false,
  recurrence: 'none',
  reminder: -1,
});

// ===== 工具函数 =====
function toLocalDatetimeStr(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function formatTime(d: Date): string {
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function formatDateLabel(d: Date): string {
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (isSameDay(d, today)) return '今天';
  if (isSameDay(d, tomorrow)) return '明天';
  return d.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', weekday: 'short' });
}

function generateId(): string {
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

// ===== ICS 解析 =====
function parseICS(text: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  const blocks = text.split('BEGIN:VEVENT');

  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i].split('END:VEVENT')[0];
    const get = (key: string): string => {
      const regex = new RegExp(`^${key}[;:](.*)$`, 'm');
      const m = block.match(regex);
      return m ? m[1].trim() : '';
    };

    const parseICSDate = (val: string): string => {
      // 处理 DTSTART;VALUE=DATE:20250101 或 DTSTART:20250101T120000Z
      const dateStr = val.replace(/^.*:/, '').replace(/^VALUE=DATE:/, '');
      if (dateStr.length === 8) {
        // 全天事件 YYYYMMDD
        const y = dateStr.slice(0, 4), m = dateStr.slice(4, 6), d = dateStr.slice(6, 8);
        return `${y}-${m}-${d}T00:00`;
      }
      // YYYYMMDDTHHMMSS or YYYYMMDDTHHMMSSZ
      const clean = dateStr.replace('Z', '');
      if (clean.length >= 15) {
        const y = clean.slice(0, 4), mo = clean.slice(4, 6), d = clean.slice(6, 8);
        const h = clean.slice(9, 11), mi = clean.slice(11, 13);
        return `${y}-${mo}-${d}T${h}:${mi}`;
      }
      return new Date().toISOString().slice(0, 16);
    };

    const summary = get('SUMMARY');
    const description = get('DESCRIPTION').replace(/\\n/g, '\n').replace(/\\,/g, ',');
    const dtstart = get('DTSTART');
    const dtend = get('DTEND');
    const allDay = dtstart.includes('VALUE=DATE') || (dtstart.replace(/^.*:/, '').length === 8);

    // 解析 RRULE
    const rrule = get('RRULE');
    let recurrence: RecurrenceType = 'none';
    if (rrule) {
      if (rrule.includes('FREQ=DAILY')) recurrence = 'daily';
      else if (rrule.includes('FREQ=WEEKLY')) recurrence = 'weekly';
      else if (rrule.includes('FREQ=MONTHLY')) recurrence = 'monthly';
      else if (rrule.includes('FREQ=YEARLY')) recurrence = 'yearly';
    }

    // 解析 VALARM 提醒
    let reminder = -1;
    const alarmMatch = block.match(/TRIGGER[^:]*:(-?)PT?(\d+)([MHD])/i);
    if (alarmMatch) {
      const val = parseInt(alarmMatch[2]);
      const unit = alarmMatch[3].toUpperCase();
      if (unit === 'M') reminder = val;
      else if (unit === 'H') reminder = val * 60;
      else if (unit === 'D') reminder = val * 1440;
    }

    if (summary) {
      events.push({
        id: generateId(),
        title: summary,
        description,
        start: parseICSDate(dtstart),
        end: dtend ? parseICSDate(dtend) : parseICSDate(dtstart),
        color: EVENT_COLORS[events.length % EVENT_COLORS.length],
        allDay,
        recurrence,
        reminder,
      });
    }
  }

  return events;
}

// ===== ICS 生成 =====
function generateICS(events: CalendarEvent[]): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const toICSDate = (iso: string, allDay: boolean): string => {
    const d = new Date(iso);
    const base = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
    if (allDay) return base;
    return `${base}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
  };

  let ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//DesktopWidgetPanel//CalendarWidget//CN\r\n';

  for (const evt of events) {
    ics += 'BEGIN:VEVENT\r\n';
    if (evt.allDay) {
      ics += `DTSTART;VALUE=DATE:${toICSDate(evt.start, true)}\r\n`;
      ics += `DTEND;VALUE=DATE:${toICSDate(evt.end, true)}\r\n`;
    } else {
      ics += `DTSTART:${toICSDate(evt.start, false)}\r\n`;
      ics += `DTEND:${toICSDate(evt.end, false)}\r\n`;
    }
    ics += `SUMMARY:${evt.title}\r\n`;
    if (evt.description) {
      ics += `DESCRIPTION:${evt.description.replace(/\n/g, '\\n').replace(/,/g, '\\,')}\r\n`;
    }
    // RRULE
    if (evt.recurrence && evt.recurrence !== 'none' && evt.recurrence !== 'persistent') {
      const freqMap: Record<string, string> = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY', yearly: 'YEARLY' };
      ics += `RRULE:FREQ=${freqMap[evt.recurrence]}\r\n`;
    }
    // VALARM
    if (evt.reminder >= 0) {
      ics += 'BEGIN:VALARM\r\n';
      ics += 'ACTION:DISPLAY\r\n';
      ics += `DESCRIPTION:${evt.title}\r\n`;
      if (evt.reminder === 0) {
        ics += 'TRIGGER:PT0M\r\n';
      } else if (evt.reminder < 60) {
        ics += `TRIGGER:-PT${evt.reminder}M\r\n`;
      } else if (evt.reminder < 1440) {
        ics += `TRIGGER:-PT${Math.round(evt.reminder / 60)}H\r\n`;
      } else {
        ics += `TRIGGER:-P${Math.round(evt.reminder / 1440)}D\r\n`;
      }
      ics += 'END:VALARM\r\n';
    }
    ics += `UID:${evt.id}@desktop-widget-panel\r\n`;
    ics += 'END:VEVENT\r\n';
  }

  ics += 'END:VCALENDAR\r\n';
  return ics;
}

// ===== 重复事件展开 =====
// 将重复事件展开为指定日期范围内的实例
interface ExpandedEvent extends CalendarEvent {
  instanceDate: Date;  // 该实例的实际日期
  isRecurring: boolean;
}

function expandRecurringEvents(events: CalendarEvent[], rangeStart: Date, rangeEnd: Date): ExpandedEvent[] {
  const result: ExpandedEvent[] = [];

  for (const evt of events) {
    const evtStart = new Date(evt.start);
    const evtEnd = new Date(evt.end);
    const duration = evtEnd.getTime() - evtStart.getTime();

    if (evt.recurrence === 'none') {
      // 普通事件：只要在范围内就显示
      if (evtEnd >= rangeStart && evtStart <= rangeEnd) {
        result.push({ ...evt, instanceDate: evtStart, isRecurring: false });
      }
      continue;
    }

    if (evt.recurrence === 'persistent') {
      // 无定期事件：始终显示在每一天
      const d = new Date(Math.max(rangeStart.getTime(), todayMidnight().getTime()));
      const end = new Date(Math.min(rangeEnd.getTime(), d.getTime() + 30 * 86400000)); // 最多展开30天
      while (d <= end) {
        const instanceStart = new Date(d);
        instanceStart.setHours(evtStart.getHours(), evtStart.getMinutes(), 0, 0);
        result.push({
          ...evt,
          instanceDate: instanceStart,
          isRecurring: true,
          start: toLocalDatetimeStr(instanceStart),
          end: toLocalDatetimeStr(new Date(instanceStart.getTime() + duration)),
        });
        d.setDate(d.getDate() + 1);
      }
      continue;
    }

    // 有周期的重复事件
    const cursor = new Date(evtStart);
    const maxIterations = 365; // 安全上限
    let count = 0;

    while (cursor <= rangeEnd && count < maxIterations) {
      if (cursor >= rangeStart || (new Date(cursor.getTime() + duration)) >= rangeStart) {
        const instanceStart = new Date(cursor);
        result.push({
          ...evt,
          instanceDate: instanceStart,
          isRecurring: count > 0,
          start: toLocalDatetimeStr(instanceStart),
          end: toLocalDatetimeStr(new Date(instanceStart.getTime() + duration)),
        });
      }

      // 推进到下一个周期
      switch (evt.recurrence) {
        case 'daily':
          cursor.setDate(cursor.getDate() + 1);
          break;
        case 'weekly':
          cursor.setDate(cursor.getDate() + 7);
          break;
        case 'monthly':
          cursor.setMonth(cursor.getMonth() + 1);
          break;
        case 'yearly':
          cursor.setFullYear(cursor.getFullYear() + 1);
          break;
      }
      count++;
    }
  }

  return result.sort((a, b) => a.instanceDate.getTime() - b.instanceDate.getTime());
}

function todayMidnight(): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

// ===== 通知系统 =====
function checkAndFireNotifications(
  events: CalendarEvent[],
  onNotify: (evt: CalendarEvent, instanceTime: Date) => void,
  onUpdateNotified: (id: string, timestamp: string) => void,
) {
  const now = new Date();
  const nowMs = now.getTime();

  for (const evt of events) {
    if (evt.reminder < 0) continue; // 不提醒

    const reminderMs = evt.reminder * 60 * 1000;
    const notified = evt.notifiedAt || [];

    if (evt.recurrence === 'persistent') {
      // 无定期事件：每天在设定时间提醒
      const evtStart = new Date(evt.start);
      const todayInstance = new Date(now);
      todayInstance.setHours(evtStart.getHours(), evtStart.getMinutes(), 0, 0);
      const triggerTime = todayInstance.getTime() - reminderMs;
      const instanceKey = todayInstance.toDateString();

      if (nowMs >= triggerTime && nowMs < triggerTime + 120000 && !notified.includes(instanceKey)) {
        onNotify(evt, todayInstance);
        onUpdateNotified(evt.id, instanceKey);
      }
      continue;
    }

    if (evt.recurrence === 'none') {
      const evtStart = new Date(evt.start);
      const triggerTime = evtStart.getTime() - reminderMs;
      const instanceKey = evt.start;

      if (nowMs >= triggerTime && nowMs < triggerTime + 120000 && !notified.includes(instanceKey)) {
        onNotify(evt, evtStart);
        onUpdateNotified(evt.id, instanceKey);
      }
      continue;
    }

    // 重复事件：检查最近的实例
    const rangeStart = new Date(nowMs - 120000);
    const rangeEnd = new Date(nowMs + reminderMs + 120000);
    const expanded = expandRecurringEvents([evt], rangeStart, rangeEnd);

    for (const inst of expanded) {
      const triggerTime = inst.instanceDate.getTime() - reminderMs;
      const instanceKey = inst.start;

      if (nowMs >= triggerTime && nowMs < triggerTime + 120000 && !notified.includes(instanceKey)) {
        onNotify(evt, inst.instanceDate);
        onUpdateNotified(evt.id, instanceKey);
      }
    }
  }
}

// ===== 自定义日期时间选择器 =====
interface DateTimePickerProps {
  value: string; // "YYYY-MM-DDTHH:mm"
  onChange: (val: string) => void;
  label: string;
}

function DateTimePicker({ value, onChange, label }: DateTimePickerProps) {
  const d = value ? new Date(value) : new Date();
  const [year, setYear] = useState(d.getFullYear());
  const [month, setMonth] = useState(d.getMonth() + 1);
  const [day, setDay] = useState(d.getDate());
  const [hour, setHour] = useState(d.getHours());
  const [minute, setMinute] = useState(d.getMinutes());
  const [open, setOpen] = useState(false);

  const pad = (n: number) => String(n).padStart(2, '0');
  const displayStr = `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}`;

  const commit = () => {
    onChange(`${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`);
    setOpen(false);
  };

  const daysInMonth = new Date(year, month, 0).getDate();

  const clampNum = (val: string, min: number, max: number, setter: (v: number) => void) => {
    const n = parseInt(val);
    if (!isNaN(n)) setter(Math.max(min, Math.min(max, n)));
  };

  if (!open) {
    return (
      <div className="cal-form-row">
        <span className="cal-form-label">{label}</span>
        <button type="button" className="cal-form-input cal-dt-display" aria-label={`${label}时间：${displayStr}`} onClick={() => setOpen(true)}>{displayStr}</button>
      </div>
    );
  }

  return (
    <div className="cal-dt-picker">
      <div className="cal-dt-header">{label}</div>
      <div className="cal-dt-grid">
        <div className="cal-dt-field">
          <span className="cal-dt-label">年</span>
          <div className="cal-dt-spinner">
            <button type="button" aria-label="上一年" className="cal-dt-arrow" onClick={() => setYear((v) => v - 1)}>▲</button>
            <input aria-label="年份" inputMode="numeric" className="cal-dt-num" value={year} onChange={(e) => clampNum(e.target.value, 2000, 2099, setYear)} />
            <button type="button" aria-label="下一年" className="cal-dt-arrow" onClick={() => setYear((v) => v + 1)}>▼</button>
          </div>
        </div>
        <div className="cal-dt-field">
          <span className="cal-dt-label">月</span>
          <div className="cal-dt-spinner">
            <button type="button" aria-label="上一月" className="cal-dt-arrow" onClick={() => setMonth((v) => v <= 1 ? 12 : v - 1)}>▲</button>
            <input aria-label="月份" inputMode="numeric" className="cal-dt-num" value={pad(month)} onChange={(e) => clampNum(e.target.value, 1, 12, setMonth)} />
            <button type="button" aria-label="下一月" className="cal-dt-arrow" onClick={() => setMonth((v) => v >= 12 ? 1 : v + 1)}>▼</button>
          </div>
        </div>
        <div className="cal-dt-field">
          <span className="cal-dt-label">日</span>
          <div className="cal-dt-spinner">
            <button type="button" aria-label="前一天" className="cal-dt-arrow" onClick={() => setDay((v) => v <= 1 ? daysInMonth : v - 1)}>▲</button>
            <input aria-label="日期" inputMode="numeric" className="cal-dt-num" value={pad(day)} onChange={(e) => clampNum(e.target.value, 1, daysInMonth, setDay)} />
            <button type="button" aria-label="后一天" className="cal-dt-arrow" onClick={() => setDay((v) => v >= daysInMonth ? 1 : v + 1)}>▼</button>
          </div>
        </div>
        <div className="cal-dt-sep">—</div>
        <div className="cal-dt-field">
          <span className="cal-dt-label">时</span>
          <div className="cal-dt-spinner">
            <button type="button" aria-label="前一小时" className="cal-dt-arrow" onClick={() => setHour((v) => v <= 0 ? 23 : v - 1)}>▲</button>
            <input aria-label="小时" inputMode="numeric" className="cal-dt-num" value={pad(hour)} onChange={(e) => clampNum(e.target.value, 0, 23, setHour)} />
            <button type="button" aria-label="后一小时" className="cal-dt-arrow" onClick={() => setHour((v) => v >= 23 ? 0 : v + 1)}>▼</button>
          </div>
        </div>
        <div className="cal-dt-field">
          <span className="cal-dt-label">分</span>
          <div className="cal-dt-spinner">
            <button type="button" aria-label="前五分钟" className="cal-dt-arrow" onClick={() => setMinute((v) => v <= 0 ? 59 : v - 5 < 0 ? 55 : v - 5)}>▲</button>
            <input aria-label="分钟" inputMode="numeric" className="cal-dt-num" value={pad(minute)} onChange={(e) => clampNum(e.target.value, 0, 59, setMinute)} />
            <button type="button" aria-label="后五分钟" className="cal-dt-arrow" onClick={() => setMinute((v) => v >= 55 ? 0 : v + 5)}>▼</button>
          </div>
        </div>
      </div>
      <div className="cal-dt-actions">
        <button type="button" className="cal-form-btn secondary" onClick={() => setOpen(false)}>取消</button>
        <button type="button" className="cal-form-btn primary" onClick={commit}>确定</button>
      </div>
    </div>
  );
}

// ===== 日程表单组件 =====
interface EventFormProps {
  initial?: Omit<CalendarEvent, 'id'>;
  onSave: (data: Omit<CalendarEvent, 'id'>) => void;
  onCancel: () => void;
  isEdit?: boolean;
}

function EventForm({ initial, onSave, onCancel, isEdit }: EventFormProps) {
  const [form, setForm] = useState(initial || defaultForm());
  const formId = useId();
  const previousFocusRef = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const onCancelRef = useRef(onCancel);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const update = (patch: Partial<typeof form>) => setForm((p) => ({ ...p, ...patch }));

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    const focusFrame = window.requestAnimationFrame(() => titleInputRef.current?.focus());
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancelRef.current();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', closeOnEscape);
      previousFocusRef.current?.focus();
    };
  }, []);

  return (
    <div className="cal-form-overlay" role="dialog" aria-modal="true" aria-labelledby={`${formId}-title`}>
      <div className="cal-form-title" id={`${formId}-title`}>{isEdit ? '编辑日程' : '添加日程'}</div>
      <div className="cal-form-row">
        <span className="cal-form-label">标题</span>
        <input ref={titleInputRef} autoFocus aria-label="日程标题" className="cal-form-input" value={form.title} onChange={(e) => update({ title: e.target.value })} placeholder="日程标题" />
      </div>
      <div className="cal-form-row">
        <span className="cal-form-label">描述</span>
        <input aria-label="日程描述" className="cal-form-input" value={form.description} onChange={(e) => update({ description: e.target.value })} placeholder="可选" />
      </div>
      <DateTimePicker label="开始" value={form.start} onChange={(v) => update({ start: v })} />
      <DateTimePicker label="结束" value={form.end} onChange={(v) => update({ end: v })} />
      <div className="cal-form-row">
        <span className="cal-form-label">全天</span>
        <input aria-label="全天日程" type="checkbox" checked={form.allDay} onChange={(e) => update({ allDay: e.target.checked })} />
      </div>
      <div className="cal-form-row">
        <span className="cal-form-label">重复</span>
        <select aria-label="重复周期" className="cal-form-input" value={form.recurrence} onChange={(e) => update({ recurrence: e.target.value as RecurrenceType })}>
          {Object.entries(RECURRENCE_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
      </div>
      <div className="cal-form-row">
        <span className="cal-form-label">提醒</span>
        <select aria-label="提醒时间" className="cal-form-input" value={form.reminder} onChange={(e) => update({ reminder: Number(e.target.value) })}>
          {REMINDER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>
      <div className="cal-form-row">
        <span className="cal-form-label">颜色</span>
        <div className="cal-color-options">
          {EVENT_COLORS.map((c) => (
            <button
              type="button"
              key={c}
              aria-label={`选择颜色 ${c}`}
              aria-pressed={form.color === c}
              className={`cal-color-dot ${form.color === c ? 'selected' : ''}`}
              style={{ background: c }}
              onClick={() => update({ color: c })}
            />
          ))}
        </div>
      </div>
      <div className="cal-form-actions">
        <button type="button" className="cal-form-btn secondary" onClick={onCancel}>取消</button>
        <button type="button" className="cal-form-btn primary" onClick={() => { if (form.title.trim()) onSave(form); }} disabled={!form.title.trim()}>
          {isEdit ? '保存' : '添加'}
        </button>
      </div>
    </div>
  );
}

// ===== 主组件 =====
interface CalendarWidgetProps {
  settings?: CalendarSettings;
  onSettingsChange?: (settings: CalendarSettings) => void;
}

function CalendarWidget({ settings, onSettingsChange }: CalendarWidgetProps) {
  const config: CalendarSettings = { events: [], icsPath: '', ...settings };
  const style = config.style || {};
  const accent = style.accentColor || '#00d4ff';

  const [events, setEvents] = useState<CalendarEvent[]>(config.events || []);
  const [view, setView] = useState<ViewMode>('today');
  const [formVisible, setFormVisible] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);

  // 从 settings 同步 events
  useEffect(() => {
    setEvents(config.events || []);
  }, [settings?.events]);

  // 保存日程到 settings
  const saveEvents = useCallback((evts: CalendarEvent[]) => {
    if (onSettingsChange) {
      onSettingsChange({ ...config, events: evts });
    }
  }, [onSettingsChange, config]);

  // 导入 ICS 文件
  const handleImportICS = useCallback(async () => {
    if (!window.electronAPI?.importICS) return;
    try {
      const result = await window.electronAPI.importICS();
      if (result.success && result.content) {
        const parsed = parseICS(result.content);
        if (parsed.length > 0) {
          setEvents((prev) => {
            const merged = [...prev, ...parsed];
            saveEvents(merged);
            return merged;
          });
        }
      }
    } catch (e) {
      console.error('[Calendar] ICS import error:', e);
    }
  }, [saveEvents]);

  // 导出 ICS 文件
  const handleExportICS = useCallback(async () => {
    if (!window.electronAPI?.exportICS) return;
    try {
      const icsContent = generateICS(events);
      await window.electronAPI.exportICS(icsContent);
    } catch (e) {
      console.error('[Calendar] ICS export error:', e);
    }
  }, [events]);

  // 添加日程
  const handleAddEvent = useCallback((data: Omit<CalendarEvent, 'id'>) => {
    const newEvent: CalendarEvent = { ...data, id: generateId() };
    setEvents((prev) => {
      const next = [...prev, newEvent].sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
      saveEvents(next);
      return next;
    });
    setFormVisible(false);
  }, [saveEvents]);

  // 编辑日程
  const handleEditEvent = useCallback((data: Omit<CalendarEvent, 'id'>) => {
    if (!editingEvent) return;
    setEvents((prev) => {
      const next = prev.map((e) => e.id === editingEvent.id ? { ...data, id: e.id } : e)
        .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
      saveEvents(next);
      return next;
    });
    setEditingEvent(null);
    setFormVisible(false);
  }, [editingEvent, saveEvents]);

  // 删除日程
  const handleDeleteEvent = useCallback((id: string) => {
    setEvents((prev) => {
      const next = prev.filter((e) => e.id !== id);
      saveEvents(next);
      return next;
    });
  }, [saveEvents]);

  // 通知系统
  const handleNotify = useCallback((evt: CalendarEvent, instanceTime: Date) => {
    if (window.electronAPI?.showNotification) {
      const timeStr = evt.allDay ? '全天' : formatTime(instanceTime);
      const recLabel = evt.recurrence !== 'none' ? ` [${RECURRENCE_LABELS[evt.recurrence]}]` : '';
      window.electronAPI.showNotification({
        title: `📅 ${evt.title}${recLabel}`,
        body: evt.reminder === 0
          ? `日程开始：${timeStr}`
          : `${REMINDER_OPTIONS.find((o) => o.value === evt.reminder)?.label || ''}提醒：${timeStr}`,
      });
    }
  }, []);

  const handleUpdateNotified = useCallback((id: string, timestamp: string) => {
    setEvents((prev) => {
      const next = prev.map((e) => {
        if (e.id !== id) return e;
        const notified = [...(e.notifiedAt || []), timestamp].slice(-50); // 保留最近50条
        return { ...e, notifiedAt: notified };
      });
      saveEvents(next);
      return next;
    });
  }, [saveEvents]);

  // 每30秒检查一次通知
  useEffect(() => {
    const check = () => checkAndFireNotifications(events, handleNotify, handleUpdateNotified);
    check(); // 立即检查一次
    const timer = setInterval(check, 30000);
    return () => clearInterval(timer);
  }, [events, handleNotify, handleUpdateNotified]);

  // 过滤日程（使用展开后的重复事件）
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekEnd = new Date(todayStart);
  weekEnd.setDate(weekEnd.getDate() + 7);

  const filteredEvents = useMemo((): ExpandedEvent[] => {
    switch (view) {
      case 'today': {
        // Today view: expand recurring events to show today's instances
        const dayEnd = new Date(todayStart);
        dayEnd.setDate(dayEnd.getDate() + 1);
        return expandRecurringEvents(events, todayStart, dayEnd);
      }
      case 'week':
      case 'all': {
        // Week/All view: show recurring events only once (as template)
        const result: ExpandedEvent[] = [];
        for (const evt of events) {
          if (evt.recurrence !== 'none') {
            // Show recurring event as a single entry with its original start time
            result.push({
              ...evt,
              instanceDate: new Date(evt.start),
              isRecurring: true,
            });
          } else {
            // Non-recurring: week view is bounded; all view shows every stored event.
            const evtStart = new Date(evt.start);
            const isInRange = view === 'all'
              || ((evtStart >= todayStart || new Date(evt.end) >= todayStart) && evtStart <= weekEnd);
            if (isInRange) {
              result.push({
                ...evt,
                instanceDate: evtStart,
                isRecurring: false,
              });
            }
          }
        }
        return result.sort((a, b) => a.instanceDate.getTime() - b.instanceDate.getTime());
      }
    }
  }, [events, view]);

  // 按日期分组
  const groupedEvents = useMemo(() => {
    const groups: { label: string; date: string; events: ExpandedEvent[] }[] = [];
    let currentDate = '';
    for (const evt of filteredEvents) {
      const d = evt.instanceDate;
      const dateKey = d.toDateString();
      if (dateKey !== currentDate) {
        currentDate = dateKey;
        groups.push({ label: formatDateLabel(d), date: dateKey, events: [] });
      }
      groups[groups.length - 1].events.push(evt);
    }
    return groups;
  }, [filteredEvents]);

  return (
    <div className="cal-widget calendar-widget" style={{ position: 'relative' }}>
      {/* 顶部日期 */}
      <div className="cal-header">
        <div>
          <div className="cal-date-main" style={{ color: accent }}>
            {now.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })}
          </div>
          <div className="cal-date-sub">
            {now.toLocaleDateString('zh-CN', { weekday: 'long' })}
            {' · '}
            共 {events.length} 个日程
          </div>
        </div>
        <div className="cal-header-actions">
          <button type="button" className="cal-icon-btn" title="添加日程" aria-label="添加日程" onClick={() => { setEditingEvent(null); setFormVisible(true); }}>+</button>
          <button type="button" className="cal-icon-btn" title="导入 ICS" aria-label="导入 ICS" onClick={handleImportICS}>📥</button>
          <button type="button" className="cal-icon-btn" title="导出 ICS" aria-label="导出 ICS" onClick={handleExportICS}>📤</button>
        </div>
      </div>

      {/* 视图切换 */}
      <div className="cal-tabs">
        {(['today', 'week', 'all'] as ViewMode[]).map((v) => (
          <button type="button" key={v} className={`cal-tab ${view === v ? 'active' : ''}`} aria-pressed={view === v} onClick={() => setView(v)}>
            {v === 'today' ? '今天' : v === 'week' ? '本周' : '全部'}
          </button>
        ))}
      </div>

      {/* 日程列表 */}
      <div className="cal-events">
        {filteredEvents.length === 0 ? (
          <div className="cal-empty">
            {view === 'today' ? '今天没有日程' : view === 'week' ? '本周没有日程' : '没有日程'}
          </div>
        ) : (
          groupedEvents.map((group) => (
            <React.Fragment key={group.date}>
              {view !== 'today' && <div className="cal-date-group">{group.label}</div>}
              {group.events.map((evt, idx) => {
                const startDate = evt.instanceDate;
                const recLabel = evt.recurrence !== 'none' ? RECURRENCE_LABELS[evt.recurrence] : '';
                const reminderLabel = evt.reminder >= 0 ? (REMINDER_OPTIONS.find((o) => o.value === evt.reminder)?.label || '') : '';
                return (
                  <div className="cal-event" key={`${evt.id}-${idx}`} style={{ borderLeftColor: evt.color }}>
                    <div className="cal-event-time">
                      {evt.allDay ? '全天' : formatTime(startDate)}
                    </div>
                    <div className="cal-event-body">
                      <div className="cal-event-title">{evt.title}</div>
                      {evt.description && <div className="cal-event-desc">{evt.description}</div>}
                      <div className="cal-event-tags">
                        {recLabel && <span className="cal-tag cal-tag-recur">{recLabel}</span>}
                        {reminderLabel && <span className="cal-tag cal-tag-remind">🔔 {reminderLabel}</span>}
                      </div>
                    </div>
                    <div className="cal-event-actions">
                      <button type="button" className="cal-event-btn" title="编辑" aria-label={`编辑日程：${evt.title}`} onClick={() => {
                        // 编辑原始事件
                        const original = events.find((e) => e.id === evt.id);
                        if (original) { setEditingEvent(original); setFormVisible(true); }
                      }}>✎</button>
                      <button type="button" className="cal-event-btn delete" title="删除" aria-label={`删除日程：${evt.title}`} onClick={() => handleDeleteEvent(evt.id)}>✕</button>
                    </div>
                  </div>
                );
              })}
            </React.Fragment>
          ))
        )}
      </div>

      {/* 添加/编辑表单 */}
      {formVisible && (
        <EventForm
          initial={editingEvent ? { title: editingEvent.title, description: editingEvent.description, start: editingEvent.start, end: editingEvent.end, color: editingEvent.color, allDay: editingEvent.allDay, recurrence: editingEvent.recurrence, reminder: editingEvent.reminder } : undefined}
          isEdit={!!editingEvent}
          onSave={editingEvent ? handleEditEvent : handleAddEvent}
          onCancel={() => { setFormVisible(false); setEditingEvent(null); }}
        />
      )}
    </div>
  );
}

export default CalendarWidget;
