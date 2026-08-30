import React, { useState } from 'react';
import { CORE_WIDGET_PRESETS } from '../../shared/core-layout';
import type {
  ConfigurationSnapshot,
  DesktopRuntimeSettings,
  DesktopRuntimeSnapshot,
} from '../../shared/types';
import AppDialog from './AppDialog';
import './DesktopRuntime.css';

interface FirstRunWizardProps {
  snapshot: DesktopRuntimeSnapshot;
  presentCoreTypes: string[];
  onSnapshot: (snapshot: DesktopRuntimeSnapshot) => void;
  onEnsureCoreWidgets: () => number;
  onComplete: () => void;
}

function FirstRunWizard({
  snapshot,
  presentCoreTypes,
  onSnapshot,
  onEnsureCoreWidgets,
  onComplete,
}: FirstRunWizardProps) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [diagnostics, setDiagnostics] = useState<ConfigurationSnapshot | null>(null);
  const electronAPI = window.electronAPI;

  const updateSettings = async (patch: Partial<DesktopRuntimeSettings>) => {
    if (!electronAPI) return;
    setBusy('settings');
    setError('');
    try {
      const result = await electronAPI.updateDesktopRuntimeSettings(patch);
      onSnapshot(result.snapshot);
      if (!result.success) setError(result.error || '保存设置失败');
    } catch (updateError: any) {
      setError(updateError?.message || '保存设置失败');
    } finally {
      setBusy('');
    }
  };

  const finish = async () => {
    if (!electronAPI) return;
    setBusy('finish');
    setError('');
    try {
      const result = await electronAPI.updateDesktopRuntimeSettings({ onboardingVersion: 1 });
      onSnapshot(result.snapshot);
      if (!result.success) {
        setError(result.error || '无法完成首次启动设置');
        return;
      }
      onComplete();
    } catch (finishError: any) {
      setError(finishError?.message || '无法完成首次启动设置');
    } finally {
      setBusy('');
    }
  };

  const runDiagnostics = async () => {
    if (!electronAPI) return;
    setBusy('diagnostics');
    setError('');
    try {
      const result = await electronAPI.getConfigurationSnapshot({ probeRuntime: true });
      setDiagnostics(result);
      setNotice('只读检查完成；没有启动、关闭或切换 QQ。');
    } catch (diagnosticError: any) {
      setError(diagnosticError?.message || '运行诊断失败');
    } finally {
      setBusy('');
    }
  };

  const ensureCoreWidgets = () => {
    const added = onEnsureCoreWidgets();
    setNotice(added > 0 ? `已补齐 ${added} 个磁贴，原布局保持不变。` : '推荐磁贴已经齐全。');
  };

  return (
    <AppDialog labelledBy="first-run-title" describedBy="first-run-description" className="first-run-dialog">
      <header className="first-run-header">
        <div>
          <span className="runtime-kicker">FIRST RUN / V{snapshot.appVersion}</span>
          <h2 id="first-run-title">让桌面先回答“下一步是什么”</h2>
          <p id="first-run-description">三步完成常驻方式、核心工作台和本机诊断。之后可在“维护”中随时修改。</p>
        </div>
        <ol className="first-run-steps" aria-label="首次启动进度">
          {['定位', '常驻', '就绪'].map((label, index) => (
            <li key={label} className={index === step ? 'is-current' : index < step ? 'is-complete' : ''} aria-current={index === step ? 'step' : undefined}>
              <span>{index + 1}</span>{label}
            </li>
          ))}
        </ol>
      </header>

      {(error || notice) && (
        <div className={`runtime-message ${error ? 'is-error' : ''}`} role={error ? 'alert' : 'status'}>{error || notice}</div>
      )}

      <div className="first-run-content">
        {step === 0 && (
          <section className="first-run-page" aria-labelledby="first-run-position-title">
            <div className="first-run-index" aria-hidden="true">01</div>
            <div>
              <h3 id="first-run-position-title">个人信息聚合与执行台</h3>
              <p className="first-run-lead">V0.2 先把“下一项日程、今日重点、待执行行动、群聊主题”放进一个常驻界面。真实 QQ 接入仍由你之后主动配置。</p>
              <ul className="first-run-principles">
                <li><strong>本机优先</strong><span>布局、行动和聚合缓存默认只落在本机。</span></li>
                <li><strong>显式联网</strong><span>设备中继仍需配置后手动发布，不会自动上传简报。</span></li>
                <li><strong>个人适配</strong><span>已有布局和个人配置不会被首次引导覆盖。</span></li>
              </ul>
            </div>
          </section>
        )}

        {step === 1 && (
          <section className="first-run-page" aria-labelledby="first-run-resident-title">
            <div className="first-run-index" aria-hidden="true">02</div>
            <div className="first-run-wide">
              <h3 id="first-run-resident-title">选择常驻方式</h3>
              <p className="first-run-lead">推荐保留托盘驻留、异常恢复和每日快照；开机自启由你明确开启。</p>
              <div className="first-run-toggle-grid" aria-busy={busy === 'settings'}>
                <label className={`runtime-toggle-row ${!snapshot.launchAtLogin.supported ? 'is-disabled' : ''}`}>
                  <span><strong>随 Windows 启动</strong><small>{snapshot.launchAtLogin.supported ? '注册当前用户启动项' : (snapshot.launchAtLogin.reason || '当前不可用')}</small></span>
                  <input type="checkbox" checked={snapshot.settings.launchAtLogin} disabled={!snapshot.launchAtLogin.supported || busy === 'settings'} onChange={(event) => void updateSettings({ launchAtLogin: event.target.checked })} />
                </label>
                <label className={`runtime-toggle-row ${!snapshot.settings.launchAtLogin ? 'is-disabled' : ''}`}>
                  <span><strong>自启时静默驻留</strong><small>通过启动项进入时先隐藏到托盘</small></span>
                  <input type="checkbox" checked={snapshot.settings.startHidden} disabled={!snapshot.settings.launchAtLogin || busy === 'settings'} onChange={(event) => void updateSettings({ startHidden: event.target.checked })} />
                </label>
                <label className="runtime-toggle-row">
                  <span><strong>关闭时驻留托盘</strong><small>托盘“退出”才结束后台服务</small></span>
                  <input type="checkbox" checked={snapshot.settings.closeToTray} disabled={busy === 'settings'} onChange={(event) => void updateSettings({ closeToTray: event.target.checked })} />
                </label>
                <label className="runtime-toggle-row">
                  <span><strong>异常后恢复面板</strong><small>限次重载，避免崩溃循环</small></span>
                  <input type="checkbox" checked={snapshot.settings.restoreOnCrash} disabled={busy === 'settings'} onChange={(event) => void updateSettings({ restoreOnCrash: event.target.checked })} />
                </label>
                <label className="runtime-toggle-row">
                  <span><strong>每日自动快照</strong><small>本机保留最近 7 份应用数据</small></span>
                  <input type="checkbox" checked={snapshot.settings.automaticDailyBackup} disabled={busy === 'settings'} onChange={(event) => void updateSettings({ automaticDailyBackup: event.target.checked })} />
                </label>
              </div>
            </div>
          </section>
        )}

        {step === 2 && (
          <section className="first-run-page" aria-labelledby="first-run-ready-title">
            <div className="first-run-index" aria-hidden="true">03</div>
            <div className="first-run-wide">
              <h3 id="first-run-ready-title">确认工作台与配置状态</h3>
              <p className="first-run-lead">全新数据目录已使用推荐布局；已有布局只会补齐缺失项。</p>
              <div className="first-run-ready-grid">
                <div className="first-run-widget-checks" aria-label="推荐磁贴状态">
                  {CORE_WIDGET_PRESETS.map((preset) => {
                    const present = presentCoreTypes.includes(preset.type);
                    return (
                      <div key={preset.type} className={present ? 'is-present' : ''}>
                        <span aria-hidden="true">{present ? '✓' : '○'}</span>
                        <strong>{preset.title}</strong>
                        <small>{preset.role === 'core' ? '核心' : '配置支持'}</small>
                      </div>
                    );
                  })}
                </div>
                <div className="first-run-diagnostic-card">
                  <span className="runtime-kicker">READ-ONLY CHECK</span>
                  {diagnostics ? (
                    <>
                      <strong>{diagnostics.overallStatus === 'ready' ? '配置健康' : diagnostics.overallStatus === 'blocked' ? '存在阻断项' : '需要补充'}</strong>
                      <p>{diagnostics.counts.pass} 项通过，{diagnostics.counts.warning + diagnostics.counts.fail} 项待处理。</p>
                    </>
                  ) : (
                    <><strong>尚未深度检查</strong><p>只读取课表、路径和 localhost 健康状态。</p></>
                  )}
                  <button type="button" disabled={busy === 'diagnostics'} onClick={() => void runDiagnostics()}>{busy === 'diagnostics' ? '检查中' : '运行只读检查'}</button>
                </div>
              </div>
              <button type="button" className="first-run-ensure-button" onClick={ensureCoreWidgets}>补齐缺失的推荐磁贴</button>
            </div>
          </section>
        )}
      </div>

      <footer className="first-run-footer">
        <button type="button" className="is-quiet" disabled={busy === 'finish'} onClick={() => void finish()}>暂时跳过</button>
        <div>
          {step > 0 && <button type="button" onClick={() => { setNotice(''); setStep((current) => current - 1); }}>上一步</button>}
          {step < 2 ? (
            <button type="button" className="is-primary" onClick={() => { setNotice(''); setStep((current) => current + 1); }}>下一步</button>
          ) : (
            <button type="button" className="is-primary" disabled={busy === 'finish'} onClick={() => void finish()}>{busy === 'finish' ? '正在保存' : '完成并开始使用'}</button>
          )}
        </div>
      </footer>
    </AppDialog>
  );
}

export default FirstRunWizard;
