import React from 'react';
import type { PersonalConfigDraft } from '../../shared/types';
import { ConfigNumberField, ConfigTextArea, ConfigToggle } from './ConfigurationFormControls';

type AggregationDraft = PersonalConfigDraft['informationAggregation'];

function splitValues(value: string): string[] {
  return [...new Set(value.split(/[，,\n]/).map((item) => item.trim()).filter(Boolean))];
}

function groupsToText(groups: AggregationDraft['groups']): string {
  return groups.map((group) => `${group.id} | ${group.name} | ${group.priority} | ${group.enabled ? '启用' : '停用'}`).join('\n');
}

function parseGroups(value: string): AggregationDraft['groups'] {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const [id = '', name = '', priority = '1', enabled = '启用'] = line.split(/[|｜]/).map((item) => item.trim());
    return {
      id,
      name: name || `群 ${id}`,
      priority: Math.min(5, Math.max(0.5, Number(priority) || 1)),
      enabled: !/^(?:停用|false|0|off)$/i.test(enabled),
    };
  });
}

function AggregationConfigEditor({ value, onChange }: { value: AggregationDraft; onChange: (value: AggregationDraft) => void }) {
  const update = (patch: Partial<AggregationDraft>) => onChange({ ...value, ...patch });
  const updateInterests = (patch: Partial<AggregationDraft['interests']>) => update({
    interests: { ...value.interests, ...patch },
  });
  return (
    <div className="configuration-editor-section">
      <ConfigToggle
        label="启用 QQ 群信息聚合"
        hint="未填写群号时不会连接 QQ"
        checked={value.enabled}
        onChange={(enabled) => update({ enabled })}
      />
      <ConfigTextArea
        label="关注群"
        value={groupsToText(value.groups)}
        onChange={(text) => update({ groups: parseGroups(text) })}
        rows={4}
        placeholder="群号 | 名称 | 优先级 1–5 | 启用"
        hint="每行一个群；可等真实接入时再填写。"
      />
      <div className="configuration-form-grid">
        <ConfigNumberField label="同步间隔" value={Math.round(value.pollIntervalMs / 1000)} min={15} max={600} unit="秒" onChange={(seconds) => update({ pollIntervalMs: seconds * 1000 })} />
        <ConfigNumberField label="主题时间窗" value={value.topicWindowMinutes} min={10} max={1440} unit="分钟" onChange={(topicWindowMinutes) => update({ topicWindowMinutes })} />
        <ConfigNumberField label="消息保留" value={value.retentionDays} min={1} max={90} unit="天" onChange={(retentionDays) => update({ retentionDays })} />
        <ConfigNumberField label="每群历史" value={value.historyCountPerGroup} min={10} max={200} unit="条" onChange={(historyCountPerGroup) => update({ historyCountPerGroup })} />
      </div>
      <ConfigTextArea label="感兴趣关键词" value={value.interests.positiveKeywords.join('，')} onChange={(text) => updateInterests({ positiveKeywords: splitValues(text) })} placeholder="课程，Codex，编程" />
      <ConfigTextArea label="通知关键词" value={value.interests.announcementKeywords.join('，')} onChange={(text) => updateInterests({ announcementKeywords: splitValues(text) })} placeholder="通知，截止，调整" />
      <ConfigTextArea label="降权关键词" value={value.interests.negativeKeywords.join('，')} onChange={(text) => updateInterests({ negativeKeywords: splitValues(text) })} placeholder="广告，拼单" />
    </div>
  );
}

export default AggregationConfigEditor;
