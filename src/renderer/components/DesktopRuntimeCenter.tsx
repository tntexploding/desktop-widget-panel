import React, { useMemo, useState } from 'react';
import type {
  ConfigurationSnapshot,
  DesktopRuntimeSettings,
  DesktopRuntimeSnapshot,
} from '../../shared/types';
import AppDialog from './AppDialog';
import './DesktopRuntime.css';

interface DesktopRuntimeCenterProps {
  snapshot: DesktopRuntimeSnapshot;
  presentCoreTypes: string[];
  recommendedCoreCount: number;
  onSnapshot: (snapshot: DesktopRuntimeSnapshot) => void;
  onEnsureCoreWidgets: () => number;
  onOpenOnboarding: () => void;
  onClose: () => void;
}

interface RuntimeToggleProps {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

function RuntimeToggle({ label, description, checked, disabled = false, onChange }: RuntimeToggleProps) {
  return (
    <label className={`runtime-toggle-row ${disabled ? 'is-disabled' : ''}`}>
      <span>
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

function formatBackupTime(value?: string): string {
  if (!value) return '尚无备份';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { hour12: false });
}

function DesktopRuntimeCenter({
  snapshot,
  presentCoreTypes,
  recommendedCoreCount,
  onSnapshot,
  onEnsureCoreWidgets,
  onOpenOnboarding,
  onClose,
}: DesktopRuntimeCenterProps) {
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [diagnostics, setDiagnostics] = useState<ConfigurationSnapshot | null>(null);
  const electronAPI = window.electronAPI;
  const coreReady = presentCoreTypes.length >= recommendedCoreCount;

  const runtimeStateLabel = useMemo(() => {
    if (snapshot.session.previousExit === 'unclean') return '已从异常退出恢复';
    if (snapshot.session.previousExit === 'unknown') return '会话状态待确认';
    return '运行正常';
  }, [snapshot.session.previousExit]);

  const updateSettings = async (patch: Partial<DesktopRuntimeSettings>) => {
    if (!electronAPI?.updateDesktopRuntimeSettings) return;
    setBusy('settings');
    setError('');
    try {
      const result = await electronAPI.updateDesktopRuntimeSettings(patch);
      onSnapshot(result.snapshot);
      if (!result.success) setError(result.error || '保存运行设置失败');
      else setNotice('运行设置已保存。');
    } catch (updateError: any) {
      setError(updateError?.message || '保存运行设置失败');
    } finally {
      setBusy('');
    }
  };

  const createBackup = async () => {
    if (!electronAPI) return;
    setBusy('backup');
    setError('');
    try {
      const result = await electronAPI.createDesktopBackup();
      if (!result.success) {
        setError(result.error || '创建备份失败');
        return;
      }
      const nextSnapshot = await electronAPI.getDesktopRuntimeSnapshot();
      onSnapshot(nextSnapshot);
      setNotice(`本地快照已创建，共 ${result.fileCount || 0} 个文件。`);
    } catch (backupError: any) {
      setError(backupError?.message || '创建备份失败');
    } finally {
      setBusy('');
    }
  };

  const reveal = async (target: 'data' | 'backups' | 'logs') => {
    if (!electronAPI) return;
    setError('');
    try {
      const result = await electronAPI.revealDesktopRuntimePath(target);
      if (!result.success) setError(result.error || '无法打开目录');
    } catch (revealError: any) {
      setError(revealError?.message || '无法打开目录');
    }
  };

  const runDiagnostics = async () => {
    if (!electronAPI) return;
    setBusy('diagnostics');
    setError('');
    try {
      const result = await electronAPI.getConfigurationSnapshot({ probeRuntime: true });
      setDiagnostics(result);
      setNotice('只读深度检查完成，没有启动或关闭任何 QQ 进程。');
    } catch (diagnosticError: any) {
      setError(diagnosticError?.message || '运行诊断失败');
    } finally {
      setBusy('');
    }
  };

  const ensureCoreWidgets = () => {
    const added = onEnsureCoreWidgets();
    setNotice(added > 0 ? `已补齐 ${added} 个推荐磁贴；现有磁贴未被删除。` : '推荐磁贴已经齐全。');
  };

  return (
    <AppDialog labelledBy="runtime-center-title" describedBy="runtime-center-description" className="runtime-center-dialog" onClose={onClose}>
      <header className="runtime-dialog-header">
        <div>
          <span className="runtime-kicker">DESKTOP CONSOLE / OPS</span>
          <h2 id="runtime-center-title">运行维护中心</h2>
          <p id="runtime-center-description">常驻行为、恢复、备份与本机诊断集中在这里。</p>
        </div>
        <button type="button" className="runtime-icon-button" aria-label="关闭运行维护中心" onClick={onClose}>×</button>
      </header>

      <div className="runtime-status-strip" aria-label="应用运行状态">
        <span className="is-good">{runtimeStateLabel}</span>
        <span>V{snapshot.appVersion}</span>
        <span>{snapshot.packaged ? '已安装版本' : '开发模式'}</span>
        <span>单实例锁定</span>
      </div>

      {snapshot.warnings.length > 0 && (
        <div className="runtime-warning-list" role="status" aria-label="运行告警">
          <strong>需要关注</strong>
          <ul>
            {snapshot.warnings.map((warning) => <li key={warning}>{warning}</li>)}
          </ul>
        </div>
      )}

      {(error || notice) && (
        <div className={`runtime-message ${error ? 'is-error' : ''}`} role={error ? 'alert' : 'status'}>
          {error || notice}
        </div>
      )}

      <div className="runtime-center-grid">
        <section className="runtime-panel" aria-labelledby="runtime-resident-title">
          <div className="runtime-section-heading">
            <span>01</span>
            <div><h3 id="runtime-resident-title">常驻行为</h3><p>这些设置立即生效。</p></div>
          </div>
          <div className="runtime-toggle-list" aria-busy={busy === 'settings'}>
            <RuntimeToggle
              label="随 Windows 启动"
              description={snapshot.launchAtLogin.supported ? '安装后注册当前用户启动项' : (snapshot.launchAtLogin.reason || '当前不可用')}
              checked={snapshot.settings.launchAtLogin}
              disabled={!snapshot.launchAtLogin.supported || busy === 'settings'}
              onChange={(checked) => void updateSettings({ launchAtLogin: checked })}
            />
            <RuntimeToggle
              label="自启时静默驻留"
              description="从系统启动项进入时先隐藏到托盘"
              checked={snapshot.settings.startHidden}
              disabled={!snapshot.settings.launchAtLogin || busy === 'settings'}
              onChange={(checked) => void updateSettings({ startHidden: checked })}
            />
            <RuntimeToggle
              label="关闭时驻留托盘"
              description="Alt+F4 隐藏面板，托盘“退出”才结束服务"
              checked={snapshot.settings.closeToTray}
              disabled={busy === 'settings'}
              onChange={(checked) => void updateSettings({ closeToTray: checked })}
            />
            <RuntimeToggle
              label="面板始终置顶"
              description="可随时从托盘关闭"
              checked={snapshot.settings.alwaysOnTop}
              disabled={busy === 'settings'}
              onChange={(checked) => void updateSettings({ alwaysOnTop: checked })}
            />
            <RuntimeToggle
              label="异常后恢复面板"
              description="连续失败会停止自动重载，避免崩溃循环"
              checked={snapshot.settings.restoreOnCrash}
              disabled={busy === 'settings'}
              onChange={(checked) => void updateSettings({ restoreOnCrash: checked })}
            />
          </div>
        </section>

        <section className="runtime-panel" aria-labelledby="runtime-data-title">
          <div className="runtime-section-heading">
            <span>02</span>
            <div><h3 id="runtime-data-title">数据与恢复</h3><p>本地保留最近 7 份快照。</p></div>
          </div>
          <RuntimeToggle
            label="每日自动快照"
            description="存在应用数据时，每 24 小时最多创建一次"
            checked={snapshot.settings.automaticDailyBackup}
            disabled={busy === 'settings'}
            onChange={(checked) => void updateSettings({ automaticDailyBackup: checked })}
          />
          <dl className="runtime-facts">
            <div><dt>备份数量</dt><dd>{snapshot.backup.count}</dd></div>
            <div><dt>最近备份</dt><dd>{formatBackupTime(snapshot.backup.latestCreatedAt)}</dd></div>
          </dl>
          <p className="runtime-privacy-note">快照只保存在本机，但可能包含私人日程、群号及磁贴内保存的访问凭据。</p>
          <div className="runtime-actions">
            <button type="button" className="is-primary" disabled={busy === 'backup'} onClick={() => void createBackup()}>{busy === 'backup' ? '正在备份' : '立即创建快照'}</button>
            <button type="button" onClick={() => void reveal('backups')}>打开备份目录</button>
            <button type="button" onClick={() => void reveal('data')}>打开数据目录</button>
          </div>
        </section>

        <section className="runtime-panel" aria-labelledby="runtime-workbench-title">
          <div className="runtime-section-heading">
            <span>03</span>
            <div><h3 id="runtime-workbench-title">个人工作台</h3><p>补齐时不移动或删除现有磁贴。</p></div>
          </div>
          <div className="runtime-readiness">
            <strong>{presentCoreTypes.length}/{recommendedCoreCount}</strong>
            <span>{coreReady ? '推荐磁贴已齐全' : '仍有推荐磁贴缺失'}</span>
          </div>
          <div className="runtime-actions">
            <button type="button" className="is-primary" onClick={ensureCoreWidgets}>{coreReady ? '检查核心布局' : '补齐核心布局'}</button>
            <button type="button" onClick={onOpenOnboarding}>重新打开首次引导</button>
          </div>
        </section>

        <section className="runtime-panel" aria-labelledby="runtime-diagnostics-title">
          <div className="runtime-section-heading">
            <span>04</span>
            <div><h3 id="runtime-diagnostics-title">日志与诊断</h3><p>检查只读，不切换 QQ 模式。</p></div>
          </div>
          {diagnostics ? (
            <div className={`runtime-diagnostic-summary status-${diagnostics.overallStatus}`} role="status">
              <strong>{diagnostics.overallStatus === 'ready' ? '配置健康' : diagnostics.overallStatus === 'blocked' ? '存在阻断项' : '需要补充'}</strong>
              <span>{diagnostics.counts.pass} 通过 · {diagnostics.counts.warning + diagnostics.counts.fail} 待处理</span>
            </div>
          ) : (
            <p className="runtime-muted">尚未执行本次深度检查。</p>
          )}
          <div className="runtime-actions">
            <button type="button" className="is-primary" disabled={busy === 'diagnostics'} onClick={() => void runDiagnostics()}>{busy === 'diagnostics' ? '检查中' : '只读深度检查'}</button>
            <button type="button" onClick={() => void reveal('logs')}>打开应用日志</button>
            <button type="button" disabled={!electronAPI} onClick={() => void electronAPI?.restartDesktopApp()}>重启应用</button>
          </div>
        </section>
      </div>
    </AppDialog>
  );
}

export default DesktopRuntimeCenter;
