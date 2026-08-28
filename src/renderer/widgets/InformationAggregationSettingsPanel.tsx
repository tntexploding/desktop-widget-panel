import React from 'react';
import type { WidgetSettings } from '../../shared/types';
import { ColorField, MenuDivider, MenuSection, NumberField, ToggleField } from '../components/ContextMenu';

interface Props {
  settings: WidgetSettings;
  onChange: (settings: WidgetSettings) => void;
}

function InformationAggregationSettingsPanel({ settings, onChange }: Props) {
  const updateStyle = (patch: Record<string, unknown>) => {
    onChange({ ...settings, style: { ...settings.style, ...patch } });
  };

  return (
    <>
      <MenuSection title="主题显示">
        <NumberField
          label="主题条数"
          value={settings.topicCount ?? 6}
          onChange={(value) => onChange({ ...settings, topicCount: value })}
          min={1}
          max={12}
        />
        <NumberField
          label="最低兴趣分"
          value={settings.minimumScore ?? 20}
          onChange={(value) => onChange({ ...settings, minimumScore: value })}
          min={0}
          max={100}
          step={5}
        />
        <ToggleField
          label="显示摘要"
          value={settings.showSummary !== false}
          onChange={(value) => onChange({ ...settings, showSummary: value })}
        />
        <ToggleField
          label="显示已忽略"
          value={Boolean(settings.showIgnored)}
          onChange={(value) => onChange({ ...settings, showIgnored: value })}
        />
      </MenuSection>
      <MenuDivider />
      <MenuSection title="样式">
        <ColorField
          label="强调色"
          value={settings.style?.accentColor ?? '#00d4ff'}
          onChange={(value) => updateStyle({ accentColor: value })}
        />
      </MenuSection>
    </>
  );
}

export default InformationAggregationSettingsPanel;
