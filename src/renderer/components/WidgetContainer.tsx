import React, { useState, useCallback } from 'react';
import { WidgetConfig, WidgetStyle, WidgetSettings, PanelSettings } from '../../shared/types';
import './WidgetContainer.css';
import ContextMenu, { MenuDivider, closeAllContextMenus } from './ContextMenu';
import { settingsPanelRegistry } from '../widgets';
import CommonSettingsPanel from '../widgets/CommonSettingsPanel';
import { displayImageUrl } from '../display-image';

interface Props {
  config: WidgetConfig;
  panelSettings?: PanelSettings;
  onRemove: (id: string) => void;
  onSettingsChange: (id: string, settings: WidgetSettings) => void;
  onTitleChange: (id: string, title: string) => void;
  highlighted?: boolean;
  children: React.ReactNode;
}

// 从 settings.style 生成 CSS 变量
function styleToVars(style?: WidgetStyle): React.CSSProperties {
  if (!style) return {};
  const vars: Record<string, string> = {};
  if (style.bgColor) {
    // 将 hex 颜色 + bgOpacity 合成 rgba
    const opacity = style.bgOpacity ?? 0.85;
    const hex = style.bgColor;
    const r = parseInt(hex.slice(1, 3), 16) || 0;
    const g = parseInt(hex.slice(3, 5), 16) || 0;
    const b = parseInt(hex.slice(5, 7), 16) || 0;
    vars['--w-bg'] = `rgba(${r}, ${g}, ${b}, ${opacity})`;
  } else if (style.bgOpacity !== undefined) {
    vars['--w-bg'] = `rgba(0, 12, 24, ${style.bgOpacity})`;
  }
  if (style.borderColor) vars['--w-border'] = style.borderColor;
  if (style.borderWidth) vars['--w-border-w'] = `${style.borderWidth}px`;
  if (style.accentColor) vars['--w-accent'] = style.accentColor;
  if (style.headerBgColor) vars['--w-header-bg'] = style.headerBgColor;
  if (style.titleColor) vars['--w-title-color'] = style.titleColor;
  if (style.fontSize) vars['--w-font-size'] = `${style.fontSize}px`;
  if (style.fontColor) vars['--w-font-color'] = style.fontColor;
  if (style.fontFamily) vars['--w-font-family'] = style.fontFamily;
  // 发光效果
  if (style.glowEnabled) {
    const glowColor = style.glowColor || '#00b4ff';
    const intensity = style.glowIntensity ?? 0.4;
    // 多层 box-shadow 实现柔和光晕
    const spread1 = Math.round(8 * intensity);
    const spread2 = Math.round(20 * intensity);
    const spread3 = Math.round(40 * intensity);
    const alpha1 = (intensity * 0.6).toFixed(2);
    const alpha2 = (intensity * 0.3).toFixed(2);
    const alpha3 = (intensity * 0.12).toFixed(2);
    vars['--w-glow'] = [
      `0 0 ${spread1}px ${glowColor}${Math.round(parseFloat(alpha1) * 255).toString(16).padStart(2, '0')}`,
      `0 0 ${spread2}px ${glowColor}${Math.round(parseFloat(alpha2) * 255).toString(16).padStart(2, '0')}`,
      `0 0 ${spread3}px ${glowColor}${Math.round(parseFloat(alpha3) * 255).toString(16).padStart(2, '0')}`,
    ].join(', ');
  } else {
    vars['--w-glow'] = 'none';
  }
  return vars as React.CSSProperties;
}

function WidgetContainer({ config, panelSettings, onRemove, onSettingsChange, onTitleChange, highlighted = false, children }: Props) {
  // 图片模式下，如果磁贴没有自定义透明度，使用全局默认
  const effectiveStyle = { ...config.settings?.style };
  if (panelSettings?.bgMode === 'image' && effectiveStyle.bgOpacity === undefined) {
    effectiveStyle.bgOpacity = panelSettings.widgetOpacityInImageMode ?? 0.6;
  }
  const cssVars = styleToVars(effectiveStyle);

  // 磁贴背景图片
  const bgImageStyle: React.CSSProperties = {};
  if (effectiveStyle.bgImage) {
    bgImageStyle.backgroundImage = `url(${displayImageUrl(effectiveStyle.bgImage)})`;
    bgImageStyle.backgroundSize = effectiveStyle.bgImageFit === 'fill' ? '100% 100%' : (effectiveStyle.bgImageFit || 'cover');
    bgImageStyle.backgroundPosition = 'center';
    bgImageStyle.backgroundRepeat = 'no-repeat';
  }
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 });
  const [menuVisible, setMenuVisible] = useState(false);

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    // 先关闭所有已打开的菜单，再打开当前的
    closeAllContextMenus();
    requestAnimationFrame(() => {
      setMenuPos({ x: e.clientX, y: e.clientY });
      setMenuVisible(true);
    });
  }, []);

  const SettingsPanel = settingsPanelRegistry[config.type];

  return (
    <section
      className={`widget-container${highlighted ? ' is-assistant-focused' : ''}`}
      style={cssVars}
      onContextMenu={handleContextMenu}
      aria-labelledby={`widget-title-${config.id}`}
      data-widget-id={config.id}
      data-widget-type={config.type}
      tabIndex={-1}
    >
      <div className="widget-inner" style={bgImageStyle}>
        <div className="widget-header">
          <span className="widget-title" id={`widget-title-${config.id}`}>{config.title}</span>
          <span className="widget-size">{config.colSpan}×{config.rowSpan}</span>
          <button type="button" className="widget-remove" aria-label={`删除磁贴：${config.title}`} title="删除磁贴" onClick={() => onRemove(config.id)}>×</button>
        </div>
        <div
          className="widget-body"
          onMouseDown={(e) => {
            // 阻止冒泡以防止触发磁贴拖拽
            const tag = (e.target as HTMLElement).tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'IMG' || tag === 'BUTTON') {
              e.stopPropagation();
            }
          }}
        >
          {children}
        </div>
      </div>

      <ContextMenu x={menuPos.x} y={menuPos.y} visible={menuVisible} onClose={() => setMenuVisible(false)}>
        {SettingsPanel && (
          <>
            <SettingsPanel
              settings={config.settings}
              onChange={(s: WidgetSettings) => onSettingsChange(config.id, s)}
            />
            <MenuDivider />
          </>
        )}
        <CommonSettingsPanel
          title={config.title}
          onTitleChange={(t) => onTitleChange(config.id, t)}
          settings={config.settings}
          onStyleChange={(s) => onSettingsChange(config.id, s)}
        />
      </ContextMenu>
    </section>
  );
}

export default WidgetContainer;
