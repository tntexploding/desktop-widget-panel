import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { ConfigurationSnapshot, PersonalConfigDraft, WidgetSettings } from '../../shared/types';
import ConfigurationEditor from './ConfigurationEditor';
import DiagnosticCheckList from './DiagnosticCheckList';
import './ConfigurationCenterWidget.css';

interface ConfigurationCenterSettings extends WidgetSettings {
  showPassed?: boolean;
}

function overallLabel(snapshot: ConfigurationSnapshot | null): string {
  if (!snapshot) return '正在读取';
  if (snapshot.overallStatus === 'ready') return '配置健康';
  if (snapshot.overallStatus === 'blocked') return '存在阻断项';
  return '需要补充';
}

function ConfigurationCenterWidget({ settings }: { settings?: ConfigurationCenterSettings }) {
  const [view, setView] = useState<'diagnostics' | 'editor'>('diagnostics');
  const [snapshot, setSnapshot] = useState<ConfigurationSnapshot | null>(null);
  const [draft, setDraft] = useState<PersonalConfigDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const loadSnapshot = useCallback(async (probeRuntime = false) => {
    if (!window.electronAPI?.getConfigurationSnapshot) {
      setError('配置诊断仅在桌面应用中可用');
      setLoading(false);
      return;
    }
    setBusy(probeRuntime);
    setError('');
    try {
      const result = await window.electronAPI.getConfigurationSnapshot({ probeRuntime });
      setSnapshot(result);
      setDraft((current) => current || result.config);
      if (probeRuntime) setNotice('只读深度检查完成；未启动或关闭任何进程。');
    } catch (loadError: any) {
      setError(loadError?.message || '读取诊断信息失败');
    } finally {
      setLoading(false);
      setBusy(false);
    }
  }, []);

  useEffect(() => { void loadSnapshot(false); }, [loadSnapshot]);

  const dirty = useMemo(
    () => Boolean(draft && snapshot && JSON.stringify(draft) !== JSON.stringify(snapshot.config)),
    [draft, snapshot],
  );

  const save = async () => {
    if (!draft || !window.electronAPI?.savePersonalConfig) return;
    setBusy(true);
    setError('');
    try {
      const result = await window.electronAPI.savePersonalConfig(draft);
      setSnapshot(result.snapshot);
      setDraft(result.snapshot.config);
      setNotice(result.success ? '配置已保存；重启应用后全部服务将使用新配置。' : '配置未保存。');
      if (!result.success) setError(result.error || '保存失败');
    } catch (saveError: any) {
      setError(saveError?.message || '保存个人配置失败');
    } finally {
      setBusy(false);
    }
  };

  const reveal = async () => {
    const result = await window.electronAPI?.revealPersonalConfig?.();
    if (result && !result.success) setError(result.error || '无法打开配置位置');
  };

  if (loading) {
    return (
      <div className="configuration-center configuration-loading" aria-busy="true" aria-label="正在读取配置诊断">
        <div className="configuration-skeleton short" />
        <div className="configuration-skeleton" />
        <div className="configuration-skeleton" />
      </div>
    );
  }

  return (
    <section className="configuration-center" aria-label="配置与诊断中心" aria-live="polite" aria-busy={busy}>
      <header className="configuration-toolbar">
        <div className="configuration-overall">
          <span className={`configuration-overall-dot status-${snapshot?.overallStatus || 'blocked'}`} aria-hidden="true" />
          <strong>{overallLabel(snapshot)}</strong>
          {snapshot && <span>{snapshot.counts.pass} 通过 · {snapshot.counts.warning + snapshot.counts.fail} 待处理</span>}
        </div>
        <div className="configuration-view-tabs" role="group" aria-label="配置中心视图">
          <button type="button" aria-pressed={view === 'diagnostics'} onClick={() => setView('diagnostics')}>诊断</button>
          <button type="button" aria-pressed={view === 'editor'} onClick={() => setView('editor')}>编辑配置</button>
        </div>
      </header>

      <div className="configuration-safety-strip">
        <span>SAFE / 不操作进程</span>
        <span>{snapshot?.safety.networkScope === 'localhost-only' ? '仅探测 localhost' : '0 网络探测'}</span>
        {snapshot?.restartRequired && <strong>等待重启生效</strong>}
      </div>

      {(error || notice) && (
        <div className={`configuration-notice ${error ? 'is-error' : ''}`} role={error ? 'alert' : 'status'}>
          {error || notice}
        </div>
      )}

      {view === 'diagnostics' ? (
        <div className="configuration-content">
          <DiagnosticCheckList checks={snapshot?.checks || []} showPassed={settings?.showPassed !== false} />
        </div>
      ) : draft ? (
        <ConfigurationEditor draft={draft} onChange={setDraft} />
      ) : null}

      <footer className="configuration-footer">
        <button type="button" onClick={() => void reveal()}>定位配置</button>
        <span title={snapshot?.sourcePath || ''}>{snapshot?.sourcePath ? snapshot.sourcePath : '首次保存将创建个人配置'}</span>
        {view === 'diagnostics' ? (
          <button type="button" className="is-primary" disabled={busy} onClick={() => void loadSnapshot(true)}>{busy ? '检查中' : '只读深度检查'}</button>
        ) : (
          <button type="button" className="is-primary" disabled={busy || !dirty} onClick={() => void save()}>{busy ? '保存中' : dirty ? '保存配置' : '已保存'}</button>
        )}
      </footer>
    </section>
  );
}

export default ConfigurationCenterWidget;
