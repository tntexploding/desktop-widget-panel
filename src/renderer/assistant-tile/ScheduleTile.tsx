import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import type {
  AggregatedTopic,
  AggregationFeedback,
  AggregationSnapshot,
  AgendaItem,
  AgendaSnapshot,
  AssistantActionSnapshot,
  AssistantActionQuery,
  AssistantActionPage,
  AssistantActionBatchRequest,
  AssistantControlSnapshot,
  AssistantThemeMode,
  AssistantTileSize,
  CreateAssistantActionRequest,
  QuickLaunchSnapshot,
  SettingsSectionTarget,
  UpdateAgendaItemRequest,
  UpdateAssistantActionRequest,
  UpdateAssistantFocusRequest,
} from '../../shared/types';
import type { ExpandedPanel, TransientNotice } from '../App';
import ActionsPanel from './ActionsPanel';
import AgendaItemEditor from './AgendaItemEditor';
import AssistantTile from './AssistantTile';
import FocusPanel from './FocusPanel';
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
  FocusIcon,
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
  quickLaunch: QuickLaunchSnapshot | null;
  size: AssistantTileSize;
  theme: AssistantThemeMode;
  transientNotice: TransientNotice | null;
  transientNoticeExiting: boolean;
  onAggregationFeedback: (
    topicId: string,
    feedback: Exclude<AggregationFeedback, null> | 'clear',
  ) => Promise<boolean>;
  onChangePanel: (panel: ExpandedPanel) => void;
  onChangeSize: (size: AssistantTileSize) => void;
  onChangeTheme: (theme: AssistantThemeMode) => void;
  onClearFeedback: () => void;
  onQueryActions: (request: AssistantActionQuery) => Promise<AssistantActionPage>;
  onBatchActions: (request: AssistantActionBatchRequest) => Promise<boolean>;
  onCreateAction: (request: CreateAssistantActionRequest) => Promise<boolean>;
  onCreateTopicAction: (topic: AggregatedTopic) => Promise<boolean>;
  onDismissReminder: (reminderId: string) => void;
  onDismissTransientNotice: () => void;
  onHideAgendaItem: (itemId: string) => Promise<boolean>;
  onQuickLaunch: (itemId: string) => void;
  onOpenSettings: (section: SettingsSectionTarget) => void;
  onRefreshAggregation: () => Promise<boolean>;
  onResetAgendaItem: (itemId: string) => Promise<boolean>;
  onSnoozeReminder: (reminderId: string) => void;
  onToggleReminders: (enabled: boolean) => void;
  onUpdateAction: (request: UpdateAssistantActionRequest) => Promise<boolean>;
  onUpdateFocus: (request: UpdateAssistantFocusRequest) => Promise<boolean>;
  onUpdateAgendaItem: (request: UpdateAgendaItemRequest) => Promise<boolean>;
}

const PANEL_ITEMS: Array<{ id: ExpandedPanel; label: string }> = [
  { id: 'schedule', label: '日程' },
  { id: 'focus', label: '当前关注' },
  { id: 'actions', label: '事项' },
  { id: 'monitoring', label: '信息' },
];

const NOTICE_SOURCE_LABELS: Record<TransientNotice['source'], string> = {
  qq: 'QQ',
  cloud: '云端',
  timer: '定时',
};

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

