import type {
  AgendaSnapshot,
  AggregationSnapshot,
  AggregationSnapshotOptions,
  AssistantActionSnapshot,
  AssistantActionSnapshotOptions,
  AssistantBriefActionItem,
  AssistantBriefAgendaItem,
  AssistantBriefFocus,
  AssistantBriefProfile,
  AssistantBriefSnapshot,
  AssistantBriefSnapshotOptions,
  AssistantBriefTopicItem,
} from '../shared/types';

export interface AssistantBriefSources {
  getAgendaSnapshot: (now: Date, upcomingCount: number) => AgendaSnapshot | Promise<AgendaSnapshot>;
  getActionSnapshot: (
    options: AssistantActionSnapshotOptions,
    now: Date,
  ) => AssistantActionSnapshot | Promise<AssistantActionSnapshot>;
  getAggregationSnapshot: (
    options: AggregationSnapshotOptions,
  ) => AggregationSnapshot | Promise<AggregationSnapshot>;
}

interface NormalizedBriefOptions {
  profile: AssistantBriefProfile;
  upcomingLimit: number;
  actionLimit: number;
  topicLimit: number;
  minimumTopicScore: number;
}

const MAX_DISPLAY_TITLE_LENGTH = 240;
const MAX_DISPLAY_LOCATION_LENGTH = 160;
const MAX_TERM_LABEL_LENGTH = 120;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clampNumber(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, Math.trunc(parsed)));
}

function displayText(value: unknown, maximum: number, fallback: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? Array.from(text).slice(0, maximum).join('') : fallback;
}

function optionalDisplayText(value: unknown, maximum: number): string | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? Array.from(text).slice(0, maximum).join('') : undefined;
}

function normalizeOptions(value: unknown): NormalizedBriefOptions {
  const options = isRecord(value) ? value : {};
  const profile: AssistantBriefProfile = options.profile === 'compact' ? 'compact' : 'desktop';
  const defaults = profile === 'compact'
    ? { upcomingLimit: 1, actionLimit: 3, topicLimit: 2 }
    : { upcomingLimit: 3, actionLimit: 5, topicLimit: 4 };
  return {
    profile,
    upcomingLimit: clampNumber(options.upcomingLimit, defaults.upcomingLimit, 0, 6),
    actionLimit: clampNumber(options.actionLimit, defaults.actionLimit, 0, 10),
    topicLimit: clampNumber(options.topicLimit, defaults.topicLimit, 0, 8),
    minimumTopicScore: clampNumber(options.minimumTopicScore, 35, 0, 100),
  };
}

function projectAgendaItem(item: NonNullable<AgendaSnapshot['next']>, projectionId: string): AssistantBriefAgendaItem {
  return {
    id: projectionId,
    source: item.source,
    title: displayText(item.title, MAX_DISPLAY_TITLE_LENGTH, '未命名日程'),
    start: item.start,
    end: item.end,
    location: optionalDisplayText(item.location, MAX_DISPLAY_LOCATION_LENGTH),
    ongoing: item.ongoing,
  };
}

function projectAction(
  action: AssistantActionSnapshot['actions'][number],
  nowMs: number,
  projectionId: string,
): AssistantBriefActionItem {
  return {
    id: projectionId,
    title: displayText(action.title, MAX_DISPLAY_TITLE_LENGTH, '未命名行动'),
    priority: action.priority,
    source: action.source,
    dueAt: action.dueAt,
    overdue: Boolean(action.dueAt) && new Date(action.dueAt!).getTime() < nowMs,
    canOpen: Boolean(action.target),
  };
}

function projectTopic(topic: AggregationSnapshot['topics'][number], index: number): AssistantBriefTopicItem {
  return {
    id: `topic-${index + 1}`,
    title: displayText(topic.title, MAX_DISPLAY_TITLE_LENGTH, '未命名主题'),
    interestScore: topic.interestScore,
    interestLevel: topic.interestLevel,
    messageCount: topic.messageCount,
    participantCount: topic.participantCount,
    sourceCount: topic.sources.length,
    lastMessageAt: topic.lastMessageAt,
  };
}

function actionFocus(action: AssistantBriefActionItem, urgency: AssistantBriefFocus['urgency']): AssistantBriefFocus {
  return {
    kind: 'action',
    id: 'action-focus',
    title: action.title,
    label: urgency === 'overdue' ? '逾期行动' : action.dueAt ? '下一项行动' : '优先行动',
    urgency,
    at: action.dueAt,
    priority: action.priority,
  };
}

function agendaFocus(item: AssistantBriefAgendaItem, urgency: AssistantBriefFocus['urgency']): AssistantBriefFocus {
  return {
    kind: 'agenda',
    id: item.id,
    title: item.title,
    label: item.ongoing ? '正在进行' : '下一项日程',
    urgency,
    at: item.start,
    endAt: item.end,
    location: item.location,
  };
}

