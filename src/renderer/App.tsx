import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ResponsiveGridLayout, getCompactor } from 'react-grid-layout';
import type { LayoutItem } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import './App.css';
import { WidgetConfig, PanelSettings, defaultPanelSettings } from '../shared/types';
import type { AssistantCenterOpenRequest, AssistantControlSnapshot, AssistantSourceNavigation, DesktopRuntimeSnapshot } from '../shared/types';
import { CORE_WIDGET_PRESETS } from '../shared/core-layout';
import WidgetContainer from './components/WidgetContainer';
import { closeAllContextMenus } from './components/ContextMenu';
import ContextMenu from './components/ContextMenu';
import PanelSettingsMenu from './components/PanelSettingsMenu';
import { widgetRegistry, widgetTypes, registerPlugins } from './widgets';
import { loadAllPlugins } from './plugin-runtime';
import DesktopRuntimeCenter from './components/DesktopRuntimeCenter';
import FirstRunWizard from './components/FirstRunWizard';
import { displayImageUrl } from './display-image';
import AssistantControlCenter from './components/AssistantControl/AssistantControlCenter';



// 浏览器开发时的默认布局
const defaultWidgets: WidgetConfig[] = CORE_WIDGET_PRESETS.map((preset) => ({
  id: preset.id,
  type: preset.type,
  title: preset.title,
  gridColumn: preset.x,
  gridRow: preset.y,
  colSpan: preset.w,
  rowSpan: preset.h,
  settings: structuredClone(preset.settings),
}));

// 从 WidgetConfig 生成 react-grid-layout 的 Layout
function toLayout(widgets: WidgetConfig[]): LayoutItem[] {
  return widgets.map((w) => {
    const info = widgetTypes.find((type) => type.type === w.type);
    return {
      i: w.id,
      x: w.gridColumn,
      y: w.gridRow,
      w: w.colSpan,
      h: w.rowSpan,
      minW: info?.minColSpan ?? 1,
      minH: info?.minRowSpan ?? 1,
    };
  });
}

// 网格常量 — 唯一的基准
// GAP = 0：磁贴完全填满格子，视觉间距在磁贴 CSS 内部实现
const COLS = 24;
const GAP = 0;
const CONTAINER_PAD = 0;

