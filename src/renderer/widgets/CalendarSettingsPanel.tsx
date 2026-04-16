import React from 'react';
import { WidgetSettings } from '../../shared/types';
import { MenuSection, MenuDivider, ColorField, TextField } from '../components/ContextMenu';

interface Props {
  settings: WidgetSettings;
  onChange: (settings: WidgetSettings) => void;
}

function CalendarSettingsPanel({ settings, onChange }: Props) {
  const updateStyle = (patch: Record<string, any>) => {
    onChange({ ...settings, style: { ...settings.style, ...patch } });
  };

  return (
    <>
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

export default CalendarSettingsPanel;