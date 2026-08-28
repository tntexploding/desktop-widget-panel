import React from 'react';

// ===== 插件沙箱执行环境 =====
// 插件 JS 通过 Function 构造器在受限环境中执行
// 插件可以访问 React 和一组预定义的工具函数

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
  widgetCode: string;
  settingsCode?: string;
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
  return {
    React,
    useState: React.useState,
    useEffect: React.useEffect,
    useCallback: React.useCallback,
    useMemo: React.useMemo,
    useRef: React.useRef,
    createElement: React.createElement,
    Fragment: React.Fragment,
  };
}

// 执行插件代码，返回导出的组件
function executePluginCode(code: string, pluginType: string): any {
  const api = createPluginAPI();

  // 构建模块环境
  // 插件代码应该是一个立即执行函数，返回 { Widget, SettingsPanel? }
  // 或者使用 module.exports / exports 模式
  const moduleObj = { exports: {} as any };
  const exportsObj = moduleObj.exports;

  try {
    const fn = new Function(
      'module', 'exports', 'React',
      'useState', 'useEffect', 'useCallback', 'useMemo', 'useRef',
      'createElement', 'Fragment',
      code
    );

    fn(
      moduleObj, exportsObj, api.React,
      api.useState, api.useEffect, api.useCallback, api.useMemo, api.useRef,
      api.createElement, api.Fragment,
    );

    return moduleObj.exports;
  } catch (e: any) {
    console.error(`[Plugin Runtime] failed to execute plugin ${pluginType}:`, e.message);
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
export function loadPlugin(data: PluginData): LoadedPlugin {
  const { manifest, widgetCode, settingsCode, cssCode } = data;

  // 注入 CSS
  injectCSS(cssCode, manifest.type);

  // 加载主组件
  let Widget: React.ComponentType<any>;
  const widgetExports = executePluginCode(widgetCode, manifest.type);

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
  if (settingsCode) {
    const settingsExports = executePluginCode(settingsCode, manifest.type + ':settings');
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
        const plugin = loadPlugin(data);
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
