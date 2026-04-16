import React, { useState, useEffect } from 'react';
import { WidgetSettings } from '../../shared/types';

// 类型声明
declare global {
  interface Window {
    electronAPI?: {
      onSystemData: (callback: (data: any) => void) => void;
      offSystemData: () => void;
    };
  }
}

// 系统监控专属配置
interface SystemSettings extends WidgetSettings {
  ringSize?: number;
  showNetwork?: boolean;
  showLegend?: boolean;
  processColors?: string[];
}

interface ProcessInfo {
  name: string;
  usage: number;
  color: string;
}

interface ResourceInfo {
  label: string;
  total: string;
  used: string;
  percent: number;
  processes: ProcessInfo[];
}

const processColors = ['#00d4ff', '#e8a735', '#ff6b6b', '#52e8a0', '#b47aff'];

// 浏览器开发时的模拟数据
function getSimulatedData(): ResourceInfo[] {
  const cpuProcs: ProcessInfo[] = [
    { name: 'Chrome', usage: Math.round(Math.random() * 15 + 10), color: processColors[0] },
    { name: 'VSCode', usage: Math.round(Math.random() * 10 + 5), color: processColors[1] },
    { name: 'Node', usage: Math.round(Math.random() * 8 + 3), color: processColors[2] },
    { name: 'System', usage: Math.round(Math.random() * 5 + 2), color: processColors[3] },
  ];
  cpuProcs.push({ name: '其他', usage: Math.round(Math.random() * 10 + 5), color: processColors[4] });
  const cpuTotal = cpuProcs.reduce((s, p) => s + p.usage, 0);

  const memProcs: ProcessInfo[] = [
    { name: 'Chrome', usage: Math.round(Math.random() * 15 + 15), color: processColors[0] },
    { name: 'VSCode', usage: Math.round(Math.random() * 10 + 8), color: processColors[1] },
    { name: 'Electron', usage: Math.round(Math.random() * 5 + 3), color: processColors[2] },
    { name: 'System', usage: Math.round(Math.random() * 8 + 5), color: processColors[3] },
  ];
  memProcs.push({ name: '其他', usage: Math.round(Math.random() * 10 + 5), color: processColors[4] });
  const memTotal = memProcs.reduce((s, p) => s + p.usage, 0);

  return [
    { label: 'CPU', total: '100%', used: `${cpuTotal}%`, percent: cpuTotal, processes: cpuProcs },
    { label: 'MEM', total: '16 GB', used: `${((memTotal / 100) * 16).toFixed(1)} GB`, percent: memTotal, processes: memProcs },
  ];
}

// 将真实系统数据转换为 ResourceInfo 格式
function parseRealData(data: any): ResourceInfo[] {
  const cpuTotal = Math.round(data.cpu.usage);
  const topCpuTotal = data.cpu.processes.reduce((s: number, p: any) => s + p.cpu, 0);
  const otherCpuPercent = Math.max(0, cpuTotal - topCpuTotal);
  const cpuProcs = data.cpu.processes.map((p: any, i: number) => ({
    name: p.name,
    usage: Math.round(p.cpu * 10) / 10,
    color: processColors[i % processColors.length],
  }));
  if (otherCpuPercent > 0.5) {
    cpuProcs.push({ name: '其他', usage: Math.round(otherCpuPercent * 10) / 10, color: '#5a6a7e' });
  }

  const memUsedGB = data.memory.used / (1024 * 1024 * 1024);
  const memTotalGB = data.memory.total / (1024 * 1024 * 1024);
  const memPercent = Math.round((data.memory.used / data.memory.total) * 100);

  // mem 字段是占总内存的百分比，直接用于圆环弧段
  const topMemTotal = data.memory.processes.reduce((s: number, p: any) => s + p.mem, 0);
  const otherMemPercent = Math.max(0, memPercent - topMemTotal);
  const memProcs = data.memory.processes.map((p: any, i: number) => ({
    name: p.name,
    usage: Math.round(p.mem * 10) / 10,
    color: processColors[i % processColors.length],
  }));
  if (otherMemPercent > 0.5) {
    memProcs.push({ name: '其他', usage: Math.round(otherMemPercent * 10) / 10, color: '#5a6a7e' });
  }

  return [
    { label: 'CPU', total: '100%', used: `${cpuTotal}%`, percent: cpuTotal, processes: cpuProcs },
    { label: 'MEM', total: `${memTotalGB.toFixed(0)} GB`, used: `${memUsedGB.toFixed(1)} GB`, percent: memPercent, processes: memProcs },
  ];
}

