import React, { useEffect, useState } from 'react';
import type {
  AssistantBriefRelayState,
  AssistantBriefRelayStatus,
  AssistantBriefSnapshotOptions,
} from '../../shared/types';

const STATE_LABELS: Record<AssistantBriefRelayState, string> = {
  disabled: '未启用',
  unconfigured: '等待配置',
  ready: '可手动发布',
  publishing: '正在发布',
  queued: '失败快照已留在本机',
  published: '已同步',
};

function endpointLabel(endpoint?: string): string {
  if (!endpoint) return 'NO ENDPOINT';
  try {
    const parsed = new URL(endpoint);
    return `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`;
  } catch {
    return 'INVALID ENDPOINT';
  }
}

function AssistantBriefRelayControl({
  options,
  onManageDevices,
}: {
  options: AssistantBriefSnapshotOptions;
  onManageDevices: () => void;
}) {
  const [status, setStatus] = useState<AssistantBriefRelayStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState('');

  useEffect(() => {
    let active = true;
    if (!window.electronAPI?.getAssistantBriefRelayStatus) return undefined;
    void window.electronAPI.getAssistantBriefRelayStatus()
      .then((nextStatus) => {
        if (!active) return;
        setStatus(nextStatus);
        setLocalError('');
      })
      .catch((error: any) => { if (active) setLocalError(error?.message || '读取设备中继状态失败'); });
    const unsubscribe = window.electronAPI.onAssistantBriefRelayStatus?.((nextStatus) => {
      if (!active) return;
      setStatus(nextStatus);
      setLocalError('');
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const publish = async () => {
    if (!window.electronAPI?.publishAssistantBriefSnapshot || busy) return;
    setBusy(true);
    setLocalError('');
    try {
      const result = await window.electronAPI.publishAssistantBriefSnapshot(options);
      setStatus(result.status);
      if (!result.success) setLocalError(result.error || '发布失败');
    } catch (error: any) {
      setLocalError(error?.message || '发布设备简报失败');
    } finally {
      setBusy(false);
    }
  };

  const state = status?.state || 'disabled';
  const unavailable = !status?.enabled || !status.configured;
  const publishedLabel = !status
    ? '正在读取状态'
    : status.state === 'published' && status.revision
    ? `${STATE_LABELS.published} · R${status.revision}`
    : STATE_LABELS[state];
  const buttonLabel = busy || state === 'publishing'
    ? '发布中'
    : state === 'queued'
      ? '重新发布'
      : state === 'published'
        ? '再次发布'
        : '发布到设备';
  const error = localError || status?.error || '';

  return (
    <div className={`assistant-brief-relay relay-${state}`} aria-busy={busy || state === 'publishing'}>
      <span className="assistant-brief-relay-indicator" aria-hidden="true" />
      <div className="assistant-brief-relay-copy">
        <strong>DEVICE RELAY</strong>
        <span role="status">{publishedLabel}</span>
      </div>
      <small title={status?.endpoint || ''}>{endpointLabel(status?.endpoint)}</small>
      {error && <em role="alert" title={error}>{error}</em>}
      <button type="button" title="注册、重签或吊销设备读取凭据" onClick={onManageDevices}>设备</button>
      <button
        type="button"
        disabled={unavailable || busy || state === 'publishing'}
        title={unavailable ? '请先在配置诊断的“设备”分区启用并配置中继' : '生成并上传最新简报；内容包含个人日程和显示标题'}
        onClick={() => void publish()}
      >
        {buttonLabel}
      </button>
    </div>
  );
}

export default AssistantBriefRelayControl;
