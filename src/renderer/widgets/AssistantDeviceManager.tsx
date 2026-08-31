import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type {
  AssistantDeviceCredential,
  AssistantDeviceInfo,
  AssistantDeviceMutationResult,
  AssistantDeviceRegistrySnapshot,
} from '../../shared/types';
import AppDialog from '../components/AppDialog';
import AssistantDeviceCredentialPanel from './AssistantDeviceCredentialPanel';
import './AssistantDeviceManager.css';

const STATUS_LABELS: Record<AssistantDeviceInfo['status'], string> = {
  active: '有效',
  expired: '已过期',
  revoked: '已吊销',
};

const REGISTRY_LABELS: Record<AssistantDeviceRegistrySnapshot['state'], string> = {
  disabled: '中继未启用',
  unconfigured: '等待中继配置',
  ready: '设备目录在线',
  offline: '中继离线 · 显示缓存',
  error: '中继拒绝或响应异常',
};

function formatDateTime(value?: string): string {
  if (!value) return '从未';
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

function lastSeenLabel(value?: string): string {
  if (!value) return '尚未读取简报';
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  if (elapsedMinutes < 1) return '刚刚读取';
  if (elapsedMinutes < 60) return `${elapsedMinutes} 分钟前读取`;
  if (elapsedMinutes < 1440) return `${Math.floor(elapsedMinutes / 60)} 小时前读取`;
  return `${Math.floor(elapsedMinutes / 1440)} 天前读取`;
}

function AssistantDeviceManager({ onClose }: { onClose: () => void }) {
  const [snapshot, setSnapshot] = useState<AssistantDeviceRegistrySnapshot | null>(null);
  const [name, setName] = useState('');
  const [expiresInDays, setExpiresInDays] = useState(90);
  const [busyKey, setBusyKey] = useState('');
  const [confirmRevokeId, setConfirmRevokeId] = useState('');
  const [credential, setCredential] = useState<{ value: AssistantDeviceCredential; deviceName: string } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    if (!window.electronAPI?.getAssistantDeviceRegistry) {
      setError('设备管理仅在桌面应用中可用');
      return undefined;
    }
    void window.electronAPI.getAssistantDeviceRegistry()
      .then((next) => { if (active) setSnapshot(next); })
      .catch((loadError: any) => { if (active) setError(loadError?.message || '读取设备目录失败'); });
    const unsubscribe = window.electronAPI.onAssistantDeviceRegistry?.((next) => {
      if (!active) return;
      setSnapshot(next);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const counts = useMemo(() => ({
    active: snapshot?.devices.filter((device) => device.status === 'active').length || 0,
    attention: snapshot?.devices.filter((device) => device.status !== 'active').length || 0,
  }), [snapshot]);

  const applyMutation = (result: AssistantDeviceMutationResult, deviceName: string, successNotice: string) => {
    setSnapshot(result.snapshot);
    if (!result.success) {
      setError(result.error || '设备操作失败');
      return false;
    }
    setError('');
    setNotice(successNotice);
    if (result.credential) setCredential({ value: result.credential, deviceName });
    return true;
  };

  const refresh = async () => {
    if (!window.electronAPI?.getAssistantDeviceRegistry || busyKey) return;
    setBusyKey('refresh');
    setError('');
    try {
      const next = await window.electronAPI.getAssistantDeviceRegistry();
      setSnapshot(next);
      if (next.error) setError(next.error);
      else setNotice('设备目录已刷新。');
    } catch (refreshError: any) {
      setError(refreshError?.message || '刷新设备目录失败');
    } finally {
      setBusyKey('');
    }
  };

  const register = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!window.electronAPI?.registerAssistantDevice || busyKey || !name.trim()) return;
    setBusyKey('register');
    setError('');
    setNotice('');
    try {
      const normalizedName = name.trim();
      const result = await window.electronAPI.registerAssistantDevice({ name: normalizedName, expiresInDays });
      if (applyMutation(result, normalizedName, `已注册“${normalizedName}”。`)) setName('');
    } catch (registerError: any) {
      setError(registerError?.message || '注册设备失败');
    } finally {
      setBusyKey('');
    }
  };

  const reissue = async (device: AssistantDeviceInfo) => {
    if (!window.electronAPI?.reissueAssistantDeviceCredential || busyKey) return;
    setBusyKey(`reissue:${device.id}`);
    setError('');
    setNotice('');
    try {
      const result = await window.electronAPI.reissueAssistantDeviceCredential({ deviceId: device.id, expiresInDays });
      applyMutation(result, device.name, `已为“${device.name}”签发新凭据；旧令牌已失效。`);
    } catch (reissueError: any) {
      setError(reissueError?.message || '重新签发设备凭据失败');
    } finally {
      setBusyKey('');
    }
  };

  const revoke = async (device: AssistantDeviceInfo) => {
    if (confirmRevokeId !== device.id) {
      setConfirmRevokeId(device.id);
      setNotice(`再次点击“确认吊销”即可停止“${device.name}”读取简报。`);
      return;
    }
    if (!window.electronAPI?.revokeAssistantDevice || busyKey) return;
    setBusyKey(`revoke:${device.id}`);
    setError('');
    try {
      const result = await window.electronAPI.revokeAssistantDevice(device.id);
      applyMutation(result, device.name, `已吊销“${device.name}”；其令牌立即失效。`);
      setConfirmRevokeId('');
    } catch (revokeError: any) {
      setError(revokeError?.message || '吊销设备失败');
    } finally {
      setBusyKey('');
    }
  };

  const copyCredential = async () => {
    if (!credential || !window.electronAPI?.copyAssistantDeviceCredential || busyKey) return;
    setBusyKey('copy');
    setError('');
    try {
      const result = await window.electronAPI.copyAssistantDeviceCredential(credential.value.token);
      if (result.success) setNotice('设备令牌已复制到系统剪贴板。');
      else setError(result.error || '复制令牌失败');
    } catch (copyError: any) {
      setError(copyError?.message || '复制令牌失败');
    } finally {
      setBusyKey('');
    }
  };

  const ready = snapshot?.state === 'ready';

  return createPortal(
    <AppDialog
      labelledBy="assistant-device-title"
      describedBy="assistant-device-description"
      className="assistant-device-dialog"
      initialFocusSelector={ready ? '#assistant-device-name' : '.assistant-device-close'}
      onClose={onClose}
    >
      <header className="assistant-device-header">
        <div>
          <span>BRIEF RELAY / TRUSTED DEVICES</span>
          <h2 id="assistant-device-title">设备访问中心</h2>
          <p id="assistant-device-description">为每块桌面屏分配独立只读凭据，并检查它最后一次读取简报的时间。</p>
        </div>
        <button type="button" className="assistant-device-close" aria-label="关闭设备访问中心" onClick={onClose}>×</button>
      </header>

      <div className="assistant-device-body" data-ark-theme="ark" data-ark-depth="moderate" aria-busy={Boolean(busyKey)}>
        <div className="assistant-device-status-strip" aria-label="设备目录状态">
          <span className={`state-${snapshot?.state || 'unconfigured'}`}>{snapshot ? REGISTRY_LABELS[snapshot.state] : '正在读取设备目录'}</span>
          <span><strong>{counts.active}</strong> 台有效</span>
          <span><strong>{counts.attention}</strong> 台需处理</span>
          <span>读取于 {formatDateTime(snapshot?.fetchedAt)}</span>
          <button type="button" disabled={Boolean(busyKey) || !snapshot?.configured} onClick={() => void refresh()}>{busyKey === 'refresh' ? '刷新中…' : '刷新目录'}</button>
        </div>

        {(error || notice || snapshot?.error) && (
          <div className={`assistant-device-message${error || snapshot?.error ? ' is-error' : ''}`} role={error || snapshot?.error ? 'alert' : 'status'}>
            {error || snapshot?.error || notice}
          </div>
        )}

        {credential && (
          <AssistantDeviceCredentialPanel
            credential={credential.value}
            deviceName={credential.deviceName}
            endpoint={snapshot?.endpoint}
            busy={busyKey === 'copy'}
            onCopy={() => void copyCredential()}
            onDismiss={() => setCredential(null)}
          />
        )}

        <div className="assistant-device-stage">
          <form className="assistant-device-register" onSubmit={(event) => void register(event)}>
            <div className="assistant-device-section-heading"><span>ENROLL / 01</span><h3>注册设备</h3></div>
            <p>令牌只能读取最新的 display-safe-v1 简报，不能写入数据或执行桌面操作。</p>
            <label htmlFor="assistant-device-name">设备名称</label>
            <input
              id="assistant-device-name"
              value={name}
              maxLength={64}
              autoComplete="off"
              placeholder="例如：书桌屏幕"
              disabled={!ready || Boolean(busyKey)}
              onChange={(event) => setName(event.target.value)}
            />
            <label htmlFor="assistant-device-ttl">凭据有效期</label>
            <select id="assistant-device-ttl" value={expiresInDays} disabled={!ready || Boolean(busyKey)} onChange={(event) => setExpiresInDays(Number(event.target.value))}>
              <option value={30}>30 天</option>
              <option value={90}>90 天</option>
              <option value={180}>180 天</option>
              <option value={365}>365 天</option>
            </select>
            <button type="submit" className="is-primary" disabled={!ready || Boolean(busyKey) || !name.trim()}>{busyKey === 'register' ? '注册中…' : '注册并生成令牌'}</button>
            {!ready && <small>{snapshot?.state === 'offline' ? '中继恢复连接后才能修改设备。' : snapshot?.state === 'error' ? '请核对管理令牌、中继版本和响应格式。' : '请先在“配置诊断 → 设备”中启用并配置中继。'}</small>}
          </form>

          <section className="assistant-device-list-section" aria-labelledby="assistant-device-list-title">
            <div className="assistant-device-section-heading"><span>REGISTRY / 02</span><h3 id="assistant-device-list-title">受信任设备</h3></div>
            {!snapshot ? (
              <div className="assistant-device-empty" role="status">正在读取中继设备目录…</div>
            ) : snapshot.devices.length === 0 ? (
              <div className="assistant-device-empty"><strong>尚未注册设备</strong><span>注册后，每台设备会获得彼此独立的只读令牌。</span></div>
            ) : (
              <ul className="assistant-device-list">
                {snapshot.devices.map((device) => (
                  <li key={device.id} className={`status-${device.status}`}>
                    <div className="assistant-device-identity">
                      <span className="assistant-device-state">{STATUS_LABELS[device.status]}</span>
                      <strong>{device.name}</strong>
                      <code>{device.id.slice(0, 8)}</code>
                    </div>
                    <dl>
                      <div><dt>最后读取</dt><dd>{lastSeenLabel(device.lastSeenAt)}</dd></div>
                      <div><dt>凭据到期</dt><dd>{formatDateTime(device.expiresAt)}</dd></div>
                    </dl>
                    <div className="assistant-device-row-actions">
                      <button type="button" disabled={!ready || Boolean(busyKey)} onClick={() => void reissue(device)}>
                        {busyKey === `reissue:${device.id}` ? '签发中…' : `重签 ${expiresInDays} 天`}
                      </button>
                      {device.status === 'active' && (
                        <button
                          type="button"
                          className={confirmRevokeId === device.id ? 'is-danger-confirm' : ''}
                          disabled={!ready || Boolean(busyKey)}
                          onClick={() => void revoke(device)}
                        >
                          {busyKey === `revoke:${device.id}` ? '吊销中…' : confirmRevokeId === device.id ? '确认吊销' : '吊销'}
                        </button>
                      )}
                      {confirmRevokeId === device.id && <button type="button" disabled={Boolean(busyKey)} onClick={() => setConfirmRevokeId('')}>取消</button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </AppDialog>,
    document.body,
  );
}

export default AssistantDeviceManager;
