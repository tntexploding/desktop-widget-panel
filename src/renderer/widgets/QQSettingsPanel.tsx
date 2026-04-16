import React from 'react';
import { WidgetSettings } from '../../shared/types';
import { MenuSection, MenuDivider, TextField, NumberField, SelectField, ColorField } from '../components/ContextMenu';

interface Props {
  settings: WidgetSettings;
  onChange: (settings: WidgetSettings) => void;
}

function QQSettingsPanel({ settings, onChange }: Props) {
  const update = (patch: Partial<WidgetSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const updateStyle = (patch: Record<string, any>) => {
    onChange({ ...settings, style: { ...settings.style, ...patch } });
  };

  return (
    <>
      <MenuSection title="连接">
        <TextField
          label="NapCat 地址"
          value={settings.napcatApiUrl ?? 'http://127.0.0.1:5800'}
          onChange={(v) => update({ napcatApiUrl: v })}
          placeholder="http://127.0.0.1:5800"
        />
      </MenuSection>
      <MenuDivider />
      <MenuSection title="目标">
        <SelectField
          label="类型"
          value={settings.targetType ?? 'group'}
          onChange={(v) => update({ targetType: v })}
          options={[
            { value: 'group', label: '群聊' },
            { value: 'private', label: '好友' },
          ]}
        />
        <TextField
          label={settings.targetType === 'private' ? 'QQ 号' : '群号'}
          value={settings.targetId ?? ''}
          onChange={(v) => update({ targetId: v })}
          placeholder={settings.targetType === 'private' ? '好友 QQ 号' : '群号'}
        />
        <NumberField
          label="显示条数"
          value={settings.messageCount ?? 5}
          onChange={(v) => update({ messageCount: v })}
          min={1}
          max={20}
          step={1}
        />
      </MenuSection>
      <MenuDivider />
      <MenuSection title="样式">
        <ColorField
          label="强调色"
          value={settings.style?.accentColor ?? '#00d4ff'}
          onChange={(v) => updateStyle({ accentColor: v })}
        />
      </MenuSection>
    </>
  );
}

export default QQSettingsPanel;