import { app, BrowserWindow, Tray, Menu, globalShortcut, nativeImage, screen, ipcMain, dialog, clipboard, shell, Notification } from 'electron';
import * as fs from 'fs';

import * as path from 'path';
import { registerStorageHandlers } from './storage';
import { startQQBridge, stopQQBridge, sendMessage, pollMessages } from './qq-bridge';
import { startScheduler, stopScheduler, updateSchedulerTasks, runTaskNow, getTaskLogs, killTask } from './task-scheduler';
import { registerPluginHandlers } from './plugin-loader';

// GPU acceleration hints for transparent windows
app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

// 设置应用名称（用于系统通知标题）
app.setName('桌面小组件面板');
if (process.platform === 'win32') {
  app.setAppUserModelId('桌面小组件面板');
}

// 每个显示器对应一个窗口
const windows: Map<number, BrowserWindow> = new Map();
let tray: Tray | null = null;
let isOnTop = false;
// 记录哪些显示器被选中（用 display.id）
let activeDisplayIds: Set<number> = new Set();

const { startSystemMonitor, stopSystemMonitor } = require('./system-monitor');

function togglePanel() {
  if (windows.size === 0) return;
  isOnTop = !isOnTop;
  for (const win of windows.values()) {
    if (isOnTop) {
      win.setAlwaysOnTop(true, 'floating');
      win.focus();
    } else {
      win.setAlwaysOnTop(false);
      win.blur();
    }
  }
}

function createWindowForDisplay(display: Electron.Display) {
  // 如果该显示器已有窗口，跳过
  if (windows.has(display.id)) return;

  const { x, y, width, height } = display.bounds;

  const win = new BrowserWindow({
    x,
    y,
    width,
    height,
    transparent: true,
    frame: false,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  const isDev = !app.isPackaged;
  if (isDev) {
    win.loadURL('http://localhost:5173');
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  win.setAlwaysOnTop(isOnTop, isOnTop ? 'floating' : undefined as any);

  win.on('closed', () => {
    windows.delete(display.id);
    if (windows.size === 0) {
      stopSystemMonitor();
    }
  });

  windows.set(display.id, win);
}

function removeWindowForDisplay(displayId: number) {
  const win = windows.get(displayId);
  if (win) {
    win.close();
    // closed 事件会处理 map 清理
  }
}

function getDisplayLabel(display: Electron.Display, index: number): string {
  const { width, height } = display.size;
  const primary = display.id === screen.getPrimaryDisplay().id ? ' (主)' : '';
  return `显示器 ${index + 1}${primary} - ${width}×${height}`;
}

function buildTrayMenu() {
  const displays = screen.getAllDisplays();

  const displayMenuItems: Electron.MenuItemConstructorOptions[] = displays.map((display, index) => ({
    label: getDisplayLabel(display, index),
    type: 'checkbox' as const,
    checked: activeDisplayIds.has(display.id),
    click: () => {
      if (activeDisplayIds.has(display.id)) {
        activeDisplayIds.delete(display.id);
        removeWindowForDisplay(display.id);
      } else {
        activeDisplayIds.add(display.id);
        createWindowForDisplay(display);
      }
      // 重建菜单以更新勾选状态
      buildTrayMenu();
    },
  }));

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '切换面板 (Ctrl+Shift+D)',
      click: togglePanel,
    },
    { type: 'separator' },
    { label: '显示器', enabled: false },
    ...displayMenuItems,
    { type: 'separator' },
    {
      label: '退出',
      click: () => app.quit(),
    },
  ]);

  tray!.setContextMenu(contextMenu);
}

function createTray() {
  const icon = nativeImage.createFromDataURL(
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAMklEQVQ4T2P8z8BQz0BAwMCIBjAcYGBgqEczAcMFDAwM9eguwOoCBgYGdBcMfBgMIAAAJHkIEWnCzFAAAAAASUVORK5CYII='
  );
  tray = new Tray(icon);
  tray.setToolTip('Desktop Widget Panel');
  tray.on('click', togglePanel);
  buildTrayMenu();
}