// SVG 圆环组件
function RingChart({ resource, size = 100, accent = '#00d4ff' }: { resource: ResourceInfo; size?: number; accent?: string }) {
  const strokeWidth = 8;
  const outerRadius = (size - strokeWidth) / 2;
  const center = size / 2;
  const circumference = 2 * Math.PI * outerRadius;

  // 计算每个进程的弧段
  let accumulated = 0;
  const arcs = resource.processes.map((proc) => {
    const offset = accumulated;
    accumulated += proc.usage;
    return { ...proc, offset };
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        {/* 背景圆环 */}
        <circle
          cx={center} cy={center} r={outerRadius}
          fill="none"
          stroke="rgba(0, 150, 255, 0.08)"
          strokeWidth={strokeWidth}
        />
        {/* 外圈刻度线 */}
        {Array.from({ length: 36 }).map((_, i) => {
          const angle = (i * 10 * Math.PI) / 180 - Math.PI / 2;
          const r1 = outerRadius + strokeWidth / 2 + 1;
          const r2 = r1 + 3;
          return (
            <line
              key={i}
              x1={center + r1 * Math.cos(angle)}
              y1={center + r1 * Math.sin(angle)}
              x2={center + r2 * Math.cos(angle)}
              y2={center + r2 * Math.sin(angle)}
              stroke="rgba(0, 150, 255, 0.15)"
              strokeWidth={i % 9 === 0 ? 1.5 : 0.5}
            />
          );
        })}
        {/* 进程弧段 */}
        {arcs.map((arc, i) => (
          <circle
            key={i}
            cx={center} cy={center} r={outerRadius}
            fill="none"
            stroke={arc.color}
            strokeWidth={strokeWidth}
            strokeDasharray={`${(arc.usage / 100) * circumference} ${circumference}`}
            strokeDashoffset={-(arc.offset / 100) * circumference}
            strokeLinecap="butt"
            transform={`rotate(-90 ${center} ${center})`}
            style={{ transition: 'stroke-dasharray 0.8s ease, stroke-dashoffset 0.8s ease', filter: `drop-shadow(0 0 3px ${arc.color}44)` }}
          />
        ))}
        {/* 中心文字 */}
        <text x={center} y={center - 8} textAnchor="middle" fill={accent} fontSize="18" fontFamily="'Microsoft YaHei', monospace" fontWeight="700">
          {resource.percent}%
        </text>
        <text x={center} y={center + 8} textAnchor="middle" fill="#4a9ece" fontSize="10" fontFamily="'Microsoft YaHei', sans-serif">
          {resource.label}
        </text>
        <text x={center} y={center + 22} textAnchor="middle" fill="#3a7a9e" fontSize="9" fontFamily="'Microsoft YaHei', sans-serif">
          {resource.used} / {resource.total}
        </text>
      </svg>
    </div>
  );
}

// 图例
function Legend({ processes }: { processes: ProcessInfo[] }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 10px', marginTop: '6px' }}>
      {processes.map((p, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px' }}>
          <div style={{ width: 6, height: 6, borderRadius: '1px', background: p.color, boxShadow: `0 0 4px ${p.color}66` }} />
          <span style={{ color: '#6aacce' }}>{p.name}</span>
          <span style={{ color: p.color, fontFamily: "'Microsoft YaHei', monospace", fontWeight: 500, fontSize: '9px' }}>{p.usage}%</span>
        </div>
      ))}
    </div>
  );
}

function SystemWidget({ settings }: { settings?: SystemSettings }) {
  const config: SystemSettings = {
    ringSize: 100,
    showNetwork: true,
    showLegend: true,
    ...settings,
  };
  const style = config.style || {};
  const accent = style.accentColor || '#00d4ff';

  const [resources, setResources] = useState<ResourceInfo[]>(getSimulatedData());
  const [network, setNetwork] = useState({ rxSec: 0, txSec: 0 });

  useEffect(() => {
    if (window.electronAPI?.onSystemData) {
      window.electronAPI.onSystemData((data) => {
        setResources(parseRealData(data));
        setNetwork({
          rxSec: data.network.rxSec,
          txSec: data.network.txSec,
        });
      });
      return () => window.electronAPI?.offSystemData();
    }
    const timer = setInterval(() => setResources(getSimulatedData()), 2000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div>
      <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', justifyContent: 'center' }}>
        {resources.map((res) => (
          <div key={res.label} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <RingChart resource={res} size={config.ringSize} accent={accent} />
            {config.showLegend && <Legend processes={res.processes} />}
          </div>
        ))}
      </div>
      {config.showNetwork && <NetworkBar rxSec={network.rxSec} txSec={network.txSec} accent={accent} />}
    </div>
  );
}

// 网络流量条
function NetworkBar({ rxSec, txSec, accent = '#00d4ff' }: { rxSec: number; txSec: number; accent?: string }) {
  const formatSpeed = (bytes: number) => {
    if (bytes < 1024) return `${bytes.toFixed(0)} B/s`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB/s`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB/s`;
  };

  return (
    <div style={{
      display: 'flex',
      justifyContent: 'center',
      gap: '20px',
      marginTop: '10px',
      padding: '6px 0',
      borderTop: '1px solid rgba(0, 150, 255, 0.1)',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        <span style={{ color: '#52e8a0', fontSize: '11px' }}>▼</span>
        <span style={{ color: '#4a9ece', fontSize: '10px', letterSpacing: '0.5px' }}>下载</span>
        <span style={{ color: accent, fontFamily: "'Microsoft YaHei', monospace", fontWeight: 500, fontSize: '11px' }}>
          {formatSpeed(rxSec)}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        <span style={{ color: '#e8a735', fontSize: '11px' }}>▲</span>
        <span style={{ color: '#4a9ece', fontSize: '10px', letterSpacing: '0.5px' }}>上传</span>
        <span style={{ color: accent, fontFamily: "'Microsoft YaHei', monospace", fontWeight: 500, fontSize: '11px' }}>
          {formatSpeed(txSec)}
        </span>
      </div>
    </div>
  );
}

export default SystemWidget;