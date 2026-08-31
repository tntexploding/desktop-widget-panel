import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AssistantCenterOpenRequest,
  AssistantControlSnapshot,
  AssistantQuickActionKey,
  AssistantReminderAction,
  AssistantReminderItem,
  AssistantSourceNavigation,
  CreateAssistantActionRequest,
  UpdateAssistantControlSettingsRequest,
} from '../../../shared/types';
import AppDialog from '../AppDialog';
import AssistantControlSettings from './AssistantControlSettings';
import AssistantExecutionHistory from './AssistantExecutionHistory';
import AssistantQuickCapture from './AssistantQuickCapture';
import AssistantReminderList from './AssistantReminderList';
import './AssistantControl.css';

interface AssistantControlCenterProps {
  snapshot: AssistantControlSnapshot | null;
  initialFocus: AssistantCenterOpenRequest['focus'];
  reminderFocusId?: string;
  onSnapshot: (snapshot: AssistantControlSnapshot) => void;
  onNavigateSource: (navigation: AssistantSourceNavigation) => boolean;
  onClose: () => void;
}

function formatAgendaTime(snapshot: AssistantControlSnapshot, now: Date): { countdown: string; range: string } {
  const item = snapshot.nextAgenda;
  if (!item) return { countdown: '当前没有后续安排', range: '日程为空' };
  const start = new Date(item.start);
  const end = new Date(item.end);
  const minutes = Math.round((start.getTime() - now.getTime()) / 60_000);
  const countdown = item.ongoing ? '正在进行'
    : minutes <= 0 ? '即将开始'
      : minutes < 60 ? `${minutes} 分钟后`
        : minutes < 24 * 60 ? `${Math.floor(minutes / 60)} 小时后`
          : `${Math.floor(minutes / (24 * 60))} 天后`;
  const day = start.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric', weekday: 'short' });
  const startTime = start.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const endTime = end.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  return { countdown, range: `${day} ${startTime}–${endTime}` };
}

