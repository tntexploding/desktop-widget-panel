import type { AgendaItem, AgendaSnapshot, AssistantControlSnapshot } from '../../shared/types';

export type TileAttentionState = 'dormant' | 'aware' | 'actionable' | 'critical';

export const PREVIEW_NOW = new Date('2026-09-01T07:12:00+08:00');

interface DeriveScheduleAttentionOptions {
  agenda: AgendaSnapshot | null;
  assistant: AssistantControlSnapshot | null;
  error: string;
  loading: boolean;
  now: Date;
}

export function findAgendaConflict(items: AgendaItem[]): [AgendaItem, AgendaItem] | null {
  for (let leftIndex = 0; leftIndex < items.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < items.length; rightIndex += 1) {
      const left = items[leftIndex];
      const right = items[rightIndex];
      if (left.id === right.id) continue;
      const overlaps = new Date(left.start).getTime() < new Date(right.end).getTime()
        && new Date(right.start).getTime() < new Date(left.end).getTime();
      if (overlaps) return [left, right];
    }
  }
  return null;
}

export function deriveScheduleAttention({
  agenda,
  assistant,
  error,
  loading,
  now,
}: DeriveScheduleAttentionOptions): TileAttentionState {
  if (loading) return 'dormant';
  if (error || findAgendaConflict(agenda?.upcoming || [])) return 'critical';

  const remindersMuted = assistant
    ? !assistant.settings.reminders.enabled || assistant.quietHoursActive
    : false;
  const hasDueReminder = assistant?.reminders.pending.some((item) => item.status === 'due') || false;
  const next = agenda?.next;
  if (hasDueReminder && !remindersMuted) return 'actionable';
  if (!next) return agenda?.warnings.length ? 'aware' : 'dormant';
  const minutesUntilStart = (new Date(next.start).getTime() - now.getTime()) / 60_000;
  const leadMinutes = assistant?.settings.reminders.agendaLeadMinutes ?? 15;
  if (!remindersMuted && (next.ongoing || minutesUntilStart <= leadMinutes)) return 'actionable';
  if (hasDueReminder || next.ongoing || minutesUntilStart <= 120 || Boolean(agenda?.warnings.length)) return 'aware';
  return 'dormant';
}

function previewItem(
  id: string,
  title: string,
  startOffsetMinutes: number,
  durationMinutes: number,
  location: string,
): AgendaItem {
  const now = PREVIEW_NOW.getTime();
  return {
    id,
    source: 'course',
    title,
    start: new Date(now + startOffsetMinutes * 60_000).toISOString(),
    end: new Date(now + (startOffsetMinutes + durationMinutes) * 60_000).toISOString(),
    location,
    teacher: '陈老师',
    period: '1–2',
    week: 1,
    weekday: 2,
    ongoing: startOffsetMinutes <= 0 && startOffsetMinutes + durationMinutes > 0,
  };
}

export function buildPreviewAgenda(state: TileAttentionState): AgendaSnapshot {
  if (state === 'dormant') {
    return {
      generatedAt: PREVIEW_NOW.toISOString(),
      next: null,
      upcoming: [],
      warnings: [],
      term: {
        id: 'preview-term',
        label: '2026 秋季学期',
        weekOneMonday: '2026-08-31',
        currentWeek: 1,
        phase: 'active',
      },
    };
  }
  const offset = state === 'actionable' ? 8 : 48;
  const next = previewItem('course-1', '数据结构与算法', offset, 105, '博学楼 A302');
  const following = previewItem('course-2', '计算机网络', 173, 105, '求真楼 B214');
  const items = state === 'critical'
    ? [next, { ...following, id: 'course-conflict', title: '项目讨论', start: next.start, end: next.end }]
    : [next, following, previewItem('course-3', '软件工程实践', 408, 105, '实验中心 408')];
  return {
    generatedAt: PREVIEW_NOW.toISOString(),
    next,
    upcoming: items,
    warnings: [],
    term: {
      id: 'preview-term',
      label: '2026 秋季学期',
      weekOneMonday: '2026-08-31',
      currentWeek: 1,
      phase: 'active',
    },
  };
}

export function buildPreviewAssistantControl(state: TileAttentionState): AssistantControlSnapshot {
  const agenda = buildPreviewAgenda(state);
  return {
    schemaVersion: 1,
    generatedAt: PREVIEW_NOW.toISOString(),
    settings: {
      schemaVersion: 1,
      reminders: {
        enabled: true,
        agendaEnabled: true,
        agendaLeadMinutes: 15,
        actionsEnabled: true,
        actionLeadMinutes: 30,
        quietHoursEnabled: true,
        quietHoursStart: '23:00',
        quietHoursEnd: '07:00',
        defaultSnoozeMinutes: 10,
      },
      quickActions: {
        codexTarget: '',
        entertainmentUrl: 'https://www.bilibili.com',
      },
      globalShortcut: {
        enabled: true,
        accelerator: 'Ctrl+Shift+Space',
      },
    },
    quietHoursActive: false,
    nextAgenda: agenda.next,
    actionCounts: { open: 2, scheduled: 1, unscheduled: 1, overdue: 0 },
    reminders: {
      pending: state === 'actionable' && agenda.next ? [{
        id: 'preview-reminder',
        source: 'agenda',
        sourceId: agenda.next.id,
        title: agenda.next.title,
        dueAt: agenda.next.start,
        remindAt: PREVIEW_NOW.toISOString(),
        expiresAt: agenda.next.end,
        detail: '8 分钟后开始',
        status: 'due',
        location: agenda.next.location,
        canComplete: false,
        canOpenTarget: false,
      }] : [],
      recent: [],
    },
    quickActions: {
      codex: { key: 'codex', label: 'Codex', available: true, configured: true, detail: '桌面应用' },
      entertainment: { key: 'entertainment', label: 'Bilibili', available: true, configured: true, detail: '网页' },
    },
    executions: { recent: [] },
    warnings: [],
  };
}
