import React from 'react';
import ClockWidget from './ClockWidget';
import SystemWidget from './SystemWidget';
import ApiWidget from './ApiWidget';
import ClockSettingsPanel from './ClockSettingsPanel';
import SystemSettingsPanel from './SystemSettingsPanel';
import ApiSettingsPanel from './ApiSettingsPanel';
import QQWidget from './QQWidget';
import QQSettingsPanel from './QQSettingsPanel';
import CalendarWidget from './CalendarWidget';
import CalendarSettingsPanel from './CalendarSettingsPanel';
import LauncherWidget from './LauncherWidget';
import LauncherSettingsPanel from './LauncherSettingsPanel';
import TaskSchedulerWidget from './TaskSchedulerWidget';
import TaskSchedulerSettingsPanel from './TaskSchedulerSettingsPanel';
import type { LoadedPlugin } from '../plugin-runtime';

// Widget 注册表：type 字符串 → React 组件
export const widgetRegistry: Record<string, React.ComponentType<any>> = {
  clock: ClockWidget,
  system: SystemWidget,
  api: ApiWidget,
  qq: QQWidget,
  calendar: CalendarWidget,
  launcher: LauncherWidget,
  taskScheduler: TaskSchedulerWidget,
};

// 设置面板注册表：type → 设置面板组件
export const settingsPanelRegistry: Record<string, React.ComponentType<any>> = {
  clock: ClockSettingsPanel,
  system: SystemSettingsPanel,
  api: ApiSettingsPanel,
  qq: QQSettingsPanel,
  calendar: CalendarSettingsPanel,
  launcher: LauncherSettingsPanel,
  taskScheduler: TaskSchedulerSettingsPanel,
};

// 可用的 Widget 类型列表（用于添加磁贴的菜单）
export const widgetTypes: { type: string; label: string; defaultColSpan: number; defaultRowSpan: number; isPlugin?: boolean }[] = [
  { type: 'clock', label: '时钟', defaultColSpan: 6, defaultRowSpan: 5 },
  { type: 'system', label: '系统监控', defaultColSpan: 10, defaultRowSpan: 8 },
  { type: 'api', label: 'API 数据', defaultColSpan: 6, defaultRowSpan: 5 },
  { type: 'qq', label: 'QQ 消息', defaultColSpan: 6, defaultRowSpan: 8 },
  { type: 'calendar', label: '日程表', defaultColSpan: 6, defaultRowSpan: 8 },
  { type: 'launcher', label: '快捷启动', defaultColSpan: 4, defaultRowSpan: 4 },
  { type: 'taskScheduler', label: '任务计划', defaultColSpan: 6, defaultRowSpan: 6 },
];

// 注册插件到注册表
export function registerPlugin(plugin: LoadedPlugin) {
  // 防止覆盖内置磁贴
  if (widgetRegistry[plugin.type] && !widgetTypes.find((w) => w.type === plugin.type && w.isPlugin)) {
    console.warn(`[Plugin] type "${plugin.type}" conflicts with built-in widget, skipped`);
    return false;
  }
  widgetRegistry[plugin.type] = plugin.Widget;
  if (plugin.SettingsPanel) {
    settingsPanelRegistry[plugin.type] = plugin.SettingsPanel;
  }
  // 避免重复添加
  if (!widgetTypes.find((w) => w.type === plugin.type)) {
    widgetTypes.push({
      type: plugin.type,
      label: plugin.label,
      defaultColSpan: plugin.defaultColSpan,
      defaultRowSpan: plugin.defaultRowSpan,
      isPlugin: true,
    });
  }
  return true;
}

// 批量注册插件
export function registerPlugins(plugins: LoadedPlugin[]) {
  let count = 0;
  for (const plugin of plugins) {
    if (registerPlugin(plugin)) count++;
  }
  console.log(`[Plugin] registered ${count} plugin widget(s)`);
  return count;
}