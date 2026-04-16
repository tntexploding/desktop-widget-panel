import React from 'react';
import { WidgetSettings } from '../../shared/types';
import { MenuSection, MenuDivider, TextField, ColorField, NumberField, SelectField, ToggleField } from '../components/ContextMenu';

interface Props {
  title: string;
  onTitleChange: (title: string) => void;
  settings: WidgetSettings;
  onStyleChange: (settings: WidgetSettings) => void;
}

function CommonSettingsPanel({ title, onTitleChange, settings, onStyleChange }: Props) {
  const updateStyle = (patch: Record<string, any>) => {
    onStyleChange({ ...settings, style: { ...settings.style, ...patch } });
  };

  return (
    <>
    <MenuSection title="通用">
      <TextField
        label="标题"
        value={title}
        onChange={onTitleChange}
        placeholder="磁贴标题"
      />
      <ColorField
        label="背景色"
        value={settings.style?.bgColor ?? '#000c18'}
        onChange={(v) => updateStyle({ bgColor: v })}
      />
      <NumberField
        label="背景透明度"
        value={Math.round((settings.style?.bgOpacity ?? 0.85) * 100)}
        onChange={(v) => updateStyle({ bgOpacity: v / 100 })}
        min={0}
        max={100}
        step={5}
        unit="%"
      />
      <TextField
        label="背景图片"
        value={settings.style?.bgImage ?? ''}
        onChange={(v) => updateStyle({ bgImage: v })}
        placeholder="URL 或本地路径"
      />
      {settings.style?.bgImage && (
        <SelectField
          label="图片填充"
          value={settings.style?.bgImageFit ?? 'cover'}
          onChange={(v) => updateStyle({ bgImageFit: v })}
          options={[
            { value: 'cover', label: '覆盖' },
            { value: 'contain', label: '适应' },
            { value: 'fill', label: '拉伸' },
          ]}
        />
      )}
      <ColorField
        label="边框色"
        value={settings.style?.borderColor ?? '#0078c8'}
        onChange={(v) => updateStyle({ borderColor: v })}
      />
    </MenuSection>
    <MenuDivider />
    <MenuSection title="发光">
      <ToggleField
        label="启用发光"
        value={settings.style?.glowEnabled ?? false}
        onChange={(v) => updateStyle({ glowEnabled: v })}
      />
      {settings.style?.glowEnabled && (
        <>
          <ColorField
            label="光色"
            value={settings.style?.glowColor ?? '#00b4ff'}
            onChange={(v) => updateStyle({ glowColor: v })}
          />
          <NumberField
            label="光强度"
            value={Math.round((settings.style?.glowIntensity ?? 0.4) * 100)}
            onChange={(v) => updateStyle({ glowIntensity: v / 100 })}
            min={5}
            max={100}
            step={5}
            unit="%"
          />
        </>
      )}
    </MenuSection>
    </>
  );
}

export default CommonSettingsPanel;