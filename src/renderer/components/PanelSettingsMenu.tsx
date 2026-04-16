import React from 'react';
import { PanelSettings } from '../../shared/types';
import {
  MenuSection,
  MenuDivider,
  ToggleField,
  NumberField,
  ColorField,
  TextField,
  SelectField,
} from './ContextMenu';

interface Props {
  settings: PanelSettings;
  onChange: (settings: PanelSettings) => void;
}

function PanelSettingsMenu({ settings, onChange }: Props) {
  const update = (patch: Partial<PanelSettings>) => {
    const next = { ...settings, ...patch };
    // 切换到图片模式时自动调整
    if (patch.bgMode === 'image' && settings.bgMode !== 'image') {
      next.gridOpacity = 0;
    }
    // 切换回网格模式时恢复
    if (patch.bgMode === 'grid' && settings.bgMode !== 'grid') {
      next.gridOpacity = 0.12;
    }
    onChange(next);
  };

  const isImageMode = settings.bgMode === 'image';

  return (
    <>
      <MenuSection title="背景模式">
        <SelectField
          label="模式"
          value={settings.bgMode}
          onChange={(v) => update({ bgMode: v as 'grid' | 'image' })}
          options={[
            { value: 'grid', label: '网格' },
            { value: 'image', label: '图片' },
          ]}
        />
      </MenuSection>

      {isImageMode ? (
        <>
          <MenuDivider />
          <MenuSection title="背景图片">
            <TextField
              label="图片路径"
              value={settings.bgImage ?? ''}
              onChange={(v) => update({ bgImage: v })}
              placeholder="URL 或本地路径"
            />
            <SelectField
              label="填充方式"
              value={settings.bgImageFit ?? 'cover'}
              onChange={(v) => update({ bgImageFit: v as 'cover' | 'contain' | 'fill' })}
              options={[
                { value: 'cover', label: '覆盖' },
                { value: 'contain', label: '适应' },
                { value: 'fill', label: '拉伸' },
              ]}
            />
            <NumberField
              label="磁贴透明度"
              value={Math.round((settings.widgetOpacityInImageMode ?? 0.6) * 100)}
              onChange={(v) => update({ widgetOpacityInImageMode: v / 100 })}
              min={10}
              max={100}
              step={5}
              unit="%"
            />
          </MenuSection>
        </>
      ) : (
        <>
          <MenuDivider />
          <MenuSection title="网格">
            <ColorField
              label="网格颜色"
              value={settings.gridColor ?? '#0078c8'}
              onChange={(v) => update({ gridColor: v })}
            />
            <NumberField
              label="网格透明度"
              value={Math.round((settings.gridOpacity ?? 0.12) * 100)}
              onChange={(v) => update({ gridOpacity: v / 100 })}
              min={0}
              max={100}
              step={2}
              unit="%"
            />
            <NumberField
              label="网格线宽"
              value={settings.gridLineWidth ?? 1.5}
              onChange={(v) => update({ gridLineWidth: v })}
              min={0.5}
              max={5}
              step={0.5}
            />
          </MenuSection>
          <MenuDivider />
          <MenuSection title="面板背景">
            <ColorField
              label="背景色"
              value={settings.panelBgColor ?? '#000c18'}
              onChange={(v) => update({ panelBgColor: v })}
            />
            <NumberField
              label="背景透明度"
              value={Math.round((settings.panelBgOpacity ?? 0.97) * 100)}
              onChange={(v) => update({ panelBgOpacity: v / 100 })}
              min={0}
              max={100}
              step={2}
              unit="%"
            />
          </MenuSection>
        </>
      )}
    </>
  );
}

export default PanelSettingsMenu;