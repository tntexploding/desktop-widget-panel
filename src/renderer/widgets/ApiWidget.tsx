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

const MAX_API_RESPONSE_BYTES = 2 * 1024 * 1024;
const API_TIMEOUT_MS = 15_000;

function normalizeApiUrl(value: string): string | null {
  if (!value.trim() || value.length > 2048) return null;
  try {
    const parsed = new URL(value.trim());
    const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const loopback = hostname === 'localhost' || hostname === '::1' || hostname === '127.0.0.1';
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) return null;
    if (parsed.protocol === 'http:' && !loopback) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function parseRequestHeaders(value: string): Record<string, string> {
  if (!value) return {};
  if (value.length > 16 * 1024) throw new Error('请求头超过 16 KB 限制');
  const parsed = JSON.parse(value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length > 64) {
    throw new Error('请求头必须是 JSON 字符串对象');
  }
  const headers: Record<string, string> = {};
  for (const [key, headerValue] of Object.entries(parsed)) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,128}$/.test(key)
      || ['host', 'content-length', 'transfer-encoding'].includes(key.toLowerCase())
      || typeof headerValue !== 'string' || /[\r\n]/.test(headerValue) || headerValue.length > 4096) {
      throw new Error(`请求头 ${key || '(空)'} 无效`);
    }
    headers[key] = headerValue;
  }
  return headers;
}

async function readJsonResponse(response: Response): Promise<unknown> {
  const declaredLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_API_RESPONSE_BYTES) {
    throw new Error('API 响应超过 2 MB 限制');
  }
  if (!response.body) throw new Error('API 响应为空');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_API_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error('API 响应超过 2 MB 限制');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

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
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const requestUrl = normalizeApiUrl(config.url);
    if (!config.url) {
      setError('未配置 API 地址');
      setLoading(false);
      return;
    }
    if (!requestUrl) {
      setError('仅允许 HTTPS API；本机调试可使用 http://localhost 或 127.0.0.1');
      setLoading(false);
      return;
    }

    let active = true;
    let controller: AbortController | null = null;
    const interval = Math.max(5000, Math.min(3_600_000, Number(config.interval) || 30_000));

    const fetchData = async () => {
      controller?.abort();
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller?.abort(), API_TIMEOUT_MS);
      try {
        const headers = parseRequestHeaders(config.headers || '');
        const opts: RequestInit = { method: config.method === 'POST' ? 'POST' : 'GET', headers, signal: controller.signal };

        // POST 请求体
        if (config.method === 'POST' && config.body) {
          if (config.body.length > 256 * 1024) throw new Error('请求体超过 256 KB 限制');
          opts.body = config.body;
          if (!Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) {
            headers['Content-Type'] = 'application/json';
          }
        }

        const res = await fetch(requestUrl, opts);
        if (!res.ok) {
          if (active) setError(`HTTP ${res.status} ${res.statusText}`);
          return;
        }

        let json = await readJsonResponse(res);

        // 通过 dataPath 提取嵌套数据
        if (config.dataPath) {
          json = getByPath(json, config.dataPath);
          if (json === undefined) {
            if (active) setError(`路径 "${config.dataPath}" 未找到数据`);
            return;
          }
        }

        if (active) {
          setData(json);
          setError(null);
          setLastUpdate(new Date());
        }
      } catch (e: any) {
        if (active && e?.name !== 'AbortError') setError(e.message || '请求失败');
      } finally {
        window.clearTimeout(timeout);
        if (active) {
          setLoading(false);
          timerRef.current = setTimeout(fetchData, interval);
        }
      }
    };

    setLoading(true);
    void fetchData();
    return () => {
      active = false;
      controller?.abort();
      if (timerRef.current) clearTimeout(timerRef.current);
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
