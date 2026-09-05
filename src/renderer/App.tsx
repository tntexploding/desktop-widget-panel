import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ASSISTANT_ACTION_SNAPSHOT_LIMIT } from '../shared/types';
import type {
  AggregatedTopic,
  AggregationFeedback,
  AggregationSnapshot,
  AgendaItemMutationResult,
  AgendaSnapshot,
  AssistantActionMutationResult,
  AssistantActionSnapshot,
  AssistantActionQuery,
  AssistantActionPage,
  AssistantBriefRelayStatus,
  AssistantCenterOpenRequest,
  AssistantControlSnapshot,
  AssistantThemeMode,
  AssistantTileSize,
  AssistantTileSnapshot,
  CreateAssistantActionRequest,
  QuickLaunchSnapshot,
  UpdateAgendaItemRequest,
  UpdateAssistantActionRequest,
  UpdateAssistantFocusRequest,
} from '../shared/types';
import ScheduleTile from './assistant-tile/ScheduleTile';
import {
  buildPreviewAgenda,
  buildPreviewAssistantControl,
  deriveScheduleAttention,
  PREVIEW_NOW,
  type TileAttentionState,
} from './assistant-tile/schedule-model';
import './assistant-tile/theme.css';
import './assistant-tile/AssistantTile.css';
import './App.css';

export type ExpandedPanel = 'schedule' | 'focus' | 'actions' | 'monitoring';

export interface TransientNotice {
  id: number;
  source: 'qq' | 'cloud' | 'timer';
  title: string;
  status: string;
  occurredAt: string;
}

interface FeedbackNotice {
  id: number;
  text: string;
}

const AGGREGATION_OPTIONS = { limit: 30, minimumScore: 0, includeIgnored: true } as const;
const DEFAULT_TILE_SNAPSHOT: AssistantTileSnapshot = {
  schemaVersion: 1,
  displayId: 0,
  size: 'compact',
  theme: 'system',
};

function previewValue(name: string): string | null {
  if (!import.meta.env.DEV) return null;
  return new URLSearchParams(window.location.search).get(name);
}

function previewSize(): AssistantTileSize | null {
  const value = previewValue('size');
  return value === 'collapsed' || value === 'compact' || value === 'expanded' ? value : null;
}

function previewTheme(): AssistantThemeMode | null {
  const value = previewValue('theme');
  return value === 'system' || value === 'light' || value === 'dark' ? value : null;
}

function previewAttention(): TileAttentionState | null {
  const value = previewValue('state');
  return value === 'dormant' || value === 'aware' || value === 'actionable' || value === 'critical'
    ? value
    : null;
}

function previewPanel(): ExpandedPanel {
  const value = previewValue('panel');
  return value === 'focus' || value === 'actions' || value === 'monitoring' ? value : 'schedule';
}

