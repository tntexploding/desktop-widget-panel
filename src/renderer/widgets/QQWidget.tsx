import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { QQRuntimeStatus, WidgetSettings } from '../../shared/types';
import './QQWidget.css';
import ImageViewer from '../components/ImageViewer';
import QQRuntimeControl from './QQRuntimeControl';

interface QQWidgetSettings extends WidgetSettings {
  targetType: 'group' | 'private';
  targetId: string;
  messageCount: number;
  napcatApiUrl: string;
}

interface MessageSegment {
  type: 'text' | 'image' | 'face' | 'at' | 'reply' | 'other';
  text?: string;
  url?: string;
  faceId?: string;
  qq?: string;
  raw?: string;
}

interface QQMessage {
  messageId: number;
  time: number;
  senderId: number;
  senderName: string;
  senderAvatar: string;
  content: MessageSegment[];
  messageType: 'private' | 'group';
  groupId?: number;
}

const EMOJI_LIST = [
  '😀','😂','🤣','😊','😍','🥰','😘','😎',
  '🤔','😅','😢','😭','😤','🥺','😱','🤗',
  '👍','👎','👏','🙏','💪','❤️','🔥','⭐',
  '🎉','🎊','💯','✅','❌','⚡','💬','📢',
  '😈','👻','💀','🤡','🐶','🐱','🌈','🍕',
];



// 代理图片组件
function ProxyImage({ url, onOpenViewer }: { url: string; onOpenViewer: (src: string, originalUrl: string) => void }) {
  const [src, setSrc] = useState<string>('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!url) return;
    if (url.startsWith('data:') || url.startsWith('file:')) {
      setSrc(url);
      setLoading(false);
      return;
    }
    if (window.electronAPI?.proxyImage) {
      window.electronAPI.proxyImage(url).then((dataUrl) => {
        if (dataUrl) setSrc(dataUrl);
        setLoading(false);
      }).catch(() => setLoading(false));
    } else {
      setSrc(url);
      setLoading(false);
    }
  }, [url]);

  if (loading) return <span style={{ color: '#3a7a9e', fontSize: '10px' }}>loading...</span>;
  if (!src) return <span style={{ color: '#5a6a7e', fontSize: '10px' }}>[image]</span>;

  return (
    <img
      className="qq-msg-image"
      src={src}
      alt="QQ 消息图片"
      role="button"
      tabIndex={0}
      aria-label="打开 QQ 消息图片预览"
      onClick={(e) => {
        e.stopPropagation();
        onOpenViewer(src, url);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          onOpenViewer(src, url);
        }
      }}
    />
  );
}

// 渲染消息段
function MessageContent({ segments, onOpenViewer }: { segments: MessageSegment[] | string; onOpenViewer: (src: string, originalUrl: string) => void }) {
// 兼容旧的纯文本格式
if (typeof segments === 'string') {
  return <span>{segments}</span>;
}
if (!Array.isArray(segments)) {
  return <span>{String(segments)}</span>;
}

return (
  <>
    {segments.map((seg, i) => {
      switch (seg.type) {
        case 'text':
          return <span key={i}>{seg.text}</span>;
        case 'image':
          return <ProxyImage key={i} url={seg.url || ''} onOpenViewer={onOpenViewer} />;
        case 'face':
          return <span key={i} className="qq-msg-face">[emoji:{seg.faceId}]</span>;
        case 'at':
          return <span key={i} className="qq-msg-at">@{seg.qq}</span>;
        case 'reply':
          return <span key={i} className="qq-msg-reply">[reply]</span>;
        default:
          return <span key={i}>[{seg.raw || seg.type}]</span>;
      }
    })}
  </>
);
}

