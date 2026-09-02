import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type {
  AgendaItem,
  AgendaSnapshot,
  AssistantActionPriority,
  AssistantControlSnapshot,
  AssistantQuickActionKey,
  AssistantThemeMode,
  AssistantTileSize,
  DesktopRuntimeSettings,
  DesktopRuntimeSnapshot,
} from '../../shared/types';
import type { ExpandedPanel } from '../App';
import AssistantTile from './AssistantTile';
import {
  BellIcon,
  BellOffIcon,
  CalendarIcon,
  CheckIcon,
  ChevronIcon,
  ClockIcon,
  CollapseIcon,
  CompactIcon,
  ExpandIcon,
  LocationIcon,
  MoreIcon,
  PlusIcon,
  SettingsIcon,
  WarningIcon,
} from './icons';
import { findAgendaConflict, type TileAttentionState } from './schedule-model';

interface ScheduleTileProps {
  agenda: AgendaSnapshot | null;
  assistant: AssistantControlSnapshot | null;
  attention: TileAttentionState;
  error: string;
  feedback: string;
  loading: boolean;
  now: Date;
  panel: ExpandedPanel;
  runtime: DesktopRuntimeSnapshot | null;
  size: AssistantTileSize;
  theme: AssistantThemeMode;
  onChangePanel: (panel: ExpandedPanel) => void;
  onChangeSize: (size: AssistantTileSize) => void;
  onChangeTheme: (theme: AssistantThemeMode) => void;
  onClearFeedback: () => void;
  onCreateAction: (title: string, priority: AssistantActionPriority) => Promise<boolean>;
  onDismissReminder: (reminderId: string) => void;
  onSnoozeReminder: (reminderId: string) => void;
  onToggleReminders: (enabled: boolean) => void;
  onQuickAction: (action: AssistantQuickActionKey) => void;
  onRuntimeSetting: (patch: Partial<DesktopRuntimeSettings>) => void;
  onCreateBackup: () => void;
  onRevealLogs: () => void;
}

const ATTENTION_LABELS: Record<TileAttentionState, string> = {
  dormant: '安静',
  aware: '临近',
  actionable: '需要处理',
  critical: '存在冲突',
};

