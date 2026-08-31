import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AssistantAction,
  AssistantActionMutationResult,
  AssistantActionSnapshot,
  AssistantSourceNavigation,
  CreateAssistantActionRequest,
  UpdateAssistantActionRequest,
} from '../../shared/types';
import AssistantActionComposer from './AssistantActionComposer';
import AssistantActionItem from './AssistantActionItem';
import './AssistantActionWidget.css';

type View = 'open' | 'done';

const CALENDAR_COLORS = { high: '#ff6b6b', medium: '#00d4ff', low: '#52e8a0' } as const;

function tomorrowMorning(): string {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  date.setHours(9, 0, 0, 0);
  return date.toISOString();
}

function AssistantActionWidget() {
  const [snapshot, setSnapshot] = useState<AssistantActionSnapshot | null>(null);
  const [view, setView] = useState<View>('open');
  const [busyKey, setBusyKey] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [focusedActionId, setFocusedActionId] = useState('');
  const rootRef = useRef<HTMLElement>(null);
  const focusTimerRef = useRef<number | null>(null);

  const load = useCallback(async () => {
    if (!window.electronAPI?.getAssistantActionSnapshot) {
      setError('行动收件箱仅在桌面应用中可用');
      setLoading(false);
      return;
    }
    try {
      setSnapshot(await window.electronAPI.getAssistantActionSnapshot({ includeCompleted: true, limit: 500 }));
      setError('');
    } catch (loadError: any) {
      setError(loadError?.message || '读取行动收件箱失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const unsubscribe = window.electronAPI?.onAssistantActionSnapshot?.((next) => {
      setSnapshot(next);
      setLoading(false);
    });
    return () => unsubscribe?.();
  }, [load]);

  useEffect(() => {
    const handleSourceFocus = (event: Event) => {
      const detail = (event as CustomEvent<AssistantSourceNavigation>).detail;
      if (!detail || detail.widgetType !== 'assistantActions') return;
      setView('open');
      setFocusedActionId(detail.sourceId);
      if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
      focusTimerRef.current = window.setTimeout(() => {
        setFocusedActionId('');
        focusTimerRef.current = null;
      }, 2400);
    };
    window.addEventListener('desktop-console:assistant-source-focus', handleSourceFocus);
    return () => {
      window.removeEventListener('desktop-console:assistant-source-focus', handleSourceFocus);
      if (focusTimerRef.current) window.clearTimeout(focusTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!focusedActionId || view !== 'open') return undefined;
    const frame = window.requestAnimationFrame(() => {
      const item = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-assistant-action-id]') || [])]
        .find((candidate) => candidate.dataset.assistantActionId === focusedActionId);
      item?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      item?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusedActionId, snapshot, view]);

  const create = async (request: CreateAssistantActionRequest): Promise<boolean> => {
    if (!window.electronAPI?.createAssistantAction) return false;
    setBusyKey('create');
    setError('');
    setNotice('');
    try {
      const result = await window.electronAPI.createAssistantAction(request);
      setSnapshot(result.snapshot);
      setView('open');
      setNotice(result.created === false ? '这条来源已经在行动收件箱中。' : '已加入行动收件箱。');
      return true;
    } catch (createError: any) {
      setError(createError?.message || '保存行动失败');
      return false;
    } finally {
      setBusyKey('');
    }
  };

  const update = async (request: UpdateAssistantActionRequest): Promise<AssistantActionMutationResult | null> => {
    if (!window.electronAPI?.updateAssistantAction) return null;
    setBusyKey(request.id);
    setError('');
    setNotice('');
    try {
      const result = await window.electronAPI.updateAssistantAction(request);
      setSnapshot(result.snapshot);
      return result;
    } catch (updateError: any) {
      setError(updateError?.message || '更新行动失败');
      return null;
    } finally {
      setBusyKey('');
    }
  };

  const addToCalendar = async (action: AssistantAction) => {
    if (!action.dueAt || !window.electronAPI?.addCalendarEvent) return;
    setBusyKey(action.id);
    setError('');
    setNotice('');
    const start = new Date(action.dueAt);
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    try {
      const result = await window.electronAPI.addCalendarEvent({
        id: `assistant-${action.id}`,
        title: action.title,
        description: [action.notes, `来源：${action.sourceLabel || '行动收件箱'}`].filter(Boolean).join('\n'),
        start: start.toISOString(),
        end: end.toISOString(),
        color: CALENDAR_COLORS[action.priority],
        allDay: false,
        recurrence: 'none',
        reminder: 15,
      });
      if (!result?.success) throw new Error(result?.error || '日程磁贴未接受该行动');
      setNotice('已发送到面板；若已有日程磁贴，将按固定 ID 去重加入。');
    } catch (calendarError: any) {
      setError(calendarError?.message || '加入日程失败');
    } finally {
      setBusyKey('');
    }
  };

  const openTarget = async (action: AssistantAction) => {
    if (!action.target || !window.electronAPI?.openAssistantActionTarget) return;
    setBusyKey(action.id);
    setError('');
    try {
      const result = await window.electronAPI.openAssistantActionTarget(action.id);
      if (!result?.success) throw new Error(result?.error || '无法打开目标');
    } catch (openError: any) {
      setError(openError?.message || '无法打开目标');
    } finally {
      setBusyKey('');
    }
  };

  const visibleActions = useMemo(() => (snapshot?.actions || []).filter((action) => action.status === view), [snapshot, view]);

  if (loading) {
    return <div className="assistant-action-widget assistant-action-loading" aria-busy="true" aria-label="正在读取行动收件箱"><i /><i /><i /></div>;
  }

  return (
    <section ref={rootRef} className="assistant-action-widget" aria-label="行动收件箱" aria-busy={Boolean(busyKey)}>
      <header className="assistant-action-overview">
        <div><strong>{snapshot?.counts.open || 0}</strong><span>待处理</span></div>
        <div><strong>{snapshot?.counts.scheduled || 0}</strong><span>已安排</span></div>
        <div className={snapshot?.counts.overdue ? 'has-overdue' : ''}><strong>{snapshot?.counts.overdue || 0}</strong><span>已逾期</span></div>
        <nav aria-label="行动视图">
          <button type="button" aria-current={view === 'open' ? 'page' : undefined} onClick={() => setView('open')}>进行中</button>
          <button type="button" aria-current={view === 'done' ? 'page' : undefined} onClick={() => setView('done')}>已完成</button>
        </nav>
      </header>

      <AssistantActionComposer busy={busyKey === 'create'} onCreate={create} />

      {(error || notice || snapshot?.persistenceWarning) && (
        <div className={`assistant-action-notice${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>
          {error || notice || snapshot?.persistenceWarning}
        </div>
      )}

      {visibleActions.length > 0 ? (
        <div className="assistant-action-list" role="list" aria-label={view === 'open' ? '待处理行动' : '已完成行动'}>
          {visibleActions.map((action) => (
            <AssistantActionItem
              key={action.id}
              action={action}
              busy={Boolean(busyKey)}
              focused={focusedActionId === action.id}
              onComplete={(item) => void update({ id: item.id, status: 'done' })}
              onRestore={(item) => void update({ id: item.id, status: 'open' })}
              onPlanTomorrow={(item) => void update({ id: item.id, dueAt: tomorrowMorning() })}
              onAddToCalendar={(item) => void addToCalendar(item)}
              onOpen={(item) => void openTarget(item)}
            />
          ))}
        </div>
      ) : (
        <div className="assistant-action-empty" role="status">
          <strong>{view === 'open' ? '收件箱已清空' : '还没有完成记录'}</strong>
          <span>{view === 'open' ? '手动记录，或从聚合实验室把主题转成行动。' : '完成的事项会保留在本机，随时可以恢复。'}</span>
        </div>
      )}
    </section>
  );
}

export default AssistantActionWidget;
