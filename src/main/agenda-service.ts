import { execFile } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { AGENDA_OVERVIEW_ITEM_LIMIT } from '../shared/types';
import type { AgendaItem, AgendaItemMutationResult, AgendaSnapshot } from '../shared/types';
import type { AgendaConfig, TermScheduleConfig } from './personal-config';

interface LegacyWorkbookData {
  sheet: string;
  rows: unknown[][];
}

export interface CourseRule {
  id: string;
  title: string;
  teacher?: string;
  location?: string;
  weekday: number;
  period: string;
  weeks: number[];
  sourceCell: string;
}

export interface ParsedTermSchedule {
  rules: CourseRule[];
  warnings: string[];
  maxWeek: number;
}

interface CalendarEventLike {
  id?: string;
  title?: string;
  description?: string;
  start?: string;
  end?: string;
  recurrence?: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'persistent';
}

interface AgendaItemCustomization {
  id: string;
  title?: string;
  start?: string;
  end?: string;
  location?: string | null;
  teacher?: string | null;
  note?: string | null;
  hidden: boolean;
  updatedAt: string;
}

interface AgendaSeriesNote {
  id: string;
  note: string;
  updatedAt: string;
}

interface PersistedAgendaCustomizationState {
  version: 1 | 2;
  items: AgendaItemCustomization[];
  seriesNotes?: AgendaSeriesNote[];
}

const VALID_RECURRENCES = new Set<NonNullable<CalendarEventLike['recurrence']>>([
  'none',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'persistent',
]);
const MAX_MANUAL_EVENTS = 1000;
const MAX_WIDGET_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TIMETABLE_BYTES = 50 * 1024 * 1024;
const MAX_CUSTOMIZATIONS = 2000;
const MAX_SERIES_NOTES = 2000;
const MAX_CUSTOMIZATION_BYTES = 5 * 1024 * 1024;
const MAX_NOTE_LENGTH = 4000;

const DAY_LABELS: Record<string, number> = {
  星期一: 1,
  星期二: 2,
  星期三: 3,
  星期四: 4,
  星期五: 5,
  星期六: 6,
  星期日: 7,
};

