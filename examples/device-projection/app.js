(() => {
  'use strict';

  const SCHEMA_ID = 'desktop-console.assistant-brief';
  const SCHEMA_VERSION = 1;
  const REFRESH_INTERVAL_MS = 60_000;
  const ALLOWED_URGENCIES = new Set(['now', 'overdue', 'soon', 'later', 'clear']);

  const elements = Object.fromEntries([
    'screen-title', 'source-label', 'current-time', 'focus-panel', 'focus-label',
    'focus-kind', 'focus-title', 'focus-meta', 'agenda-count', 'agenda-title',
    'agenda-meta', 'action-count', 'action-title', 'action-meta', 'topic-score',
    'topic-title', 'topic-meta', 'privacy-label', 'freshness-label',
  ].map((id) => [id, document.getElementById(id)]));
  const shell = document.querySelector('.device-shell');
  let currentSnapshot = null;
  let loadSequence = 0;

  function setText(key, value) {
    elements[key].textContent = String(value ?? '—');
  }

  function formatClock(value) {
    return new Date(value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function formatDateTime(value) {
    if (!value) return '未安排';
    return new Date(value).toLocaleString('zh-CN', {
      month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    });
  }

  function relativeTime(value, now = Date.now()) {
    if (!value) return '未安排时间';
    const difference = new Date(value).getTime() - now;
    const minutes = Math.round(Math.abs(difference) / 60_000);
    if (difference < 0) return minutes < 60 ? `已过 ${minutes} 分钟` : `已过 ${Math.floor(minutes / 60)} 小时`;
    if (minutes < 60) return `${minutes} 分钟后`;
    if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小时后`;
    return formatDateTime(value);
  }

  function isObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  }

  function validateSnapshot(value) {
    if (!isObject(value) || value.schemaId !== SCHEMA_ID || value.schemaVersion !== SCHEMA_VERSION) {
      throw new Error('不支持的今日简报协议');
    }
    if (
      !isObject(value.focus)
      || !isObject(value.agenda)
      || !isObject(value.actions)
      || !isObject(value.actions.counts)
      || !isObject(value.topics)
      || !isObject(value.freshness)
    ) {
      throw new Error('今日简报缺少必要分区');
    }
    if (!Array.isArray(value.agenda.upcoming) || !Array.isArray(value.actions.items) || !Array.isArray(value.topics.items)) {
      throw new Error('今日简报列表格式无效');
    }
    const excludedPrivacyFlags = [
      'rawMessagesIncluded', 'groupIdentifiersIncluded', 'actionNotesIncluded',
      'launchTargetsIncluded', 'credentialsIncluded',
    ];
    if (
      !isObject(value.privacy)
      || value.privacy.projection !== 'display-safe-v1'
      || value.privacy.readOnly !== true
      || excludedPrivacyFlags.some((flag) => value.privacy[flag] !== false)
      || value.privacy.topicTitlesMayContainExtractedText !== true
    ) {
      throw new Error('拒绝展示未经投影的个人数据');
    }
    return value;
  }

  function sourceUrl() {
    const raw = new URLSearchParams(window.location.search).get('source') || './brief.sample.json';
    const url = new URL(raw, window.location.href);
    if (url.origin !== window.location.origin) throw new Error('数据源必须与设备页面同源');
    return url;
  }

  async function fetchSnapshot() {
    const url = sourceUrl();
    const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) throw new Error(`简报接口返回 ${response.status}`);
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error('简报响应不是有效 JSON');
    }
    return { snapshot: validateSnapshot(payload), url };
  }

  function render(snapshot, source) {
    const focus = snapshot.focus;
    const agenda = snapshot.agenda.next;
    const action = snapshot.actions.items[0];
    const topic = snapshot.topics.items[0];
    const now = Date.now();

    shell.classList.remove('is-error');
    shell.dataset.profile = snapshot.profile;
    elements['focus-panel'].dataset.urgency = ALLOWED_URGENCIES.has(focus.urgency) ? focus.urgency : 'later';
    setText('source-label', source.pathname.endsWith('brief.sample.json') ? 'SAMPLE' : 'LIVE');
    setText('current-time', formatClock(now));
    elements['current-time'].setAttribute('datetime', new Date(now).toISOString());
    setText('focus-label', focus.label);
    setText('focus-kind', focus.kind === 'agenda' ? 'AGENDA' : focus.kind === 'action' ? 'ACTION' : 'CLEAR');
    setText('focus-title', focus.title);
    setText('focus-meta', [focus.at ? relativeTime(focus.at, now) : '', focus.location || '', focus.priority ? `${focus.priority.toUpperCase()} PRIORITY` : ''].filter(Boolean).join(' · ') || '没有紧急事项');

    setText('agenda-count', snapshot.agenda.term?.currentWeek ? `W${snapshot.agenda.term.currentWeek}` : `${snapshot.agenda.upcoming.length + (agenda ? 1 : 0)} 项`);
    setText('agenda-title', agenda?.title || '近期无日程');
    setText('agenda-meta', agenda ? [formatDateTime(agenda.start), agenda.location].filter(Boolean).join(' · ') : '课表与手动日程已清空');

    setText('action-count', `${snapshot.actions.counts.open} OPEN`);
    setText('action-title', action?.title || '收件箱已清空');
    setText('action-meta', action ? `${action.overdue ? '逾期' : action.dueAt ? relativeTime(action.dueAt, now) : '未安排'} · ${action.priority.toUpperCase()}` : `${snapshot.actions.counts.done} 项已完成`);

    setText('topic-score', topic ? `${topic.interestScore}` : '—');
    setText('topic-title', topic?.title || (snapshot.topics.state === 'unconfigured' ? '群聊保持未接入' : '暂无高相关主题'));
    setText('topic-meta', topic ? `${topic.messageCount} 条消息 · ${topic.participantCount} 人` : `${snapshot.topics.activeGroupCount}/${snapshot.topics.configuredGroupCount} 个来源活跃`);

    setText('privacy-label', 'READ ONLY / EXTRACTIVE TITLES');
    setText('freshness-label', `更新 ${formatClock(snapshot.generatedAt)}`);
    elements['freshness-label'].setAttribute('datetime', snapshot.generatedAt);
    shell.setAttribute('aria-busy', 'false');
  }

  function renderError(error) {
    shell.classList.add('is-error');
    shell.setAttribute('aria-busy', 'false');
    setText('source-label', 'OFFLINE');
    setText('current-time', formatClock(Date.now()));
    elements['current-time'].setAttribute('datetime', new Date().toISOString());
    setText('focus-label', '数据不可用');
    setText('focus-kind', 'BRIEF / V1');
    setText('focus-title', error instanceof Error ? error.message : '无法读取今日简报');
    setText('focus-meta', '请检查同源数据地址与协议版本');
    setText('privacy-label', 'NO DATA / READ ONLY');
    setText('freshness-label', '同步失败');
    elements['freshness-label'].removeAttribute('datetime');
  }

  async function load() {
    const requestId = ++loadSequence;
    try {
      const result = await fetchSnapshot();
      if (requestId !== loadSequence) return;
      render(result.snapshot, result.url);
      currentSnapshot = result.snapshot;
    } catch (error) {
      if (requestId !== loadSequence) return;
      currentSnapshot = null;
      renderError(error);
    }
  }

  window.setInterval(() => {
    if (!currentSnapshot) return;
    try {
      render(currentSnapshot, sourceUrl());
    } catch (error) {
      renderError(error);
    }
  }, 30_000);
  window.setInterval(() => void load(), REFRESH_INTERVAL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void load();
  });
  void load();
})();
