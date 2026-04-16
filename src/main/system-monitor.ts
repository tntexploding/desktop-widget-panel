import * as si from 'systeminformation';
import { BrowserWindow } from 'electron';

let timerId: NodeJS.Timeout | undefined;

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

export function startSystemMonitor(_window: BrowserWindow, interval = 2000) {
  const update = async () => {
    try {
      // 并行获取所有数据
      const [cpuLoad, mem, processes, netStats] = await Promise.all([
        si.currentLoad(),
        si.mem(),
        si.processes(),
        si.networkStats(),
      ]);

      // 过滤掉系统空闲进程
      const filtered = processes.list.filter(
        (p) => !p.name.toLowerCase().includes('idle') && p.name !== 'System Idle Process'
      );

      // CPU 占用前 5 的进程
      const topCpuProcs = filtered
        .sort((a, b) => b.cpu - a.cpu)
        .slice(0, 5)
        .map((p) => ({ name: p.name, cpu: Math.round(p.cpu * 10) / 10 }));

      // 内存占用前 5 的进程（mem 是百分比，转换为实际 GB）
      const topMemProcs = filtered
        .sort((a, b) => b.mem - a.mem)
        .slice(0, 5)
        .map((p) => ({
          name: p.name,
          mem: Math.round(p.mem * 10) / 10,
          memBytes: Math.round((p.mem / 100) * mem.total),
        }));

      // 取第一个网络接口
      const net = netStats[0] || { rx_sec: 0, tx_sec: 0, rx_bytes: 0, tx_bytes: 0, iface: 'unknown' };

      const data: SystemData = {
        cpu: {
          usage: Math.round(cpuLoad.currentLoad * 10) / 10,
          processes: topCpuProcs,
        },
        memory: {
          used: mem.used,
          total: mem.total,
          processes: topMemProcs,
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

  // 立即执行一次
  update();
  timerId = setInterval(update, interval);
}

export function stopSystemMonitor() {
  if (timerId) {
    clearInterval(timerId);
    timerId = undefined;
  }
}