import React from 'react';
import { WidgetSettings } from '../../shared/types';
import { MenuSection, MenuDivider, ToggleField, NumberField, ColorField } from '../components/ContextMenu';

interface Props {
  settings: WidgetSettings;
  onChange: (settings: WidgetSettings) => void;
}

function ClockSettingsPanel({ settings, onChange }: Props) {
  const update = (patch: Partial<WidgetSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const updateStyle = (patch: Record<string, any>) => {
    onChange({ ...settings, style: { ...settings.style, ...patch } });
  };

  return (
    <>
      <MenuSection title="显示">
        <ToggleField
          label="24 小时制"
          value={!(settings.hour12 ?? false)}
          onChange={(v) => update({ hour12: !v })}
        />
        <ToggleField
          label="显示日期"
          value={settings.showDate ?? true}
          onChange={(v) => update({ showDate: v })}
        />
        <ToggleField
          label="显示秒"
          value={settings.showSeconds ?? true}
          onChange={(v) => update({ showSeconds: v })}
        />
      </MenuSection>
      <MenuDivider />
      <MenuSection title="样式">
        <NumberField
          label="字体大小"
          value={settings.style?.fontSize ?? 34}
          onChange={(v) => updateStyle({ fontSize: v })}
          min={16}
          max={72}
          step={2}
          unit="px"
        />
        <ColorField
          label="强调色"
          value={settings.style?.accentColor ?? '#00d4ff'}
          onChange={(v) => updateStyle({ accentColor: v })}
        />
        <ColorField
          label="文字颜色"
          value={settings.style?.fontColor ?? '#4a9ece'}
          onChange={(v) => updateStyle({ fontColor: v })}
        />
      </MenuSection>
    </>
  );
}

export default ClockSettingsPanel;