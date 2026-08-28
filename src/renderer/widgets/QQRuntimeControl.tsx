import React, { useState } from 'react';
import type { QQRuntimeStatus } from '../../shared/types';
import './QQRuntimeControl.css';

interface Props {
  status: QQRuntimeStatus | null;
  onStatusChange: (status: QQRuntimeStatus) => void;
}

function modeLabel(status: QQRuntimeStatus | null): string {
  switch (status?.mode) {
    case 'personal': return '个人 QQ 在线';
    case 'bot': return status.components.napCat.apiHealthy ? 'Bot 在线' : 'Bot 启动中';
    case 'mixed': return '检测到登录冲突';
    case 'transitioning': return status.message || '正在切换';
    case 'unconfigured': return '运行时未配置';
    case 'error': return status.message || '运行时错误';
    case 'stopped': return 'QQ 已停止';
    default: return '正在检测 QQ 模式';
  }
}

function QQRuntimeControl({ status, onStatusChange }: Props) {
  const [pendingForce, setPendingForce] = useState<'personal' | 'bot' | null>(null);
  const [error, setError] = useState('');
  const busy = !status || status.transitioning;

  const switchMode = async (target: 'personal' | 'bot', force = false) => {
    if (!window.electronAPI?.switchQQRuntime) return;
    setError('');
    try {
      const result = await window.electronAPI.switchQQRuntime({ target, force });
      onStatusChange(result.status);
      if (result.requiresForce && !force) {
        setPendingForce(target);
        setError(result.error || '程序未能正常退出');
        return;
      }
      setPendingForce(null);
      if (!result.success) setError(result.error || '模式切换失败');
    } catch (switchError: any) {
      setPendingForce(null);
      setError(switchError?.message || '模式切换失败');
    }
  };

  return (
    <div className="qq-runtime" aria-live="polite">
      <div className="qq-runtime-summary">
        <span className={`qq-runtime-indicator mode-${status?.mode || 'loading'}`} aria-hidden="true" />
        <span className="qq-runtime-label">{modeLabel(status)}</span>
        <div className="qq-runtime-actions" role="group" aria-label="QQ 运行模式">
          <button
            type="button"
            className="qq-runtime-button"
            aria-pressed={status?.mode === 'personal'}
            disabled={busy || status?.mode === 'unconfigured'}
            onClick={() => void switchMode('personal')}
          >
            个人
          </button>
          <button
            type="button"
            className="qq-runtime-button"
            aria-pressed={status?.mode === 'bot'}
            disabled={busy || status?.mode === 'unconfigured'}
            onClick={() => void switchMode('bot')}
          >
            Bot
          </button>
        </div>
      </div>

      {(error || pendingForce) && (
        <div className="qq-runtime-alert" role="alert">
          <span>{error}</span>
          {pendingForce && (
            <span className="qq-runtime-confirm">
              <button type="button" onClick={() => void switchMode(pendingForce, true)}>强制切换</button>
              <button type="button" onClick={() => { setPendingForce(null); setError(''); }}>取消</button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export default QQRuntimeControl;
