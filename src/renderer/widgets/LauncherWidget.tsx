import React, { useEffect, useCallback, useMemo, useRef } from 'react';
import { WidgetSettings } from '../../shared/types';
import './LauncherWidget.css';

export interface LauncherItem {
  id: string;
  label: string;
  target: string;      // exe/bat/lnk 路径 或 URL
  icon: string;        // data URL 或空
  iconType: 'auto' | 'url' | 'emoji';
  customIcon: string;  // 自定义图标 URL 或 emoji
}

export interface LauncherSettings extends WidgetSettings {
  items?: LauncherItem[];
  iconSize?: number;
  columns?: number;
}

function LauncherWidget({ settings, onSettingsChange }: {
  settings?: Partial<LauncherSettings>;
  onSettingsChange?: (s: LauncherSettings) => void;
}) {
  const config: LauncherSettings = { items: [], iconSize: 32, columns: 0, ...settings };
  const style = config.style || {};
  const accent = style.accentColor || '#00d4ff';
  const items = config.items || [];

  // 需要加载图标的 items 的稳定 key
  const iconLoadKey = useMemo(
    () => items.filter((i) => i.iconType === 'auto' && !i.icon && i.target && !/^https?:\/\//i.test(i.target)).map((i) => i.id).join(','),
    [items]
  );

  // 用 ref 持有最新的 items 和 config，避免 effect 闭包过期
  const itemsRef = useRef(items);
  const configRef = useRef(config);
  const onChangeRef = useRef(onSettingsChange);
  itemsRef.current = items;
  configRef.current = config;
  onChangeRef.current = onSettingsChange;

  // 自动提取 exe 图标并持久化到 item.icon
  useEffect(() => {
    if (!window.electronAPI?.getAppIcon || !iconLoadKey) return;

    let cancelled = false;
    (async () => {
      const currentItems = itemsRef.current;
      const toLoad = currentItems.filter(
        (item) => item.iconType === 'auto' && !item.icon && item.target && !/^https?:\/\//i.test(item.target)
      );
      if (toLoad.length === 0) return;

      const updates: Record<string, string> = {};
      for (const item of toLoad) {
        if (cancelled) break;
        try {
          const result = await window.electronAPI!.getAppIcon(item.target);
          if (result.success && result.dataUrl && !cancelled) {
            updates[item.id] = result.dataUrl;
          }
        } catch { /* ignore */ }
      }
      if (cancelled || Object.keys(updates).length === 0) return;
      // 将图标写回 items 并持久化
      const latest = itemsRef.current;
      const updatedItems = latest.map((item) =>
        updates[item.id] ? { ...item, icon: updates[item.id] } : item
      );
      onChangeRef.current?.({ ...configRef.current, items: updatedItems });
    })();
    return () => { cancelled = true; };
  }, [iconLoadKey]);

  // 点击启动
  const handleLaunch = useCallback((item: LauncherItem) => {
    if (!window.electronAPI?.launchApp) return;
    window.electronAPI.launchApp(item.target).then((result) => {
      if (!result.success) {
        console.error('[Launcher] launch failed:', result.error);
      }
    });
  }, []);

  // 获取图标 src
  const getIconSrc = (item: LauncherItem): string | null => {
    if (item.iconType === 'url' && item.customIcon) return item.customIcon;
    if (item.icon) return item.icon;
    return null;
  };

  // 获取图标显示
  const renderIcon = (item: LauncherItem) => {
    if (item.iconType === 'emoji' && item.customIcon) {
      return (
        <div className="launcher-icon-placeholder" style={{ fontSize: config.iconSize ? config.iconSize * 0.65 : 20 }}>
          {item.customIcon}
        </div>
      );
    }
    const src = getIconSrc(item);
    if (src) {
      return <img className="launcher-icon" src={src} alt="" style={{ width: config.iconSize, height: config.iconSize }} />;
    }
    // URL 类型的默认图标
    if (/^https?:\/\//i.test(item.target)) {
      return <div className="launcher-icon-placeholder" style={{ fontSize: config.iconSize ? config.iconSize * 0.65 : 20 }}>🌐</div>;
    }
    return <div className="launcher-icon-placeholder" style={{ fontSize: config.iconSize ? config.iconSize * 0.65 : 20 }}>📄</div>;
  };

  const gridStyle: React.CSSProperties = config.columns && config.columns > 0
    ? { gridTemplateColumns: `repeat(${config.columns}, 1fr)` }
    : {};

  if (items.length === 0) {
    return (
      <div className="launcher-widget">
        <div className="launcher-empty">
          <span>右键添加快捷方式</span>
          <span className="launcher-empty-hint">支持 exe、bat、lnk、url</span>
        </div>
      </div>
    );
  }

  return (
    <div className="launcher-widget">
      <div className="launcher-grid" style={gridStyle}>
        {items.map((item) => (
          <button
            key={item.id}
            className="launcher-item"
            onClick={() => handleLaunch(item)}
            title={item.target}
          >
            {renderIcon(item)}
            <span className="launcher-label">{item.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default LauncherWidget;