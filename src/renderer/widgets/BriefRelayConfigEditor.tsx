import React from 'react';
import type { PersonalConfigDraft } from '../../shared/types';
import { ConfigNumberField, ConfigTextField, ConfigToggle } from './ConfigurationFormControls';

type BriefRelayDraft = PersonalConfigDraft['briefRelay'];

function BriefRelayConfigEditor({ value, onChange }: {
  value: BriefRelayDraft;
  onChange: (value: BriefRelayDraft) => void;
}) {
  const update = <K extends keyof BriefRelayDraft>(key: K, next: BriefRelayDraft[K]) => {
    onChange({ ...value, [key]: next });
  };

  const updateAutoSync = <K extends keyof BriefRelayDraft['autoSync']>(
    key: K,
    next: BriefRelayDraft['autoSync'][K],
  ) => {
    onChange({ ...value, autoSync: { ...value.autoSync, [key]: next } });
  };

  return (
    <section className="configuration-editor-section" aria-labelledby="brief-relay-config-title">
      <div>
        <h3 id="brief-relay-config-title" className="configuration-subtitle">设备简报中继</h3>
        <p className="configuration-explanation">
          只发布 display-safe-v1 简报，但其中仍有个人日程、地点、用户标题和可能源自群消息的主题标题。后台自动同步默认关闭，只有明确启用后才会联网。
        </p>
      </div>
      <ConfigToggle
        label="启用设备简报发布"
        hint="允许手动发布并管理设备；失败快照只保留最新一份。"
        checked={value.enabled}
        onChange={(enabled) => update('enabled', enabled)}
      />
      <ConfigToggle
        label="允许后台自动同步"
        hint="默认关闭；仅在显示内容变化时上传，失败采用有上限的指数退避。"
        checked={value.autoSync.enabled}
        onChange={(enabled) => updateAutoSync('enabled', enabled)}
      />
      {value.autoSync.enabled && (
        <div className="configuration-form-grid">
          <ConfigNumberField
            label="内容检查间隔"
            hint="仅检查本地语义变化；无变化不会发送网络请求。"
            value={Math.round(value.autoSync.checkIntervalMs / 1000)}
            min={30}
            max={900}
            step={30}
            unit="秒"
            onChange={(seconds) => updateAutoSync('checkIntervalMs', seconds * 1000)}
          />
          <ConfigToggle
            label="电池供电时暂停"
            hint="建议保持开启；网络离线时始终自动延后。"
            checked={value.autoSync.pauseOnBattery}
            onChange={(pauseOnBattery) => updateAutoSync('pauseOnBattery', pauseOnBattery)}
          />
        </div>
      )}
      <div className="configuration-form-grid">
        <ConfigTextField
          label="中继基础地址"
          hint="远程服务器必须使用 HTTPS；本机联调允许 http://127.0.0.1:8787。"
          value={value.endpoint}
          placeholder="https://brief.example.com"
          onChange={(endpoint) => update('endpoint', endpoint)}
        />
        <ConfigTextField
          label="管理 / 写入令牌"
          hint={value.writeTokenConfigured ? '当前已有令牌；留空会保持原值。输入新值可轮换。' : '至少 32 个字符；供 Windows 发布简报和管理设备使用。'}
          value={value.writeToken}
          placeholder={value.writeTokenConfigured ? '已配置（留空保持）' : '粘贴 BRIEF_RELAY_WRITE_TOKEN'}
          type="password"
          autoComplete="new-password"
          onChange={(writeToken) => update('writeToken', writeToken)}
        />
        <ConfigNumberField
          label="请求超时"
          hint="弱网环境可适当调高。"
          value={value.requestTimeoutMs}
          min={3000}
          max={60000}
          step={1000}
          unit="ms"
          onChange={(requestTimeoutMs) => update('requestTimeoutMs', requestTimeoutMs)}
        />
      </div>
    </section>
  );
}

export default BriefRelayConfigEditor;
