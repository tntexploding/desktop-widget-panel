import React from 'react';

// ===== 受信任的本地插件执行环境 =====
// 专用模块协议只提供经过主进程校验的本地脚本，但这不构成安全沙箱：
// 插件仍可访问浏览器全局对象和 preload 暴露的能力。只执行用户已审查的插件。

export interface PluginData {
  manifest: {
    type: string;
    name: string;
    version: string;
    author?: string;
    description?: string;
    defaultColSpan?: number;
    defaultRowSpan?: number;
    minColSpan?: number;
    minRowSpan?: number;
    defaultSettings?: Record<string, any>;
  };
  widgetModuleUrl: string;
  settingsModuleUrl?: string;
  cssCode?: string;
}

export interface LoadedPlugin {
  type: string;
  label: string;
  defaultColSpan: number;
  defaultRowSpan: number;
  minColSpan: number;
  minRowSpan: number;
  defaultSettings: Record<string, any>;
  Widget: React.ComponentType<any>;
  SettingsPanel?: React.ComponentType<any>;
}

// 插件可用的 API
function createPluginAPI() {
  return Object.freeze({
    React,
    useState: React.useState,
    useEffect: React.useEffect,
    useCallback: React.useCallback,
    useMemo: React.useMemo,
    useRef: React.useRef,
    createElement: React.createElement,
    Fragment: React.Fragment,
  });
}

type PluginRuntimeGlobal = typeof globalThis & {
  __DESKTOP_CONSOLE_PLUGIN_API__?: ReturnType<typeof createPluginAPI>;
};

function ensurePluginAPI(): void {
  const runtimeGlobal = globalThis as PluginRuntimeGlobal;
  if (runtimeGlobal.__DESKTOP_CONSOLE_PLUGIN_API__) return;
  Object.defineProperty(runtimeGlobal, '__DESKTOP_CONSOLE_PLUGIN_API__', {
    value: createPluginAPI(),
    configurable: false,
    enumerable: false,
    writable: false,
  });
}

// 插件作为主进程白名单协议提供的 ES module 加载；不需要 eval/Function。
async function importPluginModule(moduleUrl: string, pluginType: string): Promise<any> {
  try {
    const parsed = new URL(moduleUrl);
    if (parsed.protocol !== 'desktop-console-plugin:' || parsed.hostname !== 'runtime') {
      throw new Error('插件模块地址无效');
    }
    ensurePluginAPI();
    const namespace = await import(/* @vite-ignore */ parsed.toString());
    return namespace.default;
  } catch (e: any) {
    console.error(`[Plugin Runtime] failed to import plugin ${pluginType}:`, e?.message || 'unknown error');
    return null;
  }
}

// 注入 CSS
function injectCSS(cssCode: string | undefined, pluginType: string) {
  document.head.querySelector(`style[data-plugin="${CSS.escape(pluginType)}"]`)?.remove();
  if (!cssCode) return;

  const style = document.createElement('style');
  style.setAttribute('data-plugin', pluginType);
  style.textContent = cssCode;
  document.head.appendChild(style);
}

// 创建错误回退组件
function createErrorWidget(pluginType: string, error: string): React.ComponentType<any> {
  return function ErrorWidget() {
    return React.createElement('div', {
      style: {
        color: '#ff6b6b',
        fontSize: '11px',
        padding: '8px',
        textAlign: 'center',
      },
    },
      React.createElement('div', { style: { marginBottom: '4px', fontWeight: 700 } }, `插件 "${pluginType}" 加载失败`),
      React.createElement('div', { style: { color: '#4a6a7e', fontSize: '10px' } }, error),
    );
  };
}

// ===== 加载单个插件 =====
export async function loadPlugin(data: PluginData): Promise<LoadedPlugin> {
  const { manifest, widgetModuleUrl, settingsModuleUrl, cssCode } = data;

  // 注入 CSS
  injectCSS(cssCode, manifest.type);

  // 加载主组件
  let Widget: React.ComponentType<any>;
  const widgetExports = await importPluginModule(widgetModuleUrl, manifest.type);

  if (!widgetExports) {
    Widget = createErrorWidget(manifest.type, '代码执行失败');
  } else if (typeof widgetExports === 'function') {
    // 直接导出组件函数
    Widget = widgetExports;
  } else if (widgetExports.default) {
    Widget = widgetExports.default;
  } else if (widgetExports.Widget) {
    Widget = widgetExports.Widget;
  } else {
    Widget = createErrorWidget(manifest.type, '未找到 Widget 导出');
  }

  // 加载设置面板（可选）
  let SettingsPanel: React.ComponentType<any> | undefined;
  if (settingsModuleUrl) {
    const settingsExports = await importPluginModule(settingsModuleUrl, manifest.type + ':settings');
    if (settingsExports) {
      if (typeof settingsExports === 'function') {
        SettingsPanel = settingsExports;
      } else if (settingsExports.default) {
        SettingsPanel = settingsExports.default;
      } else if (settingsExports.SettingsPanel) {
        SettingsPanel = settingsExports.SettingsPanel;
      }
    }
  }

  return {
    type: manifest.type,
    label: manifest.name,
    defaultColSpan: manifest.defaultColSpan ?? 4,
    defaultRowSpan: manifest.defaultRowSpan ?? 4,
    minColSpan: manifest.minColSpan ?? 1,
    minRowSpan: manifest.minRowSpan ?? 1,
    defaultSettings: manifest.defaultSettings ?? {},
    Widget,
    SettingsPanel,
  };
}

// ===== 批量加载所有插件 =====
export async function loadAllPlugins(): Promise<LoadedPlugin[]> {
  if (!window.electronAPI?.listPlugins) return [];

  try {
    const pluginDataList: PluginData[] = await window.electronAPI.listPlugins();
    if (!Array.isArray(pluginDataList)) return [];

    const loaded: LoadedPlugin[] = [];
    for (const data of pluginDataList) {
      try {
        const plugin = await loadPlugin(data);
        loaded.push(plugin);
        console.log(`[Plugin Runtime] registered: ${plugin.type} (${plugin.label})`);
      } catch (e: any) {
        console.error(`[Plugin Runtime] failed to load plugin ${data.manifest.type}:`, e.message);
      }
    }
    return loaded;
  } catch (e: any) {
    console.error('[Plugin Runtime] failed to load plugin list:', e.message);
    return [];
  }
}