app.whenReady().then(() => {
  registerStorageHandlers();
  registerPluginHandlers();

  // System monitor: start/stop on demand from renderer
  ipcMain.handle('monitor:start', () => {
    const win = BrowserWindow.getAllWindows().find(w => !w.isDestroyed());
    if (win) startSystemMonitor(win, 3000);
    return { success: true };
  });
  ipcMain.handle('monitor:stop', () => {
    stopSystemMonitor();
    return { success: true };
  });

  // QQ Bridge IPC
  let qqBridgeRunning = false;

  ipcMain.handle('qq:start', (_event, config: { napcatApiUrl: string }) => {
    try {
      startQQBridge(config);
      qqBridgeRunning = true;
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('qq:stop', () => {
    stopQQBridge();
    qqBridgeRunning = false;
    return { success: true };
  });

  ipcMain.handle('qq:status', () => {
    return { running: qqBridgeRunning };
  });

  // 发送消息
  ipcMain.handle('qq:send', async (_event, data: { type: string; id: number; content: string }) => {
    try {
      const result = await sendMessage(data.type as 'group' | 'private', data.id, data.content);
      return result;
    } catch (e: any) {
      return { status: 'failed', error: e.message };
    }
  });

  // 代理下载图片（绕过渲染进程的安全限制）
  ipcMain.handle('qq:proxyImage', async (_event, url: string) => {
    try {
      const https = require('https');
      const http = require('http');
      const mod = url.startsWith('https') ? https : http;

      return await new Promise<string>((resolve, reject) => {
        mod.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res: any) => {
          // Follow redirects
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            mod.get(res.headers.location, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res2: any) => {
              const chunks: Buffer[] = [];
              res2.on('data', (chunk: Buffer) => chunks.push(chunk));
              res2.on('end', () => {
                const buf = Buffer.concat(chunks);
                const mime = res2.headers['content-type'] || 'image/png';
                resolve(`data:${mime};base64,${buf.toString('base64')}`);
              });
              res2.on('error', reject);
            }).on('error', reject);
            return;
          }

          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const buf = Buffer.concat(chunks);
            const mime = res.headers['content-type'] || 'image/png';
            resolve(`data:${mime};base64,${buf.toString('base64')}`);
          });
          res.on('error', reject);
        }).on('error', reject);
      });
    } catch (e: any) {
      console.error('[QQ Bridge] proxy image error:', e.message);
      return '';
    }
  });

  // ===== 图片操作 =====
  ipcMain.handle('image:save', async (_event, data: { dataUrl: string; originalUrl: string; openFolder?: boolean }) => {
    try {
      const fs = require('fs');
      const path = require('path');

      // Extract extension from original URL or default to png
      let ext = 'png';
      if (data.originalUrl) {
        const urlPath = data.originalUrl.split('?')[0];
        const match = urlPath.match(/\.(png|jpg|jpeg|gif|webp|bmp)$/i);
        if (match) ext = match[1].toLowerCase();
      }
      // Also check data URL mime
      const mimeMatch = data.dataUrl.match(/^data:image\/(\w+);/);
      if (mimeMatch) {
        const mimeExt = mimeMatch[1] === 'jpeg' ? 'jpg' : mimeMatch[1];
        ext = mimeExt;
      }

      const defaultName = `image_${Date.now()}.${ext}`;

      const result = await dialog.showSaveDialog({
        title: '保存图片',
        defaultPath: path.join(app.getPath('pictures'), defaultName),
        filters: [
          { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, cancelled: true };
      }

      // Decode base64 data URL to buffer
      const base64Data = data.dataUrl.replace(/^data:image\/\w+;base64,/, '');
      const buffer = Buffer.from(base64Data, 'base64');
      fs.writeFileSync(result.filePath, buffer);

      if (data.openFolder) {
        shell.showItemInFolder(result.filePath);
      }

      return { success: true, filePath: result.filePath, filename: path.basename(result.filePath) };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ===== 日历 ICS 操作 =====
  ipcMain.handle('calendar:importICS', async () => {
    try {
      const fs = require('fs');
      const result = await dialog.showOpenDialog({
        title: '导入 ICS 文件',
        filters: [
          { name: 'iCalendar', extensions: ['ics'] },
          { name: '所有文件', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, cancelled: true };
      }

      const content = fs.readFileSync(result.filePaths[0], 'utf-8');
      return { success: true, content, filePath: result.filePaths[0] };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('calendar:exportICS', async (_event, content: string) => {
    try {
      const fs = require('fs');
      const pathMod = require('path');
      const defaultName = `calendar_${new Date().toISOString().slice(0, 10)}.ics`;

      const result = await dialog.showSaveDialog({
        title: '导出 ICS 文件',
        defaultPath: pathMod.join(app.getPath('documents'), defaultName),
        filters: [
          { name: 'iCalendar', extensions: ['ics'] },
          { name: '所有文件', extensions: ['*'] },
        ],
      });

      if (result.canceled || !result.filePath) {
        return { success: false, cancelled: true };
      }

      fs.writeFileSync(result.filePath, content, 'utf-8');
      return { success: true, filePath: result.filePath };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ===== 快捷启动 =====
  ipcMain.handle('launcher:exec', async (_event, target: string) => {
    try {
      // URL: 用默认浏览器打开
      if (/^https?:\/\//i.test(target)) {
        await shell.openExternal(target);
        return { success: true };
      }
      // 文件路径: 用系统默认方式打开 (exe, bat, lnk, etc.)
      const resolved = path.resolve(target);
      const err = await shell.openPath(resolved);
      if (err) return { success: false, error: err };
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('launcher:getIcon', async (_event, filePath: string) => {
    try {
      const resolved = path.resolve(filePath);
      if (!fs.existsSync(resolved)) return { success: false, error: 'File not found' };
      // .lnk 快捷方式：解析目标路径，从目标获取图标
      let iconTarget = resolved;
      if (resolved.toLowerCase().endsWith('.lnk')) {
        try {
          const shortcut = shell.readShortcutLink(resolved);
          if (shortcut.target && fs.existsSync(shortcut.target)) {
            iconTarget = shortcut.target;
          }
        } catch { /* 解析失败则用原文件 */ }
      }
      const icon = await app.getFileIcon(iconTarget, { size: 'large' });
      const dataUrl = icon.toDataURL();
      return { success: true, dataUrl };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('launcher:getFileInfo', async (_event, filePath: string) => {
    try {
      const resolved = path.resolve(filePath);
      if (!fs.existsSync(resolved)) return { success: false, error: 'File not found' };
      let iconTarget = resolved;
      let displayName = path.basename(resolved, path.extname(resolved));
      if (resolved.toLowerCase().endsWith('.lnk')) {
        try {
          const shortcut = shell.readShortcutLink(resolved);
          if (shortcut.target && fs.existsSync(shortcut.target)) {
            iconTarget = shortcut.target;
          }
        } catch { /* ignore */ }
      }
      const icon = await app.getFileIcon(iconTarget, { size: 'large' });
      return { success: true, name: displayName, dataUrl: icon.toDataURL() };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('launcher:pickFile', async () => {
    try {
      const result = await dialog.showOpenDialog({
        title: '选择程序或快捷方式',
        filters: [
          { name: '可执行文件', extensions: ['exe', 'bat', 'cmd', 'lnk', 'url'] },
          { name: '所有文件', extensions: ['*'] },
        ],
        properties: ['openFile'],
      });
      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, cancelled: true };
      }
      const fp = result.filePaths[0];
      let iconTarget = fp;
      const displayName = path.basename(fp, path.extname(fp));
      // .lnk: 解析目标以获取正确图标
      if (fp.toLowerCase().endsWith('.lnk')) {
        try {
          const shortcut = shell.readShortcutLink(fp);
          if (shortcut.target && fs.existsSync(shortcut.target)) {
            iconTarget = shortcut.target;
          }
        } catch { /* ignore */ }
      }
      const icon = await app.getFileIcon(iconTarget, { size: 'large' });
      return { success: true, filePath: fp, name: displayName, dataUrl: icon.toDataURL() };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // ===== 任务计划 =====
  ipcMain.handle('task:startScheduler', (_event, tasks: any[]) => {
    try {
      startScheduler(tasks);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('task:stopScheduler', () => {
    stopScheduler();
    return { success: true };
  });

  ipcMain.handle('task:updateTasks', (_event, tasks: any[]) => {
    updateSchedulerTasks(tasks);
    return { success: true };
  });

  ipcMain.handle('task:runNow', async (_event, taskId: string) => {
    try {
      const result = await runTaskNow(taskId);
      return result;
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('task:kill', (_event, taskId: string) => {
    return { success: killTask(taskId) };
  });

  ipcMain.handle('task:getLogs', (_event, data: { taskId?: string; limit?: number }) => {
    return getTaskLogs(data.taskId, data.limit);
  });

  // 跨磁贴通信：任务计划 → 日程/快捷启动
  ipcMain.handle('crossWidget:addCalendarEvent', (_event, eventData: any) => {
    // 广播给渲染进程，由 App.tsx 处理注入
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('cross-widget-event', { type: 'addCalendarEvent', data: eventData });
      }
    }
    return { success: true };
  });

  ipcMain.handle('crossWidget:addLauncherItem', (_event, itemData: any) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('cross-widget-event', { type: 'addLauncherItem', data: itemData });
      }
    }
    return { success: true };
  });

  // ===== 系统通知 =====
  ipcMain.handle('notification:show', (_event, data: { title: string; body: string }) => {
    try {
      if (Notification.isSupported()) {
        const notification = new Notification({
          title: data.title,
          body: data.body,
          silent: false,
        });
        notification.show();
        return { success: true };
      }
      return { success: false, error: 'Notifications not supported' };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('image:copyToClipboard', async (_event, dataUrl: string) => {
    try {
      const img = nativeImage.createFromDataURL(dataUrl);
      if (img.isEmpty()) {
        return { success: false, error: 'Invalid image data' };
      }
      clipboard.writeImage(img);
      return { success: true };
    } catch (e: any) {
      return { success: false, error: e.message };
    }
  });

  // 获取消息（轮询 NapCat API）
  ipcMain.handle('qq:getMessages', async (_event, data: { type: string; id: number; count: number }) => {
    try {
      const messages = await pollMessages(data.type as 'group' | 'private', data.id, data.count);
      return { messages };
    } catch (e: any) {
      return { messages: [], error: e.message };
    }
  });

  // 默认在主显示器上创建窗口
  const primaryDisplay = screen.getPrimaryDisplay();
  activeDisplayIds.add(primaryDisplay.id);
  createWindowForDisplay(primaryDisplay);

  createTray();

  // 注册全局快捷键 Ctrl+Shift+D 切换面板
  globalShortcut.register('Ctrl+Shift+D', togglePanel);

  // 监听显示器变化（插拔显示器）
  screen.on('display-added', () => buildTrayMenu());
  screen.on('display-removed', (_, display) => {
    activeDisplayIds.delete(display.id);
    removeWindowForDisplay(display.id);
    buildTrayMenu();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    const primaryDisplay = screen.getPrimaryDisplay();
    activeDisplayIds.add(primaryDisplay.id);
    createWindowForDisplay(primaryDisplay);
  }
});