function chooseFocus(
  nextAgenda: AssistantBriefAgendaItem | null,
  actions: AssistantBriefActionItem[],
  nowMs: number,
): AssistantBriefFocus {
  if (nextAgenda?.ongoing) return agendaFocus(nextAgenda, 'now');
  const overdue = actions.find((action) => action.overdue);
  if (overdue) return actionFocus(overdue, 'overdue');

  const agendaStart = nextAgenda ? new Date(nextAgenda.start).getTime() : Number.POSITIVE_INFINITY;
  if (nextAgenda && agendaStart - nowMs <= 2 * 60 * 60 * 1000) return agendaFocus(nextAgenda, 'soon');

  const nextDatedAction = actions
    .filter((action) => action.dueAt)
    .sort((left, right) => new Date(left.dueAt!).getTime() - new Date(right.dueAt!).getTime())[0];
  if (nextDatedAction) {
    const dueAt = new Date(nextDatedAction.dueAt!).getTime();
    if (!nextAgenda || dueAt <= agendaStart) {
      return actionFocus(nextDatedAction, dueAt - nowMs <= 24 * 60 * 60 * 1000 ? 'soon' : 'later');
    }
  }
  if (nextAgenda) return agendaFocus(nextAgenda, 'later');
  if (actions.length > 0) return actionFocus(actions[0], 'later');
  return {
    kind: 'none',
    title: '当前没有待处理事项',
    label: '状态清空',
    urgency: 'clear',
  };
}

export class AssistantBriefService {
  constructor(private readonly sources: AssistantBriefSources) {}

  async getSnapshot(
    optionsValue: AssistantBriefSnapshotOptions | unknown = {},
    now = new Date(),
  ): Promise<AssistantBriefSnapshot> {
    const options = normalizeOptions(optionsValue);
    const [agenda, actions, aggregation] = await Promise.all([
      this.sources.getAgendaSnapshot(now, options.upcomingLimit + 1),
      this.sources.getActionSnapshot({ limit: 500 }, now),
      this.sources.getAggregationSnapshot({
        limit: Math.max(1, options.topicLimit),
        minimumScore: options.minimumTopicScore,
        includeIgnored: false,
      }),
    ]);
    const nowMs = now.getTime();
    const nextAgenda = agenda.next ? projectAgendaItem(agenda.next, 'agenda-next') : null;
    const actionCandidates = actions.actions.map((action) => projectAction(action, nowMs, 'action-focus'));
    const actionItems = actions.actions
      .slice(0, options.actionLimit)
      .map((action, index) => projectAction(action, nowMs, `action-${index + 1}`));
    const topicItems = aggregation.topics.slice(0, options.topicLimit).map(projectTopic);
    const upcoming = agenda.upcoming
      .filter((item) => item.id !== agenda.next?.id)
      .slice(0, options.upcomingLimit)
      .map((item, index) => projectAgendaItem(item, `agenda-upcoming-${index + 1}`));

    return {
      schemaId: 'desktop-console.assistant-brief',
      schemaVersion: 1,
      profile: options.profile,
      generatedAt: now.toISOString(),
      focus: chooseFocus(nextAgenda, actionCandidates, nowMs),
      agenda: {
        term: agenda.term ? {
          label: displayText(agenda.term.label, MAX_TERM_LABEL_LENGTH, '当前周期'),
          currentWeek: agenda.term.currentWeek,
          phase: agenda.term.phase,
        } : undefined,
        next: nextAgenda,
        upcoming,
        warningCount: agenda.warnings.length,
      },
      actions: {
        items: actionItems,
        counts: {
          open: actions.counts.open,
          scheduled: actions.counts.scheduled,
          unscheduled: actions.counts.unscheduled,
          overdue: actions.counts.overdue,
          done: actions.counts.done,
        },
        warningCount: actions.persistenceWarning ? 1 : 0,
      },
      topics: {
        state: aggregation.state,
        items: topicItems,
        configuredGroupCount: aggregation.stats.configuredGroups,
        activeGroupCount: aggregation.stats.activeGroups,
        retainedMessageCount: aggregation.stats.retainedMessages,
        lastSyncAt: aggregation.stats.lastSyncAt,
      },
      freshness: {
        agendaAt: agenda.generatedAt,
        actionsAt: actions.generatedAt,
        topicsAt: aggregation.generatedAt,
      },
      privacy: {
        projection: 'display-safe-v1',
        readOnly: true,
        rawMessagesIncluded: false,
        groupIdentifiersIncluded: false,
        actionNotesIncluded: false,
        launchTargetsIncluded: false,
        credentialsIncluded: false,
        topicTitlesMayContainExtractedText: true,
        containsPersonalSchedule: true,
        containsUserAuthoredTitles: true,
      },
    };
  }
}
