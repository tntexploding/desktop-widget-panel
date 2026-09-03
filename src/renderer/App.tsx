import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AGENDA_OVERVIEW_ITEM_LIMIT } from '../shared/types';
import type {
  AggregatedTopic,
  AggregationFeedback,
  AggregationSnapshot,
  AgendaItemMutationResult,
  AgendaSnapshot,
  AssistantActionMutationResult,
  AssistantActionSnapshot,
  AssistantCenterOpenRequest,
  AssistantControlSnapshot,
  AssistantThemeMode,
  AssistantTileSize,
  AssistantTileSnapshot,
  CreateAssistantActionRequest,
  UpdateAgendaItemRequest,
  UpdateAssistantActionRequest,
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

export type ExpandedPanel = 'schedule' | 'actions' | 'monitoring';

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
  return value === 'actions' || value === 'monitoring' ? value : 'schedule';
}

function applyTheme(theme: AssistantThemeMode): void {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme === 'system' ? 'light dark' : theme;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function buildPreviewActions(): AssistantActionSnapshot {
  return {
    schemaVersion: 1,
    generatedAt: PREVIEW_NOW.toISOString(),
    actions: [
      {
        id: 'preview-action-1',
        title: '整理待处理资料',
        notes: '补充相关结果',
        status: 'open',
        priority: 'high',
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
        source: 'manual',
        createdAt: PREVIEW_NOW.toISOString(),
        updatedAt: PREVIEW_NOW.toISOString(),
      },
    ],
    counts: { open: 2, unscheduled: 1, scheduled: 1, overdue: 0, done: 0, dismissed: 0 },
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

function App() {
  const isPreview = previewValue('preview') === '1';
  const forcedAttention = previewAttention();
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
    isPreview ? buildPreviewActions() : null,
  );
  const [aggregation, setAggregation] = useState<AggregationSnapshot | null>(() =>
    isPreview ? buildPreviewAggregation() : null,
  );
  const [actionsError, setActionsError] = useState('');
  const [aggregationError, setAggregationError] = useState('');
  const [panel, setPanel] = useState<ExpandedPanel>(() => previewPanel());
  const [loading, setLoading] = useState(!isPreview);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<FeedbackNotice | null>(null);
  const [feedbackExiting, setFeedbackExiting] = useState(false);
  const [now, setNow] = useState(() => (isPreview ? new Date(PREVIEW_NOW) : new Date()));
  const feedbackSequence = useRef(0);

  const showFeedback = useCallback((text: string) => {
    feedbackSequence.current += 1;
    setFeedback({ id: feedbackSequence.current, text });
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

  const refresh = useCallback(async () => {
    if (isPreview) return;
    const api = window.electronAPI;
    if (!api) {
      setError('桌面服务尚未连接');
      setLoading(false);
      return;
    }
    try {
      const [tileResult, agendaResult, assistantResult, actionsResult, aggregationResult] =
        await Promise.allSettled([
          api.getAssistantTileSnapshot(),
          api.getAgendaSnapshot({ upcomingCount: AGENDA_OVERVIEW_ITEM_LIMIT }),
          api.getAssistantControlSnapshot(),
          api.getAssistantActionSnapshot({ includeCompleted: true, limit: 100 }),
          api.getAggregationSnapshot(AGGREGATION_OPTIONS),
        ]);

      if (tileResult.status === 'fulfilled') setTile(tileResult.value);
      if (agendaResult.status === 'fulfilled') {
        setAgenda(agendaResult.value);
        setError('');
      } else {
        setError(errorMessage(agendaResult.reason, '日程读取失败'));
      }
      if (assistantResult.status === 'fulfilled') setAssistant(assistantResult.value);
      if (actionsResult.status === 'fulfilled') {
        setActions(actionsResult.value);
        setActionsError('');
      } else {
        setActionsError(errorMessage(actionsResult.reason, '事项读取失败'));
      }
      if (aggregationResult.status === 'fulfilled') {
        setAggregation(aggregationResult.value);
        setAggregationError('');
      } else {
        setAggregationError(errorMessage(aggregationResult.reason, '信息监控读取失败'));
      }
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
      void api
        .getAgendaSnapshot({ upcomingCount: AGENDA_OVERVIEW_ITEM_LIMIT })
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
    });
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
      unsubscribeOpenAssistant?.();
    };
  }, [isPreview, showFeedback]);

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
      operation: () => Promise<AssistantActionMutationResult>,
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
        showFeedback(errorMessage(mutationError, '无法更新事项'));
        return false;
      }
    },
    [isPreview, showFeedback],
  );

  const attention = useMemo(
    () => forcedAttention || deriveScheduleAttention({ agenda, assistant, error, loading, now }),
    [agenda, assistant, error, forcedAttention, loading, now],
  );

  return (
    <main className="assistant-app">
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
        size={tile.size}
        theme={tile.theme}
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
        onHideAgendaItem={(itemId) =>
          mutateAgenda(
            () => window.electronAPI!.setAgendaItemHidden(itemId, true),
            '事项已删除；可在日程底部恢复',
          )
        }
        onQuickAction={(action) => {
          if (!window.electronAPI) return;
          void window.electronAPI
            .executeAssistantQuickAction(action)
            .then((result) => showFeedback(result.success ? '已打开' : result.error || '无法执行'))
            .catch((quickError: unknown) => showFeedback(errorMessage(quickError, '无法执行')));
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
        onRestoreAgendaItem={(itemId) =>
          mutateAgenda(() => window.electronAPI!.setAgendaItemHidden(itemId, false), '事项已恢复')
        }
        onSnoozeReminder={(reminderId) => {
          if (window.electronAPI)
            void mutateAssistant(() =>
              window.electronAPI!.snoozeAssistantReminder({ reminderId, minutes: 10 }),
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
