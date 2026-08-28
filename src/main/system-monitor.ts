import * as si from 'systeminformation';
import { BrowserWindow } from 'electron';

let timerId: NodeJS.Timeout | undefined;
let subscriberCount = 0;
let monitorRunning = false;

// Cache process data separately (heavy operation)
let cachedTopCpuProcs: { name: string; cpu: number }[] = [];
let cachedTopMemProcs: { name: string; mem: number; memBytes: number }[] = [];
let processTickCounter = 0;
const PROCESS_REFRESH_INTERVAL = 5; // refresh process list every N ticks

// 获取所有活跃窗口用于广播
function getAllWindows(): BrowserWindow[] {
  return BrowserWindow.getAllWindows().filter(w => !w.isDestroyed());
}

export interface SystemData {
  cpu: {
    usage: number;
    processes: { name: string; cpu: number }[];
  };
  memory: {
    used: number;
    total: number;
    processes: { name: string; mem: number }[];
  };
  network: {
    rxSec: number;  // 下载速度 bytes/s
    txSec: number;  // 上传速度 bytes/s
    rxTotal: number;
    txTotal: number;
    iface: string;
  };
}

export function startSystemMonitor(interval = 3000) {
  subscriberCount++;
  if (monitorRunning) return;
  monitorRunning = true;

  const update = async () => {
    try {
      // Fetch lightweight data every tick
      const [cpuLoad, mem, netStats] = await Promise.all([
        si.currentLoad(),
        si.mem(),
        si.networkStats(),
      ]);

      // Fetch heavy process list less frequently
      processTickCounter++;
      if (processTickCounter >= PROCESS_REFRESH_INTERVAL || cachedTopCpuProcs.length === 0) {
        processTickCounter = 0;
        const processes = await si.processes();
        const filtered = processes.list.filter(
          (p) => !p.name.toLowerCase().includes('idle') && p.name !== 'System Idle Process'
        );
        cachedTopCpuProcs = filtered
          .sort((a, b) => b.cpu - a.cpu)
          .slice(0, 5)
          .map((p) => ({ name: p.name, cpu: Math.round(p.cpu * 10) / 10 }));
        cachedTopMemProcs = filtered
          .sort((a, b) => b.mem - a.mem)
          .slice(0, 5)
          .map((p) => ({
            name: p.name,
            mem: Math.round(p.mem * 10) / 10,
            memBytes: Math.round((p.mem / 100) * mem.total),
          }));
      }

      // 取第一个网络接口
      const net = netStats[0] || { rx_sec: 0, tx_sec: 0, rx_bytes: 0, tx_bytes: 0, iface: 'unknown' };

      const data: SystemData = {
        cpu: {
          usage: Math.round(cpuLoad.currentLoad * 10) / 10,
          processes: cachedTopCpuProcs,
        },
        memory: {
          used: mem.used,
          total: mem.total,
          processes: cachedTopMemProcs,
        },
        network: {
          rxSec: net.rx_sec || 0,
          txSec: net.tx_sec || 0,
          rxTotal: net.rx_bytes || 0,
          txTotal: net.tx_bytes || 0,
          iface: net.iface || 'unknown',
        },
      };

      // 广播给所有窗口
      for (const win of getAllWindows()) {
        win.webContents.send('system-data', data);
      }
    } catch (e) {
      console.error('System monitor error:', e);
    }
  };

  // First update, then schedule next after completion to avoid overlap
  const scheduleNext = () => {
    if (!monitorRunning) return;
    timerId = setTimeout(async () => {
      await update();
      scheduleNext();
    }, interval);
  };
  update().then(scheduleNext);
}

export function stopSystemMonitor(force = false) {
  subscriberCount = force ? 0 : Math.max(0, subscriberCount - 1);
  if (subscriberCount > 0) return;

  monitorRunning = false;
  if (timerId) {
    clearTimeout(timerId);
    timerId = undefined;
  }
}
