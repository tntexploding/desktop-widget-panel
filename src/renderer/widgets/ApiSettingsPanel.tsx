import React from 'react';
import { WidgetSettings } from '../../shared/types';
import { MenuSection, MenuDivider, TextField, NumberField, ColorField, SelectField } from '../components/ContextMenu';

interface Props {
  settings: WidgetSettings;
  onChange: (settings: WidgetSettings) => void;
}

function ApiSettingsPanel({ settings, onChange }: Props) {
  const update = (patch: Partial<WidgetSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const updateStyle = (patch: Record<string, any>) => {
    onChange({ ...settings, style: { ...settings.style, ...patch } });
  };

  return (
    <>
      <MenuSection title="请求">
        <TextField
          label="API 地址"
          value={settings.url ?? ''}
          onChange={(v) => update({ url: v })}
          placeholder="https://api.example.com/data"
        />
        <SelectField
          label="请求方法"
          value={settings.method ?? 'GET'}
          onChange={(v) => update({ method: v })}
          options={[
            { value: 'GET', label: 'GET' },
            { value: 'POST', label: 'POST' },
          ]}
        />
        <TextField
          label="请求头"
          value={settings.headers ?? ''}
          onChange={(v) => update({ headers: v })}
          placeholder='{"Authorization": "Bearer ..."}'
        />
        {settings.method === 'POST' && (
          <TextField
            label="请求体"
            value={settings.body ?? ''}
            onChange={(v) => update({ body: v })}
            placeholder='{"key": "value"}'
          />
        )}
        <NumberField
          label="刷新间隔"
          value={Math.round((settings.interval ?? 30000) / 1000)}
          onChange={(v) => update({ interval: v * 1000 })}
          min={5}
          max={3600}
          step={5}
          unit="s"
        />
      </MenuSection>
      <MenuDivider />
      <MenuSection title="数据">
        <TextField
          label="数据路径"
          value={settings.dataPath ?? ''}
          onChange={(v) => update({ dataPath: v })}
          placeholder="data.result（留空取根对象）"
        />
        <TextField
          label="显示字段"
          value={(settings.displayFields ?? []).join(', ')}
          onChange={(v) => update({ displayFields: v.split(',').map((s: string) => s.trim()).filter(Boolean) })}
          placeholder="字段名, 逗号分隔"
        />
        <TextField
          label="字段别名"
          value={settings.fieldLabels ?? ''}
          onChange={(v) => update({ fieldLabels: v })}
          placeholder="temp:温度, humidity:湿度"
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

export default ApiSettingsPanel;