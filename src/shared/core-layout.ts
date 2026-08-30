export interface CoreWidgetPreset {
  id: string;
  type: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  settings: Record<string, unknown>;
  role: 'core' | 'support';
}

/**
 * V0.2 的推荐工作台。固定 ID 只用于全新数据目录；渲染进程为已有布局补齐
 * 磁贴时会按类型去重，并在发生 ID 冲突时生成新的 ID。
 */
export const CORE_WIDGET_PRESETS: CoreWidgetPreset[] = [
  {
    id: 'agenda-core',
    type: 'agenda',
    title: '下一项',
    x: 0,
    y: 0,
    w: 6,
    h: 5,
    settings: { upcomingCount: 4 },
    role: 'core',
  },
  {
    id: 'assistant-brief-core',
    type: 'assistantBrief',
    title: '今日简报',
    x: 6,
    y: 0,
    w: 10,
    h: 6,
    settings: { profile: 'desktop', minimumTopicScore: 35, refreshIntervalMs: 60000 },
    role: 'core',
  },
  {
    id: 'assistant-actions-core',
    type: 'assistantActions',
    title: '行动收件箱',
    x: 16,
    y: 0,
    w: 8,
    h: 6,
    settings: {},
    role: 'core',
  },
  {
    id: 'information-aggregation-core',
    type: 'informationAggregation',
    title: '群聊聚合',
    x: 0,
    y: 6,
    w: 13,
    h: 7,
    settings: { topicCount: 6, minimumScore: 20, showSummary: true, showIgnored: false },
    role: 'core',
  },
  {
    id: 'configuration-center-core',
    type: 'configurationCenter',
    title: '配置诊断',
    x: 13,
    y: 6,
    w: 11,
    h: 7,
    settings: { showPassed: true },
    role: 'support',
  },
];

export const CORE_ASSISTANT_WIDGET_TYPES = CORE_WIDGET_PRESETS
  .filter((preset) => preset.role === 'core')
  .map((preset) => preset.type);