function AssistantControlCenter({
  snapshot: externalSnapshot,
  initialFocus,
  reminderFocusId,
  onSnapshot,
  onNavigateSource,
  onClose,
}: AssistantControlCenterProps) {
  const [snapshot, setSnapshot] = useState(externalSnapshot);
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => new Date());

  const acceptSnapshot = useCallback((next: AssistantControlSnapshot) => {
    setSnapshot(next);
    onSnapshot(next);
  }, [onSnapshot]);

  useEffect(() => {
    if (externalSnapshot) setSnapshot(externalSnapshot);
  }, [externalSnapshot]);

  useEffect(() => {
    let cancelled = false;
    if (!window.electronAPI?.getAssistantControlSnapshot) return undefined;
    void window.electronAPI.getAssistantControlSnapshot()
      .then((next) => { if (!cancelled) acceptSnapshot(next); })
      .catch((loadError: any) => { if (!cancelled) setError(loadError?.message || '读取助手状态失败'); });
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [acceptSnapshot]);

  const refresh = async () => {
    const next = await window.electronAPI?.getAssistantControlSnapshot?.();
    if (next) acceptSnapshot(next);
  };

  const createAction = async (request: CreateAssistantActionRequest): Promise<boolean> => {
    if (!window.electronAPI?.createAssistantAction) return false;
    setBusyKey('capture');
    setError('');
    setNotice('');
    try {
      await window.electronAPI.createAssistantAction(request);
      await refresh();
      setNotice(request.dueAt ? '已记录并进入提醒队列。' : '已加入行动收件箱，之后可再安排时间。');
      return true;
    } catch (createError: any) {
      setError(createError?.message || '记录事项失败');
      return false;
    } finally {
      setBusyKey('');
    }
  };

  const updateSettings = async (patch: UpdateAssistantControlSettingsRequest): Promise<boolean> => {
    if (!window.electronAPI?.updateAssistantControlSettings) return false;
    setBusyKey('settings');
    setError('');
    setNotice('');
    try {
      acceptSnapshot(await window.electronAPI.updateAssistantControlSettings(patch));
      setNotice('助手设置已保存并立即生效。');
      return true;
    } catch (updateError: any) {
      setError(updateError?.message || '保存助手设置失败');
      return false;
    } finally {
      setBusyKey('');
    }
  };

  const mutateReminder = async (item: AssistantReminderItem, action: 'snooze' | 'dismiss') => {
    if (!window.electronAPI) return;
    setBusyKey(item.id);
    setError('');
    setNotice('');
    try {
      const result = action === 'snooze'
        ? await window.electronAPI.snoozeAssistantReminder({ reminderId: item.id, minutes: snapshot?.settings.reminders.defaultSnoozeMinutes })
        : await window.electronAPI.dismissAssistantReminder(item.id);
      acceptSnapshot(result.snapshot);
      if (!result.success) throw new Error(result.error || '提醒更新失败');
      setNotice(action === 'snooze' ? '已安排稍后提醒。' : '本次提醒已忽略；事项本身未被删除。');
    } catch (mutationError: any) {
      setError(mutationError?.message || '提醒更新失败');
    } finally {
      setBusyKey('');
    }
  };

  const executeReminderAction = async (item: AssistantReminderItem, action: AssistantReminderAction) => {
    if (!window.electronAPI?.executeAssistantReminderAction) return;
    setBusyKey(item.id);
    setError('');
    setNotice('');
    try {
      const result = await window.electronAPI.executeAssistantReminderAction({ reminderId: item.id, action });
      acceptSnapshot(result.snapshot);
      if (!result.success) throw new Error(result.error || '提醒操作执行失败');
      if (result.navigation) {
        if (!onNavigateSource(result.navigation)) throw new Error('当前布局中没有对应磁贴，请先从添加菜单补充该磁贴');
        return;
      }
      setNotice(action === 'complete' ? '行动已完成，提醒与行动收件箱已同步。' : '已请求打开行动目标。');
    } catch (executionError: any) {
      setError(executionError?.message || '提醒操作执行失败');
    } finally {
      setBusyKey('');
    }
  };

  const executeQuickAction = async (action: AssistantQuickActionKey) => {
    if (!window.electronAPI?.executeAssistantQuickAction) return;
    setBusyKey(action);
    setError('');
    setNotice('');
    try {
      const result = await window.electronAPI.executeAssistantQuickAction(action);
      if (!result.success) throw new Error(result.error || '快捷动作执行失败');
      setNotice(action === 'codex' ? '已请求打开 Codex。' : '已打开娱乐入口。');
    } catch (quickError: any) {
      setError(quickError?.message || '快捷动作执行失败');
    } finally {
      setBusyKey('');
    }
  };

  const agendaTime = useMemo(() => snapshot ? formatAgendaTime(snapshot, now) : null, [snapshot, now]);
  const initialFocusSelector = initialFocus === 'reminders'
    ? reminderFocusId
      ? `[data-reminder-id="${CSS.escape(reminderFocusId)}"] button`
      : '.assistant-reminder-actions button'
    : '[data-assistant-capture]';

  const navigateNextAgenda = () => {
    if (!snapshot?.nextAgenda) return;
    if (!onNavigateSource({ widgetType: 'agenda', sourceId: snapshot.nextAgenda.id })) {
      setError('当前布局中没有“下一项”磁贴，请先从添加菜单补充该磁贴');
    }
  };

  return (
    <AppDialog
      labelledBy="assistant-control-title"
      describedBy="assistant-control-description"
      className="assistant-control-dialog"
      initialFocusSelector={initialFocusSelector}
      onClose={onClose}
    >
      <header className="assistant-control-header">
        <div>
          <span>DESKTOP CONSOLE / ASSISTANT</span>
          <h2 id="assistant-control-title">助手控制中心</h2>
          <p id="assistant-control-description">从记录、提醒到完成与打开目标，集中在一个安全入口。</p>
        </div>
        <button type="button" className="assistant-close-button" aria-label="关闭助手控制中心" onClick={onClose}>×</button>
      </header>

      {!snapshot ? (
        <div className="assistant-control-loading" aria-busy="true" role="status">正在读取本机助手状态…</div>
      ) : (
        <div className="assistant-control-body" aria-busy={Boolean(busyKey)} data-ark-theme="ark" data-ark-depth="moderate">
          <div className="assistant-status-strip" aria-label="助手当前状态">
            <span className={snapshot.settings.reminders.enabled ? 'is-active' : ''}>{snapshot.settings.reminders.enabled ? '提醒运行中' : '提醒已暂停'}</span>
            <span>{snapshot.quietHoursActive ? '当前为静默时段' : '通知可送达'}</span>
            <span>{snapshot.actionCounts.open} 项待处理</span>
            <span>{snapshot.actionCounts.overdue} 项逾期</span>
            <span>{snapshot.settings.globalShortcut.enabled ? snapshot.settings.globalShortcut.accelerator : '全局入口已关闭'}</span>
          </div>

          {(error || notice) && <div className={`assistant-control-message${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>{error || notice}</div>}

          <div className="assistant-control-stage">
            <div className="assistant-primary-column">
              <AssistantQuickCapture busy={busyKey === 'capture'} onCreate={createAction} />
              <section className="assistant-next" aria-labelledby="assistant-next-title">
                <div className="assistant-section-heading"><span>NEXT / 02</span><h3 id="assistant-next-title">下一项</h3></div>
                {snapshot.nextAgenda ? (
                  <div className="assistant-next-content">
                    <span className="assistant-next-countdown">{agendaTime?.countdown}</span>
                    <strong>{snapshot.nextAgenda.title}</strong>
                    <p>{agendaTime?.range}</p>
                    {(snapshot.nextAgenda.location || snapshot.nextAgenda.teacher) && <small>{[snapshot.nextAgenda.location, snapshot.nextAgenda.teacher].filter(Boolean).join(' · ')}</small>}
                    <button type="button" className="assistant-source-button" onClick={navigateNextAgenda}>定位日程</button>
                  </div>
                ) : (
                  <div className="assistant-next-empty"><strong>暂无后续安排</strong><span>课表与手动日程都会汇总到这里。</span></div>
                )}
              </section>
            </div>

            <aside className="assistant-quick-actions" aria-labelledby="assistant-quick-actions-title">
              <div className="assistant-section-heading"><span>EXECUTE / 04</span><h3 id="assistant-quick-actions-title">快捷执行</h3></div>
              <button type="button" className="assistant-quick-action is-primary" disabled={busyKey === 'codex' || !snapshot.quickActions.codex.available} onClick={() => void executeQuickAction('codex')}>
                <span aria-hidden="true">CX</span><strong>打开 Codex</strong><small>{snapshot.quickActions.codex.detail}</small>
              </button>
              <button type="button" className="assistant-quick-action" disabled={busyKey === 'entertainment' || !snapshot.quickActions.entertainment.available} onClick={() => void executeQuickAction('entertainment')}>
                <span aria-hidden="true">BV</span><strong>打开 Bilibili</strong><small>{snapshot.quickActions.entertainment.detail}</small>
              </button>
              <div className="assistant-quick-facts">
                <div><span>已安排行动</span><strong>{snapshot.actionCounts.scheduled}</strong></div>
                <div><span>待整理行动</span><strong>{snapshot.actionCounts.unscheduled}</strong></div>
              </div>
            </aside>
          </div>

          <AssistantReminderList
            pending={snapshot.reminders.pending}
            recent={snapshot.reminders.recent}
            defaultSnoozeMinutes={snapshot.settings.reminders.defaultSnoozeMinutes}
            busyId={busyKey}
            onSnooze={(item) => void mutateReminder(item, 'snooze')}
            onDismiss={(item) => void mutateReminder(item, 'dismiss')}
            onExecute={(item, action) => void executeReminderAction(item, action)}
          />

          {snapshot.warnings.length > 0 && <div className="assistant-control-warnings" role="status"><strong>需要关注</strong><ul>{snapshot.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></div>}
          <AssistantExecutionHistory records={snapshot.executions.recent} />
          <AssistantControlSettings snapshot={snapshot} busy={busyKey === 'settings'} onUpdate={updateSettings} />
        </div>
      )}
    </AppDialog>
  );
}

export default AssistantControlCenter;
