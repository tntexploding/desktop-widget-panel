import React from 'react';
import type { AssistantDeviceCredential } from '../../shared/types';

interface AssistantDeviceCredentialPanelProps {
  credential: AssistantDeviceCredential;
  deviceName: string;
  endpoint?: string;
  busy: boolean;
  onCopy: () => void;
  onDismiss: () => void;
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

function AssistantDeviceCredentialPanel({
  credential,
  deviceName,
  endpoint,
  busy,
  onCopy,
  onDismiss,
}: AssistantDeviceCredentialPanelProps) {
  return (
    <section className="assistant-device-credential" aria-labelledby="assistant-device-credential-title">
      <div className="assistant-device-credential-heading">
        <div>
          <span>CREDENTIAL / ONE-TIME</span>
          <h3 id="assistant-device-credential-title">保存“{deviceName}”的设备凭据</h3>
        </div>
        <strong>仅显示本次</strong>
      </div>
      <p>关闭此区域后，DesktopConsole 无法恢复该令牌。若遗失，请为设备重新签发；旧令牌会立即失效。</p>
      <dl>
        <div><dt>中继地址</dt><dd>{endpoint || '未提供'}</dd></div>
        <div><dt>有效期至</dt><dd>{formatDateTime(credential.expiresAt)}</dd></div>
      </dl>
      <label htmlFor="assistant-device-token">设备读取令牌</label>
      <textarea id="assistant-device-token" readOnly spellCheck={false} value={credential.token} rows={3} />
      <div className="assistant-device-credential-actions">
        <button type="button" className="is-primary" disabled={busy} onClick={onCopy}>{busy ? '复制中…' : '复制令牌'}</button>
        <button type="button" onClick={onDismiss}>我已安全保存</button>
      </div>
    </section>
  );
}

export default AssistantDeviceCredentialPanel;
