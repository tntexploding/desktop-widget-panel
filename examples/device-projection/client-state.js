(function exposeDeviceState(factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (typeof window === 'object') window.DesktopConsoleDeviceState = api;
}(function createDeviceState() {
  'use strict';

  const SCHEMA_ID = 'desktop-console.assistant-brief';
  const SCHEMA_VERSION = 1;
  const DEVICE_TOKEN_PATTERN = /^dcv1\.[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/;
  const DATE_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(?:Z|[+-](\d{2}):(\d{2}))$/;
  const DEFAULT_STALE_AFTER_MS = 15 * 60_000;
  const MAX_STALE_AFTER_MS = 7 * 24 * 60 * 60_000;

  function isObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function validDateTime(value) {
    if (typeof value !== 'string' || value.length > 40) return false;
    const match = DATE_TIME_PATTERN.exec(value);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    const offsetHour = match[7] === undefined ? 0 : Number(match[7]);
    const offsetMinute = match[8] === undefined ? 0 : Number(match[8]);
    const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return month >= 1 && month <= 12
      && day >= 1 && day <= daysInMonth[month - 1]
      && hour <= 23 && minute <= 59 && second <= 59
      && offsetHour <= 23 && offsetMinute <= 59
      && Number.isFinite(Date.parse(value));
  }

  function hasShape(value, required, optional = []) {
    if (!isObject(value)) return false;
    const allowed = new Set([...required, ...optional]);
    return required.every((key) => Object.hasOwn(value, key))
      && Object.keys(value).every((key) => allowed.has(key));
  }

  function boundedText(value, maximumLength) {
    return typeof value === 'string' && Array.from(value).length <= maximumLength;
  }

  function nonNegativeInteger(value) {
    return Number.isInteger(value) && value >= 0;
  }

  function optional(value, validator) {
    return value === undefined || validator(value);
  }

  function validFocus(value) {
    return hasShape(value, ['kind', 'title', 'label', 'urgency'], ['id', 'at', 'endAt', 'location', 'priority'])
      && ['agenda', 'action', 'none'].includes(value.kind)
      && boundedText(value.title, 240)
      && boundedText(value.label, 40)
      && ['now', 'overdue', 'soon', 'later', 'clear'].includes(value.urgency)
      && optional(value.id, (candidate) => typeof candidate === 'string' && /^(?:agenda-next|action-focus)$/.test(candidate))
      && optional(value.at, validDateTime)
      && optional(value.endAt, validDateTime)
      && optional(value.location, (candidate) => boundedText(candidate, 160))
      && optional(value.priority, (candidate) => ['high', 'medium', 'low'].includes(candidate));
  }

  function validAgendaItem(value) {
    return hasShape(value, ['id', 'source', 'title', 'start', 'end', 'ongoing'], ['location'])
      && typeof value.id === 'string' && /^agenda-(?:next|upcoming-[1-6])$/.test(value.id)
      && ['course', 'manual'].includes(value.source)
      && boundedText(value.title, 240)
      && validDateTime(value.start)
      && validDateTime(value.end)
      && optional(value.location, (candidate) => boundedText(candidate, 160))
      && typeof value.ongoing === 'boolean';
  }

  function validAgenda(value) {
    if (!hasShape(value, ['next', 'upcoming', 'warningCount'], ['term'])
      || !(value.next === null || validAgendaItem(value.next))
      || !Array.isArray(value.upcoming) || value.upcoming.length > 6 || !value.upcoming.every(validAgendaItem)
      || !nonNegativeInteger(value.warningCount)) return false;
    return value.term === undefined || (
      hasShape(value.term, ['label', 'currentWeek', 'phase'])
      && boundedText(value.term.label, 120)
      && (value.term.currentWeek === null || Number.isInteger(value.term.currentWeek))
      && ['before', 'active', 'after'].includes(value.term.phase)
    );
  }

  function validActionItem(value) {
    return hasShape(value, ['id', 'title', 'priority', 'source', 'overdue', 'canOpen'], ['dueAt'])
      && typeof value.id === 'string' && /^action-(?:[1-9]|10)$/.test(value.id)
      && boundedText(value.title, 240)
      && ['high', 'medium', 'low'].includes(value.priority)
      && ['manual', 'aggregation', 'aggregation-simulation'].includes(value.source)
      && optional(value.dueAt, validDateTime)
      && typeof value.overdue === 'boolean'
      && typeof value.canOpen === 'boolean';
  }

  function validActions(value) {
    if (!hasShape(value, ['items', 'counts', 'warningCount'])
      || !Array.isArray(value.items) || value.items.length > 10 || !value.items.every(validActionItem)
      || !hasShape(value.counts, ['open', 'scheduled', 'unscheduled', 'overdue', 'done'])
      || !nonNegativeInteger(value.warningCount)) return false;
    return ['open', 'scheduled', 'unscheduled', 'overdue', 'done']
      .every((key) => nonNegativeInteger(value.counts[key]));
  }

  function validTopicItem(value) {
    return hasShape(value, [
      'id', 'title', 'interestScore', 'interestLevel', 'messageCount',
      'participantCount', 'sourceCount', 'lastMessageAt',
    ])
      && typeof value.id === 'string' && /^topic-[1-8]$/.test(value.id)
      && boundedText(value.title, 240)
      && typeof value.interestScore === 'number' && Number.isFinite(value.interestScore)
      && value.interestScore >= 0 && value.interestScore <= 100
      && ['high', 'medium', 'low'].includes(value.interestLevel)
      && nonNegativeInteger(value.messageCount)
      && nonNegativeInteger(value.participantCount)
      && nonNegativeInteger(value.sourceCount)
      && validDateTime(value.lastMessageAt);
  }

  function validTopics(value) {
    return hasShape(value, [
      'state', 'items', 'configuredGroupCount', 'activeGroupCount', 'retainedMessageCount',
    ], ['lastSyncAt'])
      && ['unconfigured', 'waiting_for_bot', 'syncing', 'ready', 'error'].includes(value.state)
      && Array.isArray(value.items) && value.items.length <= 8 && value.items.every(validTopicItem)
      && nonNegativeInteger(value.configuredGroupCount)
      && nonNegativeInteger(value.activeGroupCount)
      && nonNegativeInteger(value.retainedMessageCount)
      && optional(value.lastSyncAt, validDateTime);
  }

  function validFreshness(value) {
    return hasShape(value, ['agendaAt', 'actionsAt', 'topicsAt'])
      && validDateTime(value.agendaAt)
      && validDateTime(value.actionsAt)
      && validDateTime(value.topicsAt);
  }

  function containsSecretField(value, seen = new WeakSet()) {
    if (!value || typeof value !== 'object') return false;
    if (seen.has(value)) return true;
    seen.add(value);
    if (Array.isArray(value)) return value.some((item) => containsSecretField(item, seen));
    return Object.entries(value).some(([key, child]) => (
      /^(?:token|credential|authorization|writeToken|readToken)$/i.test(key)
      || containsSecretField(child, seen)
    ));
  }

  function validateSnapshot(value) {
    if (!isObject(value) || value.schemaId !== SCHEMA_ID || value.schemaVersion !== SCHEMA_VERSION) {
      throw new Error('不支持的今日简报协议');
    }
    if (containsSecretField(value)) throw new Error('拒绝展示包含凭据的个人数据');
    if (!hasShape(value, [
      'schemaId', 'schemaVersion', 'profile', 'generatedAt', 'focus',
      'agenda', 'actions', 'topics', 'freshness', 'privacy',
    ])
      || !['desktop', 'compact'].includes(value.profile)
      || !validDateTime(value.generatedAt)
      || !validFocus(value.focus)
      || !validAgenda(value.agenda)
      || !validActions(value.actions)
      || !validTopics(value.topics)
      || !validFreshness(value.freshness)) {
      throw new Error('今日简报缺少必要分区');
    }
    const excludedPrivacyFlags = [
      'rawMessagesIncluded', 'groupIdentifiersIncluded', 'actionNotesIncluded',
      'launchTargetsIncluded', 'credentialsIncluded',
    ];
    if (!hasShape(value.privacy, [
      'projection', 'readOnly', 'rawMessagesIncluded', 'groupIdentifiersIncluded',
      'actionNotesIncluded', 'launchTargetsIncluded', 'credentialsIncluded',
      'topicTitlesMayContainExtractedText', 'containsPersonalSchedule', 'containsUserAuthoredTitles',
    ])
      || value.privacy.projection !== 'display-safe-v1'
      || value.privacy.readOnly !== true
      || excludedPrivacyFlags.some((flag) => value.privacy[flag] !== false)
      || value.privacy.topicTitlesMayContainExtractedText !== true
      || value.privacy.containsPersonalSchedule !== true
      || value.privacy.containsUserAuthoredTitles !== true) {
      throw new Error('拒绝展示未经投影的个人数据');
    }
    return value;
  }

  function isLoopback(hostname) {
    const normalized = String(hostname || '').toLowerCase();
    return normalized === 'localhost' || normalized === '127.0.0.1';
  }

  function normalizeEndpoint(value) {
    if (typeof value !== 'string' || value.trim().length > 2048) throw new Error('中继地址无效');
    let url;
    try { url = new URL(value.trim()); } catch { throw new Error('中继地址无效'); }
    if (url.username || url.password || url.search || url.hash) throw new Error('中继地址不能包含账号、查询参数或片段');
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url.hostname))) {
      throw new Error('远程中继必须使用 HTTPS；HTTP 仅限本机回环地址');
    }
    url.pathname = url.pathname.replace(/\/+$/, '');
    return url.toString().replace(/\/$/, '');
  }

  function validateDeviceToken(value) {
    const token = typeof value === 'string' ? value.trim() : '';
    if (!DEVICE_TOKEN_PATTERN.test(token)) throw new Error('设备令牌格式无效');
    return token;
  }

  function normalizeStaleAfterMs(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_STALE_AFTER_MS;
    return Math.max(60_000, Math.min(MAX_STALE_AFTER_MS, Math.trunc(parsed)));
  }

  function sanitizeCache(value) {
    if (!isObject(value)) return null;
    let snapshot;
    try { snapshot = JSON.parse(JSON.stringify(validateSnapshot(value.snapshot))); } catch { return null; }
    const receivedAt = validDateTime(value.receivedAt) ? value.receivedAt : snapshot.generatedAt;
    const etag = typeof value.etag === 'string' && value.etag.length <= 160 ? value.etag : '';
    const deviceId = typeof value.deviceId === 'string' && (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value.deviceId) || value.deviceId === 'legacy')
      ? value.deviceId
      : '';
    const credentialExpiresAt = validDateTime(value.credentialExpiresAt) ? value.credentialExpiresAt : '';
    return {
      snapshot,
      receivedAt,
      staleAfterMs: normalizeStaleAfterMs(value.staleAfterMs),
      etag,
      deviceId,
      credentialExpiresAt,
    };
  }

  function freshnessState(snapshot, staleAfterMs, now = Date.now(), transport = 'online') {
    if (transport === 'offline') return 'offline';
    const generatedAt = Date.parse(snapshot.generatedAt);
    if (!Number.isFinite(generatedAt) || now - generatedAt > normalizeStaleAfterMs(staleAfterMs)) return 'stale';
    return 'live';
  }

  return {
    DEFAULT_STALE_AFTER_MS,
    DEVICE_TOKEN_PATTERN,
    freshnessState,
    normalizeEndpoint,
    normalizeStaleAfterMs,
    sanitizeCache,
    validateDeviceToken,
    validateSnapshot,
  };
}));
