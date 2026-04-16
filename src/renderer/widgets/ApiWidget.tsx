import React, { useState, useEffect, useRef } from 'react';
import { WidgetSettings } from '../../shared/types';

interface ApiWidgetSettings extends WidgetSettings {
  url: string;
  interval: number;           // 刷新间隔（毫秒）
  method: 'GET' | 'POST';    // 请求方法
  headers: string;            // JSON 格式的请求头
  body: string;               // POST 请求体
  dataPath: string;           // JSON 路径，如 "data.list" 或 "result"
  displayFields: string[];    // 要显示的字段名（支持嵌套路径）
  fieldLabels: string;        // 字段别名映射，格式 "path:别名, path2:别名2"
}

const defaultSettings: ApiWidgetSettings = {
  url: '',
  interval: 30000,
  method: 'GET',
  headers: '',
  body: '',
  dataPath: '',
  displayFields: [],
  fieldLabels: '',
};

// 通过路径访问嵌套对象，如 "data.current.temp"
function getByPath(obj: any, path: string): any {
  if (!path) return obj;
  return path.split('.').reduce((o, key) => {
    if (o == null) return undefined;
    // 支持数组索引，如 "list.0.name"
    const idx = Number(key);
    if (Array.isArray(o) && !isNaN(idx)) return o[idx];
    return o[key];
  }, obj);
}

// 解析字段别名映射
function parseLabelMap(fieldLabels: string): Record<string, string> {
  if (!fieldLabels) return {};
  const map: Record<string, string> = {};
  fieldLabels.split(',').forEach((pair) => {
    const [path, label] = pair.split(':').map((s) => s.trim());
    if (path && label) map[path] = label;
  });
  return map;
}

// 格式化显示值
function formatValue(val: any): string {
  if (val === null || val === undefined) return '-';
  if (typeof val === 'number') {
    // 保留合理精度
    if (Number.isInteger(val)) return val.toLocaleString();
    return val.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  if (typeof val === 'boolean') return val ? '✓' : '✗';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function ApiWidget({ settings }: { settings?: Partial<ApiWidgetSettings> }) {
  const config = { ...defaultSettings, ...settings };
  const style = config.style || {};
  const accent = style.accentColor || '#00d4ff';

  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!config.url) {
      setError('未配置 API 地址');
      setLoading(false);
      return;
    }

    const fetchData = async () => {
      try {
        // 构建请求选项
        const opts: RequestInit = { method: config.method || 'GET' };

        // 解析自定义请求头
        if (config.headers) {
          try {
            opts.headers = JSON.parse(config.headers);
          } catch {
            // 忽略无效 JSON
          }
        }

        // POST 请求体
        if (config.method === 'POST' && config.body) {
          opts.body = config.body;
          if (!opts.headers || !(opts.headers as Record<string, string>)['Content-Type']) {
            opts.headers = { ...opts.headers as Record<string, string>, 'Content-Type': 'application/json' };
          }
        }

        const res = await fetch(config.url, opts);
        if (!res.ok) {
          setError(`HTTP ${res.status} ${res.statusText}`);
          return;
        }

        let json = await res.json();

        // 通过 dataPath 提取嵌套数据
        if (config.dataPath) {
          json = getByPath(json, config.dataPath);
          if (json === undefined) {
            setError(`路径 "${config.dataPath}" 未找到数据`);
            return;
          }
        }

        setData(json);
        setError(null);
        setLastUpdate(new Date());
      } catch (e: any) {
        setError(e.message || '请求失败');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
    timerRef.current = setInterval(fetchData, config.interval);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [config.url, config.interval, config.method, config.headers, config.body, config.dataPath]);

  if (loading) {
    return <p style={{ color: '#4a9ece', fontSize: '13px' }}>加载中...</p>;
  }

  if (error) {
    return (
      <div>
        <p style={{ color: '#ff4d4f', fontSize: '13px' }}>{error}</p>
        {config.url && (
          <p style={{ color: '#3a5a6e', fontSize: '10px', marginTop: '6px', wordBreak: 'break-all' }}>
            {config.url}
          </p>
        )}
      </div>
    );
  }

  if (data == null) return null;

  const labelMap = parseLabelMap(config.fieldLabels || '');

  // 如果数据是数组，取第一个元素展示（或展示数组长度）
  const displayObj = Array.isArray(data) ? (data[0] ?? {}) : data;

  // 确定要显示的字段
  const fields = config.displayFields && config.displayFields.length > 0
    ? config.displayFields
    : (typeof displayObj === 'object' ? Object.keys(displayObj).slice(0, 8) : []);

  // 如果数据是简单值（非对象），直接显示
  if (typeof displayObj !== 'object') {
    return (
      <div style={{ textAlign: 'center' }}>
        <span style={{ color: accent, fontFamily: "'Microsoft YaHei', monospace", fontWeight: 700, fontSize: '20px' }}>
          {formatValue(displayObj)}
        </span>
      </div>
    );
  }

  return (
    <div style={{ fontSize: '13px', height: '100%', overflowY: 'auto', overflowX: 'hidden' }}>
      {Array.isArray(data) && (
        <div style={{
          fontSize: '10px', color: '#3a7a9e', marginBottom: '6px',
          fontFamily: "'Microsoft YaHei', monospace",
          fontWeight: 500,
        }}>
          共 {data.length} 条{fields.length > 0 ? ' · 显示第 1 条' : ''}
        </div>
      )}

      {fields.map((fieldPath) => {
        const val = getByPath(displayObj, fieldPath);
        const label = labelMap[fieldPath] || fieldPath.split('.').pop() || fieldPath;
        return (
          <div key={fieldPath} style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            marginBottom: '6px',
            paddingBottom: '4px',
            borderBottom: '1px solid rgba(0, 150, 255, 0.06)',
            gap: '8px',
          }}>
            <span style={{ color: '#4a9ece', letterSpacing: '0.5px', flexShrink: 0 }}>{label}</span>
            <span style={{
              color: accent,
              fontFamily: "'Microsoft YaHei', monospace",
              fontWeight: 500,
              fontSize: '12px',
              textAlign: 'right',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}>
              {formatValue(val)}
            </span>
          </div>
        );
      })}

      {lastUpdate && (
        <div style={{ fontSize: '9px', color: '#2a5a7e', marginTop: '4px', textAlign: 'right' }}>
          更新于 {lastUpdate.toLocaleTimeString('zh-CN')}
        </div>
      )}
    </div>
  );
}

export default ApiWidget;