function calendarDateText(date: Date): string {
  const calendarDate = date.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const weekday = date.toLocaleDateString('zh-CN', { weekday: 'long' });
  return `${calendarDate} · ${weekday}`;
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

function actionDueLabel(value?: string): string {
  if (!value) return '未安排时间';
  return new Date(value).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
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
    quickLaunch,
    size,
    theme,
    transientNotice,
    transientNoticeExiting,
    onAggregationFeedback,
    onChangePanel,
    onChangeSize,
    onChangeTheme,
    onClearFeedback,
    onCreateAction,
    onQueryActions,
    onBatchActions,
    onCreateTopicAction,
    onDismissReminder,
    onDismissTransientNotice,
    onHideAgendaItem,
    onQuickLaunch,
    onOpenSettings,
    onRefreshAggregation,
    onResetAgendaItem,
    onSnoozeReminder,
    onToggleReminders,
    onUpdateAction,
    onUpdateFocus,
    onUpdateAgendaItem,
  } = props;
  const [focusWithin, setFocusWithin] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<'root' | 'quick-launch'>('root');
  const [editingAgendaId, setEditingAgendaId] = useState('');
  const conflict = useMemo(() => findAgendaConflict(agenda?.upcoming || []), [agenda]);
  const dueReminder = assistant?.reminders.pending.find((item) => item.status === 'due');
  const next = agenda?.next || null;
  const activeAction = useMemo(
    () => actions?.actions.find((action) => action.id === actions.focus.activeActionId) || null,
    [actions],
  );
  const isCompactFocusMode = size === 'compact' && panel === 'focus';
  const isCompactFocusEmpty = isCompactFocusMode && !activeAction;
  const currentDateLabel = calendarDateText(now);
  const currentTimeLabel = timeText(now);
  const visibleTransientNotice = !activeAction && size === 'compact' && panel !== 'focus'
    ? transientNotice
    : null;
  const showFocusIdentity = Boolean(activeAction) || panel === 'focus';
  const remindersEnabled = assistant?.settings.reminders.enabled !== false;
  const focused = focusWithin || size === 'expanded';
  const editingAgendaItem = useMemo(
    () =>
      [...(agenda?.upcoming || []), ...(agenda?.hidden || [])].find(
        (item) => item.id === editingAgendaId,
      ) || null,
    [agenda, editingAgendaId],
  );
  const scheduleStatusText = loading
    ? '正在读取日程'
    : error
      ? `日程读取失败：${error}`
      : conflict
        ? `${conflict[0].title} 与 ${conflict[1].title} 时间冲突`
        : `${ATTENTION_LABELS[attention]}。${next ? `下一项：${next.title}` : '暂无后续安排'}`;
  const statusText = activeAction
    ? `正在进行：${activeAction.title}`
    : visibleTransientNotice
      ? `${NOTICE_SOURCE_LABELS[visibleTransientNotice.source]}提醒：${visibleTransientNotice.status}`
      : isCompactFocusEmpty
        ? '当前没有正在进行的事项'
        : scheduleStatusText;
  const collapsedLabel = !activeAction && !visibleTransientNotice && next
    ? `${statusText}，${countdown(next, now)}`
    : statusText;
  const headerLabel = activeAction
    ? '当前关注'
    : visibleTransientNotice
      ? '临时提醒'
      : panel === 'focus'
        ? '当前关注'
        : '下一项';

  const openExpanded = () => {
    if (activeAction) onChangePanel('focus');
    onChangeSize('expanded');
  };

  const handlePanelKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    currentPanel: ExpandedPanel,
  ) => {
    const currentIndex = PANEL_ITEMS.findIndex((item) => item.id === currentPanel);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % PANEL_ITEMS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + PANEL_ITEMS.length) % PANEL_ITEMS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = PANEL_ITEMS.length - 1;
    else return;
    event.preventDefault();
    const nextPanel = PANEL_ITEMS[nextIndex].id;
    onChangePanel(nextPanel);
    window.requestAnimationFrame(() => document.getElementById(`tile-tab-${nextPanel}`)?.focus());
  };

  useEffect(() => {
    if (size !== 'expanded') {
      setSettingsOpen(false);
      setSettingsView('root');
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
          {activeAction
            ? <FocusIcon />
            : visibleTransientNotice
              ? <BellIcon />
              : <AttentionIcon attention={attention} />}
          {attention !== 'dormant' && <span aria-hidden="true" className="collapsed-state-mark" />}
        </button>
      </AssistantTile>
    );
  }

  return (
    <AssistantTile
      ariaLabel={headerLabel}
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
            if (settingsView === 'quick-launch') setSettingsView('root');
            else setSettingsOpen(false);
          }
        }}
      >
        <header className="tile-header">
          <div className="tile-identity">
            {showFocusIdentity
              ? <FocusIcon />
              : visibleTransientNotice
                ? <BellIcon />
                : <AttentionIcon attention={attention} />}
            <span>{headerLabel}</span>
            <span className="attention-label">
              {activeAction
                ? '正在进行'
                : visibleTransientNotice
                  ? NOTICE_SOURCE_LABELS[visibleTransientNotice.source]
                  : panel === 'focus'
                    ? `${actions?.counts.focused || 0}/${actions?.focus.limit || 3}`
                    : ATTENTION_LABELS[attention]}
            </span>
          </div>
          <div className="tile-header-actions">
            <button
              aria-label={size === 'compact' ? '放大到完全展开' : '已经完全展开'}
              className="icon-button"
              disabled={size === 'expanded'}
              onClick={openExpanded}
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
                onClick={() => {
                  setSettingsOpen((open) => {
                    if (open) setSettingsView('root');
                    return !open;
                  });
                }}
                title="设置"
                type="button"
              >
                <MoreIcon />
              </button>
            )}
          </div>
        </header>

        {size === 'compact' && visibleTransientNotice ? (
          <div
            className="compact-summary compact-notice"
            data-exiting={transientNoticeExiting}
            key={visibleTransientNotice.id}
            aria-label={`临时提醒：${visibleTransientNotice.status}`}
            role="group"
          >
            <div className="compact-time">
              <strong>{timeText(new Date(visibleTransientNotice.occurredAt))}</strong>
              <span>{NOTICE_SOURCE_LABELS[visibleTransientNotice.source]}</span>
            </div>
            <div className="compact-event">
              <strong>{visibleTransientNotice.status}</strong>
              <span>{visibleTransientNotice.title}</span>
            </div>
            <button
              aria-label="解除临时提醒"
              className="compact-notice-dismiss"
              onClick={onDismissTransientNotice}
              type="button"
            >
              解除
            </button>
          </div>
        ) : size === 'compact' ? (
          <button
            aria-label={isCompactFocusEmpty
              ? `${currentDateLabel} ${currentTimeLabel}。打开当前关注`
              : undefined}
            className="compact-summary"
            onClick={openExpanded}
            type="button"
          >
            {activeAction ? (
              <>
                <div className="compact-time">
                  <strong>正在进行</strong>
                  <span>优先级 {activeAction.priorityScore.toLocaleString('zh-CN', { maximumFractionDigits: 3 })}</span>
                </div>
                <div className="compact-event">
                  <strong>{activeAction.title}</strong>
                  <span>{actionDueLabel(activeAction.dueAt)}</span>
                </div>
                <ChevronIcon className="compact-chevron" />
              </>
            ) : isCompactFocusEmpty ? (
              <div className="compact-empty">
                <strong>
                  <time dateTime={now.toISOString()}>{currentTimeLabel}</time>
                </strong>
                <span>{currentDateLabel}</span>
              </div>
            ) : loading ? (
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
            <div aria-label="磁贴内容" className="tile-tabs" role="tablist">
              {PANEL_ITEMS.map((item) => (
                <button
                  aria-controls={`tile-panel-${item.id}`}
                  aria-selected={panel === item.id}
                  id={`tile-tab-${item.id}`}
                  key={item.id}
                  onClick={() => onChangePanel(item.id)}
                  onKeyDown={(event) => handlePanelKeyDown(event, item.id)}
                  role="tab"
                  tabIndex={panel === item.id ? 0 : -1}
                  type="button"
                >
                  {item.label}
                </button>
              ))}
            </div>

            {settingsOpen && (
              <aside aria-label="磁贴设置" className="tile-settings" id="tile-settings">
                {settingsView === 'root' ? (
                  <>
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
                    <button
                      className="settings-action settings-action--disclosure"
                      onClick={() => setSettingsView('quick-launch')}
                      type="button"
                    >
                      <span>快速打开…</span>
                      <ChevronIcon />
                    </button>
                  </>
                ) : (
                  <>
                    <div className="settings-heading quick-launch-heading">
                      <button
                        aria-label="返回显示与提醒"
                        className="icon-button quick-launch-back"
                        onClick={() => setSettingsView('root')}
                        type="button"
                      >
                        <ChevronIcon />
                      </button>
                      <span>
                        <strong>快速打开</strong>
                        <small>选择一个已配置项目</small>
                      </span>
                    </div>
                    <div className="quick-launch-list" aria-label="快速打开项目">
                      {(quickLaunch?.items || []).map((item) => (
                        <button
                          disabled={!item.available}
                          key={item.id}
                          onClick={() => {
                            onQuickLaunch(item.id);
                            setSettingsOpen(false);
                            setSettingsView('root');
                          }}
                          type="button"
                        >
                          <span aria-hidden="true" className="quick-launch-mark">
                            {Array.from(item.label)[0]?.toLocaleUpperCase() || '·'}
                          </span>
                          <span>
                            <strong>{item.label}</strong>
                            <small>{item.detail}</small>
                          </span>
                          <ChevronIcon />
                        </button>
                      ))}
                      {(quickLaunch?.items.length || 0) === 0 && (
                        <p className="quick-launch-empty">尚未配置快速打开项目。</p>
                      )}
                    </div>
                  <button
                    className="settings-action"
                    onClick={() => {
                      setSettingsOpen(false);
                      setSettingsView('root');
                      onOpenSettings('assistant');
                    }}
                    type="button"
                  >
                    <SettingsIcon />
                    <span>编辑快速打开列表…</span>
                  </button>
                  </>
                )}
              </aside>
            )}

            <div
              aria-labelledby={`tile-tab-${panel}`}
              className="expanded-scroll"
              id={`tile-panel-${panel}`}
              role="tabpanel"
              tabIndex={0}
            >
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
                          {assistant?.settings.reminders.defaultSnoozeMinutes ?? 10} 分钟后提醒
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
                  {!loading && !error && (
                    <button
                      className="schedule-manage-button"
                      onClick={() => onOpenSettings('agenda')}
                      type="button"
                    >
                      <SettingsIcon />
                      <span>
                        <strong>管理全部日程</strong>
                        <small>在独立设置页浏览、编辑和恢复未来安排</small>
                      </span>
                      <ChevronIcon />
                    </button>
                  )}
                </div>
              )}
              {panel === 'focus' && (
                <FocusPanel
                  error={actionsError}
                  onCreate={onCreateAction}
                  onUpdate={onUpdateAction}
                  onUpdateFocus={onUpdateFocus}
                  snapshot={actions}
                />
              )}
              {panel === 'actions' && (
                <ActionsPanel
                  onQuery={onQueryActions}
                  onBatch={onBatchActions}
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
