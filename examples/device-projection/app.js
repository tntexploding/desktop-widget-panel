(() => {
  'use strict';

  const REFRESH_INTERVAL_MS = 60_000;
  const REQUEST_TIMEOUT_MS = 10_000;
  const MAX_RESPONSE_BYTES = 256 * 1024;
  const CONFIG_KEY = 'desktop-console.device-config.v1';
  const CACHE_KEY = 'desktop-console.brief-cache.v1';
  const ALLOWED_URGENCIES = new Set(['now', 'overdue', 'soon', 'later', 'clear']);
  const stateTools = window.DesktopConsoleDeviceState;

  const elements = Object.fromEntries([
    'screen-title', 'source-label', 'current-time', 'focus-panel', 'focus-label',
    'focus-kind', 'focus-title', 'focus-meta', 'agenda-count', 'agenda-title',
    'agenda-meta', 'action-count', 'action-title', 'action-meta', 'topic-score',
    'topic-title', 'topic-meta', 'privacy-label', 'freshness-label', 'setup-open',
    'device-setup', 'setup-form', 'setup-close', 'setup-endpoint', 'setup-token',
    'setup-token-hint', 'setup-message', 'setup-sample', 'setup-clear',
  ].map((id) => [id, document.getElementById(id)]));
  const shell = document.querySelector('.device-shell');
  let configuration = readConfiguration();
  let cache = stateTools?.sanitizeCache(readStorage(CACHE_KEY));
  let currentPresentation = null;
  let loadSequence = 0;
  let activeController = null;

  class DeviceFetchError extends Error {
    constructor(message, state = 'offline') {
      super(message);
      this.state = state;
    }
  }

  function setText(key, value) {
    elements[key].textContent = String(value ?? '—');
  }

  function readStorage(key) {
    try {
      const source = window.localStorage.getItem(key);
      return source ? JSON.parse(source) : null;
    } catch {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  function readConfiguration() {
    if (!stateTools) return null;
    const stored = readStorage(CONFIG_KEY);
    if (!stored || typeof stored !== 'object') return null;
    try {
      return {
        endpoint: stateTools.normalizeEndpoint(stored.endpoint),
        token: stateTools.validateDeviceToken(stored.token),
      };
    } catch {
      writeStorage(CONFIG_KEY, null);
      return null;
    }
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

  function connectionLabel(state) {
    return {
      live: 'LIVE', stale: 'STALE', offline: 'OFFLINE', expired: 'EXPIRED',
      revoked: 'REVOKED', unauthorized: 'DENIED', error: 'ERROR', sample: 'SAMPLE',
    }[state] || 'UNKNOWN';
  }

  function render(snapshot, connectionState, metadata = {}) {
    const focus = snapshot.focus;
    const agenda = snapshot.agenda.next;
    const action = snapshot.actions.items[0];
    const topic = snapshot.topics.items[0];
    const now = Date.now();

    shell.classList.remove('is-error');
    shell.dataset.connectionState = connectionState;
    shell.dataset.profile = snapshot.profile;
    elements['focus-panel'].dataset.urgency = ALLOWED_URGENCIES.has(focus.urgency) ? focus.urgency : 'later';
    setText('source-label', connectionLabel(connectionState));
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

    const deviceSuffix = metadata.deviceId && metadata.deviceId !== 'legacy' ? ` / ${metadata.deviceId.slice(0, 8).toUpperCase()}` : '';
    setText('privacy-label', `READ ONLY${deviceSuffix}`);
    const prefix = connectionState === 'offline' ? '缓存' : connectionState === 'stale' ? '陈旧' : connectionState === 'expired' ? '凭据过期 · 缓存' : connectionState === 'revoked' ? '已吊销 · 缓存' : connectionState === 'unauthorized' ? '凭据无效 · 缓存' : connectionState === 'sample' ? '示例' : '更新';
    setText('freshness-label', `${prefix} ${formatClock(snapshot.generatedAt)}`);
    elements['freshness-label'].setAttribute('datetime', snapshot.generatedAt);
    if (metadata.credentialExpiresAt) elements['freshness-label'].title = `设备凭据有效期至 ${formatDateTime(metadata.credentialExpiresAt)}`;
    else elements['freshness-label'].removeAttribute('title');
    shell.setAttribute('aria-busy', 'false');
    currentPresentation = { snapshot, connectionState, metadata };
  }

  function renderError(error, connectionState = 'error') {
    shell.classList.add('is-error');
    shell.dataset.connectionState = connectionState;
    shell.setAttribute('aria-busy', 'false');
    setText('source-label', connectionLabel(connectionState));
    setText('current-time', formatClock(Date.now()));
    elements['current-time'].setAttribute('datetime', new Date().toISOString());
    setText('focus-label', '数据不可用');
    setText('focus-kind', 'BRIEF / V1');
    setText('focus-title', error instanceof Error ? error.message : '无法读取今日简报');
    setText('focus-meta', '打开右上角设置，检查中继地址、设备令牌与网络状态');
    setText('privacy-label', 'NO DATA / READ ONLY');
    setText('freshness-label', '同步失败');
    elements['freshness-label'].removeAttribute('datetime');
    currentPresentation = null;
  }

  async function boundedResponseText(response) {
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) throw new DeviceFetchError('中继响应超过 256 KiB 上限', 'error');
    if (!response.body) return '';
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESPONSE_BYTES) {
          await reader.cancel();
          throw new DeviceFetchError('中继响应超过 256 KiB 上限', 'error');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
  }

  function remoteError(status, source) {
    let code = '';
    try { code = JSON.parse(source)?.error || ''; } catch { /* fixed local message */ }
    if (status === 401 && code === 'device_revoked') return new DeviceFetchError('此设备已被桌面端吊销', 'revoked');
    if (status === 401 && code === 'device_credential_expired') return new DeviceFetchError('此设备凭据已过期', 'expired');
    if (status === 401) return new DeviceFetchError('设备令牌无效', 'unauthorized');
    if (status === 404 && code === 'brief_not_found') return new DeviceFetchError('中继尚无已发布简报', 'error');
    return new DeviceFetchError(`简报接口返回 ${status}`, 'error');
  }

  function responseMetadata(response, previous = {}) {
    const staleHeader = response.headers.get('x-brief-stale-after');
    const staleSeconds = staleHeader ? Number(staleHeader) : Number.NaN;
    return {
      staleAfterMs: stateTools.normalizeStaleAfterMs(Number.isFinite(staleSeconds) ? staleSeconds * 1000 : previous.staleAfterMs),
      etag: (response.headers.get('etag') || previous.etag || '').slice(0, 160),
      deviceId: (response.headers.get('x-device-id') || previous.deviceId || '').slice(0, 36),
      credentialExpiresAt: response.headers.get('x-device-expires-at') || previous.credentialExpiresAt || '',
      receivedAt: response.headers.get('x-brief-received-at') || previous.receivedAt || new Date().toISOString(),
    };
  }

  async function fetchRemote(signal, allowEtag = true) {
    const previous = cache || {};
    const headers = { Authorization: `Bearer ${configuration.token}` };
    if (allowEtag && previous.etag) headers['If-None-Match'] = previous.etag;
    let response;
    try {
      response = await fetch(`${configuration.endpoint}/api/v1/brief/latest`, {
        method: 'GET', headers, cache: 'no-store', credentials: 'omit', redirect: 'error', signal,
      });
    } catch (error) {
      if (error?.name === 'AbortError') throw new DeviceFetchError('连接设备中继超时', 'offline');
      throw new DeviceFetchError('无法连接设备中继', 'offline');
    }
    const metadata = responseMetadata(response, previous);
    if (response.status === 304) {
      if (!cache) return fetchRemote(signal, false);
      const nextCache = stateTools.sanitizeCache({ ...cache, ...metadata });
      cache = nextCache;
      writeStorage(CACHE_KEY, nextCache);
      return nextCache;
    }
    const source = await boundedResponseText(response);
    if (!response.ok) throw remoteError(response.status, source);
    let payload;
    try { payload = JSON.parse(source); } catch { throw new DeviceFetchError('简报响应不是有效 JSON', 'error'); }
    const snapshot = stateTools.validateSnapshot(payload);
    const nextCache = stateTools.sanitizeCache({ snapshot, ...metadata, receivedAt: new Date().toISOString() });
    if (!nextCache) throw new DeviceFetchError('无法建立设备缓存', 'error');
    cache = nextCache;
    writeStorage(CACHE_KEY, nextCache);
    return nextCache;
  }

  async function fetchSample(signal) {
    const response = await fetch('./brief.sample.json', { cache: 'no-store', credentials: 'same-origin', signal });
    if (!response.ok) throw new DeviceFetchError(`示例简报返回 ${response.status}`, 'error');
    const source = await boundedResponseText(response);
    let payload;
    try { payload = JSON.parse(source); } catch { throw new DeviceFetchError('示例简报不是有效 JSON', 'error'); }
    return stateTools.validateSnapshot(payload);
  }

  async function load() {
    const requestId = ++loadSequence;
    activeController?.abort();
    const controller = new AbortController();
    activeController = controller;
    const timeout = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    shell.setAttribute('aria-busy', 'true');
    try {
      if (!stateTools) throw new DeviceFetchError('设备状态模块未加载', 'error');
      if (!configuration) {
        const snapshot = await fetchSample(controller.signal);
        if (requestId === loadSequence) render(snapshot, 'sample');
        return;
      }
      const result = await fetchRemote(controller.signal);
      if (requestId !== loadSequence) return;
      const connectionState = stateTools.freshnessState(result.snapshot, result.staleAfterMs);
      render(result.snapshot, connectionState, result);
    } catch (error) {
      if (requestId !== loadSequence) return;
      const connectionState = error instanceof DeviceFetchError ? error.state : 'error';
      if (configuration && cache) render(cache.snapshot, connectionState, cache);
      else renderError(error, connectionState);
    } finally {
      window.clearTimeout(timeout);
      if (activeController === controller) activeController = null;
    }
  }

  function showSetup() {
    elements['setup-endpoint'].value = configuration?.endpoint || '';
    elements['setup-token'].value = '';
    elements['setup-token-hint'].textContent = configuration ? '设备令牌已保存；留空可继续使用原令牌。' : '令牌只保存在当前设备，不会写入简报缓存。';
    elements['setup-message'].textContent = '';
    elements['setup-message'].classList.remove('is-error');
    elements['device-setup'].hidden = false;
    shell.inert = true;
    window.requestAnimationFrame(() => elements['setup-endpoint'].focus());
  }

  function hideSetup() {
    elements['device-setup'].hidden = true;
    shell.inert = false;
    elements['setup-open'].focus();
  }

  elements['setup-open'].addEventListener('click', showSetup);
  elements['setup-close'].addEventListener('click', hideSetup);
  elements['setup-form'].addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      const endpoint = stateTools.normalizeEndpoint(elements['setup-endpoint'].value);
      const tokenSource = elements['setup-token'].value.trim() || configuration?.token || '';
      const token = stateTools.validateDeviceToken(tokenSource);
      if (configuration?.endpoint !== endpoint) {
        cache = null;
        writeStorage(CACHE_KEY, null);
      }
      const nextConfiguration = { endpoint, token };
      if (!writeStorage(CONFIG_KEY, nextConfiguration)) throw new Error('无法写入设备本地存储');
      configuration = nextConfiguration;
      hideSetup();
      void load();
    } catch (error) {
      elements['setup-message'].textContent = error instanceof Error ? error.message : '设备配置无效';
      elements['setup-message'].classList.add('is-error');
    }
  });
  elements['setup-sample'].addEventListener('click', () => {
    configuration = null;
    cache = null;
    writeStorage(CONFIG_KEY, null);
    writeStorage(CACHE_KEY, null);
    hideSetup();
    void load();
  });
  elements['setup-clear'].addEventListener('click', () => {
    configuration = null;
    cache = null;
    writeStorage(CONFIG_KEY, null);
    writeStorage(CACHE_KEY, null);
    elements['setup-endpoint'].value = '';
    elements['setup-token'].value = '';
    elements['setup-token-hint'].textContent = '令牌只保存在当前设备，不会写入简报缓存。';
    elements['setup-message'].textContent = '本机设备配置与简报缓存已清除。';
    elements['setup-message'].classList.remove('is-error');
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !elements['device-setup'].hidden) hideSetup();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void load();
  });

  window.setInterval(() => {
    if (!currentPresentation) return;
    let nextState = currentPresentation.connectionState;
    if (nextState === 'live' || nextState === 'stale') {
      nextState = stateTools.freshnessState(currentPresentation.snapshot, currentPresentation.metadata.staleAfterMs);
    }
    render(currentPresentation.snapshot, nextState, currentPresentation.metadata);
  }, 30_000);
  window.setInterval(() => void load(), REFRESH_INTERVAL_MS);

  void load().finally(() => {
    if (!configuration) showSetup();
  });
})();
