import * as fs from 'fs';
import * as path from 'path';
import type {
  AssistantThemeMode,
  AssistantTilePlacement,
  AssistantTilePreferences,
  AssistantTileSize,
} from '../shared/types';
import { isRecord, jsonByteLengthWithin } from './security-policy';

const MAX_STATE_BYTES = 64 * 1024;
const MAX_PLACEMENTS = 16;
const EDGE_SNAP_DISTANCE = 24;
const GRID_UNIT = 8;

export interface TileRectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LoadedAssistantTilePreferences {
  preferences: AssistantTilePreferences;
  warnings: string[];
}

export const DEFAULT_ASSISTANT_TILE_PREFERENCES: AssistantTilePreferences = {
  schemaVersion: 1,
  theme: 'system',
  placements: {},
};

const TILE_DIMENSIONS: Record<AssistantTileSize, { width: number; height: number }> = {
  collapsed: { width: 48, height: 48 },
  compact: { width: 320, height: 112 },
  expanded: { width: 400, height: 520 },
};

const TILE_CORNER_RADII: Record<AssistantTileSize, number> = {
  collapsed: 14,
  compact: 16,
  expanded: 16,
};

function statePath(userDataPath: string): string {
  return path.join(userDataPath, 'assistant-tile-state.json');
}

function finiteCoordinate(value: unknown): number | null {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric >= -100_000 && numeric <= 100_000 ? numeric : null;
}

function normalizeSize(value: unknown, fallback: AssistantTileSize = 'compact'): AssistantTileSize {
  return value === 'collapsed' || value === 'compact' || value === 'expanded' ? value : fallback;
}

function normalizeTheme(value: unknown): AssistantThemeMode {
  return value === 'light' || value === 'dark' || value === 'system' ? value : 'system';
}

export function normalizeAssistantTilePreferences(value: unknown): AssistantTilePreferences {
  const source = isRecord(value) ? value : {};
  const sourcePlacements = isRecord(source.placements) ? source.placements : {};
  const placements: Record<string, AssistantTilePlacement> = {};

  for (const [displayId, candidate] of Object.entries(sourcePlacements).slice(0, MAX_PLACEMENTS)) {
    if (!/^\d{1,20}$/.test(displayId) || !isRecord(candidate)) continue;
    const x = finiteCoordinate(candidate.x);
    const y = finiteCoordinate(candidate.y);
    if (x === null || y === null) continue;
    placements[displayId] = {
      size: normalizeSize(candidate.size),
      x,
      y,
    };
  }

  return {
    schemaVersion: 1,
    theme: normalizeTheme(source.theme),
    placements,
  };
}

export function loadAssistantTilePreferences(userDataPath: string): LoadedAssistantTilePreferences {
  const targetPath = statePath(userDataPath);
  if (!fs.existsSync(targetPath)) {
    return {
      preferences: structuredClone(DEFAULT_ASSISTANT_TILE_PREFERENCES),
      warnings: [],
    };
  }

  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_STATE_BYTES) {
      throw new Error('磁贴状态必须是 64 KB 以内的普通 JSON 文件');
    }
    const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf8').replace(/^\uFEFF/, ''));
    return { preferences: normalizeAssistantTilePreferences(parsed), warnings: [] };
  } catch (error: any) {
    return {
      preferences: structuredClone(DEFAULT_ASSISTANT_TILE_PREFERENCES),
      warnings: [`磁贴状态读取失败，已恢复安全默认值：${error?.message || '未知错误'}`],
    };
  }
}

