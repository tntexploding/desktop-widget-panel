import React from 'react';
import type { PersonalConfigDraft } from '../../shared/types';
import { ConfigNumberField, ConfigTextField, ConfigToggle } from './ConfigurationFormControls';

type QQDraft = PersonalConfigDraft['qqRuntime'];

function QQConfigEditor({ value, onChange }: { value: QQDraft; onChange: (value: QQDraft) => void }) {
  const update = (patch: Partial<QQDraft>) => onChange({ ...value, ...patch });
  const updatePersonal = (patch: Partial<QQDraft['personalQQ']>) => update({ personalQQ: { ...value.personalQQ, ...patch } });
  const updateNapCat = (patch: Partial<QQDraft['napCat']>) => update({ napCat: { ...value.napCat, ...patch } });
  const updateAstrBot = (patch: Partial<QQDraft['astrBot']>) => update({ astrBot: { ...value.astrBot, ...patch } });
  return (
    <div className="configuration-editor-section">
      <ConfigToggle label="启用 QQ 运行态管理" hint="保存不会启动或关闭任何进程" checked={value.enabled} onChange={(enabled) => update({ enabled })} />
      <ConfigToggle label="Bot 失败时回到个人 QQ" checked={value.rollbackToPersonalOnBotFailure} onChange={(rollbackToPersonalOnBotFailure) => update({ rollbackToPersonalOnBotFailure })} />
      <div className="configuration-subtitle">个人 QQ</div>
      <ConfigTextField label="QQ.exe" value={value.personalQQ.executable} onChange={(executable) => updatePersonal({ executable })} />
      <ConfigTextField label="进程根目录" value={value.personalQQ.processRoot} onChange={(processRoot) => updatePersonal({ processRoot })} />
      <div className="configuration-subtitle">NapCat</div>
      <ConfigTextField label="启动器" value={value.napCat.launcherExecutable} onChange={(launcherExecutable) => updateNapCat({ launcherExecutable })} />
      <ConfigTextField label="安装目录" value={value.napCat.installRoot} onChange={(installRoot) => updateNapCat({ installRoot })} />
      <ConfigTextField label="快速登录脚本" value={value.napCat.quickLoginScript} onChange={(quickLoginScript) => updateNapCat({ quickLoginScript })} />
      <ConfigTextField label="OneBot 配置目录" value={value.napCat.configDir} onChange={(configDir) => updateNapCat({ configDir })} />
      <div className="configuration-subtitle">AstrBot</div>
      <ConfigTextField label="AstrBot.exe" value={value.astrBot.executable} onChange={(executable) => updateAstrBot({ executable })} />
      <ConfigTextField label="安装目录" value={value.astrBot.installRoot} onChange={(installRoot) => updateAstrBot({ installRoot })} />
      <div className="configuration-form-grid">
        <ConfigTextField label="健康检查主机" value={value.astrBot.healthHost} onChange={(healthHost) => updateAstrBot({ healthHost })} />
        <ConfigNumberField label="健康检查端口" value={value.astrBot.healthPort} min={1} max={65535} onChange={(healthPort) => updateAstrBot({ healthPort })} />
      </div>
      <ConfigToggle label="个人模式保留 AstrBot" checked={value.astrBot.keepRunningInPersonalMode} onChange={(keepRunningInPersonalMode) => updateAstrBot({ keepRunningInPersonalMode })} />
    </div>
  );
}

export default QQConfigEditor;
