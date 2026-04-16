import { app, ipcMain } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

// ===== 插件 Manifest =====
export interface PluginManifest {
  // 必须
  type: string;              // 唯一标识，如 "weather", "todo"
  name: string;              // 显示名称
  version: string;           // 版本号
  // 可选
  author?: string;
  description?: string;
  defaultColSpan?: number;   // 默认宽度（网格列数）
  defaultRowSpan?: number;   // 默认高度（网格行数）
  minColSpan?: number;
  minRowSpan?: number;
  // 入口文件（相对于插件目录）
  entry?: string;            // 默认 "widget.js"
  settingsEntry?: string;    // 设置面板入口，默认无
  // 默认设置
  defaultSettings?: Record<string, any>;
}

export interface PluginInfo {
  manifest: PluginManifest;
  dirPath: string;           // 插件目录绝对路径
  widgetCode: string;        // widget.js 的内容
  settingsCode?: string;     // settings.js 的内容（可选）
  cssCode?: string;          // widget.css 的内容（可选）
}

// ===== 路径 =====
const getPluginsDir = () => path.join(app.getPath('userData'), 'panel-data', 'plugins');

function ensurePluginsDir() {
  const dir = getPluginsDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// ===== 加载单个插件 =====
function loadPlugin(pluginDir: string): PluginInfo | null {
  const manifestPath = path.join(pluginDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.warn(`[Plugin] skipped ${path.basename(pluginDir)}: missing manifest.json`);
    return null;
  }

  try {
    const manifest: PluginManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));

    // 验证必要字段
    if (!manifest.type || !manifest.name) {
      console.warn(`[Plugin] skipped ${path.basename(pluginDir)}: manifest missing type or name`);
      return null;
    }

    // 读取入口文件
    const entryFile = manifest.entry || 'widget.js';
    const entryPath = path.join(pluginDir, entryFile);
    if (!fs.existsSync(entryPath)) {
      console.warn(`[Plugin] skipped ${manifest.type}: missing entry file ${entryFile}`);
      return null;
    }
    const widgetCode = fs.readFileSync(entryPath, 'utf-8');

    // 读取设置面板（可选）
    let settingsCode: string | undefined;
    const settingsFile = manifest.settingsEntry || 'settings.js';
    const settingsPath = path.join(pluginDir, settingsFile);
    if (fs.existsSync(settingsPath)) {
      settingsCode = fs.readFileSync(settingsPath, 'utf-8');
    }

    // 读取 CSS（可选）
    let cssCode: string | undefined;
    const cssPath = path.join(pluginDir, 'widget.css');
    if (fs.existsSync(cssPath)) {
      cssCode = fs.readFileSync(cssPath, 'utf-8');
    }

    console.log(`[Plugin] loaded: ${manifest.type} (${manifest.name} v${manifest.version})`);
    return { manifest, dirPath: pluginDir, widgetCode, settingsCode, cssCode };
  } catch (e: any) {
    console.error(`[Plugin] failed to load ${path.basename(pluginDir)}:`, e.message);
    return null;
  }
}

// ===== 扫描所有插件 =====
function loadAllPlugins(): PluginInfo[] {
  ensurePluginsDir();
  const pluginsDir = getPluginsDir();
  const plugins: PluginInfo[] = [];

  const entries = fs.readdirSync(pluginsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const plugin = loadPlugin(path.join(pluginsDir, entry.name));
    if (plugin) plugins.push(plugin);
  }

  console.log(`[Plugin] total loaded: ${plugins.length} plugin(s)`);
  return plugins;
}

// ===== 注册 IPC =====
export function registerPluginHandlers() {
  // 获取所有插件信息（渲染进程启动时调用）
  ipcMain.handle('plugin:list', () => {
    const plugins = loadAllPlugins();
    return plugins.map((p) => ({
      manifest: p.manifest,
      widgetCode: p.widgetCode,
      settingsCode: p.settingsCode,
      cssCode: p.cssCode,
    }));
  });

  // 获取插件目录路径
  ipcMain.handle('plugin:getDir', () => {
    ensurePluginsDir();
    return getPluginsDir();
  });

  // 重新加载插件（热重载）
  ipcMain.handle('plugin:reload', () => {
    const plugins = loadAllPlugins();
    return plugins.map((p) => ({
      manifest: p.manifest,
      widgetCode: p.widgetCode,
      settingsCode: p.settingsCode,
      cssCode: p.cssCode,
    }));
  });
}