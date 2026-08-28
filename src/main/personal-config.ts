import * as fs from 'fs';
import * as path from 'path';
import { isValidBriefRelayToken, normalizeBriefRelayBaseUrl } from './brief-relay-endpoint';
import { normalizeLoopbackHost } from './local-endpoint';

export interface ClassPeriodConfig {
  start: string;
  end: string;
}

export interface TermScheduleConfig {
  id: string;
  label: string;
  timezone: string;
  utcOffset: string;
  weekOneMonday: string;
  sourcePath: string;
  sheetName?: string;
  periods: Record<string, ClassPeriodConfig>;
}

export interface AgendaConfig {
  term?: TermScheduleConfig;
}

export interface AstrBotRuntimeConfig {
  executable: string;
  installRoot: string;
  healthHost: string;
  healthPort: number;
  startupTimeoutMs: number;
  keepRunningInPersonalMode: boolean;
}

export interface NapCatRuntimeConfig {
  installRoot: string;
  launcherExecutable: string;
  quickLoginScript: string;
  configDir: string;
  startupTimeoutMs: number;
}

export interface PersonalQQRuntimeConfig {
  executable: string;
  processRoot: string;
}

export interface QQRuntimeConfig {
  enabled: boolean;
  rollbackToPersonalOnBotFailure: boolean;
  astrBot: AstrBotRuntimeConfig;
  napCat: NapCatRuntimeConfig;
  personalQQ: PersonalQQRuntimeConfig;
}

export interface InformationAggregationGroupConfig {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
}

export interface InformationAggregationConfig {
  enabled: boolean;
  pollIntervalMs: number;
  historyCountPerGroup: number;
  retentionDays: number;
  topicLookbackHours: number;
  topicWindowMinutes: number;
  maxStoredMessages: number;
  maxTopics: number;
  groups: InformationAggregationGroupConfig[];
  interests: {
    positiveKeywords: string[];
    negativeKeywords: string[];
    announcementKeywords: string[];
  };
}

export interface BriefRelayConfig {
  enabled: boolean;
  endpoint: string;
  writeToken: string;
  requestTimeoutMs: number;
}

export interface PersonalConfig {
  agenda: AgendaConfig;
  qqRuntime?: QQRuntimeConfig;
  informationAggregation?: InformationAggregationConfig;
  briefRelay?: BriefRelayConfig;
}

export interface LoadedPersonalConfig {
  config: PersonalConfig;
  sourcePath: string | null;
  warnings: string[];
}

const DEFAULT_CONFIG: PersonalConfig = {
  agenda: {},
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge<T>(base: T, override: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(override)) return (override ?? base) as T;
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const current = result[key];
    result[key] = isPlainObject(current) && isPlainObject(value)
      ? deepMerge(current, value)
      : value;
  }
  return result as T;
}

function resolveConfiguredPath(value: string | undefined, configDir: string): string {
  if (!value || path.isAbsolute(value)) return value || '';
  return path.resolve(configDir, value);
}

function resolvePaths(config: PersonalConfig, configDir: string): PersonalConfig {
  const term = config.agenda.term;
  if (term) term.sourcePath = resolveConfiguredPath(term.sourcePath, configDir);

  const runtime = config.qqRuntime;
  if (runtime) {
    runtime.astrBot.executable = resolveConfiguredPath(runtime.astrBot.executable, configDir);
    runtime.astrBot.installRoot = resolveConfiguredPath(runtime.astrBot.installRoot, configDir);
    runtime.napCat.installRoot = resolveConfiguredPath(runtime.napCat.installRoot, configDir);
    runtime.napCat.launcherExecutable = resolveConfiguredPath(runtime.napCat.launcherExecutable, configDir);
    runtime.napCat.quickLoginScript = resolveConfiguredPath(runtime.napCat.quickLoginScript, configDir);
    runtime.napCat.configDir = resolveConfiguredPath(runtime.napCat.configDir, configDir);
    runtime.personalQQ.executable = resolveConfiguredPath(runtime.personalQQ.executable, configDir);
    runtime.personalQQ.processRoot = resolveConfiguredPath(runtime.personalQQ.processRoot, configDir);
  }
  return config;
}