function formatTime(ts: number): string {
  const d = new Date(ts * 1000);
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function QQWidget({ settings }: { settings?: Partial<QQWidgetSettings> }) {
  const config: QQWidgetSettings = {
    targetType: 'group',
    targetId: '',
    messageCount: 5,
    napcatApiUrl: '',
    ...settings,
  };

  const style = config.style || {};
  const accent = style.accentColor || '#00d4ff';

  const [messages, setMessages] = useState<QQMessage[]>([]);
  const [bridgeOnline, setBridgeOnline] = useState(false);
  const [inputText, setInputText] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const [sending, setSending] = useState(false);
  const [viewerImage, setViewerImage] = useState<{ src: string; originalUrl: string } | null>(null);
  const [runtimeStatus, setRuntimeStatus] = useState<QQRuntimeStatus | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const isBotMode = runtimeStatus?.mode === 'bot';

  useEffect(() => {
    if (!window.electronAPI?.getQQRuntimeStatus) return;
    let active = true;
    window.electronAPI.getQQRuntimeStatus()
      .then((status) => { if (active) setRuntimeStatus(status); })
      .catch(() => undefined);
    const unsubscribe = window.electronAPI.onQQRuntimeStatus?.((status) => {
      if (active) setRuntimeStatus(status);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  // Open image viewer
  const openImageViewer = useCallback((src: string, originalUrl: string) => {
    setViewerImage({ src, originalUrl });
  }, []);


  const cacheKey = `${config.targetType}_${config.targetId}`;

  // 启动 Bridge
  useEffect(() => {
    if (!window.electronAPI?.startQQBridge) return;
    if (!isBotMode) {
      setBridgeOnline(false);
      return;
    }

    const startBridge = async () => {
      try {
        const result = await window.electronAPI!.startQQBridge({
          napcatApiUrl: config.napcatApiUrl,
        });
        setBridgeOnline(Boolean(result.success && runtimeStatus?.components.napCat.apiHealthy));
        console.log('[QQ Widget] Bridge started:', result);
      } catch (e) {
        console.error('[QQ Widget] Bridge start failed:', e);
        setBridgeOnline(false);
      }
    };

    startBridge();
  }, [config.napcatApiUrl, isBotMode, runtimeStatus?.components.napCat.apiHealthy]);

  // 监听实时消息推送
  useEffect(() => {
    if (!config.targetId || !window.electronAPI?.onQQMessage) return;

    const unsubscribe = window.electronAPI.onQQMessage((data: any) => {
      if (data.key === cacheKey) {
        setMessages((prev) => {
          const next = [...prev, data.message];
          return next.slice(-config.messageCount);
        });
      }
    });

    return () => {
      unsubscribe();
    };
  }, [cacheKey, config.messageCount, config.targetId]);

  // 定时通过 IPC 轮询消息
  useEffect(() => {
    if (!config.targetId || !window.electronAPI?.getQQMessages) return;
    if (!isBotMode) return;

    const fetchMessages = async () => {
      try {
        const data = await window.electronAPI!.getQQMessages({
          type: config.targetType,
          id: Number(config.targetId),
          count: config.messageCount,
        });
        if (data.messages && data.messages.length > 0) {
          setMessages(data.messages);
          setBridgeOnline(true);
        } else if (data.error) {
          console.warn('[QQ Widget] get messages:', data.error);
          setBridgeOnline(false);
        }
      } catch {
        // NapCat 可能未运行
      }
    };

    fetchMessages();
    const timer = setInterval(fetchMessages, 3000);
    return () => clearInterval(timer);
  }, [config.targetId, config.targetType, config.messageCount, isBotMode]);

  // 自动滚动到底部
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // 发送消息（通过 IPC 直接调用 NapCat API）
  const handleSend = useCallback(async () => {
    if (!inputText.trim() || sending || !config.targetId || !isBotMode) return;
    if (!window.electronAPI?.sendQQMessage) return;

    setSending(true);
    try {
      const result = await window.electronAPI.sendQQMessage({
        type: config.targetType,
        id: Number(config.targetId),
        content: inputText,
      });
      console.log('[QQ Widget] send result:', result);
      if (result.status === 'ok' || result.retcode === 0) {
        setInputText('');
        setShowEmoji(false);
      }
    } catch (e) {
      console.error('[QQ Widget] send failed:', e);
    } finally {
      setSending(false);
    }
  }, [inputText, sending, config.targetId, config.targetType, isBotMode]);

  // 回车发送
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // 插入 emoji
  const insertEmoji = (emoji: string) => {
    setInputText((prev) => prev + emoji);
    inputRef.current?.focus();
  };

  // 未配置
  if (!config.targetId) {
    return (
      <div className="qq-widget">
        <QQRuntimeControl status={runtimeStatus} onStatusChange={setRuntimeStatus} />
        <div className="qq-empty">右键配置目标群号或 QQ 号</div>
      </div>
    );
  }

  return (
    <div className="qq-widget">
      <QQRuntimeControl status={runtimeStatus} onStatusChange={setRuntimeStatus} />
      {/* 状态栏 */}
      <div className="qq-status">
        <div className={`qq-status-dot ${bridgeOnline ? 'online' : 'offline'}`} />
        <span>{bridgeOnline ? '已连接' : '未连接'}</span>
        <span style={{ marginLeft: 'auto', color: '#2a5a7e' }}>
          {config.targetType === 'group' ? '群' : '好友'} {config.targetId}
        </span>
      </div>

      {/* 消息列表 */}
      <div className="qq-messages">
        {messages.length === 0 ? (
          <div className="qq-empty">暂无消息</div>
        ) : (
          messages.map((msg, i) => (
            <div className="qq-msg" key={msg.messageId || i}>
              <img
                className="qq-avatar"
                src={msg.senderAvatar}
                alt=""
                onError={(e) => { (e.target as HTMLImageElement).src = `https://q1.qlogo.cn/g?b=qq&nk=${msg.senderId}&s=100`; }}
              />
              <div className="qq-msg-body">
                <div className="qq-msg-header">
                  <span className="qq-msg-name" style={{ color: accent }}>{msg.senderName}</span>
                  <span className="qq-msg-time">{formatTime(msg.time)}</span>
                </div>
                <div className="qq-msg-content">
                  <MessageContent segments={msg.content} onOpenViewer={openImageViewer} />
                </div>
              </div>
            </div>
          ))
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Image Viewer */}
      {viewerImage && createPortal(
        <ImageViewer
          src={viewerImage.src}
          originalUrl={viewerImage.originalUrl}
          onClose={() => setViewerImage(null)}
        />,
        document.body
      )}

      {/* 输入区域 */}
      <div className="qq-input-area">
        {showEmoji && (
          <div id="qq-emoji-picker" className="qq-emoji-picker" role="group" aria-label="选择表情">
            {EMOJI_LIST.map((emoji) => (
              <button
                type="button"
                key={emoji}
                className="qq-emoji-item"
                onClick={() => insertEmoji(emoji)}
                aria-label={`插入表情 ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          className="qq-emoji-btn"
          onClick={() => setShowEmoji(!showEmoji)}
          title="表情"
          aria-label="选择表情"
          aria-expanded={showEmoji}
          aria-controls="qq-emoji-picker"
        >
          😊
        </button>
        <input
          ref={inputRef}
          className="qq-input"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={isBotMode ? '输入消息...' : '切换到 Bot 后可发送'}
          disabled={!isBotMode}
          aria-label="QQ 消息内容"
        />
        <button
          type="button"
          className="qq-send-btn"
          onClick={handleSend}
          disabled={!inputText.trim() || sending || !isBotMode}
        >
          发送
        </button>
      </div>
    </div>
  );
}

export default QQWidget;
