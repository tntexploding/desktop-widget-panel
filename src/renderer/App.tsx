import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ResponsiveGridLayout, getCompactor } from 'react-grid-layout';
import type { Layout } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import './App.css';
import { WidgetConfig, PanelSettings, defaultPanelSettings } from '../shared/types';
import WidgetContainer from './components/WidgetContainer';
import { closeAllContextMenus } from './components/ContextMenu';
import ContextMenu from './components/ContextMenu';
import PanelSettingsMenu from './components/PanelSettingsMenu';
import { widgetRegistry, widgetTypes, registerPlugins } from './widgets';
import { loadAllPlugins } from './plugin-runtime';

// 声明 electronAPI 类型
declare global {
  interface Window {
    electronAPI?: {
      loadLayout: () => Promise<any>;
      saveLayout: (items: any) => Promise<boolean>;
      saveWidget: (widget: any) => Promise<boolean>;
      deleteWidget: (id: string) => Promise<boolean>;
      listWidgets: () => Promise<any[]>;
      getStoragePath: () => Promise<string>;
      onSystemData: (callback: (data: any) => void) => void;
      offSystemData: () => void;
      loadPanelSettings: () => Promise<any>;
      savePanelSettings: (settings: any) => Promise<boolean>;
      startQQBridge: (config: any) => Promise<any>;
      stopQQBridge: () => Promise<any>;
      getQQBridgeStatus: () => Promise<any>;
      sendQQMessage: (data: any) => Promise<any>;
      getQQMessages: (data: any) => Promise<any>;
      onQQMessage: (callback: (data: any) => void) => void;
      offQQMessage: () => void;
      // 图片操作
      saveImage: (data: { dataUrl: string; originalUrl: string; openFolder?: boolean }) => Promise<any>;
      copyImageToClipboard: (dataUrl: string) => Promise<any>;
      // 日历 ICS
      importICS: () => Promise<any>;
      exportICS: (content: string) => Promise<any>;
      // 系统通知
      showNotification: (data: { title: string; body: string }) => Promise<any>;
      // 任务计划
      startScheduler: (tasks: any[]) => Promise<any>;
      stopScheduler: () => Promise<any>;
      updateSchedulerTasks: (tasks: any[]) => Promise<any>;
      runTaskNow: (taskId: string) => Promise<any>;
      killTask: (taskId: string) => Promise<any>;
      getTaskLogs: (data: { taskId?: string; limit?: number }) => Promise<any>;
      onTaskLog: (callback: (data: any) => void) => void;
      offTaskLog: () => void;
      onTaskUpdate: (callback: (data: any) => void) => void;
      offTaskUpdate: () => void;
      onTaskNotifyQQ: (callback: (data: any) => void) => void;
      offTaskNotifyQQ: () => void;
      // 跨磁贴通信
      addCalendarEvent: (eventData: any) => Promise<any>;
      addLauncherItem: (itemData: any) => Promise<any>;
      onCrossWidgetEvent: (callback: (data: any) => void) => void;
      offCrossWidgetEvent: () => void;
      // 快捷启动
      launchApp: (target: string) => Promise<any>;
      getAppIcon: (filePath: string) => Promise<any>;
      getFileInfo: (filePath: string) => Promise<any>;
      pickFile: () => Promise<any>;
      // 插件系统
      listPlugins: () => Promise<any[]>;
      getPluginsDir: () => Promise<string>;
      reloadPlugins: () => Promise<any[]>;
    };
  }
}

// 浏览器开发时的默认布局
const defaultWidgets: WidgetConfig[] = [
  { id: 'clock-1', type: 'clock', title: '时钟', gridColumn: 0, gridRow: 0, colSpan: 4, rowSpan: 3, settings: {} },
  { id: 'system-1', type: 'system', title: '系统监控', gridColumn: 5, gridRow: 0, colSpan: 8, rowSpan: 5, settings: {} },
  { id: 'api-1', type: 'api', title: 'API 数据', gridColumn: 14, gridRow: 0, colSpan: 4, rowSpan: 3, settings: { url: '', interval: 30000, displayFields: [] } },
];

