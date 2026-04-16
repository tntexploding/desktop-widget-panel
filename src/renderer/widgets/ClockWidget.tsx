import React, { useState, useEffect } from 'react';
import { WidgetSettings } from '../../shared/types';

// 时钟专属配置
interface ClockSettings extends WidgetSettings {
  hour12?: boolean;
  showDate?: boolean;
  showSeconds?: boolean;
}

const defaults: ClockSettings = {
  hour12: false,
  showDate: true,
  showSeconds: true,
};

function ClockWidget({ settings }: { settings?: ClockSettings }) {
  const config = { ...defaults, ...settings };
  const style = config.style || {};
  const [time, setTime] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const timeFormat: Intl.DateTimeFormatOptions = {
    hour12: config.hour12,
    hour: '2-digit',
    minute: '2-digit',
    ...(config.showSeconds ? { second: '2-digit' } : {}),
  };

  return (
    <div>
      <p style={{
        fontSize: style.fontSize || 34,
        fontWeight: 700,
        fontFamily: style.fontFamily || "'Microsoft YaHei', monospace",
        color: style.accentColor || '#00d4ff',
        textShadow: `0 0 10px ${style.accentColor || 'rgba(0, 180, 255, 0.3)'}`,
        letterSpacing: '2px',
      }}>
        {time.toLocaleTimeString('zh-CN', timeFormat)}
      </p>
      {config.showDate && (
        <p style={{
          fontSize: 13,
          color: style.fontColor || '#4a9ece',
          marginTop: '6px',
          letterSpacing: '1px',
        }}>
          {time.toLocaleDateString('zh-CN', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            weekday: 'long',
          })}
        </p>
      )}
    </div>
  );
}

export default ClockWidget;