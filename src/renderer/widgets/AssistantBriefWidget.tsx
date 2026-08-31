import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AssistantBriefProfile,
  AssistantBriefSnapshot,
  AssistantBriefSnapshotOptions,
  WidgetSettings,
} from '../../shared/types';
import AssistantBriefFocusPanel from './AssistantBriefFocusPanel';
import AssistantBriefSections from './AssistantBriefSections';
import AssistantBriefRelayControl from './AssistantBriefRelayControl';
import AssistantDeviceManager from './AssistantDeviceManager';
import './AssistantBriefWidget.css';

interface AssistantBriefWidgetSettings extends WidgetSettings {
  profile?: AssistantBriefProfile;
  minimumTopicScore?: number;
  refreshIntervalMs?: number;
}

function boundedSetting(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}

function AssistantBriefWidget({ settings, onSettingsChange }: {
  settings?: AssistantBriefWidgetSettings;
  onSettingsChange?: (settings: AssistantBriefWidgetSettings) => void;
}) {
  const profile: AssistantBriefProfile = settings?.profile === 'compact' ? 'compact' : 'desktop';
  const minimumTopicScore = boundedSetting(settings?.minimumTopicScore, 35, 0, 100);
  const refreshIntervalMs = boundedSetting(settings?.refreshIntervalMs, 60000, 30000, 300000);
  const options = useMemo<AssistantBriefSnapshotOptions>(() => ({ profile, minimumTopicScore }), [profile, minimumTopicScore]);
  const [snapshot, setSnapshot] = useState<AssistantBriefSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [deviceManagerVisible, setDeviceManagerVisible] = useState(false);
  const requestSequence = useRef(0);

  const load = useCallback(async (manual = false) => {
    const requestId = ++requestSequence.current;
    if (!window.electronAPI?.getAssistantBriefSnapshot) {
      setError('今日简报仅在桌面应用中可用');
      setLoading(false);
      return;
    }
    if (manual) {
      setRefreshing(true);
      setNotice('');
    }
    try {
      const nextSnapshot = await window.electronAPI.getAssistantBriefSnapshot(options);
      if (requestId !== requestSequence.current) return;
      setSnapshot(nextSnapshot);
      setNowMs(Date.now());
      setError('');
    } catch (loadError: any) {
      if (requestId !== requestSequence.current) return;
      setError(loadError?.message || '读取今日简报失败');
    } finally {
      if (requestId !== requestSequence.current) return;
      setLoading(false);
      setRefreshing(false);
    }
  }, [options]);

  useEffect(() => {
    void load();
    const refreshTimer = window.setInterval(() => void load(), refreshIntervalMs);
    const clockTimer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => {
      requestSequence.current += 1;
      window.clearInterval(refreshTimer);
      window.clearInterval(clockTimer);
    };
  }, [load, refreshIntervalMs]);

  const toggleProfile = () => {
    const nextProfile: AssistantBriefProfile = profile === 'desktop' ? 'compact' : 'desktop';
    onSettingsChange?.({ ...(settings || {}), profile: nextProfile });
  };

  const exportSnapshot = async () => {
    if (!window.electronAPI?.exportAssistantBriefSnapshot) return;
    setExporting(true);
    setError('');
    setNotice('');
    try {
      const result = await window.electronAPI.exportAssistantBriefSnapshot(options);
      if (result.success) setNotice('设备投影 JSON 已导出。');
      else if (!result.cancelled) setError(result.error || '导出今日简报失败');
    } catch (exportError: any) {
      setError(exportError?.message || '导出今日简报失败');
    } finally {
      setExporting(false);
    }
  };

  if (loading && !snapshot) {
    return <div className="assistant-brief assistant-brief-loading" aria-busy="true" aria-label="正在生成今日简报"><i /><i /><i /></div>;
  }

  return (
    <section className={`assistant-brief profile-${profile}`} aria-label="今日简报与设备投影" aria-busy={refreshing}>
      <header className="assistant-brief-toolbar">
        <div className="assistant-brief-contract">
          <span aria-hidden="true" />
          <strong>BRIEF / V1</strong>
          <small>{profile === 'compact' ? 'DEVICE COMPACT' : 'DESKTOP'}</small>
        </div>
        <div className="assistant-brief-controls">
          <button type="button" aria-pressed={profile === 'compact'} onClick={toggleProfile}>
            {profile === 'compact' ? '桌面视图' : '设备预览'}
          </button>
          <button type="button" disabled={refreshing} onClick={() => void load(true)}>{refreshing ? '刷新中' : '刷新'}</button>
          <button type="button" disabled={exporting} onClick={() => void exportSnapshot()}>{exporting ? '导出中' : '导出 JSON'}</button>
        </div>
      </header>

      <AssistantBriefRelayControl options={options} onManageDevices={() => setDeviceManagerVisible(true)} />

      {deviceManagerVisible && <AssistantDeviceManager onClose={() => setDeviceManagerVisible(false)} />}

      {(error || notice) && <div className={`assistant-brief-notice${error ? ' is-error' : ''}`} role={error ? 'alert' : 'status'}>{error || notice}</div>}

      {snapshot ? (
        <>
          <AssistantBriefFocusPanel focus={snapshot.focus} nowMs={nowMs} />
          <AssistantBriefSections snapshot={snapshot} />
          <footer className="assistant-brief-footer">
            <span title="不含完整消息记录；主题标题可能由代表消息原文提取">只读投影 · 标题可能源自消息原文</span>
            <time dateTime={snapshot.generatedAt}>更新 {new Date(snapshot.generatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</time>
          </footer>
        </>
      ) : <div className="assistant-brief-empty" role="status">暂时无法生成简报，请稍后刷新。</div>}
    </section>
  );
}

export default AssistantBriefWidget;
