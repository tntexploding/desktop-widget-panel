import React from 'react';
import type { WidgetSettings } from '../../shared/types';
import { MenuSection, ToggleField } from '../components/ContextMenu';

function ConfigurationCenterSettingsPanel({ settings, onChange }: {
  settings: WidgetSettings;
  onChange: (settings: WidgetSettings) => void;
}) {
  return (
    <MenuSection title="诊断显示">
      <ToggleField
        label="显示通过项"
        value={settings.showPassed !== false}
        onChange={(showPassed) => onChange({ ...settings, showPassed })}
      />
    </MenuSection>
  );
}

export default ConfigurationCenterSettingsPanel;
