import React, { useState, useCallback } from 'react';
import { WidgetSettings } from '../../shared/types';
import { MenuSection, MenuDivider, NumberField, TextField, SelectField, ColorField } from '../components/ContextMenu';
import type { LauncherItem, LauncherSettings } from './LauncherWidget';

interface Props {
  settings: WidgetSettings;
  onChange: (settings: WidgetSettings) => void;
}

function generateId(): string {
  return `lnk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function LauncherSettingsPanel({ settings, onChange }: Props) {
  const config = settings as Partial<LauncherSettings>;
  const items: LauncherItem[] = config.items || [];
  const [editingId, setEditingId] = useState<string | null>(null);

  const update = (patch: Partial<LauncherSettings>) => {
    onChange({ ...settings, ...patch });
  };

  const updateItems = (newItems: LauncherItem[]) => {
    update({ items: newItems });
  };

  const updateStyle = (patch: Record<string, any>) => {
    onChange({ ...settings, style: { ...settings.style, ...patch } });
  };

  // 通过文件选择器添加
  const handlePickFile = useCallback(async () => {
    if (!window.electronAPI?.pickFile) return;
    try {
      const result = await window.electronAPI.pickFile();
      if (!result.success || result.cancelled) return;
      const newItem: LauncherItem = {
        id: generateId(),
        label: result.name || 'Untitled',
        target: result.filePath,
        icon: result.dataUrl || '',
        iconType: 'auto',
        customIcon: '',
      };
      updateItems([...items, newItem]);
    } catch (e) {
      console.error('[Launcher] pick file error:', e);
    }
  }, [items, settings]);

  // 手动添加（URL 或路径）
  const handleAddManual = useCallback(() => {
    const newItem: LauncherItem = {
      id: generateId(),
      label: '新快捷方式',
      target: '',
      icon: '',
      iconType: 'auto',
      customIcon: '',
    };
    updateItems([...items, newItem]);
    setEditingId(newItem.id);
  }, [items, settings]);

  // 删除
  const handleDelete = useCallback((id: string) => {
    updateItems(items.filter((i) => i.id !== id));
    if (editingId === id) setEditingId(null);
  }, [items, editingId, settings]);

  // 更新单个 item
  const updateItem = useCallback((id: string, patch: Partial<LauncherItem>) => {
    updateItems(items.map((i) => i.id === id ? { ...i, ...patch } : i));
  }, [items, settings]);

  // 重新获取图标
  const refreshIcon = useCallback(async (item: LauncherItem) => {
    if (!window.electronAPI?.getFileInfo) return;
    if (/^https?:\/\//i.test(item.target)) return;
    try {
      const result = await window.electronAPI.getFileInfo(item.target);
      if (result.success) {
        updateItem(item.id, {
          icon: result.dataUrl || '',
          label: item.label === '新快捷方式' ? result.name : item.label,
        });
      }
    } catch { /* ignore */ }
  }, [items, settings]);

  // 移动顺序
  const moveItem = useCallback((id: string, dir: -1 | 1) => {
    const idx = items.findIndex((i) => i.id === id);
    if (idx < 0) return;
    const newIdx = idx + dir;
    if (newIdx < 0 || newIdx >= items.length) return;
    const copy = [...items];
    [copy[idx], copy[newIdx]] = [copy[newIdx], copy[idx]];
    updateItems(copy);
  }, [items, settings]);

  const editingItem = editingId ? items.find((i) => i.id === editingId) : null;

  return (
    <>
      <MenuSection title="快捷方式">
        <div style={{ display: 'flex', gap: '4px', marginBottom: '6px' }}>
          <button
            style={{
              flex: 1, padding: '5px 0', fontSize: '11px',
              background: 'rgba(0,180,255,0.1)', border: '1px solid rgba(0,180,255,0.3)',
              color: '#8ec8e8', borderRadius: '3px', cursor: 'pointer',
              fontFamily: "'Microsoft YaHei', sans-serif",
            }}
            onClick={handlePickFile}
          >
            📂 选择文件
          </button>
          <button
            style={{
              flex: 1, padding: '5px 0', fontSize: '11px',
              background: 'rgba(0,180,255,0.1)', border: '1px solid rgba(0,180,255,0.3)',
              color: '#8ec8e8', borderRadius: '3px', cursor: 'pointer',
              fontFamily: "'Microsoft YaHei', sans-serif",
            }}
            onClick={handleAddManual}
          >
            ＋ 手动添加
          </button>
        </div>

        {/* 列表 */}
        <div style={{ maxHeight: '180px', overflowY: 'auto' }}>
          {items.map((item, idx) => (
            <div
              key={item.id}
              style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                padding: '3px 4px', marginBottom: '2px',
                background: editingId === item.id ? 'rgba(0,180,255,0.1)' : 'transparent',
                borderRadius: '3px', cursor: 'pointer',
                fontSize: '11px', color: '#8ec8e8',
              }}
              onClick={() => setEditingId(editingId === item.id ? null : item.id)}
            >
              {item.icon ? (
                <img src={item.icon} alt="" style={{ width: 16, height: 16, objectFit: 'contain' }} />
              ) : (
                <span style={{ width: 16, textAlign: 'center' }}>{/^https?:\/\//i.test(item.target) ? '🌐' : '📄'}</span>
              )}
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {item.label}
              </span>
              <button
                style={{ background: 'none', border: 'none', color: '#3a6a8e', cursor: 'pointer', fontSize: '10px', padding: '0 2px' }}
                onClick={(e) => { e.stopPropagation(); moveItem(item.id, -1); }}
                title="上移"
              >▲</button>
              <button
                style={{ background: 'none', border: 'none', color: '#3a6a8e', cursor: 'pointer', fontSize: '10px', padding: '0 2px' }}
                onClick={(e) => { e.stopPropagation(); moveItem(item.id, 1); }}
                title="下移"
              >▼</button>
              <button
                style={{ background: 'none', border: 'none', color: '#ff4d4f', cursor: 'pointer', fontSize: '12px', padding: '0 2px' }}
                onClick={(e) => { e.stopPropagation(); handleDelete(item.id); }}
                title="删除"
              >✕</button>
            </div>
          ))}
          {items.length === 0 && (
            <div style={{ color: '#2a5a7e', fontSize: '11px', textAlign: 'center', padding: '8px 0' }}>
              暂无快捷方式
            </div>
          )}
        </div>
      </MenuSection>

      {/* 编辑选中项 */}
      {editingItem && (
        <>
          <MenuDivider />
          <MenuSection title={`编辑: ${editingItem.label}`}>
            <TextField
              label="名称"
              value={editingItem.label}
              onChange={(v) => updateItem(editingItem.id, { label: v })}
              placeholder="显示名称"
            />
            <TextField
              label="目标"
              value={editingItem.target}
              onChange={(v) => updateItem(editingItem.id, { target: v })}
              placeholder="路径或 URL"
            />
            <SelectField
              label="图标"
              value={editingItem.iconType}
              onChange={(v) => updateItem(editingItem.id, { iconType: v as any })}
              options={[
                { value: 'auto', label: '自动提取' },
                { value: 'url', label: '自定义图片' },
                { value: 'emoji', label: 'Emoji' },
              ]}
            />
            {editingItem.iconType === 'url' && (
              <TextField
                label="图片 URL"
                value={editingItem.customIcon}
                onChange={(v) => updateItem(editingItem.id, { customIcon: v })}
                placeholder="图标图片地址"
              />
            )}
            {editingItem.iconType === 'emoji' && (
              <TextField
                label="Emoji"
                value={editingItem.customIcon}
                onChange={(v) => updateItem(editingItem.id, { customIcon: v })}
                placeholder="如 🚀"
              />
            )}
            {editingItem.iconType === 'auto' && !/^https?:\/\//i.test(editingItem.target) && (
              <div style={{ marginTop: '4px' }}>
                <button
                  style={{
                    width: '100%', padding: '4px 0', fontSize: '10px',
                    background: 'rgba(0,180,255,0.08)', border: '1px solid rgba(0,180,255,0.2)',
                    color: '#6aacce', borderRadius: '3px', cursor: 'pointer',
                    fontFamily: "'Microsoft YaHei', sans-serif",
                  }}
                  onClick={() => refreshIcon(editingItem)}
                >
                  🔄 重新获取图标和名称
                </button>
              </div>
            )}
          </MenuSection>
        </>
      )}

      <MenuDivider />
      <MenuSection title="布局">
        <NumberField
          label="图标大小"
          value={config.iconSize ?? 32}
          onChange={(v) => update({ iconSize: v })}
          min={16}
          max={64}
          step={4}
          unit="px"
        />
        <NumberField
          label="列数 (0=自动)"
          value={config.columns ?? 0}
          onChange={(v) => update({ columns: v })}
          min={0}
          max={12}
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

export default LauncherSettingsPanel;