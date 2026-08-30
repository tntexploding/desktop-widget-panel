import { app, ipcMain } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { isRecord, isSafeIdentifier, jsonByteLengthWithin } from './security-policy';

const MAX_WIDGETS = 256;
const MAX_WIDGET_BYTES = 2 * 1024 * 1024;
const MAX_LAYOUT_BYTES = 512 * 1024;
const MAX_PANEL_SETTINGS_BYTES = 2 * 1024 * 1024;

const getBaseDir = () => path.join(app.getPath('userData'), 'panel-data');
const getWidgetsDir = () => path.join(getBaseDir(), 'widgets');
const getLayoutPath = () => path.join(getBaseDir(), 'layout.json');
const getPanelSettingsPath = () => path.join(getBaseDir(), 'panel-settings.json');

export interface WidgetFile {
  id: string;
  type: string;
  version: 1;
  title: string;
  settings: Record<string, unknown>;
}

export interface LayoutFile {
  version: 1;
  items: LayoutItem[];
}

export interface LayoutItem {
  widgetId: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

const defaultWidgets: WidgetFile[] = [
  {
    id: 'clock-1', type: 'clock', version: 1, title: '时钟',
    settings: {
      hour12: false, showDate: true, showSeconds: true,
      style: { fontSize: 34, accentColor: '#00d4ff', fontColor: '#4a9ece' },
    },
  },
  {
    id: 'system-1', type: 'system', version: 1, title: '系统监控',
    settings: { ringSize: 100, showNetwork: true, showLegend: true, style: { accentColor: '#00d4ff' } },
  },
  {
    id: 'api-1', type: 'api', version: 1, title: 'API 数据',
    settings: { url: '', interval: 30000, displayFields: [], style: { accentColor: '#00d4ff' } },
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

function ensureDirs(): void {
  fs.mkdirSync(getWidgetsDir(), { recursive: true });
}

function readJsonFile(filePath: string, maximumBytes: number): unknown {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > maximumBytes) throw new Error('数据文件超出大小限制或不是普通文件');
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

async function writeJsonFile(filePath: string, value: unknown, maximumBytes: number): Promise<void> {
  if (!jsonByteLengthWithin(value, maximumBytes)) throw new Error('数据结构无效或超出大小限制');
  ensureDirs();
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.promises.writeFile(temporaryPath, serialized, { encoding: 'utf8', mode: 0o600 });
    try {
      await fs.promises.rename(temporaryPath, filePath);
    } catch (error: any) {
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
      await fs.promises.copyFile(temporaryPath, filePath);
    }
  } finally {
    await fs.promises.unlink(temporaryPath).catch(() => undefined);
  }
}

function finiteInteger(value: unknown, minimum: number, maximum: number): number | null {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric >= minimum && numeric <= maximum ? numeric : null;
}

export function normalizeWidgetFile(value: unknown): WidgetFile | null {
  if (!isRecord(value)
    || !isSafeIdentifier(value.id)
    || !isSafeIdentifier(value.type, 64)
    || value.version !== 1
    || typeof value.title !== 'string'
    || value.title.length > 200
    || !isRecord(value.settings)
    || !jsonByteLengthWithin(value.settings, MAX_WIDGET_BYTES)) return null;
  return { id: value.id, type: value.type, version: 1, title: value.title, settings: value.settings };
}

export function normalizeLayoutItems(value: unknown): LayoutItem[] | null {
  if (!Array.isArray(value) || value.length > MAX_WIDGETS) return null;
  const ids = new Set<string>();
  const items: LayoutItem[] = [];
  for (const candidate of value) {
    if (!isRecord(candidate) || !isSafeIdentifier(candidate.widgetId) || ids.has(candidate.widgetId)) return null;
    const x = finiteInteger(candidate.x, 0, 10_000);
    const y = finiteInteger(candidate.y, 0, 10_000);
    const w = finiteInteger(candidate.w, 1, 24);
    const h = finiteInteger(candidate.h, 1, 1_000);
    if (x === null || y === null || w === null || h === null || x + w > 24) return null;
    ids.add(candidate.widgetId);
    items.push({ widgetId: candidate.widgetId, x, y, w, h });
  }
  return items;
}

function loadWidgetFile(id: string): WidgetFile | null {
  if (!isSafeIdentifier(id)) return null;
  const filePath = path.join(getWidgetsDir(), `${id}.json`);
  try {
    if (!fs.existsSync(filePath)) return null;
    return normalizeWidgetFile(readJsonFile(filePath, MAX_WIDGET_BYTES));
  } catch (error) {
    console.error(`Failed to load widget ${id}:`, error);
    return null;
  }
}

async function saveWidgetFile(value: unknown): Promise<boolean> {
  const widget = normalizeWidgetFile(value);
  if (!widget) return false;
  try {
    await writeJsonFile(path.join(getWidgetsDir(), `${widget.id}.json`), widget, MAX_WIDGET_BYTES);
    return true;
  } catch (error) {
    console.error(`Failed to save widget ${widget.id}:`, error);
    return false;
  }
}

function deleteWidgetFile(id: unknown): boolean {
  if (!isSafeIdentifier(id)) return false;
  const filePath = path.join(getWidgetsDir(), `${id}.json`);
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return true;
  } catch (error) {
    console.error(`Failed to delete widget ${id}:`, error);
    return false;
  }
}

function loadLayoutFile(): LayoutFile {
  try {
    if (fs.existsSync(getLayoutPath())) {
      const data = readJsonFile(getLayoutPath(), MAX_LAYOUT_BYTES);
      if (isRecord(data) && data.version === 1) {
        const items = normalizeLayoutItems(data.items);
        if (items) return { version: 1, items };
      }
    }
  } catch (error) {
    console.error('Failed to load layout:', error);
  }
  return { version: 1, items: defaultLayout.items.map((item) => ({ ...item })) };
}

async function saveLayoutFile(value: unknown): Promise<boolean> {
  const items = normalizeLayoutItems(value);
  if (!items) return false;
  try {
    await writeJsonFile(getLayoutPath(), { version: 1, items }, MAX_LAYOUT_BYTES);
    return true;
  } catch (error) {
    console.error('Failed to save layout:', error);
    return false;
  }
}

function loadPanelSettings(): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(getPanelSettingsPath())) return null;
    const data = readJsonFile(getPanelSettingsPath(), MAX_PANEL_SETTINGS_BYTES);
    return isRecord(data) && jsonByteLengthWithin(data, MAX_PANEL_SETTINGS_BYTES) ? data : null;
  } catch (error) {
    console.error('Failed to load panel settings:', error);
    return null;
  }
}