function isValidDateOnly(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

export function validatePersonalConfig(config: PersonalConfig): string[] {
  const warnings: string[] = [];
  const term = config.agenda.term;
  if (term) {
    if (!isValidDateOnly(term.weekOneMonday)) {
      warnings.push('agenda.term.weekOneMonday 必须使用 YYYY-MM-DD 格式');
    } else if (new Date(`${term.weekOneMonday}T00:00:00Z`).getUTCDay() !== 1) {
      warnings.push('agenda.term.weekOneMonday 必须是星期一');
    }
    if (!term.sourcePath) warnings.push('agenda.term.sourcePath 未配置');
    if (Object.keys(term.periods || {}).length === 0) warnings.push('agenda.term.periods 未配置');
  }

  const runtime = config.qqRuntime;
  if (runtime?.enabled) {
    const requiredPaths = [
      ['qqRuntime.astrBot.executable', runtime.astrBot.executable],
      ['qqRuntime.napCat.launcherExecutable', runtime.napCat.launcherExecutable],
      ['qqRuntime.napCat.quickLoginScript', runtime.napCat.quickLoginScript],
      ['qqRuntime.napCat.configDir', runtime.napCat.configDir],
      ['qqRuntime.personalQQ.executable', runtime.personalQQ.executable],
    ] as const;
    for (const [name, value] of requiredPaths) {
      if (!value) warnings.push(`${name} 未配置`);
    }
    if (!normalizeLoopbackHost(runtime.astrBot.healthHost)) {
      warnings.push('qqRuntime.astrBot.healthHost 必须是本机回环地址');
    }
  }

  const aggregation = config.informationAggregation;
  if (aggregation?.enabled) {
    const seenGroups = new Set<string>();
    for (const group of aggregation.groups || []) {
      if (!/^\d{5,15}$/.test(String(group.id || ''))) {
        warnings.push(`informationAggregation.groups 中存在无效群号：${group.name || group.id || '未命名群'}`);
      }
      if (seenGroups.has(String(group.id))) {
        warnings.push(`informationAggregation.groups 中群号重复：${group.id}`);
      }
      seenGroups.add(String(group.id));
    }
    if (aggregation.pollIntervalMs < 15000) {
      warnings.push('informationAggregation.pollIntervalMs 建议不少于 15000 毫秒');
    }
  }

  const relay = resolveBriefRelayConfig(config);
  if (relay?.enabled) {
    if (!normalizeBriefRelayBaseUrl(relay.endpoint)) {
      warnings.push('briefRelay.endpoint 无效；远程地址必须使用 HTTPS，本机开发可使用 localhost HTTP');
    }
    if (!isValidBriefRelayToken(relay.writeToken)) {
      warnings.push('briefRelay.writeToken 必须为 32–512 个 Bearer Token 安全字符');
    }
    if (!Number.isFinite(relay.requestTimeoutMs) || relay.requestTimeoutMs < 3000 || relay.requestTimeoutMs > 60000) {
      warnings.push('briefRelay.requestTimeoutMs 必须在 3000–60000 毫秒之间');
    }
  }
  return warnings;
}

export function resolveBriefRelayConfig(config: PersonalConfig): BriefRelayConfig | undefined {
  const relay = config.briefRelay;
  if (!relay) return undefined;
  const environmentToken = process.env.DESKTOP_CONSOLE_BRIEF_WRITE_TOKEN?.trim();
  return {
    enabled: relay.enabled === true,
    endpoint: typeof relay.endpoint === 'string' ? relay.endpoint.trim() : '',
    writeToken: environmentToken || (typeof relay.writeToken === 'string' ? relay.writeToken.trim() : ''),
    requestTimeoutMs: Number(relay.requestTimeoutMs) || 10000,
  };
}

export function loadPersonalConfig(userDataPath: string): LoadedPersonalConfig {
  const candidates = [
    process.env.DESKTOP_CONSOLE_CONFIG,
    path.join(process.cwd(), 'config', 'personal.local.json'),
    path.join(userDataPath, 'personal-config.json'),
  ].filter((value): value is string => Boolean(value));

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8').replace(/^\uFEFF/, ''));
      const config = resolvePaths(deepMerge(DEFAULT_CONFIG, parsed), path.dirname(candidate));
      return { config, sourcePath: candidate, warnings: validatePersonalConfig(config) };
    } catch (error: any) {
      return {
        config: DEFAULT_CONFIG,
        sourcePath: candidate,
        warnings: [`读取个人配置失败：${error.message}`],
      };
    }
  }

  return {
    config: DEFAULT_CONFIG,
    sourcePath: null,
    warnings: ['未找到个人配置；复制 config/personal.example.json 为 config/personal.local.json 后填写。'],
  };
}

export function savePersonalConfigFile(
  userDataPath: string,
  config: PersonalConfig,
  preferredPath?: string | null,
): LoadedPersonalConfig {
  const targetPath = preferredPath || path.join(userDataPath, 'personal-config.json');
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (fs.existsSync(targetPath)) {
    fs.copyFileSync(targetPath, `${targetPath}.bak`);
  }
  const temporaryPath = `${targetPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporaryPath, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.renameSync(temporaryPath, targetPath);
    } catch (error: any) {
      if (!['EEXIST', 'EPERM', 'EACCES'].includes(error?.code)) throw error;
      fs.copyFileSync(temporaryPath, targetPath);
    }
  } finally {
    if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath);
  }
  return loadPersonalConfig(userDataPath);
}
