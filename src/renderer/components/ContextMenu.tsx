import React, { useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import './ContextMenu.css';

// 全局事件：任何菜单打开时通知其他菜单关闭
const CLOSE_EVENT = 'context-menu-close-all';

interface ContextMenuProps {
  x: number;
  y: number;
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
}

// 触发全局关闭
export function closeAllContextMenus() {
  window.dispatchEvent(new CustomEvent(CLOSE_EVENT));
}

function ContextMenu({ x, y, visible, onClose, children }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  // 调整位置，防止溢出屏幕
  const getPosition = useCallback(() => {
    const menu = menuRef.current;
    if (!menu) return { left: x, top: y };

    const rect = menu.getBoundingClientRect();
    let left = x;
    let top = y;

    if (x + rect.width > window.innerWidth - 8) {
      left = x - rect.width;
    }
    if (y + rect.height > window.innerHeight - 8) {
      top = y - rect.height;
    }
    if (left < 8) left = 8;
    if (top < 8) top = 8;

    return { left, top };
  }, [x, y]);

  useEffect(() => {
    if (!visible) return;
    const menu = menuRef.current;
    if (!menu) return;

    const pos = getPosition();
    menu.style.left = `${pos.left}px`;
    menu.style.top = `${pos.top}px`;
  }, [visible, getPosition]);

  // 监听全局关闭事件
  useEffect(() => {
    if (!visible) return;
    const handleCloseAll = () => onClose();
    window.addEventListener(CLOSE_EVENT, handleCloseAll);
    return () => window.removeEventListener(CLOSE_EVENT, handleCloseAll);
  }, [visible, onClose]);

  // 点击菜单外部关闭
  useEffect(() => {
    if (!visible) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    // 用 setTimeout 避免打开菜单的那次点击立刻触发关闭
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', handleClick);
    }, 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handleClick);
    };
  }, [visible, onClose]);

  if (!visible) return null;

  return createPortal(
    <div
      className="context-menu"
      ref={menuRef}
      style={{ left: x, top: y }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body
  );
}

export default ContextMenu;

// ===== 表单控件 =====

export function MenuSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="context-menu-section">
      <div className="context-menu-section-title">{title}</div>
      {children}
    </div>
  );
}

export function MenuDivider() {
  return <div className="context-menu-divider" />;
}

export function ToggleField({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="ctx-field">
      <span className="ctx-field-label">{label}</span>
      <label className="ctx-toggle">
        <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
        <div className="ctx-toggle-track" />
        <div className="ctx-toggle-thumb" />
      </label>
    </div>
  );
}

export function NumberField({ label, value, onChange, min = 0, max = 999, step = 1, unit }: {
  label: string; value: number; onChange: (v: number) => void;
  min?: number; max?: number; step?: number; unit?: string;
}) {
  const dec = () => onChange(Math.max(min, value - step));
  const inc = () => onChange(Math.min(max, value + step));

  return (
    <div className="ctx-field">
      <span className="ctx-field-label">{label}</span>
      <div className="ctx-number">
        <button className="ctx-number-btn" onClick={dec}>−</button>
        <span className="ctx-number-value">{value}{unit || ''}</span>
        <button className="ctx-number-btn" onClick={inc}>+</button>
      </div>
    </div>
  );
}

export function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="ctx-field">
      <span className="ctx-field-label">{label}</span>
      <div className="ctx-color">
        <div className="ctx-color-swatch" style={{ background: value }}>
          <input type="color" value={value} onChange={(e) => onChange(e.target.value)} />
        </div>
        <span className="ctx-color-hex">{value}</span>
      </div>
    </div>
  );
}

export function TextField({ label, value, onChange, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string;
}) {
  return (
    <div className="ctx-field">
      <span className="ctx-field-label">{label}</span>
      <input
        className="ctx-text-input"
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
      />
    </div>
  );
}

export function SelectField({ label, value, onChange, options }: {
  label: string; value: string; onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="ctx-field">
      <span className="ctx-field-label">{label}</span>
      <select className="ctx-select" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>{opt.label}</option>
        ))}
      </select>
    </div>
  );
}