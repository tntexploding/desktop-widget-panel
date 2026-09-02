import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AgendaSnapshot,
  AssistantActionPriority,
  AssistantCenterOpenRequest,
  AssistantControlSnapshot,
  AssistantThemeMode,
  AssistantTileSize,
  AssistantTileSnapshot,
  DesktopRuntimeSnapshot,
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

export type ExpandedPanel = 'schedule' | 'capture' | 'runtime';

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

function applyTheme(theme: AssistantThemeMode): void {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme === 'system' ? 'light dark' : theme;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function App() {
  const isPreview = previewValue('preview') === '1';
  const forcedAttention = previewAttention();
  const [tile, setTile] = useState<AssistantTileSnapshot>(() => ({
    ...DEFAULT_TILE_SNAPSHOT,
    size: previewSize() || 'compact',
    theme: previewTheme() || 'system',
  }));
  const [agenda, setAgenda] = useState<AgendaSnapshot | null>(() => (
    isPreview ? buildPreviewAgenda(forcedAttention || 'aware') : null
  ));
  const [assistant, setAssistant] = useState<AssistantControlSnapshot | null>(() => (
    isPreview ? buildPreviewAssistantControl(forcedAttention || 'aware') : null
  ));
  const [runtime, setRuntime] = useState<DesktopRuntimeSnapshot | null>(null);
  const [panel, setPanel] = useState<ExpandedPanel>('schedule');
  const [loading, setLoading] = useState(!isPreview);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [now, setNow] = useState(() => (isPreview ? new Date(PREVIEW_NOW) : new Date()));

  const refresh = useCallback(async () => {
    if (isPreview) return;
    const api = window.electronAPI;
    if (!api) {
      setError('桌面服务尚未连接');
      setLoading(false);
      return;
    }
    try {
      const [nextTile, nextAgenda, nextAssistant, nextRuntime] = await Promise.all([
        api.getAssistantTileSnapshot(),
        api.getAgendaSnapshot({ upcomingCount: 6 }),
        api.getAssistantControlSnapshot(),
        api.getDesktopRuntimeSnapshot(),
      ]);
      setTile(nextTile);
      setAgenda(nextAgenda);
      setAssistant(nextAssistant);
      setRuntime(nextRuntime);
      setError('');
      if (nextRuntime.onboardingRequired) {
        setPanel('runtime');
        void api.updateAssistantTile({ size: 'expanded' })
          .then(setTile)
          .catch((updateError: unknown) => {
            setFeedback(errorMessage(updateError, '无法展开初始设置'));
          });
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
    if (previewValue('motion') === 'reduced') document.documentElement.dataset.reducedMotion = 'true';
    return () => { delete document.documentElement.dataset.reducedMotion; };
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
      void api.getAgendaSnapshot({ upcomingCount: 6 }).then(setAgenda).catch(() => undefined);
    });
    const unsubscribeRuntime = api?.onDesktopRuntimeSnapshot?.(setRuntime);
    const unsubscribeOpenRuntime = api?.onOpenRuntimeCenter?.(() => {
      setPanel('runtime');
      void api.updateAssistantTile({ size: 'expanded' })
        .then(setTile)
        .catch((updateError: unknown) => {
          setFeedback(errorMessage(updateError, '无法展开运行维护'));
        });
    });
    const unsubscribeOpenAssistant = api?.onOpenAssistantCenter?.((request: AssistantCenterOpenRequest) => {
      setPanel(request?.focus === 'capture' ? 'capture' : 'schedule');
      void api.updateAssistantTile({ size: 'expanded' })
        .then(setTile)
        .catch((updateError: unknown) => {
          setFeedback(errorMessage(updateError, '无法展开助手面板'));
        });
    });
    return () => {
      unsubscribeTile?.();
      unsubscribeAssistant?.();
      unsubscribeRuntime?.();
      unsubscribeOpenRuntime?.();
      unsubscribeOpenAssistant?.();
    };
  }, [isPreview]);

  useEffect(() => {
    const reportError = (event: ErrorEvent) => {
      void window.electronAPI?.reportRendererError({
        message: event.message || 'Renderer error',
        stack: event.error instanceof Error ? event.error.stack : undefined,
        source: event.filename,
      }).catch(() => undefined);
    };
    const reportRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      void window.electronAPI?.reportRendererError({
        message: reason instanceof Error ? reason.message : String(reason || 'Unhandled renderer rejection'),
        stack: reason instanceof Error ? reason.stack : undefined,
        source: 'unhandledrejection',
      }).catch(() => undefined);
    };
    window.addEventListener('error', reportError);
    window.addEventListener('unhandledrejection', reportRejection);
    return () => {
      window.removeEventListener('error', reportError);
      window.removeEventListener('unhandledrejection', reportRejection);
    };
  }, []);

  const changeSize = useCallback(async (size: AssistantTileSize) => {
    setPanel(size === 'expanded' ? panel : 'schedule');
    if (isPreview || !window.electronAPI) {
      setTile((current) => ({ ...current, size }));
      return;
    }
    try {
      setTile(await window.electronAPI.updateAssistantTile({ size }));
    } catch (updateError: unknown) {
      setFeedback(errorMessage(updateError, '无法调整磁贴尺寸'));
    }
  }, [isPreview, panel]);

  const changeTheme = useCallback(async (theme: AssistantThemeMode) => {
    if (isPreview || !window.electronAPI) {
      setTile((current) => ({ ...current, theme }));
      return;
    }
    try {
      setTile(await window.electronAPI.updateAssistantTile({ theme }));
    } catch (updateError: unknown) {
      setFeedback(errorMessage(updateError, '无法保存主题'));
    }
  }, [isPreview]);

  useEffect(() => {
    const handleKeyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (tile.size === 'expanded') void changeSize('compact');
        else if (tile.size === 'compact') void changeSize('collapsed');
      }
      if (event.ctrlKey && event.key === 'Enter') {
        event.preventDefault();
        void changeSize(tile.size === 'expanded' ? 'compact' : 'expanded');
      }
    };
    window.addEventListener('keydown', handleKeyboard);
    return () => window.removeEventListener('keydown', handleKeyboard);
  }, [changeSize, tile.size]);

  const mutateAssistant = useCallback(async (operation: () => Promise<{
    snapshot: AssistantControlSnapshot;
    success?: boolean;
    error?: string;
  }>) => {
    try {
      const result = await operation();
      setAssistant(result.snapshot);
      setFeedback(result.success === false ? (result.error || '操作失败') : '已更新');
      await refresh();
    } catch (mutationError: unknown) {
      setFeedback(errorMessage(mutationError, '操作失败'));
    }
  }, [refresh]);

  const attention = useMemo(() => forcedAttention || deriveScheduleAttention({
    agenda,
    assistant,
    error,
    loading,
    now,
  }), [agenda, assistant, error, forcedAttention, loading, now]);

  return (
    <main className="assistant-app">
      <ScheduleTile
        agenda={agenda}
        assistant={assistant}
        attention={attention}
        error={error}
        feedback={feedback}
        loading={loading}
        now={now}
        panel={panel}
        runtime={runtime}
        size={tile.size}
        theme={tile.theme}
        onChangePanel={setPanel}
        onChangeSize={(size) => void changeSize(size)}
        onChangeTheme={(theme) => void changeTheme(theme)}
        onClearFeedback={() => setFeedback('')}
        onCreateAction={async (title: string, priority: AssistantActionPriority) => {
          if (!window.electronAPI) {
            setFeedback('预览中不会写入事项');
            return true;
          }
          try {
            await window.electronAPI.createAssistantAction({ title, priority, source: 'manual' });
            setFeedback('事项已记下');
            await refresh();
            return true;
          } catch (createError: unknown) {
            setFeedback(errorMessage(createError, '无法记录事项'));
            return false;
          }
        }}
        onDismissReminder={(reminderId) => {
          if (!window.electronAPI) return;
          void mutateAssistant(() => window.electronAPI!.dismissAssistantReminder(reminderId));
        }}
        onSnoozeReminder={(reminderId) => {
          if (!window.electronAPI) return;
          void mutateAssistant(() => window.electronAPI!.snoozeAssistantReminder({ reminderId, minutes: 10 }));
        }}
        onToggleReminders={(enabled) => {
          if (!window.electronAPI) return;
          void window.electronAPI.updateAssistantControlSettings({ reminders: { enabled } })
            .then((snapshot) => {
              setAssistant(snapshot);
              setFeedback(enabled ? '提醒已开启' : '提醒已静音');
            })
            .catch((toggleError: unknown) => setFeedback(errorMessage(toggleError, '无法更新提醒设置')));
        }}
        onQuickAction={(action) => {
          if (!window.electronAPI) return;
          void window.electronAPI.executeAssistantQuickAction(action)
            .then((result) => setFeedback(result.success ? '已打开' : (result.error || '无法执行')))
            .catch((quickError: unknown) => setFeedback(errorMessage(quickError, '无法执行')));
        }}
        onRuntimeSetting={(patch) => {
          if (!window.electronAPI) return;
          void window.electronAPI.updateDesktopRuntimeSettings(patch)
            .then((result) => {
              setRuntime(result.snapshot);
              setFeedback(result.success ? '运行设置已保存' : (result.error || '无法保存'));
            })
            .catch((runtimeError: unknown) => setFeedback(errorMessage(runtimeError, '无法保存运行设置')));
        }}
        onCreateBackup={() => {
          void window.electronAPI?.createDesktopBackup()
            .then((result) => {
              setFeedback(result.success ? '本地备份已完成' : (result.error || '备份失败'));
              void refresh();
            })
            .catch((backupError: unknown) => setFeedback(errorMessage(backupError, '备份失败')));
        }}
        onRevealLogs={() => {
          void window.electronAPI?.revealDesktopRuntimePath('logs')
            .then((result) => {
              setFeedback(result.success ? '已打开日志位置' : (result.error || '无法打开日志位置'));
            })
            .catch((revealError: unknown) => {
              setFeedback(errorMessage(revealError, '无法打开日志位置'));
            });
        }}
      />
    </main>
  );
}

export default App;