// 从 WidgetConfig 生成 react-grid-layout 的 Layout
function toLayout(widgets: WidgetConfig[]): Layout[] {
  return widgets.map((w) => ({
    i: w.id,
    x: w.gridColumn,
    y: w.gridRow,
    w: w.colSpan,
    h: w.rowSpan,
    minW: 1,
    minH: 1,
  }));
}

// 网格常量 — 唯一的基准
// GAP = 0：磁贴完全填满格子，视觉间距在磁贴 CSS 内部实现
const COLS = 24;
const GAP = 0;
const CONTAINER_PAD = 0;

function App() {
  const [widgets, setWidgets] = useState<WidgetConfig[]>(defaultWidgets);
  const [layouts, setLayouts] = useState<Layout[]>(toLayout(defaultWidgets));
  const [showMenu, setShowMenu] = useState(false);
  const [gridWidth, setGridWidth] = useState(window.innerWidth);
  const [loaded, setLoaded] = useState(false);
  const [panelSettings, setPanelSettings] = useState<PanelSettings>(defaultPanelSettings);
  const [panelMenuPos, setPanelMenuPos] = useState({ x: 0, y: 0 });
  const [panelMenuVisible, setPanelMenuVisible] = useState(false);
  const appRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const panelSaveTimerRef = useRef<NodeJS.Timeout | null>(null);

  // 监听窗口大小变化
  useEffect(() => {
    const handleResize = () => setGridWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // 启动时加载插件 + 布局 + 面板设置
  useEffect(() => {
    const loadData = async () => {
      // 1. 先加载插件，注册到 widgetRegistry
      try {
        const plugins = await loadAllPlugins();
        if (plugins.length > 0) {
          registerPlugins(plugins);
        }
      } catch (e) {
        console.error('[App] 加载插件失败:', e);
      }

      // 2. 再加载布局（此时插件组件已注册，可以正常渲染）
      if (window.electronAPI?.loadLayout) {
        const data = await window.electronAPI.loadLayout();
        if (data && data.widgets && data.widgets.length > 0) {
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
      if (window.electronAPI?.loadPanelSettings) {
        const saved = await window.electronAPI.loadPanelSettings();
        if (saved) {
          setPanelSettings({ ...defaultPanelSettings, ...saved });
        }
      }
      setLoaded(true);
    };
    loadData();
  }, []);

  // 防抖保存：布局变化后 1 秒自动保存
  const saveToFile = useCallback((currentWidgets: WidgetConfig[]) => {
    if (!window.electronAPI?.saveLayout) return;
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
  }, []);

  // 计算正方形单元格边长
  // GAP=0, PAD=0, 所以 cellSize = gridWidth / COLS
  const cellSize = Math.floor(gridWidth / COLS);
  const ROW_HEIGHT = cellSize;
  const containerWidth = cellSize * COLS;

  // 布局变化时同步更新 widgets 状态并自动保存
  const onLayoutChange = (newLayout: Layout[]) => {
    setLayouts(newLayout);
    setWidgets((prev) => {
      const updated = prev.map((w) => {
        const l = newLayout.find((item) => item.i === w.id);
        if (!l) return w;
        return { ...w, gridColumn: l.x, gridRow: l.y, colSpan: l.w, rowSpan: l.h };
      });
      saveToFile(updated);
      return updated;
    });
  };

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
    const newWidget: WidgetConfig = {
      id,
      type,
      title: info.label,
      gridColumn: 0,
      gridRow: Infinity, // react-grid-layout 会自动放到底部
      colSpan: info.defaultColSpan,
      rowSpan: info.defaultRowSpan,
      settings: type === 'api' ? { url: '', interval: 30000, displayFields: [] } : {},
    };
    setWidgets((prev) => {
      const updated = [...prev, newWidget];
      saveToFile(updated);
      return updated;
    });
    setLayouts((prev) => [...prev, { i: id, x: 0, y: Infinity, w: info.defaultColSpan, h: info.defaultRowSpan, minW: 1, minH: 1 }]);
    setShowMenu(false);
  };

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

  // 保存面板设置：立即保存 + 防抖避免频繁写入
  const savePanelSettingsToFile = useCallback((settings: PanelSettings) => {
    if (!window.electronAPI?.savePanelSettings) return;
    if (panelSaveTimerRef.current) clearTimeout(panelSaveTimerRef.current);
    // 立即保存一次，确保不会因窗口关闭而丢失
    window.electronAPI.savePanelSettings(settings);
  }, []);

  // 更新面板设置
  const updatePanelSettings = useCallback((newSettings: PanelSettings) => {
    setPanelSettings(newSettings);
    savePanelSettingsToFile(newSettings);
  }, [savePanelSettingsToFile]);

  // 跨磁贴通信：任务计划 → 日程/快捷启动
  useEffect(() => {
    if (!window.electronAPI?.onCrossWidgetEvent) return;
    window.electronAPI.onCrossWidgetEvent((data: any) => {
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

    // QQ 通知转发：任务计划通过 QQ 发送消息
    if (window.electronAPI?.onTaskNotifyQQ) {
      window.electronAPI.onTaskNotifyQQ((data: any) => {
        window.electronAPI?.sendQQMessage(data);
      });
    }

    return () => {
      window.electronAPI?.offCrossWidgetEvent();
      window.electronAPI?.offTaskNotifyQQ();
    };
  }, [saveToFile]);

  // 右键空白处打开全局设置菜单
  const handleAppContextMenu = useCallback((e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('.widget-container')) return;
    e.preventDefault();
    closeAllContextMenus();
    requestAnimationFrame(() => {
      setPanelMenuPos({ x: e.clientX, y: e.clientY });
      setPanelMenuVisible(true);
    });
  }, []);

  return (
    <div className="app" ref={appRef} style={appStyle} onContextMenu={handleAppContextMenu}>
      {/* 背景图片层 */}
      {isImageMode && panelSettings.bgImage && (
        <div
          className="bg-image"
          style={{
            position: 'absolute',
            inset: 0,
            backgroundImage: `url(${panelSettings.bgImage})`,
            backgroundSize: panelSettings.bgImageFit === 'fill' ? '100% 100%' : (panelSettings.bgImageFit || 'cover'),
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
            zIndex: 0,
          }}
        />
      )}

      {/* SVG 背景网格 */}
      {gridOpacity > 0 && (
        <svg className="grid-bg" width={containerWidth} height="100%">
          <defs>
            <pattern id="grid" width={cellSize} height={cellSize} patternUnits="userSpaceOnUse">
              <rect width={cellSize} height={cellSize} fill="none" stroke={gridStroke} strokeWidth={gridLineWidth} />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" />
        </svg>
      )}

      <ResponsiveGridLayout
        className="grid-container"
        layouts={{ lg: layouts }}
        breakpoints={{ lg: 1200, md: 996, sm: 768 }}
        cols={{ lg: COLS, md: 16, sm: 8 }}
        rowHeight={ROW_HEIGHT}
        margin={[0, 0]}
        containerPadding={[0, 0]}
        onLayoutChange={(layout) => onLayoutChange(layout)}
        isDraggable={true}
        isResizable={true}
        draggableHandle=".widget-header"
        resizeHandles={['se']}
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
                onRemove={removeWidget}
                onSettingsChange={updateWidgetSettings}
                onTitleChange={updateWidgetTitle}
              >
                <Component
                  settings={config.settings}
                  onSettingsChange={(s: any) => updateWidgetSettings(config.id, s)}
                />
              </WidgetContainer>
            </div>
          );
        })}
      </ResponsiveGridLayout>

      {/* 添加磁贴按钮 */}
      <div className="add-widget-area">
        <button className="add-btn" onClick={() => setShowMenu(!showMenu)}>+</button>
        {showMenu && (
          <div className="add-menu">
            {widgetTypes.map((w) => (
              <button key={w.type} className="add-menu-item" onClick={() => addWidget(w.type)}>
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
    </div>
  );
}

export default App;