export function saveAssistantTilePreferences(
  userDataPath: string,
  value: unknown,
): AssistantTilePreferences {
  const preferences = normalizeAssistantTilePreferences(value);
  if (!jsonByteLengthWithin(preferences, MAX_STATE_BYTES)) throw new Error('磁贴状态超过 64 KB 限制');
  const targetPath = statePath(userDataPath);
  const temporaryPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (fs.existsSync(targetPath)) {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('磁贴状态目标必须是普通文件');
  }
  fs.writeFileSync(temporaryPath, `${JSON.stringify(preferences, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
  try {
    try {
      fs.renameSync(temporaryPath, targetPath);
    } catch (error: any) {
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
      fs.copyFileSync(temporaryPath, targetPath);
    }
  } finally {
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
  }
  return preferences;
}

export function assistantTileDimensions(size: AssistantTileSize): { width: number; height: number } {
  return { ...TILE_DIMENSIONS[size] };
}

export function assistantTileWindowShape(size: AssistantTileSize): TileRectangle[] {
  const { width, height } = assistantTileDimensions(size);
  const radius = Math.min(TILE_CORNER_RADII[size], Math.floor(width / 2), Math.floor(height / 2));
  const shape: TileRectangle[] = [];

  for (let y = 0; y < height; y += 1) {
    const edgeRow = Math.min(y, height - y - 1);
    const distanceFromCenter = radius - edgeRow - 0.5;
    const inset = edgeRow >= radius
      ? 0
      : Math.max(
          0,
          Math.ceil(radius - Math.sqrt(radius ** 2 - distanceFromCenter ** 2) - 0.5),
        );
    const row = { x: inset, y, width: width - (2 * inset), height: 1 };
    const previous = shape[shape.length - 1];
    if (previous && previous.x === row.x && previous.width === row.width
      && previous.y + previous.height === row.y) {
      previous.height += 1;
    } else {
      shape.push(row);
    }
  }

  return shape;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

function snapCoordinate(value: number, origin: number): number {
  return origin + Math.round((value - origin) / GRID_UNIT) * GRID_UNIT;
}

export function snapAssistantTileBounds(
  bounds: TileRectangle,
  workArea: TileRectangle,
): TileRectangle {
  const maximumX = workArea.x + Math.max(0, workArea.width - bounds.width);
  const maximumY = workArea.y + Math.max(0, workArea.height - bounds.height);
  let x = snapCoordinate(bounds.x, workArea.x);
  let y = snapCoordinate(bounds.y, workArea.y);

  if (Math.abs(bounds.x - workArea.x) < EDGE_SNAP_DISTANCE) x = workArea.x;
  if (Math.abs(bounds.x + bounds.width - (workArea.x + workArea.width)) < EDGE_SNAP_DISTANCE) x = maximumX;
  if (Math.abs(bounds.y - workArea.y) < EDGE_SNAP_DISTANCE) y = workArea.y;
  if (Math.abs(bounds.y + bounds.height - (workArea.y + workArea.height)) < EDGE_SNAP_DISTANCE) y = maximumY;

  return {
    x: clamp(x, workArea.x, maximumX),
    y: clamp(y, workArea.y, maximumY),
    width: bounds.width,
    height: bounds.height,
  };
}

export function defaultAssistantTileBounds(
  size: AssistantTileSize,
  workArea: TileRectangle,
): TileRectangle {
  const dimensions = assistantTileDimensions(size);
  return snapAssistantTileBounds({
    x: workArea.x + workArea.width - dimensions.width,
    y: workArea.y + 24,
    ...dimensions,
  }, workArea);
}

export function restoreAssistantTileBounds(
  placement: AssistantTilePlacement | undefined,
  workArea: TileRectangle,
): TileRectangle {
  if (!placement) return defaultAssistantTileBounds('compact', workArea);
  return snapAssistantTileBounds({
    x: placement.x,
    y: placement.y,
    ...assistantTileDimensions(placement.size),
  }, workArea);
}

export function resizeAssistantTileBounds(
  current: TileRectangle,
  size: AssistantTileSize,
  workArea: TileRectangle,
): TileRectangle {
  const dimensions = assistantTileDimensions(size);
  const workAreaRight = workArea.x + workArea.width;
  const workAreaBottom = workArea.y + workArea.height;
  const rightDistance = Math.abs(workAreaRight - (current.x + current.width));
  const leftDistance = Math.abs(current.x - workArea.x);
  const bottomDistance = Math.abs(workAreaBottom - (current.y + current.height));
  const topDistance = Math.abs(current.y - workArea.y);
  return snapAssistantTileBounds({
    x: rightDistance < leftDistance ? current.x + current.width - dimensions.width : current.x,
    y: bottomDistance < topDistance ? current.y + current.height - dimensions.height : current.y,
    ...dimensions,
  }, workArea);
}
