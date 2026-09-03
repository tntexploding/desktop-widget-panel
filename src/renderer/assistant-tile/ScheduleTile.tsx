import { useEffect, useMemo, useState } from 'react';
import type {
  AggregatedTopic,
  AggregationFeedback,
  AggregationSnapshot,
  AgendaItem,
  AgendaSnapshot,
  AssistantActionSnapshot,
  AssistantControlSnapshot,
  AssistantQuickActionKey,
  AssistantThemeMode,
  AssistantTileSize,
  CreateAssistantActionRequest,
  UpdateAgendaItemRequest,
  UpdateAssistantActionRequest,
} from '../../shared/types';
import type { ExpandedPanel } from '../App';
import ActionsPanel from './ActionsPanel';
import AgendaItemEditor from './AgendaItemEditor';
import AgendaOverview from './AgendaOverview';
import AssistantTile from './AssistantTile';
import MonitoringPanel from './MonitoringPanel';
import {
  BellIcon,
  BellOffIcon,
  CalendarIcon,
  CheckIcon,
  ChevronIcon,
  ClockIcon,
  CollapseIcon,
  ExpandIcon,
  LocationIcon,
  MoreIcon,
  SettingsIcon,
  WarningIcon,
} from './icons';
import { findAgendaConflict, type TileAttentionState } from './schedule-model';

interface ScheduleTileProps {
  actions: AssistantActionSnapshot | null;
  actionsError: string;
  agenda: AgendaSnapshot | null;
  aggregation: AggregationSnapshot | null;
  aggregationError: string;
  assistant: AssistantControlSnapshot | null;
  attention: TileAttentionState;
  error: string;
  feedback: string;
  feedbackExiting: boolean;
  loading: boolean;
  now: Date;
  panel: ExpandedPanel;
  size: AssistantTileSize;
  theme: AssistantThemeMode;
  onAggregationFeedback: (
    topicId: string,
    feedback: Exclude<AggregationFeedback, null> | 'clear',
  ) => Promise<boolean>;
  onChangePanel: (panel: ExpandedPanel) => void;
  onChangeSize: (size: AssistantTileSize) => void;
  onChangeTheme: (theme: AssistantThemeMode) => void;
  onClearFeedback: () => void;
  onCreateAction: (request: CreateAssistantActionRequest) => Promise<boolean>;
  onCreateTopicAction: (topic: AggregatedTopic) => Promise<boolean>;
  onDismissReminder: (reminderId: string) => void;
  onHideAgendaItem: (itemId: string) => Promise<boolean>;
  onQuickAction: (action: AssistantQuickActionKey) => void;
  onRefreshAggregation: () => Promise<boolean>;
  onResetAgendaItem: (itemId: string) => Promise<boolean>;
  onRestoreAgendaItem: (itemId: string) => Promise<boolean>;
  onSnoozeReminder: (reminderId: string) => void;
  onToggleReminders: (enabled: boolean) => void;
  onUpdateAction: (request: UpdateAssistantActionRequest) => Promise<boolean>;
  onUpdateAgendaItem: (request: UpdateAgendaItemRequest) => Promise<boolean>;
}

const ATTENTION_LABELS: Record<TileAttentionState, string> = {
  dormant: '安静',
  aware: '临近',
  actionable: '需要处理',
  critical: '存在冲突',
};

function sameLocalDay(left: Date, right: Date): boolean {
  return (
    left.getFullYear() === right.getFullYear() &&
    left.getMonth() === right.getMonth() &&
    left.getDate() === right.getDate()
  );
}

function dayLabel(date: Date, now: Date): string {
  if (sameLocalDay(date, now)) return '今天';
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (sameLocalDay(date, tomorrow)) return '明天';
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short' });
}

