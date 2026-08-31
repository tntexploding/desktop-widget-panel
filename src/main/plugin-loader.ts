import { app, protocol } from 'electron';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { isRecord, isSafeIdentifier, jsonByteLengthWithin } from './security-policy';
import { trustedIpcMain as ipcMain } from './ipc-security';

const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_SCRIPT_BYTES = 1024 * 1024;
const MAX_CSS_BYTES = 512 * 1024;
const MAX_PLUGINS = 100;
export const PLUGIN_MODULE_SCHEME = 'desktop-console-plugin';
const PLUGIN_MODULE_HOST = 'runtime';
const PLUGIN_API_GLOBAL = '__DESKTOP_CONSOLE_PLUGIN_API__';

interface PluginModuleRecord {
  source: string;
  digest: string;
}

const pluginModules = new Map<string, PluginModuleRecord>();
let pluginProtocolRegistered = false;

export interface PluginManifest {
  type: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
  defaultColSpan?: number;
  defaultRowSpan?: number;
  minColSpan?: number;
  minRowSpan?: number;
  entry?: string;
  settingsEntry?: string;
  defaultSettings?: Record<string, unknown>;
}

export interface PluginInfo {
  manifest: PluginManifest;
  dirPath: string;
  widgetCode: string;
  settingsCode?: string;
  cssCode?: string;
}

const getPluginsDir = () => path.join(app.getPath('userData'), 'panel-data', 'plugins');

function ensurePluginsDir(): void {
  fs.mkdirSync(getPluginsDir(), { recursive: true });
}

function isPathInside(candidate: string, root: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function readContainedTextFile(
  pluginDir: string,
  relativePath: unknown,
  maximumBytes: number,
  required: boolean,
): string | undefined {
  if (typeof relativePath !== 'string' || !relativePath || relativePath.length > 260 || path.isAbsolute(relativePath)) {
    if (required) throw new Error('插件入口路径无效');
    return undefined;
  }
  const candidate = path.resolve(pluginDir, relativePath);
  if (!isPathInside(candidate, pluginDir) || !fs.existsSync(candidate)) {
    if (required) throw new Error(`缺少插件文件 ${relativePath}`);
    return undefined;
  }
  const stat = fs.lstatSync(candidate);
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maximumBytes) {
    throw new Error(`插件文件 ${relativePath} 不是受支持的普通文件或超过大小限制`);
  }
  const realCandidate = fs.realpathSync(candidate);
  const realPluginDir = fs.realpathSync(pluginDir);
  if (!isPathInside(realCandidate, realPluginDir)) throw new Error(`插件文件 ${relativePath} 越出插件目录`);
  return fs.readFileSync(realCandidate, 'utf8');
}

function optionalText(value: unknown, maximumLength: number): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maximumLength) : undefined;
}

function optionalSpan(value: unknown): number | undefined {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric >= 1 && numeric <= 24 ? numeric : undefined;
}

export function normalizePluginManifest(value: unknown): PluginManifest | null {
  if (!isRecord(value)
    || !isSafeIdentifier(value.type, 64)
    || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 100
    || typeof value.version !== 'string' || !value.version.trim() || value.version.length > 64) return null;

  const defaultSettings = value.defaultSettings === undefined
    ? undefined
    : (isRecord(value.defaultSettings) && jsonByteLengthWithin(value.defaultSettings, 256 * 1024)
      ? value.defaultSettings
      : null);
  if (defaultSettings === null) return null;

  const entry = optionalText(value.entry, 260);
  const settingsEntry = optionalText(value.settingsEntry, 260);
  return {
    type: value.type,
    name: value.name.trim(),
    version: value.version.trim(),
    author: optionalText(value.author, 100),
    description: optionalText(value.description, 1000),
    defaultColSpan: optionalSpan(value.defaultColSpan),
    defaultRowSpan: optionalSpan(value.defaultRowSpan),
    minColSpan: optionalSpan(value.minColSpan),
    minRowSpan: optionalSpan(value.minRowSpan),
    entry,
    settingsEntry,
    defaultSettings,
  };
}

