import React, { useState, useCallback, useEffect, useRef } from 'react';
import './ImageViewer.css';

interface ImageViewerProps {
  src: string;           // data URL or proxied image
  originalUrl: string;   // original remote URL
  onClose: () => void;
}

function ImageViewer({ src, originalUrl, onClose }: ImageViewerProps) {
  const [scale, setScale] = useState(1);
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 });
  const [menuVisible, setMenuVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState('');
  // 窗口位置
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  // 图片平移偏移
  const [imgOffset, setImgOffset] = useState({ x: 0, y: 0 });
  const backdropRef = useRef<HTMLDivElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const onCloseRef = useRef(onClose);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  // 追踪是否正在拖拽图片（用于防止拖到外部时关闭窗口）
  const imgDraggingRef = useRef(false);

  // 标题栏拖拽窗口
  const handleDragStart = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const win = windowRef.current;
    if (!win) return;

    let origX: number, origY: number;
    if (position) {
      origX = position.x;
      origY = position.y;
    } else {
      const rect = win.getBoundingClientRect();
      origX = rect.left;
      origY = rect.top;
      setPosition({ x: origX, y: origY });
    }

    dragRef.current = { startX: e.clientX, startY: e.clientY, origX, origY };

    const onMove = (ev: MouseEvent) => {
      if (!dragRef.current) return;
      const dx = ev.clientX - dragRef.current.startX;
      const dy = ev.clientY - dragRef.current.startY;
      setPosition({ x: dragRef.current.origX + dx, y: dragRef.current.origY + dy });
    };

    const onUp = () => {
      dragRef.current = null;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [position]);

  // 图片拖拽平移（限制在边界内）
  const imgRef = useRef<HTMLImageElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const clampOffset = useCallback((ox: number, oy: number, currentScale: number) => {
    const img = imgRef.current;
    const body = bodyRef.current;
    if (!img || !body) return { x: ox, y: oy };

    const imgRect = img.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();

    // 图片的自然显示尺寸（未缩放时）
    const naturalW = imgRect.width / currentScale;
    const naturalH = imgRect.height / currentScale;

    // 缩放后的图片尺寸
    const scaledW = naturalW * currentScale;
    const scaledH = naturalH * currentScale;

    // 如果缩放后图片比容器小，不允许平移
    // 如果缩放后图片比容器大，允许平移但不超出边界
    let maxX = 0, maxY = 0;
    if (scaledW > bodyRect.width) {
      maxX = (scaledW - bodyRect.width) / 2;
    }
    if (scaledH > bodyRect.height) {
      maxY = (scaledH - bodyRect.height) / 2;
    }

    return {
      x: Math.max(-maxX, Math.min(maxX, ox)),
      y: Math.max(-maxY, Math.min(maxY, oy)),
    };
  }, []);

  const handleImgDragStart = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    imgDraggingRef.current = true;

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = imgOffset.x;
    const origY = imgOffset.y;
    const currentScale = scale;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const clamped = clampOffset(origX + dx, origY + dy, currentScale);
      setImgOffset(clamped);
    };

    const onUp = () => {
      setTimeout(() => { imgDraggingRef.current = false; }, 0);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [imgOffset, scale, clampOffset]);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // ESC to close and return keyboard focus to the image that opened the viewer.
  useEffect(() => {
    const focusFrame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', handleKey);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      previousFocusRef.current?.focus();
    };
  }, []);

  // Scroll to zoom（缩放时同步限制偏移）
  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.stopPropagation();
    setScale((prev) => {
      const next = Math.max(0.2, Math.min(5, prev + (e.deltaY < 0 ? 0.15 : -0.15)));
      // 缩小时重新限制偏移
      setImgOffset((prevOffset) => clampOffset(prevOffset.x, prevOffset.y, next));
      return next;
    });
  }, [clampOffset]);

  // Click backdrop to close（仅在非拖拽时关闭）
  const handleBackdropClick = useCallback((e: React.MouseEvent) => {
    if (e.target === backdropRef.current && !imgDraggingRef.current) {
      onClose();
    }
  }, [onClose]);

  // Right-click menu
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setMenuPos({ x: e.clientX, y: e.clientY });
    setMenuVisible(true);
  }, []);

  // Close menu on outside click
  useEffect(() => {
    if (!menuVisible) return;
    const handle = (e: MouseEvent) => setMenuVisible(false);
    const timer = setTimeout(() => document.addEventListener('mousedown', handle), 0);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', handle);
    };
  }, [menuVisible]);

  // Show toast
  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(msg);
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast('');
    }, 2000);
  }, []);

  // Save image to disk
  const handleSave = useCallback(async () => {
    setMenuVisible(false);
    if (!window.electronAPI?.saveImage) {
      showToast('当前环境不支持保存');
      return;
    }
    setSaving(true);
    try {
      const result = await window.electronAPI.saveImage({ dataUrl: src, originalUrl });
      if (result.success) {
        showToast('已保存到 ' + result.filename);
      } else if (result.cancelled) {
        // user cancelled dialog
      } else {
        showToast('保存失败: ' + (result.error || ''));
      }
    } catch (e: any) {
      showToast('保存失败: ' + e.message);
    } finally {
      setSaving(false);
    }
  }, [src, originalUrl, showToast]);

  // Open saved image in file explorer
  const handleOpenInExplorer = useCallback(async () => {
    setMenuVisible(false);
    if (!window.electronAPI?.saveImage) {
      showToast('当前环境不支持此操作');
      return;
    }
    try {
      const result = await window.electronAPI.saveImage({ dataUrl: src, originalUrl, openFolder: true });
      if (result.success) {
        showToast('已在文件管理器中打开');
      } else if (!result.cancelled) {
        showToast('操作失败');
      }
    } catch {
      showToast('操作失败');
    }
  }, [src, originalUrl, showToast]);

  // Copy image to clipboard
  const handleCopy = useCallback(async () => {
    setMenuVisible(false);
    if (!window.electronAPI?.copyImageToClipboard) {
      showToast('当前环境不支持复制');
      return;
    }
    try {
      const result = await window.electronAPI.copyImageToClipboard(src);
      showToast(result.success ? '已复制到剪贴板' : '复制失败');
    } catch {
      showToast('复制失败');
    }
  }, [src, showToast]);

  // Reset zoom and pan
  const handleResetZoom = useCallback(() => {
    setMenuVisible(false);
    setScale(1);
    setImgOffset({ x: 0, y: 0 });
  }, []);

  return (
    <div
      className="image-viewer-backdrop"
      ref={backdropRef}
      onClick={handleBackdropClick}
    >
      <div
        className="image-viewer-window"
        ref={windowRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="image-viewer-title"
        style={position ? { position: 'fixed', left: position.x, top: position.y, margin: 0 } : undefined}
        onContextMenu={handleContextMenu}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* 标题栏（可拖拽） */}
        <div className="image-viewer-header" onMouseDown={handleDragStart}>
          <span className="image-viewer-title" id="image-viewer-title">图片预览</span>
          <button ref={closeButtonRef} type="button" className="image-viewer-close" aria-label="关闭图片预览" onClick={onClose} onMouseDown={(e) => e.stopPropagation()}>✕</button>
        </div>

        {/* 图片区域 */}
        <div ref={bodyRef} className="image-viewer-body" onWheel={handleWheel}>
          <img
            ref={imgRef}
            className="image-viewer-img"
            src={src}
            alt="QQ 消息图片预览"
            style={{ transform: `translate(${imgOffset.x}px, ${imgOffset.y}px) scale(${scale})` }}
            draggable={false}
            onMouseDown={handleImgDragStart}
          />
        </div>

        {/* 底部状态栏 */}
        <div className="image-viewer-footer">
          <span className="image-viewer-zoom" aria-live="polite">{Math.round(scale * 100)}%</span>
          <div className="image-viewer-actions">
            <button type="button" className="image-viewer-action-btn" onClick={handleCopy}>📋 复制</button>
            <button type="button" className="image-viewer-action-btn" onClick={handleSave} disabled={saving}>💾 保存</button>
            <button type="button" className="image-viewer-action-btn" onClick={handleOpenInExplorer}>📂 保存并打开</button>
          </div>
        </div>

        {/* Toast */}
        {toast && <div className="image-viewer-toast" role="status" aria-live="polite">{toast}</div>}
      </div>

      {/* 右键菜单 */}
      {menuVisible && (
        <div
          className="image-viewer-menu"
          role="menu"
          aria-label="图片操作"
          style={{ left: menuPos.x, top: menuPos.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button type="button" role="menuitem" className="image-viewer-menu-item" onClick={handleSave} disabled={saving}>
            💾 保存原图
          </button>
          <button type="button" role="menuitem" className="image-viewer-menu-item" onClick={handleOpenInExplorer}>
            📂 保存并打开所在文件夹
          </button>
          <button type="button" role="menuitem" className="image-viewer-menu-item" onClick={handleCopy}>
            📋 复制到剪贴板
          </button>
          <div className="image-viewer-menu-divider" role="separator" />
          <button type="button" role="menuitem" className="image-viewer-menu-item" onClick={handleResetZoom}>
            🔍 重置缩放
          </button>
          <button type="button" role="menuitem" className="image-viewer-menu-item" onClick={onClose}>
            ✕ 关闭
          </button>
        </div>
      )}
    </div>
  );
}

export default ImageViewer;