function timeText(date: Date): string {
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

function timeRange(item: AgendaItem, now: Date, includeDay = true): string {
  const start = new Date(item.start);
  const end = new Date(item.end);
  const range = `${timeText(start)}–${timeText(end)}`;
  return includeDay ? `${dayLabel(start, now)} ${range}` : range;
}

function countdown(item: AgendaItem, now: Date): string {
  if (item.ongoing) {
    const minutes = Math.max(1, Math.ceil((new Date(item.end).getTime() - now.getTime()) / 60_000));
    return `进行中 · ${minutes} 分钟后结束`;
  }
  const minutes = Math.max(
    0,
    Math.floor((new Date(item.start).getTime() - now.getTime()) / 60_000),
  );
  if (minutes < 60) return `${minutes} 分钟后`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} 小时后` : `${Math.floor(hours / 24)} 天后`;
}

function termLabel(snapshot: AgendaSnapshot | null): string {
  if (!snapshot?.term) return '统一日程';
  if (snapshot.term.phase === 'before') return `${snapshot.term.label} · 尚未开始`;
  if (snapshot.term.phase === 'after') return `${snapshot.term.label} · 已结束`;
  return `${snapshot.term.label} · 第 ${snapshot.term.currentWeek} 周`;
}

function AttentionIcon({ attention }: { attention: TileAttentionState }) {
  if (attention === 'critical') return <WarningIcon />;
  if (attention === 'actionable') return <ClockIcon />;
  return <CalendarIcon />;
}

function EmptySchedule({ warning }: { warning?: string }) {
  return (
    <div className="schedule-empty">
      <CalendarIcon />
      <strong>暂无后续安排</strong>
      <span>{warning || '有新安排时会在这里出现。'}</span>
    </div>
  );
}

function ScheduleTile(props: ScheduleTileProps) {
  const {
    actions,
    actionsError,
    agenda,
    aggregation,
    aggregationError,
    assistant,
    attention,
    error,
    feedback,
    feedbackExiting,
    loading,
    now,
    panel,
    size,
    theme,
    onAggregationFeedback,
    onChangePanel,
    onChangeSize,
    onChangeTheme,
    onClearFeedback,
    onCreateAction,
    onCreateTopicAction,
    onDismissReminder,
    onHideAgendaItem,
    onQuickAction,
    onRefreshAggregation,
    onResetAgendaItem,
    onRestoreAgendaItem,
    onSnoozeReminder,
    onToggleReminders,
    onUpdateAction,
    onUpdateAgendaItem,
  } = props;
  const [focusWithin, setFocusWithin] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editingAgendaId, setEditingAgendaId] = useState('');
  const conflict = useMemo(() => findAgendaConflict(agenda?.upcoming || []), [agenda]);
  const dueReminder = assistant?.reminders.pending.find((item) => item.status === 'due');
  const next = agenda?.next || null;
  const remindersEnabled = assistant?.settings.reminders.enabled !== false;
  const primaryActionLabel = assistant?.quickActions.codex.label || '打开本地工具';
  const secondaryActionLabel = assistant?.quickActions.entertainment.label || '打开常用链接';
  const focused = focusWithin || size === 'expanded';
  const editingAgendaItem = useMemo(
    () =>
      [...(agenda?.upcoming || []), ...(agenda?.hidden || [])].find(
        (item) => item.id === editingAgendaId,
      ) || null,
    [agenda, editingAgendaId],
  );
  const statusText = loading
    ? '正在读取日程'
    : error
      ? `日程读取失败：${error}`
      : conflict
        ? `${conflict[0].title} 与 ${conflict[1].title} 时间冲突`
        : `${ATTENTION_LABELS[attention]}。${next ? `下一项：${next.title}` : '暂无后续安排'}`;
  const collapsedLabel = next ? `${statusText}，${countdown(next, now)}` : statusText;

  useEffect(() => {
    if (size !== 'expanded') {
      setSettingsOpen(false);
      setEditingAgendaId('');
    }
  }, [size]);

  useEffect(() => {
    if (panel !== 'schedule') setEditingAgendaId('');
  }, [panel]);

  if (size === 'collapsed') {
    return (
      <AssistantTile
        ariaLabel="日程磁贴"
        attention={attention}
        focused={focusWithin}
        size={size}
        statusText={statusText}
      >
        <button
          aria-label={`${collapsedLabel}。放大到卡片`}
          className="collapsed-trigger"
          onBlur={() => setFocusWithin(false)}
          onClick={() => onChangeSize('compact')}
          onFocus={() => setFocusWithin(true)}
          type="button"
        >
          <AttentionIcon attention={attention} />
          {attention !== 'dormant' && <span aria-hidden="true" className="collapsed-state-mark" />}
        </button>
      </AssistantTile>
    );
  }

  return (
    <AssistantTile
      ariaLabel="下一项日程"
      attention={attention}
      focused={focused}
      size={size}
      statusText={statusText}
    >
      <div
        className="tile-content"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setFocusWithin(false);
        }}
        onFocus={() => setFocusWithin(true)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && settingsOpen) {
            event.stopPropagation();
            setSettingsOpen(false);
          }
        }}
      >
        <header className="tile-header">
          <div className="tile-identity">
            <AttentionIcon attention={attention} />
            <span>下一项</span>
            <span className="attention-label">{ATTENTION_LABELS[attention]}</span>
          </div>
          <div className="tile-header-actions">
            <button
              aria-label={size === 'compact' ? '放大到完全展开' : '已经完全展开'}
              className="icon-button"
              disabled={size === 'expanded'}
              onClick={() => onChangeSize('expanded')}
              title={size === 'compact' ? '放大' : '已经完全展开'}
              type="button"
            >
              <ExpandIcon />
            </button>
            <button
              aria-label={size === 'expanded' ? '缩小到卡片' : '缩小到图标'}
              className="icon-button"
              onClick={() => onChangeSize(size === 'expanded' ? 'compact' : 'collapsed')}
              title="缩小"
              type="button"
            >
              <CollapseIcon />
            </button>
            {size === 'expanded' && (
              <button
                aria-controls="tile-settings"
                aria-expanded={settingsOpen}
                aria-label="磁贴设置"
                className="icon-button"
                onClick={() => setSettingsOpen((open) => !open)}
                title="设置"
                type="button"
              >
                <MoreIcon />
              </button>
            )}
          </div>
        </header>

        {size === 'compact' ? (
          <button
            className="compact-summary"
            onClick={() => onChangeSize('expanded')}
            type="button"
          >
            {loading ? (
              <div aria-busy="true" aria-label="正在读取日程" className="schedule-loading">
                <span />
                <span />
              </div>
            ) : error ? (
              <div className="compact-error">
                <WarningIcon />
                <span>{error}</span>
              </div>
            ) : next ? (
              <>
                <div className="compact-time">
                  <strong>{countdown(next, now)}</strong>
                  <span>{timeRange(next, now)}</span>
                </div>
                <div className="compact-event">
                  <strong>{next.title}</strong>
                  <span>{next.location || next.teacher || termLabel(agenda)}</span>
                </div>
                <ChevronIcon className="compact-chevron" />
              </>
            ) : (
              <div className="compact-empty">
                <strong>暂无后续安排</strong>
                <span>{termLabel(agenda)}</span>
              </div>
            )}
          </button>
        ) : (
          <div className="expanded-layout">
            <nav aria-label="磁贴内容" className="tile-tabs">
              <button
                aria-pressed={panel === 'schedule'}
                onClick={() => onChangePanel('schedule')}
                type="button"
              >
                日程
              </button>
              <button
                aria-pressed={panel === 'actions'}
                onClick={() => onChangePanel('actions')}
                type="button"
              >
                事项
              </button>
              <button
                aria-pressed={panel === 'monitoring'}
                onClick={() => onChangePanel('monitoring')}
                type="button"
              >
                信息
              </button>
            </nav>

            {settingsOpen && (
              <aside aria-label="磁贴设置" className="tile-settings" id="tile-settings">
                <div className="settings-heading">
                  <SettingsIcon />
                  <strong>显示与提醒</strong>
                </div>
                <fieldset className="theme-choice">
                  <legend>主题</legend>
                  {(['system', 'light', 'dark'] as const).map((mode) => (
                    <label key={mode}>
                      <input
                        checked={theme === mode}
                        name="theme"
                        onChange={() => onChangeTheme(mode)}
                        type="radio"
                      />
                      <span>
                        {mode === 'system' ? '跟随系统' : mode === 'light' ? '浅色' : '深色'}
                      </span>
                    </label>
                  ))}
                </fieldset>
                <button
                  className="settings-action"
                  onClick={() => onToggleReminders(!remindersEnabled)}
                  type="button"
                >
                  {remindersEnabled ? <BellIcon /> : <BellOffIcon />}
                  <span>{remindersEnabled ? '提醒已开启' : '提醒已静音'}</span>
                </button>
                <div className="quick-actions" aria-label="快捷操作">
                  <button
                    disabled={assistant?.quickActions.codex.available === false}
                    onClick={() => onQuickAction('codex')}
                    type="button"
                  >
                    {primaryActionLabel}
                  </button>
                  <button
                    disabled={assistant?.quickActions.entertainment.available === false}
                    onClick={() => onQuickAction('entertainment')}
                    type="button"
                  >
                    {secondaryActionLabel}
                  </button>
                </div>
              </aside>
            )}

            <div className="expanded-scroll">
              {panel === 'schedule' && editingAgendaItem && (
                <AgendaItemEditor
                  item={editingAgendaItem}
                  onCancel={() => setEditingAgendaId('')}
                  onHide={onHideAgendaItem}
                  onReset={onResetAgendaItem}
                  onSave={onUpdateAgendaItem}
                />
              )}
              {panel === 'schedule' && !editingAgendaItem && (
                <div className="schedule-panel">
                  {(error || conflict) && (
                    <div className="critical-message" role="alert">
                      <WarningIcon />
                      <div>
                        <strong>{error ? '日程暂时不可用' : '发现日程冲突'}</strong>
                        <span>
                          {error || `${conflict?.[0].title} 与 ${conflict?.[1].title} 时间重叠`}
                        </span>
                      </div>
                    </div>
                  )}
                  {loading ? (
                    <div
                      aria-busy="true"
                      aria-label="正在读取日程"
                      className="expanded-loading"
                      role="status"
                    >
                      <span />
                      <span />
                      <span />
                    </div>
                  ) : next ? (
                    <article className="next-event">
                      <div className="event-eyebrow">
                        <span>{termLabel(agenda)}</span>
                        <span>
                          {next.source === 'course' ? '导入项' : '本地项'}
                          {next.customized ? ' · 已自定义' : ''}
                          {next.unifiedNote ? ' · 有统一备注' : ''}
                        </span>
                      </div>
                      <strong className="event-countdown">{countdown(next, now)}</strong>
                      <div className="event-title-row">
                        <h1>{next.title}</h1>
                        <button onClick={() => setEditingAgendaId(next.id)} type="button">
                          编辑
                        </button>
                      </div>
                      <p>
                        <ClockIcon />
                        {timeRange(next, now)}
                      </p>
                      {(next.location || next.teacher) && (
                        <p>
                          <LocationIcon />
                          {[next.location, next.teacher].filter(Boolean).join(' · ')}
                        </p>
                      )}
                      {next.unifiedNote && (
                        <p className="event-note event-unified-note">
                          <span>统一备注</span>
                          {next.unifiedNote}
                        </p>
                      )}
                      {next.note && (
                        <p className="event-note">
                          <span>本次备注</span>
                          {next.note}
                        </p>
                      )}
                    </article>
                  ) : (
                    <EmptySchedule warning={agenda?.warnings[0]} />
                  )}
                  {dueReminder && (
                    <section aria-label="待处理提醒" className="reminder-card">
                      <div>
                        <ClockIcon />
                        <strong>{dueReminder.detail || '需要处理'}</strong>
                      </div>
                      <p>{dueReminder.title}</p>
                      <div className="reminder-actions">
                        <button onClick={() => onSnoozeReminder(dueReminder.id)} type="button">
                          10 分钟后提醒
                        </button>
                        <button
                          aria-label="标记此提醒为已处理"
                          onClick={() => onDismissReminder(dueReminder.id)}
                          type="button"
                        >
                          <CheckIcon />
                          <span>标记已处理</span>
                        </button>
                      </div>
                    </section>
                  )}
                  {(agenda?.upcoming.length || 0) > 1 && (
                    <section className="upcoming-section">
                      <h2>接下来</h2>
                      <ol>
                        {agenda?.upcoming.slice(1, 8).map((item) => (
                          <li key={item.id}>
                            <time dateTime={item.start}>{timeText(new Date(item.start))}</time>
                            <button
                              className="agenda-row-copy"
                              onClick={() => setEditingAgendaId(item.id)}
                              type="button"
                            >
                              <strong>{item.title}</strong>
                              <span>
                                {item.note || item.location || dayLabel(new Date(item.start), now)}
                                {item.customized ? ' · 已自定义' : ''}
                              </span>
                              {item.unifiedNote && (
                                <small className="agenda-row-unified-note">
                                  统一备注 · {item.unifiedNote}
                                </small>
                              )}
                            </button>
                            <button
                              aria-label={`编辑 ${item.title}`}
                              className="agenda-edit-button"
                              onClick={() => setEditingAgendaId(item.id)}
                              type="button"
                            >
                              编辑
                            </button>
                          </li>
                        ))}
                      </ol>
                    </section>
                  )}
                  {(agenda?.warnings.length || 0) > 0 && !error && (
                    <div className="info-message">
                      <WarningIcon />
                      <span>{agenda?.warnings[0]}</span>
                    </div>
                  )}
                  {(agenda?.hidden.length || 0) > 0 && (
                    <details className="hidden-agenda">
                      <summary>已删除 / 隐藏 {agenda?.hidden.length} 项</summary>
                      <ul>
                        {agenda?.hidden.map((item) => (
                          <li key={item.id}>
                            <span>
                              <strong>{item.title}</strong>
                              <small>{timeRange(item, now)}</small>
                              {item.unifiedNote && <small>统一备注 · {item.unifiedNote}</small>}
                            </span>
                            <button onClick={() => void onRestoreAgendaItem(item.id)} type="button">
                              恢复
                            </button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {!loading && !error && (
                    <AgendaOverview
                      items={agenda?.upcoming || []}
                      now={now}
                      onEdit={setEditingAgendaId}
                    />
                  )}
                </div>
              )}
              {panel === 'actions' && (
                <ActionsPanel
                  error={actionsError}
                  onCreate={onCreateAction}
                  onUpdate={onUpdateAction}
                  snapshot={actions}
                />
              )}
              {panel === 'monitoring' && (
                <MonitoringPanel
                  error={aggregationError}
                  onCreateAction={onCreateTopicAction}
                  onFeedback={onAggregationFeedback}
                  onRefresh={onRefreshAggregation}
                  snapshot={aggregation}
                />
              )}
            </div>
          </div>
        )}
        {feedback && (
          <div className="tile-feedback" data-exiting={feedbackExiting} role="status">
            <span>{feedback}</span>
            <button aria-label="关闭提示" onClick={onClearFeedback} type="button">
              关闭
            </button>
          </div>
        )}
      </div>
    </AssistantTile>
  );
}

export default ScheduleTile;