function loadPlugin(pluginDir: string): PluginInfo | null {
  const manifestPath = path.join(pluginDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.warn(`[Plugin] skipped ${path.basename(pluginDir)}: missing manifest.json`);
    return null;
  }

  try {
    const stat = fs.lstatSync(manifestPath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_MANIFEST_BYTES) {
      throw new Error('manifest.json 不是普通文件或超过 64 KB');
    }
    const manifest = normalizePluginManifest(JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '')));
    if (!manifest) throw new Error('manifest.json 缺少有效的 type、name 或 version');

    const widgetCode = readContainedTextFile(pluginDir, manifest.entry || 'widget.js', MAX_SCRIPT_BYTES, true)!;
    const settingsCode = readContainedTextFile(pluginDir, manifest.settingsEntry || 'settings.js', MAX_SCRIPT_BYTES, false);
    const cssCode = readContainedTextFile(pluginDir, 'widget.css', MAX_CSS_BYTES, false);

    console.log(`[Plugin] loaded trusted local extension: ${manifest.type} (${manifest.name} v${manifest.version})`);
    return { manifest, dirPath: pluginDir, widgetCode, settingsCode, cssCode };
  } catch (error: any) {
    console.error(`[Plugin] failed to load ${path.basename(pluginDir)}:`, error.message);
    return null;
  }
}

function loadAllPlugins(): PluginInfo[] {
  ensurePluginsDir();
  const plugins: PluginInfo[] = [];
  const seenTypes = new Set<string>();
  const entries = fs.readdirSync(getPluginsDir(), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .sort((left, right) => left.name.localeCompare(right.name))
    .slice(0, MAX_PLUGINS);

  for (const entry of entries) {
    const plugin = loadPlugin(path.join(getPluginsDir(), entry.name));
    if (!plugin) continue;
    if (seenTypes.has(plugin.manifest.type)) {
      console.warn(`[Plugin] skipped duplicate type: ${plugin.manifest.type}`);
      continue;
    }
    seenTypes.add(plugin.manifest.type);
    plugins.push(plugin);
  }
  console.log(`[Plugin] total loaded: ${plugins.length} trusted local plugin(s)`);
  return plugins;
}

function rendererPluginData(plugin: PluginInfo) {
  const registerModule = (kind: 'widget' | 'settings', code: string): string => {
    const source = buildPluginModuleSource(code);
    const digest = crypto.createHash('sha256').update(source).digest('hex');
    pluginModules.set(`${plugin.manifest.type}/${kind}`, { source, digest });
    return `${PLUGIN_MODULE_SCHEME}://${PLUGIN_MODULE_HOST}/${encodeURIComponent(plugin.manifest.type)}/${kind}.js?v=${digest}`;
  };
  return {
    manifest: plugin.manifest,
    widgetModuleUrl: registerModule('widget', plugin.widgetCode),
    settingsModuleUrl: plugin.settingsCode ? registerModule('settings', plugin.settingsCode) : undefined,
    cssCode: plugin.cssCode,
  };
}

export function buildPluginModuleSource(code: string): string {
  return [
    "'use strict';",
    `const pluginAPI = globalThis.${PLUGIN_API_GLOBAL};`,
    "if (!pluginAPI) throw new Error('DesktopConsole plugin API is unavailable');",
    'const { React, useState, useEffect, useCallback, useMemo, useRef, createElement, Fragment } = pluginAPI;',
    'const module = { exports: {} };',
    'const exports = module.exports;',
    code,
    'export default module.exports;',
    '',
  ].join('\n');
}

function loadRendererPluginData() {
  pluginModules.clear();
  return loadAllPlugins().map(rendererPluginData);
}

function registerPluginProtocol(): void {
  if (pluginProtocolRegistered) return;
  protocol.handle(PLUGIN_MODULE_SCHEME, (request) => {
    try {
      const requestUrl = new URL(request.url);
      const segments = requestUrl.pathname.split('/').filter(Boolean);
      if (requestUrl.hostname !== PLUGIN_MODULE_HOST || segments.length !== 2) {
        return new Response('Not found', { status: 404 });
      }
      const pluginType = decodeURIComponent(segments[0]);
      const kind = segments[1] === 'widget.js' ? 'widget' : segments[1] === 'settings.js' ? 'settings' : '';
      if (!isSafeIdentifier(pluginType, 64) || !kind) return new Response('Not found', { status: 404 });
      const record = pluginModules.get(`${pluginType}/${kind}`);
      if (!record || requestUrl.searchParams.get('v') !== record.digest) {
        return new Response('Not found', { status: 404 });
      }
      return new Response(record.source, {
        status: 200,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
          'Content-Type': 'text/javascript; charset=utf-8',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return new Response('Bad request', { status: 400 });
    }
  });
  pluginProtocolRegistered = true;
}

export function registerPluginHandlers(): void {
  registerPluginProtocol();
  ipcMain.handle('plugin:list', () => loadRendererPluginData());
  ipcMain.handle('plugin:getDir', () => {
    ensurePluginsDir();
    return getPluginsDir();
  });
  ipcMain.handle('plugin:reload', () => loadRendererPluginData());
}