function sameLocalDay(left: Date, right: Date): boolean {
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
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
  const minutes = Math.max(0, Math.floor((new Date(item.start).getTime() - now.getTime()) / 60_000));
  if (minutes < 60) return `${minutes} 分钟后`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时后`;
  return `${Math.floor(hours / 24)} 天后`;
}

function termLabel(snapshot: AgendaSnapshot | null): string {
  if (!snapshot?.term) return '统一日程';
  if (snapshot.term.phase === 'before') return `${snapshot.term.label} · 尚未开学`;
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

function ScheduleTile({
  agenda,
  assistant,
  attention,
  error,
  feedback,
  loading,
  now,
  panel,
  runtime,
  size,
  theme,
  onChangePanel,
  onChangeSize,
  onChangeTheme,
  onClearFeedback,
  onCreateAction,
  onDismissReminder,
  onSnoozeReminder,
  onToggleReminders,
  onQuickAction,
  onRuntimeSetting,
  onCreateBackup,
  onRevealLogs,
}: ScheduleTileProps) {
  const [focusWithin, setFocusWithin] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [captureTitle, setCaptureTitle] = useState('');
  const [capturePriority, setCapturePriority] = useState<AssistantActionPriority>('medium');
  const conflict = useMemo(() => findAgendaConflict(agenda?.upcoming || []), [agenda]);
  const dueReminder = assistant?.reminders.pending.find((item) => item.status === 'due');
  const next = agenda?.next || null;
  const remindersEnabled = assistant?.settings.reminders.enabled !== false;
  const focused = focusWithin || size === 'expanded';
  const statusText = loading
    ? '正在读取日程'
    : error
      ? `日程读取失败：${error}`
      : conflict
        ? `${conflict[0].title} 与 ${conflict[1].title} 时间冲突`
        : `${ATTENTION_LABELS[attention]}。${next ? `下一项：${next.title}` : '暂无后续安排'}`;
  const collapsedLabel = next ? `${statusText}，${countdown(next, now)}` : statusText;

  const submitCapture = async (event: FormEvent) => {
    event.preventDefault();
    const title = captureTitle.trim();
    if (!title) return;
    if (await onCreateAction(title, capturePriority)) setCaptureTitle('');
  };

  useEffect(() => {
    if (size !== 'expanded') setSettingsOpen(false);
  }, [size]);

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
          aria-label={`${collapsedLabel}。展开磁贴`}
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
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocusWithin(false);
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
            {size === 'compact' ? (
              <button aria-label="展开磁贴" className="icon-button" onClick={() => onChangeSize('expanded')} title="展开" type="button">
                <ExpandIcon />
              </button>
            ) : (
              <button aria-label="切换到紧凑磁贴" className="icon-button" onClick={() => onChangeSize('compact')} title="紧凑" type="button">
                <CompactIcon />
              </button>
            )}
            <button aria-label="收起磁贴" className="icon-button" onClick={() => onChangeSize('collapsed')} title="收起" type="button">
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
          <button className="compact-summary" onClick={() => onChangeSize('expanded')} type="button">
            {loading ? (
              <div aria-busy="true" aria-label="正在读取日程" className="schedule-loading">
                <span />
                <span />
              </div>
            ) : error ? (
              <div className="compact-error"><WarningIcon /><span>{error}</span></div>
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
              <div className="compact-empty"><strong>暂无后续安排</strong><span>{termLabel(agenda)}</span></div>
            )}
          </button>
        ) : (
          <div className="expanded-layout">
            <nav aria-label="磁贴内容" className="tile-tabs">
              <button aria-pressed={panel === 'schedule'} onClick={() => onChangePanel('schedule')} type="button">日程</button>
              <button aria-pressed={panel === 'capture'} onClick={() => onChangePanel('capture')} type="button">记录</button>
              <button aria-pressed={panel === 'runtime'} onClick={() => onChangePanel('runtime')} type="button">维护</button>
            </nav>

            {settingsOpen && (
              <aside aria-label="磁贴设置" className="tile-settings" id="tile-settings">
                <div className="settings-heading"><SettingsIcon /><strong>显示与提醒</strong></div>
                <fieldset className="theme-choice">
                  <legend>主题</legend>
                  {(['system', 'light', 'dark'] as const).map((mode) => (
                    <label key={mode}>
                      <input checked={theme === mode} name="theme" onChange={() => onChangeTheme(mode)} type="radio" />
                      <span>{mode === 'system' ? '跟随系统' : mode === 'light' ? '浅色' : '深色'}</span>
                    </label>
                  ))}
                </fieldset>
                <button className="settings-action" onClick={() => onToggleReminders(!remindersEnabled)} type="button">
                  {remindersEnabled ? <BellIcon /> : <BellOffIcon />}
                  <span>{remindersEnabled ? '提醒已开启' : '提醒已静音'}</span>
                </button>
                <div className="quick-actions" aria-label="快捷操作">
                  <button disabled={assistant?.quickActions.codex.available === false} onClick={() => onQuickAction('codex')} type="button">打开 Codex</button>
                  <button disabled={assistant?.quickActions.entertainment.available === false} onClick={() => onQuickAction('entertainment')} type="button">打开 Bilibili</button>
                </div>
              </aside>
            )}

            <div className="expanded-scroll">
              {panel === 'schedule' && (
                <div className="schedule-panel">
                  {(error || conflict) && (
                    <div className="critical-message" role="alert">
                      <WarningIcon />
                      <div>
                        <strong>{error ? '日程暂时不可用' : '发现日程冲突'}</strong>
                        <span>{error || `${conflict?.[0].title} 与 ${conflict?.[1].title} 时间重叠`}</span>
                      </div>
                    </div>
                  )}

                  {loading ? (
                    <div aria-busy="true" aria-label="正在读取日程" className="expanded-loading" role="status"><span /><span /><span /></div>
                  ) : next ? (
                    <article className="next-event">
                      <div className="event-eyebrow"><span>{termLabel(agenda)}</span><span>{next.source === 'course' ? '课程' : '日程'}</span></div>
                      <strong className="event-countdown">{countdown(next, now)}</strong>
                      <h1>{next.title}</h1>
                      <p><ClockIcon />{timeRange(next, now)}</p>
                      {(next.location || next.teacher) && (
                        <p><LocationIcon />{[next.location, next.teacher].filter(Boolean).join(' · ')}</p>
                      )}
                    </article>
                  ) : (
                    <EmptySchedule warning={agenda?.warnings[0]} />
                  )}

                  {dueReminder && (
                    <section aria-label="待处理提醒" className="reminder-card">
                      <div><ClockIcon /><strong>{dueReminder.detail || '需要处理'}</strong></div>
                      <p>{dueReminder.title}</p>
                      <div className="reminder-actions">
                        <button onClick={() => onSnoozeReminder(dueReminder.id)} type="button">10 分钟后提醒</button>
                        <button aria-label="标记此提醒为已处理" onClick={() => onDismissReminder(dueReminder.id)} type="button">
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
                        {agenda?.upcoming.slice(1, 5).map((item) => (
                          <li key={item.id}>
                            <time dateTime={item.start}>{timeText(new Date(item.start))}</time>
                            <div><strong>{item.title}</strong><span>{item.location || dayLabel(new Date(item.start), now)}</span></div>
                          </li>
                        ))}
                      </ol>
                    </section>
                  )}

                  {(agenda?.warnings.length || 0) > 0 && !error && (
                    <div className="info-message"><WarningIcon /><span>{agenda?.warnings[0]}</span></div>
                  )}
                </div>
              )}

              {panel === 'capture' && (
                <form className="capture-panel" onSubmit={(event) => void submitCapture(event)}>
                  <div className="panel-intro"><PlusIcon /><div><h1>快速记录</h1><p>先记下来，稍后再整理细节。</p></div></div>
                  <label>
                    <span>事项</span>
                    <textarea autoFocus maxLength={200} onChange={(event) => setCaptureTitle(event.target.value)} placeholder="例如：下课后整理实验报告" rows={4} value={captureTitle} />
                  </label>
                  <label>
                    <span>优先级</span>
                    <select onChange={(event) => setCapturePriority(event.target.value as AssistantActionPriority)} value={capturePriority}>
                      <option value="high">高</option>
                      <option value="medium">中</option>
                      <option value="low">低</option>
                    </select>
                  </label>
                  <button className="primary-action" disabled={!captureTitle.trim()} type="submit">记下事项</button>
                </form>
              )}

              {panel === 'runtime' && (
                <div className="runtime-panel">
                  <div className="panel-intro"><SettingsIcon /><div><h1>运行维护</h1><p>常驻、恢复与本地备份。</p></div></div>
                  {runtime?.onboardingRequired && (
                    <div className="onboarding-card">
                      <strong>Attention Spine 已准备好</strong>
                      <p>磁贴默认保持安静，只在需要时局部提高注意力。</p>
                      <button className="primary-action" onClick={() => onRuntimeSetting({ onboardingVersion: 1 })} type="button">完成初始设置</button>
                    </div>
                  )}
                  <dl className="runtime-facts">
                    <div><dt>上次退出</dt><dd>{runtime?.session.previousExit === 'unclean' ? '异常，已恢复' : '正常'}</dd></div>
                    <div><dt>本地备份</dt><dd>{runtime ? `${runtime.backup.count} 份` : '读取中'}</dd></div>
                    <div><dt>版本</dt><dd>{runtime?.appVersion || '开发模式'}</dd></div>
                  </dl>
                  <button aria-pressed={runtime?.settings.alwaysOnTop || false} className="settings-action" onClick={() => onRuntimeSetting({ alwaysOnTop: !runtime?.settings.alwaysOnTop })} type="button">
                    <CheckIcon /><span>{runtime?.settings.alwaysOnTop ? '保持置顶' : '停留在桌面层'}</span>
                  </button>
                  <button className="settings-action" onClick={onCreateBackup} type="button"><CheckIcon /><span>立即创建本地备份</span></button>
                  <button className="settings-action" onClick={onRevealLogs} type="button"><ChevronIcon /><span>查看运行日志</span></button>
                  {(runtime?.warnings.length || 0) > 0 && <div className="info-message"><WarningIcon /><span>{runtime?.warnings[0]}</span></div>}
                </div>
              )}
            </div>
          </div>
        )}

        {feedback && (
          <div className="tile-feedback" role="status">
            <span>{feedback}</span>
            <button aria-label="关闭提示" onClick={onClearFeedback} type="button">关闭</button>
          </div>
        )}
      </div>
    </AssistantTile>
  );
}

export default ScheduleTile;
