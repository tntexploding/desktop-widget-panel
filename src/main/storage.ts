import { app, ipcMain } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

// ===== 路径 =====
const getBaseDir = () => path.join(app.getPath('userData'), 'panel-data');
const getWidgetsDir = () => path.join(getBaseDir(), 'widgets');
const getLayoutPath = () => path.join(getBaseDir(), 'layout.json');
const getPanelSettingsPath = () => path.join(getBaseDir(), 'panel-settings.json');

// ===== 统一的磁贴文件格式 =====
// 每个 .json 文件的结构
export interface WidgetFile {
  // 元信息
  id: string;
  type: string;        // 'clock' | 'system' | 'api' | ...
  version: 1;
  // 显示
  title: string;
  // 自定义设置（每种磁贴不同）
  settings: Record<string, any>;
}

// layout.json 只存位置信息和磁贴引用
export interface LayoutFile {
  version: 1;
  items: LayoutItem[];
}

export interface LayoutItem {
  widgetId: string;    // 对应 widgets/ 下的文件名（不含 .json）
  x: number;
  y: number;
  w: number;
  h: number;
}

// ===== 默认数据 =====
const defaultWidgets: WidgetFile[] = [
  {
    id: 'clock-1', type: 'clock', version: 1, title: '时钟',
    settings: {
      hour12: false,
      showDate: true,
      showSeconds: true,
      style: {
        fontSize: 34,
        accentColor: '#00d4ff',
        fontColor: '#4a9ece',
      },
    },
  },
  {
    id: 'system-1', type: 'system', version: 1, title: '系统监控',
    settings: {
      ringSize: 100,
      showNetwork: true,
      showLegend: true,
      style: {
        accentColor: '#00d4ff',
      },
    },
  },
  {
    id: 'api-1', type: 'api', version: 1, title: 'API 数据',
    settings: {
      url: '',
      interval: 30000,
      displayFields: [],
      style: {
        accentColor: '#00d4ff',
      },
    },
  },
];

const defaultLayout: LayoutFile = {
  version: 1,
  items: [
    { widgetId: 'clock-1', x: 0, y: 0, w: 4, h: 3 },
    { widgetId: 'system-1', x: 5, y: 0, w: 8, h: 5 },
    { widgetId: 'api-1', x: 14, y: 0, w: 4, h: 3 },
  ],
};

// ===== 确保目录存在 =====
function ensureDirs() {
  const dirs = [getBaseDir(), getWidgetsDir()];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

// ===== 磁贴文件操作 =====
function loadWidgetFile(id: string): WidgetFile | null {
  const filePath = path.join(getWidgetsDir(), `${id}.json`);
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (e) {
    console.error(`Failed to load widget ${id}:`, e);
  }
  return null;
}

async function saveWidgetFile(widget: WidgetFile): Promise<boolean> {
  const filePath = path.join(getWidgetsDir(), `${widget.id}.json`);
  try {
    await fs.promises.writeFile(filePath, JSON.stringify(widget, null, 2), 'utf-8');
    return true;
  } catch (e) {
    console.error(`Failed to save widget ${widget.id}:`, e);
    return false;
  }
}

function deleteWidgetFile(id: string): boolean {
  const filePath = path.join(getWidgetsDir(), `${id}.json`);
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    return true;
  } catch (e) {
    console.error(`Failed to delete widget ${id}:`, e);
    return false;
  }
}

// ===== 布局文件操作 =====
function loadLayoutFile(): LayoutFile {
  const filePath = getLayoutPath();
  try {
    if (fs.existsSync(filePath)) {
      const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (data.version === 1 && Array.isArray(data.items)) {
        return data;
      }
    }
  } catch (e) {
    console.error('Failed to load layout:', e);
  }
  return defaultLayout;
}

async function saveLayoutFile(layout: LayoutFile): Promise<boolean> {
  const filePath = getLayoutPath();
  try {
    await fs.promises.writeFile(filePath, JSON.stringify(layout, null, 2), 'utf-8');
    return true;
  } catch (e) {
    console.error('Failed to save layout:', e);
    return false;
  }
}

// ===== 全局面板设置操作 =====
function loadPanelSettings(): Record<string, any> | null {
  const filePath = getPanelSettingsPath();
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    }
  } catch (e) {
    console.error('Failed to load panel settings:', e);
  }
  return null;
}

async function savePanelSettings(settings: Record<string, any>): Promise<boolean> {
  const filePath = getPanelSettingsPath();
  try {
    ensureDirs();
    await fs.promises.writeFile(filePath, JSON.stringify(settings, null, 2), 'utf-8');
    return true;
  } catch (e) {
    console.error('Failed to save panel settings:', e);
    return false;
  }
}

// ===== 初始化：首次运行时创建默认文件 =====
function initDefaults() {
  ensureDirs();
  if (!fs.existsSync(getLayoutPath())) {
    for (const w of defaultWidgets) {
      fs.writeFileSync(
        path.join(getWidgetsDir(), `${w.id}.json`),
        JSON.stringify(w, null, 2),
        'utf-8',
      );
    }
    fs.writeFileSync(getLayoutPath(), JSON.stringify(defaultLayout, null, 2), 'utf-8');
  }
}

// ===== 加载完整数据（布局 + 所有磁贴） =====
function loadAll() {
  initDefaults();
  const layout = loadLayoutFile();
  const widgets: (WidgetFile & { x: number; y: number; w: number; h: number })[] = [];

  for (const item of layout.items) {
    const widget = loadWidgetFile(item.widgetId);
    if (widget) {
      widgets.push({ ...widget, x: item.x, y: item.y, w: item.w, h: item.h });
    }
  }

  return { layout, widgets };
}

// ===== 注册 IPC 处理器 =====
export function registerStorageHandlers() {
  // 加载全部
  ipcMain.handle('layout:load', () => loadAll());

  // 保存布局位置
  ipcMain.handle('layout:save', (_event, items: LayoutItem[]) => {
    return saveLayoutFile({ version: 1, items });
  });

  // 保存单个磁贴
  ipcMain.handle('widget:save', (_event, widget: WidgetFile) => {
    return saveWidgetFile(widget);
  });

  // 删除磁贴
  ipcMain.handle('widget:delete', (_event, id: string) => {
    return deleteWidgetFile(id);
  });

  // 全局面板设置
  ipcMain.handle('panel:loadSettings', () => loadPanelSettings());
  ipcMain.handle('panel:saveSettings', (_event, settings: Record<string, any>) => {
    return savePanelSettings(settings);
  });

  // 获取存储路径
  ipcMain.handle('layout:getPath', () => getBaseDir());

  // 列出所有已保存的磁贴文件
  ipcMain.handle('widget:list', () => {
    ensureDirs();
    const dir = getWidgetsDir();
    return fs.readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const data = loadWidgetFile(f.replace('.json', ''));
        return data;
      })
      .filter(Boolean);
  });
}
