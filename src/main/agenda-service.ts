import { execFile } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import type { AgendaItem, AgendaSnapshot } from '../shared/types';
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

const VALID_RECURRENCES = new Set<NonNullable<CalendarEventLike['recurrence']>>([
  'none', 'daily', 'weekly', 'monthly', 'yearly', 'persistent',
]);
const MAX_MANUAL_EVENTS = 1000;
const MAX_WIDGET_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TIMETABLE_BYTES = 50 * 1024 * 1024;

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
    execFile(command, args, {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error((stderr || error.message).trim()));
        return;
      }
      resolve(stdout);
    });
  });
}

function normalizeCell(value: unknown): string {
  return String(value ?? '').replace(/\r?\n/g, ' ').trim();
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

  for (const part of normalized.split(',').map((value) => value.trim()).filter(Boolean)) {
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
  if (!title) return { warning: `${sourceCell} 课程名称为空` };

  const teacher = parts[1] || undefined;
  const location = parts.slice(2).filter(Boolean).join('◇') || undefined;
  const stableKey = [title, teacher || '', location || '', weekday, period, weeks.join(',')].join('|');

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

export function parseTermScheduleRows(rows: unknown[][], term: TermScheduleConfig): ParsedTermSchedule {
  const normalizedRows = rows.map((row) => row.map(normalizeCell));
  const headerIndex = normalizedRows.findIndex((row) => row.some((cell) => cell === '星期一'));
  if (headerIndex < 0) throw new Error('课表中未找到星期标题行');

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
      warnings.push('“其它课程”缺少星期和节次，暂不自动生成日程；请作为手动日程补充。');
      continue;
    }

    const period = row[1] || '';
    if (!period || !term.periods[period]) continue;

    for (const [columnIndex, weekday] of dayColumns) {
      const value = row[columnIndex] || '';
      if (!value) continue;
      const sourceCell = `${columnName(columnIndex)}${rowIndex + 1}`;
      const segments = value.split(/<\/?br\s*\/?>/i).map((part) => part.trim()).filter(Boolean);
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
  return Math.floor((Date.UTC(a.year, a.month - 1, a.day) - Date.UTC(b.year, b.month - 1, b.day)) / 86400000);
}

function toInstant(date: string, time: string, offset: string): string {
  const normalizedOffset = /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : '+08:00';
  return new Date(`${date}T${time}:00${normalizedOffset}`).toISOString();
}

export function buildCourseOccurrences(rules: CourseRule[], term: TermScheduleConfig): AgendaItem[] {
  const items: AgendaItem[] = [];
  for (const rule of rules) {
    const period = term.periods[rule.period];
    if (!period) continue;
    for (const week of rule.weeks) {
      const date = addDays(term.weekOneMonday, ((week - 1) * 7) + (rule.weekday - 1));
      items.push({
        id: `${rule.id}-w${week}`,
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

function advanceRecurring(date: Date, recurrence: NonNullable<CalendarEventLike['recurrence']>): void {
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

function expandManualEvent(event: CalendarEventLike, rangeStart: Date, rangeEnd: Date): AgendaItem[] {
  if (typeof event.title !== 'string' || !event.title.trim() || event.title.length > 240
    || typeof event.start !== 'string' || event.start.length > 64) return [];
  const originalStart = new Date(event.start);
  const originalEnd = new Date(event.end || event.start);
  if (Number.isNaN(originalStart.getTime()) || Number.isNaN(originalEnd.getTime())) return [];
  const duration = Math.max(0, originalEnd.getTime() - originalStart.getTime());
  const recurrence = VALID_RECURRENCES.has(event.recurrence || 'none') ? (event.recurrence || 'none') : 'none';
  const title = event.title.trim();
  const description = typeof event.description === 'string' ? event.description.slice(0, 4000) : undefined;

  if (recurrence === 'none') {
    if (originalEnd < rangeStart || originalStart > rangeEnd) return [];
    return [{
      id: `manual-${event.id || originalStart.getTime()}`,
      source: 'manual',
      title,
      description,
      start: originalStart.toISOString(),
      end: originalEnd.toISOString(),
      ongoing: false,
    }];
  }

  const result: AgendaItem[] = [];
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
      result.push({
        id: `manual-${event.id || originalStart.getTime()}-${instanceStart.getTime()}`,
        source: 'manual',
        title,
        description,
        start: instanceStart.toISOString(),
        end: instanceEnd.toISOString(),
        ongoing: false,
      });
    }
    advanceRecurring(cursor, recurrence);
    iterations += 1;
  }
  return result;
}

function readManualCalendarEvents(userDataPath: string, now: Date): AgendaItem[] {
  const widgetsDir = path.join(userDataPath, 'panel-data', 'widgets');
  if (!fs.existsSync(widgetsDir)) return [];
  const rangeStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const rangeEnd = new Date(now.getTime() + 180 * 24 * 60 * 60 * 1000);
  const items: AgendaItem[] = [];

  for (const name of fs.readdirSync(widgetsDir).slice(0, 256)) {
    if (items.length >= MAX_MANUAL_EVENTS) break;
    if (!name.toLowerCase().endsWith('.json')) continue;
    try {
      const widgetPath = path.join(widgetsDir, name);
      const stat = fs.statSync(widgetPath);
      if (!stat.isFile() || stat.size > MAX_WIDGET_FILE_BYTES) continue;
      const widget = JSON.parse(fs.readFileSync(widgetPath, 'utf8'));
      if (widget?.type !== 'calendar' || !Array.isArray(widget?.settings?.events)) continue;
      for (const event of (widget.settings.events as CalendarEventLike[]).slice(0, MAX_MANUAL_EVENTS - items.length)) {
        items.push(...expandManualEvent(event, rangeStart, rangeEnd));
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

async function readLegacyWorkbook(sourcePath: string, sheetName?: string, scriptPath?: string): Promise<LegacyWorkbookData> {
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

  constructor(
    private readonly config: AgendaConfig,
    private readonly userDataPath: string,
    private readonly configWarnings: string[] = [],
    private readonly xlsReaderScriptPath?: string,
  ) {}

  private async loadCourseItems(): Promise<{ items: AgendaItem[]; warnings: string[]; maxWeek: number }> {
    const term = this.config.term;
    if (!term) return { items: [], warnings: ['尚未配置学期课表'], maxWeek: 0 };

    const stat = await fs.promises.stat(term.sourcePath);
    if (!stat.isFile() || stat.size > MAX_TIMETABLE_BYTES) throw new Error('课表必须是 50 MB 以内的普通文件');
    if (stat.mtimeMs === this.cachedSourceMtime) {
      return { items: this.cachedItems, warnings: this.cachedWarnings, maxWeek: this.cachedMaxWeek };
    }

    const workbook = await readLegacyWorkbook(term.sourcePath, term.sheetName, this.xlsReaderScriptPath);
    const parsed = parseTermScheduleRows(workbook.rows, term);
    this.cachedSourceMtime = stat.mtimeMs;
    this.cachedItems = buildCourseOccurrences(parsed.rules, term);
    this.cachedWarnings = parsed.warnings;
    this.cachedMaxWeek = parsed.maxWeek;
    return { items: this.cachedItems, warnings: this.cachedWarnings, maxWeek: this.cachedMaxWeek };
  }

  async getSnapshot(now = new Date(), upcomingCount = 5): Promise<AgendaSnapshot> {
    const warnings = [...this.configWarnings];
    let courseItems: AgendaItem[] = [];
    let maxWeek = 0;
    try {
      const loaded = await this.loadCourseItems();
      courseItems = loaded.items;
      maxWeek = loaded.maxWeek;
      warnings.push(...loaded.warnings);
    } catch (error: any) {
      warnings.push(`读取课表失败：${error.message}`);
    }

    const manualItems = readManualCalendarEvents(this.userDataPath, now);
    const nowMs = now.getTime();
    const upcoming = [...courseItems, ...manualItems]
      .filter((item) => new Date(item.end).getTime() >= nowMs)
      .map((item) => ({
        ...item,
        ongoing: new Date(item.start).getTime() <= nowMs && new Date(item.end).getTime() > nowMs,
      }))
      .sort((left, right) => {
        if (left.ongoing !== right.ongoing) return left.ongoing ? -1 : 1;
        return new Date(left.start).getTime() - new Date(right.start).getTime();
      })
      .slice(0, Math.max(1, Math.min(20, upcomingCount)));

    const snapshot: AgendaSnapshot = {
      generatedAt: now.toISOString(),
      next: upcoming[0] || null,
      upcoming,
      warnings: [...new Set(warnings)],
    };

    const term = this.config.term;
    if (term) {
      try {
        const today = dateOnlyInTimezone(now, term.timezone);
        const dayOffset = dateDifference(today, term.weekOneMonday);
        const calculatedWeek = Math.floor(dayOffset / 7) + 1;
        const phase = dayOffset < 0 ? 'before' : (maxWeek > 0 && calculatedWeek > maxWeek ? 'after' : 'active');
        snapshot.term = {
          id: term.id,
          label: term.label,
          weekOneMonday: term.weekOneMonday,
          currentWeek: phase === 'active' ? calculatedWeek : null,
          phase,
        };
      } catch (error: any) {
        snapshot.warnings.push(`学期时区或日期配置无效：${error?.message || '未知错误'}`);
      }
    }

    return snapshot;
  }
}
