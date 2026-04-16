import React from 'react';
import { WidgetSettings } from '../../shared/types';
import { MenuSection, MenuDivider, ToggleField, NumberField, ColorField } from '../components/ContextMenu';

interface Props {
  settings: WidgetSettings;
  onChange: (settings: WidgetSettings) => void;
}

function SystemSettingsPanel({ settings, onChange }: Props) {
  const update = (patch: Partial<WidgetSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const updateStyle = (patch: Record<string, any>) => {
    onChange({ ...settings, style: { ...settings.style, ...patch } });
  };

  return (
    <>
      <MenuSection title="显示">
        <NumberField
          label="圆环大小"
          value={settings.ringSize ?? 100}
          onChange={(v) => update({ ringSize: v })}
          min={60}
          max={200}
          step={10}
          unit="px"
        />
        <ToggleField
          label="显示网络"
          value={settings.showNetwork ?? true}
          onChange={(v) => update({ showNetwork: v })}
        />
        <ToggleField
          label="显示图例"
          value={settings.showLegend ?? true}
          onChange={(v) => update({ showLegend: v })}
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

export default SystemSettingsPanel;