function runFile(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      {
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 10 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error((stderr || error.message).trim()));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

function normalizeCell(value: unknown): string {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function requiredText(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label}不能为空`);
  return value.trim().slice(0, maximum);
}

function nullableText(value: unknown, maximum: number): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  return value.trim().slice(0, maximum);
}

function normalizedInstant(value: unknown, label: string): string {
  const parsed = new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) throw new Error(`${label}不是有效时间`);
  return parsed.toISOString();
}

function persistedCustomization(value: unknown): AgendaItemCustomization | null {
  if (!isRecord(value)) return null;
  try {
    const id = requiredText(value.id, '事项 ID', 512);
    const updatedAt = normalizedInstant(value.updatedAt, '更新时间');
    const start =
      value.start === undefined ? undefined : normalizedInstant(value.start, '开始时间');
    const end = value.end === undefined ? undefined : normalizedInstant(value.end, '结束时间');
    if (
      (start && !end) ||
      (!start && end) ||
      (start && end && new Date(end).getTime() < new Date(start).getTime())
    ) {
      return null;
    }
    return {
      id,
      title: value.title === undefined ? undefined : requiredText(value.title, '事项标题', 240),
      start,
      end,
      location: value.location === undefined ? undefined : nullableText(value.location, 256),
      teacher: value.teacher === undefined ? undefined : nullableText(value.teacher, 256),
      note: value.note === undefined ? undefined : nullableText(value.note, MAX_NOTE_LENGTH),
      hidden: value.hidden === true,
      updatedAt,
    };
  } catch {
    return null;
  }
}

function persistedSeriesNote(value: unknown): AgendaSeriesNote | null {
  if (!isRecord(value)) return null;
  try {
    return {
      id: requiredText(value.id, '系列 ID', 512),
      note: requiredText(value.note, '统一备注', MAX_NOTE_LENGTH),
      updatedAt: normalizedInstant(value.updatedAt, '更新时间'),
    };
  } catch {
    return null;
  }
}

function columnName(index: number): string {
  let value = index + 1;
  let result = '';
  while (value > 0) {
    value -= 1;
    result = String.fromCharCode(65 + (value % 26)) + result;
    value = Math.floor(value / 26);
  }
  return result;
}

export function parseWeekSpec(spec: string): number[] {
  const normalized = spec
    .replace(/[第周\s]/g, '')
    .replace(/[，、；;]/g, ',')
    .replace(/[—–~～至]/g, '-');
  const weeks = new Set<number>();

  for (const part of normalized
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)) {
    const range = part.match(/^(\d+)-(\d+)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      for (let week = Math.min(start, end); week <= Math.max(start, end); week += 1) {
        if (week > 0 && week <= 60) weeks.add(week);
      }
      continue;
    }
    const single = Number(part);
    if (Number.isInteger(single) && single > 0 && single <= 60) weeks.add(single);
  }

  return [...weeks].sort((a, b) => a - b);
}

function parseCourseSegment(
  segment: string,
  weekday: number,
  period: string,
  sourceCell: string,
): { rule?: CourseRule; warning?: string } {
  const weekMatch = segment.match(/\[([^\]]*?周)\]/);
  if (!weekMatch) return { warning: `${sourceCell} 无法识别周次：${segment}` };

  const weeks = parseWeekSpec(weekMatch[1]);
  if (weeks.length === 0) return { warning: `${sourceCell} 周次为空：${segment}` };

  const parts = segment
    .replace(weekMatch[0], '')
    .split('◇')
    .map((value) => value.trim());
  const title = parts[0];
  if (!title) return { warning: `${sourceCell} 内容标题为空` };

  const teacher = parts[1] || undefined;
  const location = parts.slice(2).filter(Boolean).join('◇') || undefined;
  const stableKey = [title, teacher || '', location || '', weekday, period, weeks.join(',')].join(
    '|',
  );

  return {
    rule: {
      id: `course-${createHash('sha1').update(stableKey).digest('hex').slice(0, 12)}`,
      title,
      teacher,
      location,
      weekday,
      period,
      weeks,
      sourceCell,
    },
  };
}

export function parseTermScheduleRows(
  rows: unknown[][],
  term: TermScheduleConfig,
): ParsedTermSchedule {
  const normalizedRows = rows.map((row) => row.map(normalizeCell));
  const headerIndex = normalizedRows.findIndex((row) => row.some((cell) => cell === '星期一'));
  if (headerIndex < 0) throw new Error('时间表中未找到日期标题行');

  const dayColumns = new Map<number, number>();
  normalizedRows[headerIndex].forEach((cell, index) => {
    const weekday = DAY_LABELS[cell];
    if (weekday) dayColumns.set(index, weekday);
  });

  const rules: CourseRule[] = [];
  const warnings: string[] = [];

  for (let rowIndex = headerIndex + 1; rowIndex < normalizedRows.length; rowIndex += 1) {
    const row = normalizedRows[rowIndex];
    const firstCell = row[0] || '';
    if (firstCell.startsWith('其它课程')) {
      warnings.push('一个导入区域缺少日期和时间段，暂未生成安排；可手动补充。');
      continue;
    }

    const period = row[1] || '';
    if (!period || !term.periods[period]) continue;

    for (const [columnIndex, weekday] of dayColumns) {
      const value = row[columnIndex] || '';
      if (!value) continue;
      const sourceCell = `${columnName(columnIndex)}${rowIndex + 1}`;
      const segments = value
        .split(/<\/?br\s*\/?>/i)
        .map((part) => part.trim())
        .filter(Boolean);
      for (const segment of segments) {
        const parsed = parseCourseSegment(segment, weekday, period, sourceCell);
        if (parsed.rule) rules.push(parsed.rule);
        if (parsed.warning) warnings.push(parsed.warning);
      }
    }
  }

  return {
    rules,
    warnings,
    maxWeek: rules.reduce((max, rule) => Math.max(max, ...rule.weeks), 0),
  };
}

function parseDateOnly(value: string): { year: number; month: number; day: number } {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error(`无效日期：${value}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function addDays(value: string, days: number): string {
  const parsed = parseDateOnly(value);
  const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function dateOnlyInTimezone(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dateDifference(left: string, right: string): number {
  const a = parseDateOnly(left);
  const b = parseDateOnly(right);
  return Math.floor(
    (Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) / 86400000,
  );
}

function toInstant(date: string, time: string, offset: string): string {
  const normalizedOffset = /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : '+08:00';
  return new Date(`${date}T${time}:00${normalizedOffset}`).toISOString();
}

function createSeriesId(source: AgendaItem['source'], identity: string): string {
  const digest = createHash('sha1').update(identity).digest('hex').slice(0, 12);
  return `${source}-series-${digest}`;
}

export function buildCourseOccurrences(
  rules: CourseRule[],
  term: TermScheduleConfig,
): AgendaItem[] {
  const items: AgendaItem[] = [];
  for (const rule of rules) {
    const period = term.periods[rule.period];
    if (!period) continue;
    for (const week of rule.weeks) {
      const date = addDays(term.weekOneMonday, (week - 1) * 7 + (rule.weekday - 1));
      items.push({
        id: `${rule.id}-w${week}`,
        seriesId: createSeriesId('course', `${term.id}|${rule.title}`),
        source: 'course',
        title: rule.title,
        description: `第 ${week} 周 · ${rule.period} 节`,
        start: toInstant(date, period.start, term.utcOffset),
        end: toInstant(date, period.end, term.utcOffset),
        location: rule.location,
        teacher: rule.teacher,
        weekday: rule.weekday,
        period: rule.period,
        week,
        ongoing: false,
      });
    }
  }
  return items;
}

function advanceRecurring(
  date: Date,
  recurrence: NonNullable<CalendarEventLike['recurrence']>,
): void {
  switch (recurrence) {
    case 'daily':
    case 'persistent':
      date.setDate(date.getDate() + 1);
      break;
    case 'weekly':
      date.setDate(date.getDate() + 7);
      break;
    case 'monthly':
      date.setMonth(date.getMonth() + 1);
      break;
    case 'yearly':
      date.setFullYear(date.getFullYear() + 1);
      break;
    default:
      break;
  }
}

function manualOccurrence(
  id: string,
  seriesId: string,
  title: string,
  description: string | undefined,
  start: Date,
  duration: number,
): AgendaItem {
  return {
    id: `${id}-${start.getTime()}`,
    seriesId,
    source: 'manual',
    title,
    description,
    start: start.toISOString(),
    end: new Date(start.getTime() + duration).toISOString(),
    ongoing: false,
  };
}

function recurringOccurrenceAt(
  originalStart: Date,
  recurrence: NonNullable<CalendarEventLike['recurrence']>,
  targetStart: number,
): Date | null {
  if (!Number.isSafeInteger(targetStart) || targetStart < originalStart.getTime()) return null;
  const cursor = new Date(originalStart);
  let iterations = 0;
  while (cursor.getTime() < targetStart && iterations < 5000) {
    advanceRecurring(cursor, recurrence);
    iterations += 1;
  }
  return cursor.getTime() === targetStart ? cursor : null;
}

function expandManualEvent(
  event: CalendarEventLike,
  rangeStart: Date,
  rangeEnd: Date,
  pinnedItemIds: ReadonlySet<string>,
  pinnedRecurringStarts: ReadonlyMap<string, ReadonlySet<number>>,
): AgendaItem[] {
  if (
    typeof event.title !== 'string' ||
    !event.title.trim() ||
    event.title.length > 240 ||
    typeof event.start !== 'string' ||
    event.start.length > 64
  )
    return [];
  const originalStart = new Date(event.start);
  const originalEnd = new Date(event.end || event.start);
  if (Number.isNaN(originalStart.getTime()) || Number.isNaN(originalEnd.getTime())) return [];
  if (originalEnd.getTime() < originalStart.getTime()) return [];
  const duration = Math.max(0, originalEnd.getTime() - originalStart.getTime());
  const recurrence = VALID_RECURRENCES.has(event.recurrence || 'none')
    ? event.recurrence || 'none'
    : 'none';
  const title = event.title.trim();
  const description =
    typeof event.description === 'string' ? event.description.slice(0, 4000) : undefined;
  const sourceIdentity =
    typeof event.id === 'string' && event.id.trim()
      ? event.id.trim()
      : `${originalStart.toISOString()}|${title}`;
  const seriesId = createSeriesId('manual', sourceIdentity);
  const baseId = `manual-${event.id || originalStart.getTime()}`;

  if (recurrence === 'none') {
    if (originalEnd < rangeStart && !pinnedItemIds.has(baseId)) return [];
    if (originalStart > rangeEnd && !pinnedItemIds.has(baseId)) return [];
    return [
      {
        id: baseId,
        seriesId,
        source: 'manual',
        title,
        description,
        start: originalStart.toISOString(),
        end: originalEnd.toISOString(),
        ongoing: false,
      },
    ];
  }

  const result: AgendaItem[] = [];
  const includedStarts = new Set<number>();
  const cursor = new Date(originalStart);
  let iterations = 0;
  while (cursor.getTime() + duration < rangeStart.getTime() && iterations < 5000) {
    advanceRecurring(cursor, recurrence);
    iterations += 1;
  }
  while (cursor <= rangeEnd && iterations < 5000) {
    const instanceStart = new Date(cursor);
    const instanceEnd = new Date(instanceStart.getTime() + duration);
    if (instanceEnd >= rangeStart) {
      result.push(manualOccurrence(baseId, seriesId, title, description, instanceStart, duration));
      includedStarts.add(instanceStart.getTime());
    }
    advanceRecurring(cursor, recurrence);
    iterations += 1;
  }

  for (const targetStart of pinnedRecurringStarts.get(baseId) || []) {
    if (includedStarts.has(targetStart)) continue;
    const pinnedOccurrence = recurringOccurrenceAt(originalStart, recurrence, targetStart);
    if (!pinnedOccurrence) continue;
    result.push(manualOccurrence(baseId, seriesId, title, description, pinnedOccurrence, duration));
  }
  return result;
}

function readManualCalendarEvents(
  userDataPath: string,
  now: Date,
  pinnedItemIds: ReadonlySet<string>,
): AgendaItem[] {
  const widgetsDir = path.join(userDataPath, 'panel-data', 'widgets');
  if (!fs.existsSync(widgetsDir)) return [];
  const rangeStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const rangeEnd = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000);
  const items: AgendaItem[] = [];
  const pinnedRecurringStarts = new Map<string, Set<number>>();
  for (const itemId of pinnedItemIds) {
    const match = /^(manual-.+)-(\d{10,16})$/.exec(itemId);
    if (!match) continue;
    const timestamp = Number(match[2]);
    if (!Number.isSafeInteger(timestamp)) continue;
    const starts = pinnedRecurringStarts.get(match[1]) || new Set<number>();
    starts.add(timestamp);
    pinnedRecurringStarts.set(match[1], starts);
  }

  for (const name of fs.readdirSync(widgetsDir).slice(0, 256)) {
    if (items.length >= MAX_MANUAL_EVENTS) break;
    if (!name.toLowerCase().endsWith('.json')) continue;
    try {
      const widgetPath = path.join(widgetsDir, name);
      const stat = fs.statSync(widgetPath);
      if (!stat.isFile() || stat.size > MAX_WIDGET_FILE_BYTES) continue;
      const widget = JSON.parse(fs.readFileSync(widgetPath, 'utf8'));
      if (widget?.type !== 'calendar' || !Array.isArray(widget?.settings?.events)) continue;
      for (const event of (widget.settings.events as CalendarEventLike[]).slice(
        0,
        MAX_MANUAL_EVENTS - items.length,
      )) {
        items.push(
          ...expandManualEvent(event, rangeStart, rangeEnd, pinnedItemIds, pinnedRecurringStarts),
        );
        if (items.length >= MAX_MANUAL_EVENTS) {
          items.length = MAX_MANUAL_EVENTS;
          break;
        }
      }
    } catch {
      // 单个损坏的磁贴文件不应阻断统一日程。
    }
  }
  return items;
}

function findXlsReaderScript(explicitPath?: string): string {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    explicitPath,
    path.resolve(__dirname, '../../scripts/read-legacy-xls.ps1'),
    resourcesPath ? path.join(resourcesPath, 'scripts', 'read-legacy-xls.ps1') : undefined,
  ].filter((value): value is string => Boolean(value));
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('未找到旧版 Excel 读取脚本 scripts/read-legacy-xls.ps1');
  return found;
}

async function readLegacyWorkbook(
  sourcePath: string,
  sheetName?: string,
  scriptPath?: string,
): Promise<LegacyWorkbookData> {
  if (process.platform !== 'win32') throw new Error('旧版 .xls 读取目前仅支持 Windows');
  const args = [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    findXlsReaderScript(scriptPath),
    '-Path',
    sourcePath,
  ];
  if (sheetName) args.push('-SheetName', sheetName);
  const stdout = await runFile('powershell.exe', args);
  return JSON.parse(stdout.trim().replace(/^\uFEFF/, '')) as LegacyWorkbookData;
}

export class AgendaService {
  private cachedSourceMtime = -1;
  private cachedItems: AgendaItem[] = [];
  private cachedWarnings: string[] = [];
  private cachedMaxWeek = 0;
  private readonly customizationPath: string;
  private customizations = new Map<string, AgendaItemCustomization>();
  private seriesNotes = new Map<string, AgendaSeriesNote>();
  private customizationWarning = '';

  constructor(
    private readonly config: AgendaConfig,
    private readonly userDataPath: string,
    private readonly configWarnings: string[] = [],
    private readonly xlsReaderScriptPath?: string,
  ) {
    this.customizationPath = path.join(userDataPath, 'panel-data', 'agenda', 'customizations.json');
    this.loadCustomizations();
  }

  private loadCustomizations(): void {
    if (!fs.existsSync(this.customizationPath)) return;
    try {
      const stat = fs.lstatSync(this.customizationPath);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_CUSTOMIZATION_BYTES) {
        throw new Error('日程自定义数据必须是 5 MB 以内的普通 JSON 文件');
      }
      const parsed = JSON.parse(
        fs.readFileSync(this.customizationPath, 'utf8').replace(/^\uFEFF/, ''),
      ) as Partial<PersistedAgendaCustomizationState>;
      if ((parsed.version !== 1 && parsed.version !== 2) || !Array.isArray(parsed.items)) {
        throw new Error('日程自定义数据版本或结构无效');
      }
      const restored = new Map<string, AgendaItemCustomization>();
      for (const candidate of parsed.items.slice(0, MAX_CUSTOMIZATIONS)) {
        const customization = persistedCustomization(candidate);
        if (!customization) continue;
        const existing = restored.get(customization.id);
        if (!existing || new Date(customization.updatedAt) > new Date(existing.updatedAt)) {
          restored.set(customization.id, customization);
        }
      }
      const seriesCandidates = parsed.version === 2 ? parsed.seriesNotes : [];
      if (parsed.version === 2 && !Array.isArray(seriesCandidates)) {
        throw new Error('日程统一备注结构无效');
      }
      const restoredSeriesNotes = new Map<string, AgendaSeriesNote>();
      for (const candidate of (seriesCandidates || []).slice(0, MAX_SERIES_NOTES)) {
        const seriesNote = persistedSeriesNote(candidate);
        if (!seriesNote) continue;
        const existing = restoredSeriesNotes.get(seriesNote.id);
        if (!existing || new Date(seriesNote.updatedAt) > new Date(existing.updatedAt)) {
          restoredSeriesNotes.set(seriesNote.id, seriesNote);
        }
      }
      this.customizations = restored;
      this.seriesNotes = restoredSeriesNotes;
      const ignoredCount =
        parsed.items.length -
        restored.size +
        ((seriesCandidates || []).length - restoredSeriesNotes.size);
      if (ignoredCount > 0)
        this.customizationWarning = `已忽略 ${ignoredCount} 条损坏或重复的日程自定义记录`;
    } catch (error: any) {
      this.customizationWarning = `读取日程自定义数据失败：${error?.message || '未知错误'}`;
    }
  }

  private persistCustomizations(
    next: Map<string, AgendaItemCustomization>,
    nextSeriesNotes = this.seriesNotes,
  ): void {
    if (next.size > MAX_CUSTOMIZATIONS)
      throw new Error(`日程自定义记录已达到 ${MAX_CUSTOMIZATIONS} 条上限`);
    if (nextSeriesNotes.size > MAX_SERIES_NOTES)
      throw new Error(`日程统一备注已达到 ${MAX_SERIES_NOTES} 条上限`);
    const state: PersistedAgendaCustomizationState = {
      version: 2,
      items: [...next.values()].sort((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt),
      ),
      seriesNotes: [...nextSeriesNotes.values()].sort((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt),
      ),
    };
    const serialized = `${JSON.stringify(state, null, 2)}\n`;
    if (Buffer.byteLength(serialized, 'utf8') > MAX_CUSTOMIZATION_BYTES) {
      throw new Error('日程自定义数据超过 5 MB 上限');
    }
    fs.mkdirSync(path.dirname(this.customizationPath), { recursive: true });
    if (fs.existsSync(this.customizationPath)) {
      const stat = fs.lstatSync(this.customizationPath);
      if (stat.isSymbolicLink() || !stat.isFile())
        throw new Error('日程自定义数据目标必须是普通文件');
    }
    const temporaryPath = `${this.customizationPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      fs.writeFileSync(temporaryPath, serialized, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      try {
        fs.renameSync(temporaryPath, this.customizationPath);
      } catch (error: any) {
        if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
        fs.copyFileSync(temporaryPath, this.customizationPath);
      }
      this.customizations = next;
      this.seriesNotes = nextSeriesNotes;
      this.customizationWarning = '';
    } finally {
      if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
    }
  }

  private async loadCourseItems(): Promise<{
    items: AgendaItem[];
    warnings: string[];
    maxWeek: number;
  }> {
    const term = this.config.term;
    if (!term) return { items: [], warnings: ['尚未配置导入时间表'], maxWeek: 0 };

    const stat = await fs.promises.stat(term.sourcePath);
    if (!stat.isFile() || stat.size > MAX_TIMETABLE_BYTES)
      throw new Error('时间表必须是 50 MB 以内的普通文件');
    if (stat.mtimeMs === this.cachedSourceMtime) {
      return {
        items: this.cachedItems,
        warnings: this.cachedWarnings,
        maxWeek: this.cachedMaxWeek,
      };
    }

    const workbook = await readLegacyWorkbook(
      term.sourcePath,
      term.sheetName,
      this.xlsReaderScriptPath,
    );
    const parsed = parseTermScheduleRows(workbook.rows, term);
    this.cachedSourceMtime = stat.mtimeMs;
    this.cachedItems = buildCourseOccurrences(parsed.rules, term);
    this.cachedWarnings = parsed.warnings;
    this.cachedMaxWeek = parsed.maxWeek;
    return { items: this.cachedItems, warnings: this.cachedWarnings, maxWeek: this.cachedMaxWeek };
  }

  private async loadSourceItems(
    now: Date,
  ): Promise<{ items: AgendaItem[]; warnings: string[]; maxWeek: number }> {
    const warnings = [...this.configWarnings];
    let courseItems: AgendaItem[] = [];
    let maxWeek = 0;
    try {
      const loaded = await this.loadCourseItems();
      courseItems = loaded.items;
      maxWeek = loaded.maxWeek;
      warnings.push(...loaded.warnings);
    } catch (error: any) {
      warnings.push(`读取时间表失败：${error?.message || '未知错误'}`);
    }
    if (this.customizationWarning) warnings.push(this.customizationWarning);
    return {
      items: [
        ...courseItems,
        ...readManualCalendarEvents(this.userDataPath, now, new Set(this.customizations.keys())),
      ],
      warnings,
      maxWeek,
    };
  }

  private applyCustomization(item: AgendaItem): AgendaItem {
    const customization = this.customizations.get(item.id);
    const seriesNote = this.seriesNotes.get(item.seriesId);
    const sharedFields = seriesNote ? { unifiedNote: seriesNote.note } : {};
    if (!customization) return { ...item, ...sharedFields };
    return {
      ...item,
      ...sharedFields,
      title: customization.title ?? item.title,
      start: customization.start ?? item.start,
      end: customization.end ?? item.end,
      location:
        customization.location === undefined ? item.location : customization.location || undefined,
      teacher:
        customization.teacher === undefined ? item.teacher : customization.teacher || undefined,
      note: customization.note || undefined,
      customized: true,
      hidden: customization.hidden || undefined,
    };
  }

  private async sourceItem(itemId: unknown, now: Date): Promise<AgendaItem> {
    const id = requiredText(itemId, '事项 ID', 512);
    const loaded = await this.loadSourceItems(now);
    const item = loaded.items.find((candidate) => candidate.id === id);
    if (!item) throw new Error('事项不存在，或其源数据暂时不可用');
    return item;
  }

  async updateItem(
    request: unknown,
    now = new Date(),
    upcomingCount = AGENDA_OVERVIEW_ITEM_LIMIT,
  ): Promise<AgendaItemMutationResult> {
    if (!isRecord(request)) throw new Error('日程更新参数无效');
    if (request.unifiedNote !== undefined && typeof request.unifiedNote !== 'string') {
      throw new Error('统一备注无效');
    }
    const source = await this.sourceItem(request.id, now);
    const title = requiredText(request.title, '事项标题', 240);
    const start = normalizedInstant(request.start, '开始时间');
    const end = normalizedInstant(request.end, '结束时间');
    if (new Date(end).getTime() < new Date(start).getTime())
      throw new Error('结束时间不能早于开始时间');
    const location = nullableText(request.location, 256);
    const teacher = nullableText(request.teacher, 256);
    const note = nullableText(request.note, MAX_NOTE_LENGTH);
    const existing = this.customizations.get(source.id);
    const customization: AgendaItemCustomization = {
      id: source.id,
      hidden: existing?.hidden === true,
      updatedAt: now.toISOString(),
    };
    if (title !== source.title) customization.title = title;
    if (start !== source.start || end !== source.end) {
      customization.start = start;
      customization.end = end;
    }
    if (location !== (source.location || null)) customization.location = location;
    if (teacher !== (source.teacher || null)) customization.teacher = teacher;
    if (note) customization.note = note;
    const next = new Map(this.customizations);
    const hasOccurrenceOverrides =
      customization.title !== undefined ||
      customization.start !== undefined ||
      customization.end !== undefined ||
      customization.location !== undefined ||
      customization.teacher !== undefined ||
      customization.note !== undefined;
    if (customization.hidden || hasOccurrenceOverrides) next.set(source.id, customization);
    else next.delete(source.id);
    const nextSeriesNotes = new Map(this.seriesNotes);
    if (request.unifiedNote !== undefined) {
      const unifiedNote = nullableText(request.unifiedNote, MAX_NOTE_LENGTH);
      if (unifiedNote) {
        nextSeriesNotes.set(source.seriesId, {
          id: source.seriesId,
          note: unifiedNote,
          updatedAt: now.toISOString(),
        });
      } else {
        nextSeriesNotes.delete(source.seriesId);
      }
    }
    this.persistCustomizations(next, nextSeriesNotes);
    return {
      item: this.applyCustomization(source),
      snapshot: await this.getSnapshot(now, upcomingCount),
    };
  }

  async setItemHidden(
    itemId: unknown,
    hidden: unknown,
    now = new Date(),
    upcomingCount = AGENDA_OVERVIEW_ITEM_LIMIT,
  ): Promise<AgendaItemMutationResult> {
    if (typeof hidden !== 'boolean') throw new Error('事项隐藏状态无效');
    const source = await this.sourceItem(itemId, now);
    const next = new Map(this.customizations);
    const existing = next.get(source.id);
    if (hidden) {
      next.set(source.id, {
        ...(existing || { id: source.id }),
        hidden: true,
        updatedAt: now.toISOString(),
      });
    } else if (existing) {
      const restored = { ...existing, hidden: false, updatedAt: now.toISOString() };
      const hasOverrides =
        restored.title !== undefined ||
        restored.start !== undefined ||
        restored.end !== undefined ||
        restored.location !== undefined ||
        restored.teacher !== undefined ||
        restored.note !== undefined;
      if (hasOverrides) next.set(source.id, restored);
      else next.delete(source.id);
    }
    this.persistCustomizations(next);
    return {
      item: this.applyCustomization(source),
      snapshot: await this.getSnapshot(now, upcomingCount),
    };
  }

  async resetItem(
    itemId: unknown,
    now = new Date(),
    upcomingCount = AGENDA_OVERVIEW_ITEM_LIMIT,
  ): Promise<AgendaItemMutationResult> {
    const source = await this.sourceItem(itemId, now);
    const next = new Map(this.customizations);
    next.delete(source.id);
    this.persistCustomizations(next);
    return {
      item: this.applyCustomization(source),
      snapshot: await this.getSnapshot(now, upcomingCount),
    };
  }

  async getSnapshot(now = new Date(), upcomingCount = 5): Promise<AgendaSnapshot> {
    const { items, warnings, maxWeek } = await this.loadSourceItems(now);
    const nowMs = now.getTime();
    const currentAndFuture = items
      .map((item) => this.applyCustomization(item))
      .filter((item) => new Date(item.end).getTime() >= nowMs)
      .map((item) => ({
        ...item,
        ongoing: new Date(item.start).getTime() <= nowMs && new Date(item.end).getTime() > nowMs,
      }));
    const compareItems = (left: AgendaItem, right: AgendaItem): number => {
      if (left.ongoing !== right.ongoing) return left.ongoing ? -1 : 1;
      return new Date(left.start).getTime() - new Date(right.start).getTime();
    };
    const upcoming = currentAndFuture
      .filter((item) => !item.hidden)
      .sort(compareItems)
      .slice(0, Math.max(1, Math.min(AGENDA_OVERVIEW_ITEM_LIMIT, upcomingCount)));
    const hidden = currentAndFuture
      .filter((item) => item.hidden)
      .sort(compareItems)
      .slice(0, 20);

    const snapshot: AgendaSnapshot = {
      generatedAt: now.toISOString(),
      next: upcoming[0] || null,
      upcoming,
      hidden,
      warnings: [...new Set(warnings)],
    };

    const term = this.config.term;
    if (term) {
      try {
        const today = dateOnlyInTimezone(now, term.timezone);
        const dayOffset = dateDifference(today, term.weekOneMonday);
        const calculatedWeek = Math.floor(dayOffset / 7) + 1;
        const phase =
          dayOffset < 0 ? 'before' : maxWeek > 0 && calculatedWeek > maxWeek ? 'after' : 'active';
        snapshot.term = {
          id: term.id,
          label: term.label,
          weekOneMonday: term.weekOneMonday,
          currentWeek: phase === 'active' ? calculatedWeek : null,
          phase,
        };
      } catch (error: any) {
        snapshot.warnings.push(`周期时区或日期配置无效：${error?.message || '未知错误'}`);
      }
    }

    return snapshot;
  }
}
