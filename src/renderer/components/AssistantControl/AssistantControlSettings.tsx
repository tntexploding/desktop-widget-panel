import React, { useEffect, useState } from 'react';
import { ASSISTANT_GLOBAL_SHORTCUT_OPTIONS } from '../../../shared/types';
import type { AssistantControlSnapshot, UpdateAssistantControlSettingsRequest } from '../../../shared/types';

interface AssistantControlSettingsProps {
  snapshot: AssistantControlSnapshot;
  busy: boolean;
  onUpdate: (patch: UpdateAssistantControlSettingsRequest) => Promise<boolean>;
}

function SettingToggle({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="assistant-setting-toggle">
      <span><strong>{label}</strong><small>{description}</small></span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

function AssistantControlSettings({ snapshot, busy, onUpdate }: AssistantControlSettingsProps) {
  const { reminders, quickActions, globalShortcut } = snapshot.settings;
  const [codexTarget, setCodexTarget] = useState(quickActions.codexTarget);
  const [entertainmentUrl, setEntertainmentUrl] = useState(quickActions.entertainmentUrl);
  const [quietStart, setQuietStart] = useState(reminders.quietHoursStart);
  const [quietEnd, setQuietEnd] = useState(reminders.quietHoursEnd);

  useEffect(() => {
    setCodexTarget(quickActions.codexTarget);
    setEntertainmentUrl(quickActions.entertainmentUrl);
    setQuietStart(reminders.quietHoursStart);
    setQuietEnd(reminders.quietHoursEnd);
  }, [quickActions.codexTarget, quickActions.entertainmentUrl, reminders.quietHoursStart, reminders.quietHoursEnd]);

  const pickCodex = async () => {
    const result = await window.electronAPI?.pickFile?.();
    if (!result?.success || result.cancelled || !result.filePath) return;
    setCodexTarget(result.filePath);
    await onUpdate({ quickActions: { codexTarget: result.filePath } });
  };

  const saveQuietHours = async () => {
    await onUpdate({ reminders: { quietHoursStart: quietStart, quietHoursEnd: quietEnd } });
  };

  const saveTargets = async () => {
    await onUpdate({ quickActions: { codexTarget, entertainmentUrl } });
  };

  return (
    <details className="assistant-settings">
      <summary>
        <span><strong>提醒与入口设置</strong><small>静默时段、全局入口和个人启动目标</small></span>
        <span aria-hidden="true">⌄</span>
      </summary>
      <div className="assistant-settings-grid">
        <section aria-labelledby="assistant-reminder-settings-title">
          <h4 id="assistant-reminder-settings-title">主动提醒</h4>
          <SettingToggle
            label="启用主动提醒"
            description="后台驻留时也会检查日程与行动"
            checked={reminders.enabled}
            disabled={busy}
            onChange={(checked) => void onUpdate({ reminders: { enabled: checked } })}
          />
          <SettingToggle
            label="日程提醒"
            description="下一节课和手动日程"
            checked={reminders.agendaEnabled}
            disabled={busy || !reminders.enabled}
            onChange={(checked) => void onUpdate({ reminders: { agendaEnabled: checked } })}
          />
          <label className="assistant-setting-field">
            <span>日程提前</span>
            <select
              value={reminders.agendaLeadMinutes}
              disabled={busy || !reminders.enabled || !reminders.agendaEnabled}
              onChange={(event) => void onUpdate({ reminders: { agendaLeadMinutes: Number(event.target.value) } })}
            >
              {[0, 5, 10, 15, 30, 60].map((value) => <option key={value} value={value}>{value} 分钟</option>)}
            </select>
          </label>
          <SettingToggle
            label="行动提醒"
            description="只提醒设置了时间的待处理事项"
            checked={reminders.actionsEnabled}
            disabled={busy || !reminders.enabled}
            onChange={(checked) => void onUpdate({ reminders: { actionsEnabled: checked } })}
          />
          <label className="assistant-setting-field">
            <span>行动提前</span>
            <select
              value={reminders.actionLeadMinutes}
              disabled={busy || !reminders.enabled || !reminders.actionsEnabled}
              onChange={(event) => void onUpdate({ reminders: { actionLeadMinutes: Number(event.target.value) } })}
            >
              {[0, 10, 15, 30, 60, 120, 1440].map((value) => <option key={value} value={value}>{value >= 1440 ? '1 天' : `${value} 分钟`}</option>)}
            </select>
          </label>
        </section>

        <section aria-labelledby="assistant-quiet-settings-title">
          <h4 id="assistant-quiet-settings-title">静默时段</h4>
          <SettingToggle
            label="启用静默时段"
            description="静默期间不弹出通知，结束后仍有效的提醒会补发"
            checked={reminders.quietHoursEnabled}
            disabled={busy || !reminders.enabled}
            onChange={(checked) => void onUpdate({ reminders: { quietHoursEnabled: checked } })}
          />
          <div className="assistant-time-fields">
            <label><span>开始</span><input type="time" value={quietStart} disabled={busy} onChange={(event) => setQuietStart(event.target.value)} /></label>
            <label><span>结束</span><input type="time" value={quietEnd} disabled={busy} onChange={(event) => setQuietEnd(event.target.value)} /></label>
          </div>
          <button type="button" disabled={busy || quietStart === reminders.quietHoursStart && quietEnd === reminders.quietHoursEnd} onClick={() => void saveQuietHours()}>
            保存静默时间
          </button>
          <label className="assistant-setting-field">
            <span>默认稍后提醒</span>
            <select
              value={reminders.defaultSnoozeMinutes}
              disabled={busy}
              onChange={(event) => void onUpdate({ reminders: { defaultSnoozeMinutes: Number(event.target.value) } })}
            >
              {[5, 10, 15, 30, 60, 120].map((value) => <option key={value} value={value}>{value} 分钟</option>)}
            </select>
          </label>
        </section>

        <section className="assistant-shortcut-settings" aria-labelledby="assistant-shortcut-settings-title">
          <h4 id="assistant-shortcut-settings-title">全局快速入口</h4>
          <SettingToggle
            label="启用助手快捷键"
            description="在其他应用中也能唤起面板并聚焦快速记录"
            checked={globalShortcut.enabled}
            disabled={busy}
            onChange={(checked) => void onUpdate({ globalShortcut: { enabled: checked } })}
          />
          <label className="assistant-setting-field">
            <span>快捷键组合</span>
            <select
              value={globalShortcut.accelerator}
              disabled={busy || !globalShortcut.enabled}
              onChange={(event) => void onUpdate({ globalShortcut: { accelerator: event.target.value as typeof globalShortcut.accelerator } })}
            >
              {ASSISTANT_GLOBAL_SHORTCUT_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <p>若组合被其他程序占用，当前设置会保留，并在状态区明确提示注册失败。</p>
        </section>

        <section className="assistant-target-settings" aria-labelledby="assistant-target-settings-title">
          <h4 id="assistant-target-settings-title">个人快捷入口</h4>
          <label>
            <span>Codex 程序或快捷方式</span>
            <div><input type="text" value={codexTarget} placeholder="留空时自动识别" onChange={(event) => setCodexTarget(event.target.value)} /><button type="button" disabled={busy} onClick={() => void pickCodex()}>选择</button></div>
          </label>
          <button type="button" disabled={busy || !codexTarget} onClick={() => { setCodexTarget(''); void onUpdate({ quickActions: { codexTarget: '' } }); }}>恢复自动识别</button>
          <label>
            <span>娱乐入口</span>
            <input type="url" value={entertainmentUrl} onChange={(event) => setEntertainmentUrl(event.target.value)} />
          </label>
          <button
            type="button"
            className="assistant-primary-action"
            disabled={busy || codexTarget === quickActions.codexTarget && entertainmentUrl === quickActions.entertainmentUrl}
            onClick={() => void saveTargets()}
          >
            保存快捷入口
          </button>
        </section>
      </div>
    </details>
  );
}

export default AssistantControlSettings;