function App() {
  const [widgets, setWidgets] = useState<WidgetConfig[]>(defaultWidgets);
  const [layouts, setLayouts] = useState<LayoutItem[]>(toLayout(defaultWidgets));
  const [showMenu, setShowMenu] = useState(false);
  const [gridWidth, setGridWidth] = useState(window.innerWidth);
  const [loaded, setLoaded] = useState(false);
  const [panelSettings, setPanelSettings] = useState<PanelSettings>(defaultPanelSettings);
  const [panelMenuPos, setPanelMenuPos] = useState({ x: 0, y: 0 });
  const [panelMenuVisible, setPanelMenuVisible] = useState(false);
  const [runtimeSnapshot, setRuntimeSnapshot] = useState<DesktopRuntimeSnapshot | null>(null);
  const [runtimeCenterVisible, setRuntimeCenterVisible] = useState(false);
  const [assistantSnapshot, setAssistantSnapshot] = useState<AssistantControlSnapshot | null>(null);
  const [assistantCenterVisible, setAssistantCenterVisible] = useState(false);
  const [assistantCenterFocus, setAssistantCenterFocus] = useState<AssistantCenterOpenRequest['focus']>('overview');
  const [assistantReminderFocusId, setAssistantReminderFocusId] = useState<string | undefined>();
  const [highlightedWidgetId, setHighlightedWidgetId] = useState('');
  const [firstRunVisible, setFirstRunVisible] = useState(false);
  const [recoveryNoticeVisible, setRecoveryNoticeVisible] = useState(true);
  const appRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const widgetHighlightTimerRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);

  // 监听窗口大小变化
  useEffect(() => {
    const handleResize = () => setGridWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // 启动时加载插件 + 布局 + 面板设置
  useEffect(() => {
    let cancelled = false;
    const loadData = async () => {
      // 1. 先加载插件，注册到 widgetRegistry
      try {
        const plugins = await loadAllPlugins();
        if (!cancelled && plugins.length > 0) {
          registerPlugins(plugins);
        }
      } catch (e) {
        console.error('[App] failed to load plugins:', e);
      }
      if (cancelled) return;

      // 2. 再加载布局（此时插件组件已注册，可以正常渲染）
      try {
        if (window.electronAPI?.loadLayout) {
          const data = await window.electronAPI.loadLayout();
          if (!cancelled && data && Array.isArray(data.widgets) && data.widgets.length > 0) {
            const loadedWidgets = data.widgets.map((w: any) => ({
              id: w.id,
              type: w.type,
              title: w.title,
              gridColumn: w.x,
              gridRow: w.y,
              colSpan: w.w,
              rowSpan: w.h,
              settings: w.settings || {},
            }));
            setWidgets(loadedWidgets);
            setLayouts(toLayout(loadedWidgets));
          }
        }
      } catch (e) {
        console.error('[App] failed to load layout:', e);
      }
      if (cancelled) return;

      try {
        if (window.electronAPI?.loadPanelSettings) {
          const saved = await window.electronAPI.loadPanelSettings();
          if (!cancelled && saved) {
            setPanelSettings({ ...defaultPanelSettings, ...saved });
          }
        }
      } catch (e) {
        console.error('[App] failed to load panel settings:', e);
      }
      if (cancelled) return;

      try {
        if (window.electronAPI?.getDesktopRuntimeSnapshot) {
          const snapshot = await window.electronAPI.getDesktopRuntimeSnapshot();
          if (!cancelled) {
            setRuntimeSnapshot(snapshot);
            if (snapshot.onboardingRequired) {
              setAssistantCenterVisible(false);
              setRuntimeCenterVisible(false);
              setFirstRunVisible(true);
            }
          }
        }
      } catch (e) {
        console.error('[App] failed to load desktop runtime state:', e);
      }

      try {
        if (window.electronAPI?.getAssistantControlSnapshot) {
          const snapshot = await window.electronAPI.getAssistantControlSnapshot();
          if (!cancelled) setAssistantSnapshot(snapshot);
        }
      } catch (e) {
        console.error('[App] failed to load assistant control state:', e);
      }
      if (!cancelled) setLoaded(true);
    };
    void loadData();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => () => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    if (widgetHighlightTimerRef.current) window.clearTimeout(widgetHighlightTimerRef.current);
  }, []);

  useEffect(() => {
    const unsubscribeRuntime = window.electronAPI?.onDesktopRuntimeSnapshot?.((snapshot) => {
      setRuntimeSnapshot(snapshot);
    });
    const unsubscribeOpenCenter = window.electronAPI?.onOpenRuntimeCenter?.(() => {
      setAssistantCenterVisible(false);
      setFirstRunVisible(false);
      setRuntimeCenterVisible(true);
    });
    const unsubscribeAssistant = window.electronAPI?.onAssistantControlSnapshot?.((snapshot) => {
      setAssistantSnapshot(snapshot);
    });
    const unsubscribeOpenAssistant = window.electronAPI?.onOpenAssistantCenter?.((request) => {
      setRuntimeCenterVisible(false);
      setFirstRunVisible(false);
      setAssistantCenterFocus(request?.focus || 'overview');
      setAssistantReminderFocusId(request?.reminderId);
      setAssistantCenterVisible(true);
    });

    const reportError = (event: ErrorEvent) => {
      void window.electronAPI?.reportRendererError?.({
        message: event.message || 'Renderer error',
        stack: event.error instanceof Error ? event.error.stack : undefined,
        source: event.filename,
      }).catch(() => undefined);
    };
    const reportRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      void window.electronAPI?.reportRendererError?.({
        message: reason instanceof Error ? reason.message : String(reason || 'Unhandled renderer rejection'),
        stack: reason instanceof Error ? reason.stack : undefined,
        source: 'unhandledrejection',
      }).catch(() => undefined);
    };
    window.addEventListener('error', reportError);
    window.addEventListener('unhandledrejection', reportRejection);
    return () => {
      unsubscribeRuntime?.();
      unsubscribeOpenCenter?.();
      unsubscribeAssistant?.();
      unsubscribeOpenAssistant?.();
      window.removeEventListener('error', reportError);
      window.removeEventListener('unhandledrejection', reportRejection);
    };
  }, []);

  // 防抖保存：布局变化后 1 秒自动保存
  const saveToFile = useCallback((currentWidgets: WidgetConfig[]) => {
    if (!loaded || !window.electronAPI?.saveLayout) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      // 保存布局位置
      const items = currentWidgets.map((w) => ({
        widgetId: w.id,
        x: w.gridColumn,
        y: w.gridRow,
        w: w.colSpan,
        h: w.rowSpan,
      }));
      window.electronAPI!.saveLayout(items);

      // 保存每个磁贴文件
      for (const w of currentWidgets) {
        window.electronAPI!.saveWidget({
          id: w.id,
          type: w.type,
          version: 1,
          title: w.title,
          settings: w.settings,
        });
      }
    }, 1000);
  }, [loaded]);

  // 计算正方形单元格边长
  // GAP=0, PAD=0, 所以 cellSize = gridWidth / COLS
  const cellSize = Math.floor(gridWidth / COLS) || 1;
  const ROW_HEIGHT = cellSize;
  const containerWidth = cellSize * COLS;

  // 布局变化时同步更新 widgets 状态并自动保存
  const onLayoutChange = useCallback((newLayout: readonly LayoutItem[]) => {
    // 过滤掉含 NaN 的异常布局项
    const safeLayout = newLayout.filter(
      (l) => !isNaN(l.x) && !isNaN(l.y) && !isNaN(l.w) && !isNaN(l.h)
    );
    if (safeLayout.length === 0) return;
    setLayouts([...safeLayout]);
    // During drag/resize, skip heavy widget state updates
    if (isDraggingRef.current) return;
    setWidgets((prev) => {
      const updated = prev.map((w) => {
        const l = safeLayout.find((item) => item.i === w.id);
        if (!l) return w;
        return { ...w, gridColumn: l.x, gridRow: l.y, colSpan: l.w, rowSpan: l.h };
      });
      saveToFile(updated);
      return updated;
    });
  }, [saveToFile]);

  // Sync widget state when drag/resize ends
  const onDragResizeStop = useCallback(() => {
    isDraggingRef.current = false;
    setLayouts((currentLayouts) => {
      setWidgets((prev) => {
        const updated = prev.map((w) => {
          const l = currentLayouts.find((item) => item.i === w.id);
          if (!l) return w;
          return { ...w, gridColumn: l.x, gridRow: l.y, colSpan: l.w, rowSpan: l.h };
        });
        saveToFile(updated);
        return updated;
      });
      return currentLayouts;
    });
  }, [saveToFile]);

  const onDragResizeStart = useCallback(() => {
    isDraggingRef.current = true;
  }, []);

  // 更新磁贴设置（实时预览）
  const updateWidgetSettings = (id: string, newSettings: any) => {
    setWidgets((prev) => {
      const updated = prev.map((w) =>
        w.id === id ? { ...w, settings: newSettings } : w
      );
      saveToFile(updated);
      return updated;
    });
  };

  // 更新磁贴标题
  const updateWidgetTitle = (id: string, newTitle: string) => {
    setWidgets((prev) => {
      const updated = prev.map((w) =>
        w.id === id ? { ...w, title: newTitle } : w
      );
      saveToFile(updated);
      return updated;
    });
  };

  // 删除磁贴
  const removeWidget = (id: string) => {
    // 删除磁贴文件
    window.electronAPI?.deleteWidget(id);
    setWidgets((prev) => {
      const updated = prev.filter((w) => w.id !== id);
      saveToFile(updated);
      return updated;
    });
    setLayouts((prev) => prev.filter((l) => l.i !== id));
  };

  // 添加磁贴
  const addWidget = (type: string) => {
    const info = widgetTypes.find((w) => w.type === type);
    if (!info) return;
    const id = `${type}-${Date.now()}`;
    const settings = structuredClone(info.defaultSettings ?? {});
    const newWidget: WidgetConfig = {
      id,
      type,
      title: info.label,
      gridColumn: 0,
      gridRow: 0,
      colSpan: info.defaultColSpan,
      rowSpan: info.defaultRowSpan,
      settings,
    };
    setWidgets((prev) => {
      const updated = [...prev, newWidget];
      saveToFile(updated);
      return updated;
    });
    setLayouts((prev) => [...prev, {
      i: id,
      x: 0,
      y: 0,
      w: info.defaultColSpan,
      h: info.defaultRowSpan,
      minW: info.minColSpan ?? 1,
      minH: info.minRowSpan ?? 1,
    } as LayoutItem]);
    setShowMenu(false);
  };

  const ensureCoreWidgets = useCallback((): number => {
    const missing = CORE_WIDGET_PRESETS.filter((preset) => !widgets.some((widget) => widget.type === preset.type));
    if (missing.length === 0) return 0;

    const usedIds = new Set(widgets.map((widget) => widget.id));
    const occupied = widgets.map((widget) => ({
      x: widget.gridColumn,
      y: widget.gridRow,
      w: widget.colSpan,
      h: widget.rowSpan,
    }));
    const overlaps = (
      candidate: { x: number; y: number; w: number; h: number },
      existing: { x: number; y: number; w: number; h: number },
    ) => candidate.x < existing.x + existing.w
      && candidate.x + candidate.w > existing.x
      && candidate.y < existing.y + existing.h
      && candidate.y + candidate.h > existing.y;
    const findPosition = (width: number, height: number, preferredX: number) => {
      const xCandidates = [preferredX, ...Array.from({ length: COLS - width + 1 }, (_, index) => index)]
        .filter((value, index, values) => value >= 0 && value + width <= COLS && values.indexOf(value) === index);
      for (let y = 0; y <= 200; y += 1) {
        for (const x of xCandidates) {
          const candidate = { x, y, w: width, h: height };
          if (!occupied.some((item) => overlaps(candidate, item))) return candidate;
        }
      }
      return { x: 0, y: Math.max(0, ...occupied.map((item) => item.y + item.h)), w: width, h: height };
    };

    const additions = missing.map((preset, index) => {
      const position = findPosition(preset.w, preset.h, preset.x);
      occupied.push(position);
      let id = preset.id;
      if (usedIds.has(id)) id = `${preset.type}-core-${Date.now()}-${index}`;
      usedIds.add(id);
      return {
        id,
        type: preset.type,
        title: preset.title,
        gridColumn: position.x,
        gridRow: position.y,
        colSpan: position.w,
        rowSpan: position.h,
        settings: structuredClone(preset.settings),
      } satisfies WidgetConfig;
    });
    const updated = [...widgets, ...additions];
    setWidgets(updated);
    setLayouts(toLayout(updated));
    saveToFile(updated);
    return additions.length;
  }, [saveToFile, widgets]);

  // 一个格子 = cellSize，没有任何间距或偏移
  const isImageMode = panelSettings.bgMode === 'image';

  // 面板背景样式
  const appStyle: React.CSSProperties = {
    '--cell': `${cellSize}px`,
  } as React.CSSProperties;

  if (isImageMode && panelSettings.bgImage) {
    appStyle.background = 'transparent';
  } else {
    const bgColor = panelSettings.panelBgColor ?? '#000c18';
    const bgOpacity = panelSettings.panelBgOpacity ?? 0.97;
    const r = parseInt(bgColor.slice(1, 3), 16) || 0;
    const g = parseInt(bgColor.slice(3, 5), 16) || 0;
    const b = parseInt(bgColor.slice(5, 7), 16) || 0;
    appStyle.background = `radial-gradient(ellipse at 50% 0%, rgba(${r}, ${g + 28}, ${b + 56}, ${bgOpacity}) 0%, rgba(${r}, ${g}, ${b}, ${bgOpacity}) 70%)`;
  }

  // 网格线
  const gridColor = panelSettings.gridColor ?? '#0078c8';
  const gridOpacity = panelSettings.gridOpacity ?? 0.12;
  const gridLineWidth = panelSettings.gridLineWidth ?? 1.5;
  const gr = parseInt(gridColor.slice(1, 3), 16) || 0;
  const gg = parseInt(gridColor.slice(3, 5), 16) || 0;
  const gb = parseInt(gridColor.slice(5, 7), 16) || 0;
  const gridStroke = `rgba(${gr}, ${gg}, ${gb}, ${gridOpacity})`;

  // 保存面板设置：立即保存，确保不会因窗口关闭而丢失。
  const savePanelSettingsToFile = useCallback((settings: PanelSettings) => {
    if (!window.electronAPI?.savePanelSettings) return;
    window.electronAPI.savePanelSettings(settings);
  }, []);

  // 更新面板设置
  const updatePanelSettings = useCallback((newSettings: PanelSettings) => {
    setPanelSettings(newSettings);
    savePanelSettingsToFile(newSettings);
  }, [savePanelSettingsToFile]);

  // 跨磁贴通信：任务计划 → 日程/快捷启动
  useEffect(() => {
    const unsubscribeCrossWidget = window.electronAPI?.onCrossWidgetEvent?.((data: any) => {
      if (data.type === 'addCalendarEvent') {
        // 找到第一个日程磁贴，注入事件
        setWidgets((prev) => {
          const calWidget = prev.find((w) => w.type === 'calendar');
          if (!calWidget) return prev;
          const events = calWidget.settings.events || [];
          // 去重：同 id 不重复添加
          if (events.some((e: any) => e.id === data.data.id)) return prev;
          const updated = prev.map((w) => {
            if (w.id !== calWidget.id) return w;
            return { ...w, settings: { ...w.settings, events: [...events, data.data] } };
          });
          saveToFile(updated);
          return updated;
        });
      }
      if (data.type === 'addLauncherItem') {
        // 找到第一个快捷启动磁贴，注入项目
        setWidgets((prev) => {
          const launcherWidget = prev.find((w) => w.type === 'launcher');
          if (!launcherWidget) return prev;
          const items = launcherWidget.settings.items || [];
          if (items.some((i: any) => i.id === data.data.id)) return prev;
          const updated = prev.map((w) => {
            if (w.id !== launcherWidget.id) return w;
            return { ...w, settings: { ...w.settings, items: [...items, data.data] } };
          });
          saveToFile(updated);
          return updated;
        });
      }
    });

    return () => {
      unsubscribeCrossWidget?.();
    };
  }, [saveToFile]);

  // 右键空白处打开全局设置菜单
  const handleAppContextMenu = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('.widget-container') || target.closest('.app-dialog')) return;
    e.preventDefault();
    closeAllContextMenus();
    requestAnimationFrame(() => {
      setPanelMenuPos({ x: e.clientX, y: e.clientY });
      setPanelMenuVisible(true);
    });
  }, []);

  const openAssistantCenter = (focus: AssistantCenterOpenRequest['focus'] = 'overview') => {
    setRuntimeCenterVisible(false);
    setFirstRunVisible(false);
    setAssistantCenterFocus(focus);
    setAssistantReminderFocusId(undefined);
    setAssistantCenterVisible(true);
  };

  const navigateAssistantSource = useCallback((navigation: AssistantSourceNavigation): boolean => {
    const targetWidget = widgets.find((widget) => widget.type === navigation.widgetType);
    if (!targetWidget) return false;
    setAssistantCenterVisible(false);
    setHighlightedWidgetId(targetWidget.id);
    if (widgetHighlightTimerRef.current) window.clearTimeout(widgetHighlightTimerRef.current);
    widgetHighlightTimerRef.current = window.setTimeout(() => {
      setHighlightedWidgetId('');
      widgetHighlightTimerRef.current = null;
    }, 2400);
    window.requestAnimationFrame(() => {
      const element = [...document.querySelectorAll<HTMLElement>('[data-widget-id]')]
        .find((candidate) => candidate.dataset.widgetId === targetWidget.id);
      element?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
      element?.focus({ preventScroll: true });
      window.dispatchEvent(new CustomEvent('desktop-console:assistant-source-focus', { detail: navigation }));
    });
    return true;
  }, [widgets]);

  return (
    <div className="app" ref={appRef} style={appStyle} onContextMenu={handleAppContextMenu}>
      {/* 背景图片层 */}
      {isImageMode && panelSettings.bgImage && (
        <div
          className="bg-image"
          style={{
            position: 'absolute',
            inset: 0,
            backgroundImage: `url(${displayImageUrl(panelSettings.bgImage)})`,
            backgroundSize: panelSettings.bgImageFit === 'fill' ? '100% 100%' : (panelSettings.bgImageFit || 'cover'),
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
            zIndex: 0,
          }}
        />
      )}

      {/* CSS 背景网格 */}
      {gridOpacity > 0 && (
        <div
          className="grid-bg"
          style={{
            backgroundImage:
              `linear-gradient(to right, ${gridStroke} ${gridLineWidth}px, transparent ${gridLineWidth}px),` +
              `linear-gradient(to bottom, ${gridStroke} ${gridLineWidth}px, transparent ${gridLineWidth}px)`,
            backgroundSize: `${cellSize}px ${cellSize}px`,
          }}
        />
      )}

      <ResponsiveGridLayout
        className="grid-container"
        layouts={{ lg: layouts }}
        breakpoints={{ lg: 0 }}
        cols={{ lg: COLS }}
        rowHeight={ROW_HEIGHT}
        margin={[0, 0]}
        containerPadding={[0, 0]}
        onLayoutChange={(layout) => onLayoutChange(layout)}
        onDragStart={onDragResizeStart}
        onResizeStart={onDragResizeStart}
        onDragStop={onDragResizeStop}
        onResizeStop={onDragResizeStop}
        dragConfig={{ handle: '.widget-header' }}
        resizeConfig={{ handles: ['se'] }}
        compactor={getCompactor(null, false, true)}
        width={containerWidth}
      >
        {widgets.map((config) => {
          const Component = widgetRegistry[config.type];
          if (!Component) return null;
          return (
            <div key={config.id}>
              <WidgetContainer
                config={config}
                panelSettings={panelSettings}
                highlighted={highlightedWidgetId === config.id}
                onRemove={removeWidget}
                onSettingsChange={updateWidgetSettings}
                onTitleChange={updateWidgetTitle}
              >
                <Component
                  widgetId={config.id}
                  settings={config.settings}
                  onSettingsChange={(s: any) => updateWidgetSettings(config.id, s)}
                />
              </WidgetContainer>
            </div>
          );
        })}
      </ResponsiveGridLayout>

      <div className="assistant-entry-area">
        <button
          type="button"
          className={`assistant-entry-btn${assistantSnapshot?.reminders.pending.some((item) => item.status === 'due') ? ' has-due' : ''}`}
          aria-label="打开助手控制中心"
          title="助手控制中心"
          onClick={() => openAssistantCenter('overview')}
        >
          <span>助手</span>
          {assistantSnapshot && assistantSnapshot.reminders.pending.length > 0 && (
            <strong aria-label={`${assistantSnapshot.reminders.pending.length} 项提醒`}>{assistantSnapshot.reminders.pending.length}</strong>
          )}
        </button>
      </div>

      {/* 添加磁贴按钮 */}
      <div className="runtime-entry-area">
        <button
          type="button"
          className="runtime-entry-btn"
          aria-label="打开运行维护中心"
          title="运行维护"
          onClick={() => { setAssistantCenterVisible(false); setFirstRunVisible(false); setRuntimeCenterVisible(true); }}
        >维护</button>
      </div>

      <div className="add-widget-area">
        <button
          type="button"
          className="add-btn"
          aria-label="添加磁贴"
          aria-expanded={showMenu}
          aria-controls="add-widget-menu"
          onClick={() => setShowMenu(!showMenu)}
        >+</button>
        {showMenu && (
          <div className="add-menu" id="add-widget-menu" role="menu" aria-label="可添加的磁贴">
            {widgetTypes.map((w) => (
              <button type="button" role="menuitem" key={w.type} className="add-menu-item" onClick={() => addWidget(w.type)}>
                {w.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 全局面板设置菜单 */}
      <ContextMenu
        x={panelMenuPos.x}
        y={panelMenuPos.y}
        visible={panelMenuVisible}
        onClose={() => setPanelMenuVisible(false)}
      >
        <PanelSettingsMenu settings={panelSettings} onChange={updatePanelSettings} />
      </ContextMenu>

      {runtimeSnapshot?.session.previousExit === 'unclean' && recoveryNoticeVisible && (
        <div className="runtime-recovery-banner" role="status">
          <span><strong>上次未正常退出</strong> 已从本地数据恢复；如有异常可查看应用日志。</span>
          <button type="button" onClick={() => void window.electronAPI?.revealDesktopRuntimePath('logs')}>查看日志</button>
          <button type="button" aria-label="关闭恢复提示" onClick={() => setRecoveryNoticeVisible(false)}>×</button>
        </div>
      )}

      {runtimeSnapshot && runtimeCenterVisible && !firstRunVisible && (
        <DesktopRuntimeCenter
          snapshot={runtimeSnapshot}
          presentCoreTypes={CORE_WIDGET_PRESETS.filter((preset) => widgets.some((widget) => widget.type === preset.type)).map((preset) => preset.type)}
          recommendedCoreCount={CORE_WIDGET_PRESETS.length}
          onSnapshot={setRuntimeSnapshot}
          onEnsureCoreWidgets={ensureCoreWidgets}
          onOpenOnboarding={() => { setRuntimeCenterVisible(false); setFirstRunVisible(true); }}
          onClose={() => setRuntimeCenterVisible(false)}
        />
      )}

      {assistantCenterVisible && !runtimeCenterVisible && !firstRunVisible && (
        <AssistantControlCenter
          snapshot={assistantSnapshot}
          initialFocus={assistantCenterFocus}
          reminderFocusId={assistantReminderFocusId}
          onSnapshot={setAssistantSnapshot}
          onNavigateSource={navigateAssistantSource}
          onClose={() => setAssistantCenterVisible(false)}
        />
      )}

      {runtimeSnapshot && firstRunVisible && (
        <FirstRunWizard
          snapshot={runtimeSnapshot}
          presentCoreTypes={CORE_WIDGET_PRESETS.filter((preset) => widgets.some((widget) => widget.type === preset.type)).map((preset) => preset.type)}
          onSnapshot={setRuntimeSnapshot}
          onEnsureCoreWidgets={ensureCoreWidgets}
          onComplete={() => setFirstRunVisible(false)}
        />
      )}
    </div>
  );
}

export default App;
