import React from 'react';
import type { WidgetSettings } from '../../shared/types';
import { ColorField, MenuDivider, MenuSection, NumberField } from '../components/ContextMenu';

interface Props {
  settings: WidgetSettings;
  onChange: (settings: WidgetSettings) => void;
}

function AgendaSettingsPanel({ settings, onChange }: Props) {
  const updateStyle = (patch: Record<string, unknown>) => {
    onChange({ ...settings, style: { ...settings.style, ...patch } });
  };

  return (
    <>
      <MenuSection title="显示">
        <NumberField
          label="后续条数"
          value={settings.upcomingCount ?? 4}
          onChange={(value) => onChange({ ...settings, upcomingCount: value })}
          min={1}
          max={8}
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

export default AgendaSettingsPanel;
