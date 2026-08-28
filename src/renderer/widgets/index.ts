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
import AgendaWidget from './AgendaWidget';
import AgendaSettingsPanel from './AgendaSettingsPanel';
import InformationAggregationWidget from './InformationAggregationWidget';
import InformationAggregationSettingsPanel from './InformationAggregationSettingsPanel';
import ConfigurationCenterWidget from './ConfigurationCenterWidget';
import ConfigurationCenterSettingsPanel from './ConfigurationCenterSettingsPanel';
import AggregationLabWidget from './AggregationLabWidget';
import AssistantActionWidget from './AssistantActionWidget';
import AssistantBriefWidget from './AssistantBriefWidget';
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
  agenda: AgendaWidget,
  informationAggregation: InformationAggregationWidget,
  configurationCenter: ConfigurationCenterWidget,
  aggregationLab: AggregationLabWidget,
  assistantActions: AssistantActionWidget,
  assistantBrief: AssistantBriefWidget,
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
  agenda: AgendaSettingsPanel,
  informationAggregation: InformationAggregationSettingsPanel,
  configurationCenter: ConfigurationCenterSettingsPanel,
};

// 可用的 Widget 类型列表（用于添加磁贴的菜单）
export interface WidgetTypeInfo {
  type: string;
  label: string;
  defaultColSpan: number;
  defaultRowSpan: number;
  minColSpan?: number;
  minRowSpan?: number;
  defaultSettings?: Record<string, any>;
  isPlugin?: boolean;
}

export const widgetTypes: WidgetTypeInfo[] = [
  { type: 'clock', label: '时钟', defaultColSpan: 6, defaultRowSpan: 5 },
  { type: 'system', label: '系统监控', defaultColSpan: 10, defaultRowSpan: 8 },
  { type: 'api', label: 'API 数据', defaultColSpan: 6, defaultRowSpan: 5, defaultSettings: { url: '', interval: 30000, displayFields: [] } },
  { type: 'qq', label: 'QQ 消息', defaultColSpan: 6, defaultRowSpan: 8 },
  { type: 'calendar', label: '日程表', defaultColSpan: 6, defaultRowSpan: 8 },
  { type: 'launcher', label: '快捷启动', defaultColSpan: 4, defaultRowSpan: 4 },
  { type: 'taskScheduler', label: '任务计划', defaultColSpan: 6, defaultRowSpan: 6 },
  { type: 'agenda', label: '下一项', defaultColSpan: 6, defaultRowSpan: 6, minColSpan: 4, minRowSpan: 4, defaultSettings: { upcomingCount: 4 } },
  {
    type: 'informationAggregation',
    label: '群聊聚合',
    defaultColSpan: 10,
    defaultRowSpan: 9,
    minColSpan: 6,
    minRowSpan: 6,
    defaultSettings: { topicCount: 6, minimumScore: 20, showSummary: true, showIgnored: false },
  },
  {
    type: 'configurationCenter',
    label: '配置诊断',
    defaultColSpan: 11,
    defaultRowSpan: 10,
    minColSpan: 7,
    minRowSpan: 7,
    defaultSettings: { showPassed: true },
  },
  {
    type: 'aggregationLab',
    label: '聚合实验室',
    defaultColSpan: 13,
    defaultRowSpan: 10,
    minColSpan: 8,
    minRowSpan: 7,
  },
  {
    type: 'assistantActions',
    label: '行动收件箱',
    defaultColSpan: 9,
    defaultRowSpan: 8,
    minColSpan: 5,
    minRowSpan: 5,
  },
  {
    type: 'assistantBrief',
    label: '今日简报',
    defaultColSpan: 11,
    defaultRowSpan: 8,
    minColSpan: 5,
    minRowSpan: 5,
    defaultSettings: { profile: 'desktop', minimumTopicScore: 35, refreshIntervalMs: 60000 },
  },
];

// 注册插件到注册表
export function registerPlugin(plugin: LoadedPlugin) {
  const existingType = widgetTypes.find((w) => w.type === plugin.type);
  // 防止覆盖内置磁贴
  if (widgetRegistry[plugin.type] && !existingType?.isPlugin) {
    console.warn(`[Plugin] type "${plugin.type}" conflicts with built-in widget, skipped`);
    return false;
  }
  widgetRegistry[plugin.type] = plugin.Widget;
  if (plugin.SettingsPanel) {
    settingsPanelRegistry[plugin.type] = plugin.SettingsPanel;
  }
  // 避免重复添加
  const typeInfo = {
    type: plugin.type,
    label: plugin.label,
    defaultColSpan: plugin.defaultColSpan,
    defaultRowSpan: plugin.defaultRowSpan,
    minColSpan: plugin.minColSpan,
    minRowSpan: plugin.minRowSpan,
    defaultSettings: plugin.defaultSettings,
    isPlugin: true,
  };
  if (existingType) {
    Object.assign(existingType, typeInfo);
  } else {
    widgetTypes.push({
      ...typeInfo,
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