async function savePanelSettings(value: unknown): Promise<boolean> {
  if (!isRecord(value) || !jsonByteLengthWithin(value, MAX_PANEL_SETTINGS_BYTES)) return false;
  try {
    await writeJsonFile(getPanelSettingsPath(), value, MAX_PANEL_SETTINGS_BYTES);
    return true;
  } catch (error) {
    console.error('Failed to save panel settings:', error);
    return false;
  }
}

function initDefaults(): void {
  ensureDirs();
  if (fs.existsSync(getLayoutPath())) return;
  for (const widget of defaultWidgets) {
    fs.writeFileSync(path.join(getWidgetsDir(), `${widget.id}.json`), `${JSON.stringify(widget, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  }
  fs.writeFileSync(getLayoutPath(), `${JSON.stringify(defaultLayout, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
}

function loadAll() {
  initDefaults();
  const layout = loadLayoutFile();
  const widgets: (WidgetFile & { x: number; y: number; w: number; h: number })[] = [];
  for (const item of layout.items) {
    const widget = loadWidgetFile(item.widgetId);
    if (widget) widgets.push({ ...widget, x: item.x, y: item.y, w: item.w, h: item.h });
  }
  return { layout, widgets };
}

export function registerStorageHandlers(): void {
  ipcMain.handle('layout:load', () => loadAll());
  ipcMain.handle('layout:save', (_event, items: unknown) => saveLayoutFile(items));
  ipcMain.handle('widget:save', (_event, widget: unknown) => saveWidgetFile(widget));
  ipcMain.handle('widget:delete', (_event, id: unknown) => deleteWidgetFile(id));
  ipcMain.handle('panel:loadSettings', () => loadPanelSettings());
  ipcMain.handle('panel:saveSettings', (_event, settings: unknown) => savePanelSettings(settings));
  ipcMain.handle('layout:getPath', () => getBaseDir());
  ipcMain.handle('widget:list', () => {
    ensureDirs();
    return fs.readdirSync(getWidgetsDir())
      .filter((name) => name.endsWith('.json'))
      .map((name) => name.slice(0, -'.json'.length))
      .filter((id) => isSafeIdentifier(id))
      .slice(0, MAX_WIDGETS)
      .map((id) => loadWidgetFile(id))
      .filter((widget): widget is WidgetFile => Boolean(widget));
  });
}