function applyTheme(theme: AssistantThemeMode): void {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme === 'system' ? 'light dark' : theme;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function buildPreviewActions(empty = false): AssistantActionSnapshot {
  const actions: AssistantActionSnapshot['actions'] = empty
    ? []
    : [
      {
        id: 'preview-action-1',
        title: '整理待处理资料',
        notes: '补充相关结果',
        status: 'open',
        priority: 'high',
        priorityScore: 82.5,
        source: 'manual',
        dueAt: '2026-09-01T12:00:00+08:00',
        createdAt: PREVIEW_NOW.toISOString(),
        updatedAt: PREVIEW_NOW.toISOString(),
      },
      {
        id: 'preview-action-2',
        title: '确认后续安排',
        status: 'open',
        priority: 'medium',
        priorityScore: 61.2,
        source: 'manual',
        createdAt: PREVIEW_NOW.toISOString(),
        updatedAt: PREVIEW_NOW.toISOString(),
      },
      {
        id: 'preview-action-3',
        title: '检查设备同步状态',
        notes: '确认各端信息一致',
        status: 'open',
        priority: 'medium',
        priorityScore: 48.75,
        source: 'manual',
        dueAt: '2026-09-01T18:30:00+08:00',
        createdAt: PREVIEW_NOW.toISOString(),
        updatedAt: PREVIEW_NOW.toISOString(),
      },
      {
        id: 'preview-action-4',
        title: '归档稍后阅读内容',
        status: 'open',
        priority: 'medium',
        priorityScore: 34.4,
        source: 'manual',
        createdAt: PREVIEW_NOW.toISOString(),
        updatedAt: PREVIEW_NOW.toISOString(),
      },
    ];
  return {
    schemaVersion: 2,
    generatedAt: PREVIEW_NOW.toISOString(),
    actions,
    focus: {
      limit: 3,
      activeActionId: empty || previewValue('active') === '0' ? undefined : 'preview-action-1',
      currentActionIds: empty
        ? []
        : ['preview-action-1', 'preview-action-2', 'preview-action-3'],
      queuedActionIds: empty ? [] : ['preview-action-4'],
    },
    counts: {
      open: actions.length,
      unscheduled: empty ? 0 : 2,
      scheduled: empty ? 0 : 2,
      overdue: 0,
      done: 0,
      dismissed: 0,
      focused: empty ? 0 : 3,
      queued: empty ? 0 : 1,
    },
  };
}

function buildPreviewAggregation(): AggregationSnapshot {
  return {
    generatedAt: PREVIEW_NOW.toISOString(),
    state: 'ready',
    summaryMode: 'extractive-v1',
    groups: [
      {
        id: 'group-1',
        name: '已配置来源',
        enabled: true,
        priority: 80,
        state: 'ready',
        retainedMessages: 18,
        lastMessageAt: PREVIEW_NOW.toISOString(),
      },
    ],
    topics: [
      {
        id: 'topic-1',
        title: '关注内容有新进展',
        summary: ['现有信息已更新。', '包含一项需要确认的变化。'],
        keywords: ['更新', '确认'],
        sources: [{ groupId: 'group-1', groupName: '已配置来源', messageCount: 6 }],
        excerpts: [],
        messageCount: 6,
        participantCount: 4,
        firstMessageAt: PREVIEW_NOW.toISOString(),
        lastMessageAt: PREVIEW_NOW.toISOString(),
        interestScore: 88,
        interestLevel: 'high',
        feedback: null,
      },
    ],
    stats: {
      configuredGroups: 1,
      activeGroups: 1,
      retainedMessages: 18,
      visibleTopics: 1,
      newMessagesInLastSync: 6,
      lastSyncAt: PREVIEW_NOW.toISOString(),
    },
  };
}

function buildPreviewQuickLaunch(): QuickLaunchSnapshot {
  return {
    generatedAt: PREVIEW_NOW.toISOString(),
    items: [
      { id: 'codex', label: 'Codex', type: 'codex', available: true, detail: '已就绪' },
      { id: 'bilibili', label: 'Bilibili', type: 'url', available: true, detail: 'bilibili.com' },
    ],
  };
}

function App() {
  const isPreview = previewValue('preview') === '1';
  const forcedAttention = previewAttention();
  const focusPreviewState = previewValue('focusState');
  const [tile, setTile] = useState<AssistantTileSnapshot>(() => ({
    ...DEFAULT_TILE_SNAPSHOT,
    size: previewSize() || 'compact',
    theme: previewTheme() || 'system',
  }));
  const [agenda, setAgenda] = useState<AgendaSnapshot | null>(() =>
    isPreview ? buildPreviewAgenda(forcedAttention || 'aware') : null,
  );
  const [assistant, setAssistant] = useState<AssistantControlSnapshot | null>(() =>
    isPreview ? buildPreviewAssistantControl(forcedAttention || 'aware') : null,
  );
  const [actions, setActions] = useState<AssistantActionSnapshot | null>(() =>
    isPreview && focusPreviewState !== 'loading' && focusPreviewState !== 'error'
      ? buildPreviewActions(focusPreviewState === 'empty')
      : null,
  );
  const [aggregation, setAggregation] = useState<AggregationSnapshot | null>(() =>
    isPreview ? buildPreviewAggregation() : null,
  );
  const [quickLaunch, setQuickLaunch] = useState<QuickLaunchSnapshot | null>(() =>
    isPreview ? buildPreviewQuickLaunch() : null,
  );
  const [actionsError, setActionsError] = useState(
    isPreview && focusPreviewState === 'error' ? '暂时无法读取任务，请稍后重试。' : '',
  );
  const [aggregationError, setAggregationError] = useState('');
  const [panel, setPanel] = useState<ExpandedPanel>(() => previewPanel());
  const [loading, setLoading] = useState(!isPreview);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<FeedbackNotice | null>(null);
  const [feedbackExiting, setFeedbackExiting] = useState(false);
  const [transientNotice, setTransientNotice] = useState<TransientNotice | null>(() => {
    const source = previewValue('notice');
    if (!isPreview || (source !== 'qq' && source !== 'cloud' && source !== 'timer')) return null;
    return {
      id: 1,
      source,
      title: source === 'qq' ? '信息来源已更新' : source === 'cloud' ? '云端同步' : '定时提醒',
      status: source === 'qq' ? '已汇总 6 条新消息' : source === 'cloud' ? '同步已完成' : '有一项安排即将开始',
      occurredAt: PREVIEW_NOW.toISOString(),
    };
  });
  const [transientNoticeExiting, setTransientNoticeExiting] = useState(false);
  const [now, setNow] = useState(() => (isPreview ? new Date(PREVIEW_NOW) : new Date()));
  const feedbackSequence = useRef(0);
  const transientNoticeSequence = useRef(1);
  const aggregationNoticeKey = useRef('');
  const dueReminderIds = useRef<Set<string>>(new Set());
  const dueReminderStateReady = useRef(false);
  const relayStatus = useRef<AssistantBriefRelayStatus | null>(null);

  const showFeedback = useCallback((text: string) => {
    feedbackSequence.current += 1;
    setFeedback({ id: feedbackSequence.current, text });
  }, []);

  const showTransientNotice = useCallback((notice: Omit<TransientNotice, 'id'>) => {
    transientNoticeSequence.current += 1;
    setTransientNotice({ ...notice, id: transientNoticeSequence.current });
  }, []);

  useEffect(() => {
    if (!feedback) {
      setFeedbackExiting(false);
      return undefined;
    }
    setFeedbackExiting(false);
    const fadeTimer = window.setTimeout(() => setFeedbackExiting(true), 6_500);
    const removeTimer = window.setTimeout(() => {
      setFeedback((current) => (current?.id === feedback.id ? null : current));
    }, 7_000);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(removeTimer);
    };
  }, [feedback]);

  useEffect(() => {
    if (!transientNotice) {
      setTransientNoticeExiting(false);
      return undefined;
    }
    setTransientNoticeExiting(false);
    const fadeTimer = window.setTimeout(() => setTransientNoticeExiting(true), 7_500);
    const removeTimer = window.setTimeout(() => {
      setTransientNotice((current) => current?.id === transientNotice.id ? null : current);
    }, 8_000);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(removeTimer);
    };
  }, [transientNotice]);

  const dismissTransientNotice = useCallback(() => {
    if (!transientNotice) return;
    const noticeId = transientNotice.id;
    setTransientNoticeExiting(true);
    window.setTimeout(() => {
      setTransientNotice((current) => current?.id === noticeId ? null : current);
    }, 160);
  }, [transientNotice]);

  const refresh = useCallback(async () => {
    if (isPreview) return;
    const api = window.electronAPI;
    if (!api) {
      setError('桌面服务尚未连接');
      setLoading(false);
      return;
    }
    try {
      const [
        tileResult,
        agendaResult,
        assistantResult,
        actionsResult,
        aggregationResult,
        quickLaunchResult,
        relayResult,
      ] =
        await Promise.allSettled([
          api.getAssistantTileSnapshot(),
          api.getAgendaSnapshot({ upcomingCount: 8 }),
          api.getAssistantControlSnapshot(),
          api.getAssistantActionSnapshot({ includeCompleted: true, limit: ASSISTANT_ACTION_SNAPSHOT_LIMIT }),
          api.getAggregationSnapshot(AGGREGATION_OPTIONS),
          api.getQuickLaunchSnapshot(),
          api.getAssistantBriefRelayStatus(),
        ]);

      if (tileResult.status === 'fulfilled') setTile(tileResult.value);
      if (agendaResult.status === 'fulfilled') {
        setAgenda(agendaResult.value);
        setError('');
      } else {
        setError(errorMessage(agendaResult.reason, '日程读取失败'));
      }
      if (assistantResult.status === 'fulfilled') {
        setAssistant(assistantResult.value);
        dueReminderIds.current = new Set(
          assistantResult.value.reminders.pending
            .filter((item) => item.status === 'due')
            .map((item) => item.id),
        );
        dueReminderStateReady.current = true;
      }
      if (actionsResult.status === 'fulfilled') {
        setActions(actionsResult.value);
        setActionsError('');
      } else {
        setActionsError(errorMessage(actionsResult.reason, '事项读取失败'));
      }
      if (aggregationResult.status === 'fulfilled') {
        setAggregation(aggregationResult.value);
        aggregationNoticeKey.current = `${aggregationResult.value.stats.lastSyncAt || ''}:${aggregationResult.value.stats.newMessagesInLastSync}`;
        setAggregationError('');
      } else {
        setAggregationError(errorMessage(aggregationResult.reason, '信息监控读取失败'));
      }
      if (quickLaunchResult.status === 'fulfilled') setQuickLaunch(quickLaunchResult.value);
      if (relayResult.status === 'fulfilled') relayStatus.current = relayResult.value;
    } catch (loadError: unknown) {
      setError(errorMessage(loadError, '桌面信息读取失败'));
    } finally {
      setLoading(false);
    }
  }, [isPreview]);

  useEffect(() => {
    applyTheme(tile.theme);
  }, [tile.theme]);

  useEffect(() => {
    if (previewValue('motion') === 'reduced')
      document.documentElement.dataset.reducedMotion = 'true';
    return () => {
      delete document.documentElement.dataset.reducedMotion;
    };
  }, []);

  useEffect(() => {
    void refresh();
    if (isPreview) return undefined;
    const timer = window.setInterval(() => {
      setNow(new Date());
      void refresh();
    }, 30_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [isPreview, refresh]);

  useEffect(() => {
    if (isPreview) return undefined;
    const api = window.electronAPI;
    const unsubscribeTile = api?.onAssistantTileSnapshot?.(setTile);
    const unsubscribeAssistant = api?.onAssistantControlSnapshot?.((snapshot) => {
      setAssistant(snapshot);
      const nextDueItems = snapshot.reminders.pending.filter((item) => item.status === 'due');
      const newlyDue = dueReminderStateReady.current
        ? nextDueItems.find((item) => !dueReminderIds.current.has(item.id))
        : undefined;
      dueReminderIds.current = new Set(nextDueItems.map((item) => item.id));
      dueReminderStateReady.current = true;
      if (newlyDue) {
        showTransientNotice({
          source: 'timer',
          title: newlyDue.title,
          status: newlyDue.detail || '需要处理',
          occurredAt: newlyDue.dueAt,
        });
      }
      void api
        .getAgendaSnapshot({ upcomingCount: 8 })
        .then(setAgenda)
        .catch(() => undefined);
    });
    const unsubscribeActions = api?.onAssistantActionSnapshot?.((snapshot) => {
      setActions(snapshot);
      setActionsError('');
    });
    const unsubscribeAggregation = api?.onAggregationSnapshot?.((snapshot) => {
      setAggregation(snapshot);
      setAggregationError('');
      const nextKey = `${snapshot.stats.lastSyncAt || ''}:${snapshot.stats.newMessagesInLastSync}`;
      if (
        aggregationNoticeKey.current
        && aggregationNoticeKey.current !== nextKey
        && snapshot.stats.newMessagesInLastSync > 0
      ) {
        showTransientNotice({
          source: 'qq',
          title: '信息来源已更新',
          status: `已汇总 ${snapshot.stats.newMessagesInLastSync} 条新消息`,
          occurredAt: snapshot.stats.lastSyncAt || snapshot.generatedAt,
        });
      }
      aggregationNoticeKey.current = nextKey;
    });
    const unsubscribeRelay = api?.onAssistantBriefRelayStatus?.((status) => {
      const previous = relayStatus.current;
      relayStatus.current = status;
      if (!previous) return;
      if (status.lastSuccessAt && status.lastSuccessAt !== previous.lastSuccessAt) {
        showTransientNotice({
          source: 'cloud',
          title: '云端同步',
          status: '同步已完成',
          occurredAt: status.lastSuccessAt,
        });
      } else if (
        status.error
        && (status.lastAttemptAt !== previous.lastAttemptAt || status.error !== previous.error)
      ) {
        showTransientNotice({
          source: 'cloud',
          title: '云端同步',
          status: '同步失败，可稍后重试',
          occurredAt: status.lastAttemptAt || new Date().toISOString(),
        });
      }
    });
    const unsubscribeQuickLaunch = api?.onQuickLaunchSnapshot?.(setQuickLaunch);
    const unsubscribeOpenAssistant = api?.onOpenAssistantCenter?.(
      (request: AssistantCenterOpenRequest) => {
        setPanel(request?.focus === 'capture' ? 'actions' : 'schedule');
        void api
          .updateAssistantTile({ size: 'expanded' })
          .then(setTile)
          .catch((updateError: unknown) =>
            showFeedback(errorMessage(updateError, '无法展开助手面板')),
          );
      },
    );
    return () => {
      unsubscribeTile?.();
      unsubscribeAssistant?.();
      unsubscribeActions?.();
      unsubscribeAggregation?.();
      unsubscribeRelay?.();
      unsubscribeQuickLaunch?.();
      unsubscribeOpenAssistant?.();
    };
  }, [isPreview, showFeedback, showTransientNotice]);

  useEffect(() => {
    const reportError = (event: ErrorEvent) => {
      void window.electronAPI
        ?.reportRendererError({
          message: event.message || 'Renderer error',
          stack: event.error instanceof Error ? event.error.stack : undefined,
          source: event.filename,
        })
        .catch(() => undefined);
    };
    const reportRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      void window.electronAPI
        ?.reportRendererError({
          message:
            reason instanceof Error
              ? reason.message
              : String(reason || 'Unhandled renderer rejection'),
          stack: reason instanceof Error ? reason.stack : undefined,
          source: 'unhandledrejection',
        })
        .catch(() => undefined);
    };
    window.addEventListener('error', reportError);
    window.addEventListener('unhandledrejection', reportRejection);
    return () => {
      window.removeEventListener('error', reportError);
      window.removeEventListener('unhandledrejection', reportRejection);
    };
  }, []);

  const changeSize = useCallback(
    async (size: AssistantTileSize) => {
      if (isPreview || !window.electronAPI) {
        setTile((current) => ({ ...current, size }));
        return;
      }
      try {
        setTile(await window.electronAPI.updateAssistantTile({ size }));
      } catch (updateError: unknown) {
        showFeedback(errorMessage(updateError, '无法调整磁贴尺寸'));
      }
    },
    [isPreview, showFeedback],
  );

  const changeTheme = useCallback(
    async (theme: AssistantThemeMode) => {
      if (isPreview || !window.electronAPI) {
        setTile((current) => ({ ...current, theme }));
        return;
      }
      try {
        setTile(await window.electronAPI.updateAssistantTile({ theme }));
      } catch (updateError: unknown) {
        showFeedback(errorMessage(updateError, '无法保存主题'));
      }
    },
    [isPreview, showFeedback],
  );

  useEffect(() => {
    const handleKeyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (tile.size === 'expanded') void changeSize('compact');
        else if (tile.size === 'compact') void changeSize('collapsed');
      }
      if (
        event.ctrlKey &&
        event.key === 'Enter' &&
        !(event.target instanceof HTMLTextAreaElement)
      ) {
        event.preventDefault();
        if (tile.size === 'collapsed') void changeSize('compact');
        else if (tile.size === 'compact') void changeSize('expanded');
      }
    };
    window.addEventListener('keydown', handleKeyboard);
    return () => window.removeEventListener('keydown', handleKeyboard);
  }, [changeSize, tile.size]);

  const mutateAssistant = useCallback(
    async (
      operation: () => Promise<{
        snapshot: AssistantControlSnapshot;
        success?: boolean;
        error?: string;
      }>,
    ) => {
      try {
        const result = await operation();
        setAssistant(result.snapshot);
        showFeedback(result.success === false ? result.error || '操作失败' : '已更新');
        await refresh();
      } catch (mutationError: unknown) {
        showFeedback(errorMessage(mutationError, '操作失败'));
      }
    },
    [refresh, showFeedback],
  );

  const mutateAgenda = useCallback(
    async (
      operation: () => Promise<AgendaItemMutationResult>,
      successText: string,
    ): Promise<boolean> => {
      if (!window.electronAPI) {
        showFeedback(isPreview ? '预览中不会修改日程' : '桌面服务尚未连接');
        return isPreview;
      }
      try {
        const result = await operation();
        setAgenda(result.snapshot);
        showFeedback(successText);
        return true;
      } catch (mutationError: unknown) {
        showFeedback(errorMessage(mutationError, '无法修改日程'));
        return false;
      }
    },
    [isPreview, showFeedback],
  );

  const mutateAction = useCallback(
    async (
      operation: () => Promise<Pick<AssistantActionMutationResult, 'snapshot'>>,
      successText: string,
    ): Promise<boolean> => {
      if (!window.electronAPI) {
        showFeedback(isPreview ? '预览中不会写入事项' : '桌面服务尚未连接');
        return isPreview;
      }
      try {
        const result = await operation();
        setActions(result.snapshot);
        setActionsError('');
        showFeedback(successText);
        return true;
      } catch (mutationError: unknown) {
        const message = errorMessage(mutationError, '无法更新事项');
        setActionsError(message);
        showFeedback(message);
        return false;
      }
    },
    [isPreview, showFeedback],
  );

  const queryActions = useCallback(async (request: AssistantActionQuery): Promise<AssistantActionPage> => {
    if (window.electronAPI) {
      const result = await window.electronAPI.queryAssistantActions(request);
      setActionsError('');
      return result;
    }
    if (!isPreview) throw new Error('桌面服务尚未连接');
    const needle = (request.query || '').trim().toLocaleLowerCase();
    const filtered = (actions?.actions || []).filter(action => action.status === (request.status || 'open'))
      .filter(action => !needle || [action.title, action.notes, action.sourceLabel].join('\n').toLocaleLowerCase().includes(needle))
      .filter(action => !request.due || request.due === 'all'
        || (request.due === 'scheduled' && Boolean(action.dueAt))
        || (request.due === 'unscheduled' && !action.dueAt)
        || (request.due === 'overdue' && action.status === 'open' && Boolean(action.dueAt) && Date.parse(action.dueAt!) < PREVIEW_NOW.getTime()));
    const limit = request.limit || 20;
    const offset = Math.min(request.offset || 0, Math.max(0, (Math.ceil(filtered.length / limit) - 1) * limit));
    return { actions: filtered.slice(offset, offset + limit), total: filtered.length, offset, limit };
  }, [actions, isPreview]);

  const mutateFocus = useCallback(
    async (request: UpdateAssistantFocusRequest): Promise<boolean> => {
      if (!window.electronAPI) {
        showFeedback(isPreview ? '预览中不会保存当前关注' : '桌面服务尚未连接');
        return isPreview;
      }
      try {
        const snapshot = await window.electronAPI.updateAssistantFocus(request);
        setActions(snapshot);
        setActionsError('');
        showFeedback(
          request.limit !== undefined
            ? '当前关注数量已更新'
            : request.activeActionId
              ? '已标记为正在进行'
              : '已取消正在进行标记',
        );
        return true;
      } catch (mutationError: unknown) {
        showFeedback(errorMessage(mutationError, '无法更新当前关注'));
        return false;
      }
    },
    [isPreview, showFeedback],
  );

  const attention = useMemo(
    () => forcedAttention || deriveScheduleAttention({ agenda, assistant, error, loading, now }),
    [agenda, assistant, error, forcedAttention, loading, now],
  );
  const activeActionId = actions?.focus.activeActionId;
  const activeActionExists = Boolean(
    activeActionId && actions?.actions.some((action) => action.id === activeActionId),
  );

  return (
    <main className="assistant-app">
      <div aria-atomic="true" aria-live="polite" className="visually-hidden" role="status">
        {!activeActionExists && panel !== 'focus' && transientNotice
          ? `${transientNotice.title}：${transientNotice.status}`
          : ''}
      </div>
      <ScheduleTile
        actions={actions}
        actionsError={actionsError}
        agenda={agenda}
        aggregation={aggregation}
        aggregationError={aggregationError}
        assistant={assistant}
        attention={attention}
        error={error}
        feedback={feedback?.text || ''}
        feedbackExiting={feedbackExiting}
        loading={loading}
        now={now}
        panel={panel}
        quickLaunch={quickLaunch}
        size={tile.size}
        theme={tile.theme}
        transientNotice={transientNotice}
        transientNoticeExiting={transientNoticeExiting}
        onAggregationFeedback={async (
          topicId: string,
          topicFeedback: Exclude<AggregationFeedback, null> | 'clear',
        ) => {
          if (!window.electronAPI) return isPreview;
          try {
            setAggregation(
              await window.electronAPI.setAggregationFeedback({
                topicId,
                feedback: topicFeedback,
                ...AGGREGATION_OPTIONS,
              }),
            );
            setAggregationError('');
            showFeedback('兴趣偏好已保存');
            return true;
          } catch (feedbackError: unknown) {
            showFeedback(errorMessage(feedbackError, '无法保存兴趣偏好'));
            return false;
          }
        }}
        onChangePanel={setPanel}
        onChangeSize={(size) => void changeSize(size)}
        onChangeTheme={(theme) => void changeTheme(theme)}
        onClearFeedback={() => setFeedback(null)}
        onQueryActions={queryActions}
        onBatchActions={(request) => mutateAction(() => window.electronAPI!.batchUpdateAssistantActions(request), request.operation === 'purge' ? '所选事项已永久删除' : '所选事项已更新')}
        onCreateAction={(request: CreateAssistantActionRequest) =>
          mutateAction(() => window.electronAPI!.createAssistantAction(request), '事项已记下')
        }
        onCreateTopicAction={(topic: AggregatedTopic) =>
          mutateAction(
            () =>
              window.electronAPI!.createAssistantAction({
                title: topic.title,
                notes: topic.summary.join('\n'),
                priority:
                  topic.interestLevel === 'high'
                    ? 'high'
                    : topic.interestLevel === 'medium'
                      ? 'medium'
                      : 'low',
                priorityScore: topic.interestScore,
                source: 'aggregation',
                sourceId: topic.id,
                sourceLabel: topic.sources.map((source) => source.groupName).join('、'),
              }),
            '主题已转为事项',
          )
        }
        onDismissReminder={(reminderId) => {
          if (window.electronAPI)
            void mutateAssistant(() => window.electronAPI!.dismissAssistantReminder(reminderId));
        }}
        onDismissTransientNotice={dismissTransientNotice}
        onHideAgendaItem={(itemId) =>
          mutateAgenda(
            () => window.electronAPI!.setAgendaItemHidden(itemId, true),
            '事项已删除；可在日程管理中恢复',
          )
        }
        onQuickLaunch={(itemId) => {
          if (!window.electronAPI) return;
          void window.electronAPI
            .executeQuickLaunchItem(itemId)
            .then((result) => showFeedback(result.success ? '已打开' : result.error || '无法执行'))
            .catch((quickError: unknown) => showFeedback(errorMessage(quickError, '无法执行')));
        }}
        onOpenSettings={(section) => {
          if (!window.electronAPI) {
            showFeedback(isPreview ? '预览中不会打开设置窗口' : '桌面服务尚未连接');
            return;
          }
          void window.electronAPI.openSettingsSection(section).then((result) => {
            if (!result.success) showFeedback(result.error || '无法打开设置');
          });
        }}
        onRefreshAggregation={async () => {
          if (!window.electronAPI) return isPreview;
          try {
            setAggregation(await window.electronAPI.refreshAggregation(AGGREGATION_OPTIONS));
            setAggregationError('');
            showFeedback('信息监控已刷新');
            return true;
          } catch (refreshError: unknown) {
            showFeedback(errorMessage(refreshError, '无法刷新信息监控'));
            return false;
          }
        }}
        onResetAgendaItem={(itemId) =>
          mutateAgenda(
            () => window.electronAPI!.resetAgendaItem(itemId),
            '已恢复本次条目的原始内容',
          )
        }
        onSnoozeReminder={(reminderId) => {
          if (window.electronAPI)
            void mutateAssistant(() =>
              window.electronAPI!.snoozeAssistantReminder({ reminderId }),
            );
        }}
        onToggleReminders={(enabled) => {
          if (!window.electronAPI) return;
          void window.electronAPI
            .updateAssistantControlSettings({ reminders: { enabled } })
            .then((snapshot) => {
              setAssistant(snapshot);
              showFeedback(enabled ? '提醒已开启' : '提醒已静音');
            })
            .catch((toggleError: unknown) =>
              showFeedback(errorMessage(toggleError, '无法更新提醒设置')),
            );
        }}
        onUpdateAction={(request: UpdateAssistantActionRequest) =>
          mutateAction(
            () => window.electronAPI!.updateAssistantAction(request),
            request.status === 'done'
              ? '事项已完成'
              : request.status === 'dismissed'
                ? '事项已删除'
                : request.status === 'open'
                  ? '事项已恢复'
                  : '事项已更新',
          )
        }
        onUpdateFocus={mutateFocus}
        onUpdateAgendaItem={(request: UpdateAgendaItemRequest) =>
          mutateAgenda(
            () => window.electronAPI!.updateAgendaItem(request),
            '日程与备注已保存到本机',
          )
        }
      />
    </main>
  );
}

export default App;
