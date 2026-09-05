import * as fs from 'fs';
import * as path from 'path';
import type {
  AgendaSnapshot,
  ConfigurationSnapshot,
  DiagnosticCheck,
  DiagnosticCheckStatus,
  PersonalConfigDraft,
  QQRuntimeStatus,
  QuickLaunchItemType,
} from '../shared/types';
import type {
  LoadedPersonalConfig,
  PersonalConfig,
} from './personal-config';
import { DEFAULT_QUICK_LAUNCH_ITEMS, resolveBriefRelayConfig } from './personal-config';
import { isValidBriefRelayToken, normalizeBriefRelayBaseUrl } from './brief-relay-endpoint';

const DEFAULT_PERIODS: Record<string, { start: string; end: string }> = {
  '1-2': { start: '08:00', end: '09:45' },
  '3-4': { start: '10:05', end: '11:50' },
  '5-6': { start: '14:00', end: '15:45' },
  '7-8': { start: '16:05', end: '17:50' },
  '9-10': { start: '18:40', end: '20:25' },
  '11-12': { start: '20:45', end: '22:30' },
};

export interface ConfigurationDiagnosticContext {
  loaded: LoadedPersonalConfig;
  userDataPath: string;
  runtimeStatus?: QQRuntimeStatus;
  agendaSnapshot?: AgendaSnapshot;
  managedNapCatUrl?: string | null;
  probeRuntime?: boolean;
  restartRequired?: boolean;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function clean(value: unknown, fallback = '', maximumLength = 4096): string {
  if (typeof value !== 'string') return fallback;
  return Array.from(value.trim()).slice(0, maximumLength).join('');
}

function cleanTextList(value: unknown, maximumItems = 100, maximumLength = 100): string[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, maximumItems).map((item) => clean(item, '', maximumLength)).filter(Boolean);
}

function numberValue(value: unknown, fallback: number, minimum: number, maximum: number): number {
  const numeric = Number(value);
  return clamp(Number.isFinite(numeric) ? numeric : fallback, minimum, maximum);
}

function sourceKind(sourcePath: string | null, userDataPath: string): ConfigurationSnapshot['sourceKind'] {
  if (!sourcePath) return 'missing';
  const normalizedSource = path.resolve(sourcePath).toLocaleLowerCase();
  const configuredEnvironmentPath = process.env.DESKTOP_CONSOLE_CONFIG
    ? path.resolve(process.env.DESKTOP_CONSOLE_CONFIG).toLocaleLowerCase()
    : '';
  if (configuredEnvironmentPath && normalizedSource === configuredEnvironmentPath) return 'environment';
  const relativeToUserData = path.relative(path.resolve(userDataPath), path.resolve(sourcePath));
  if (relativeToUserData && !relativeToUserData.startsWith('..') && !path.isAbsolute(relativeToUserData)) return 'user-data';
  if (!relativeToUserData) return 'user-data';
  return path.basename(sourcePath).toLocaleLowerCase() === 'personal.local.json' ? 'project-local' : 'environment';
}

export function createPersonalConfigDraft(config: PersonalConfig): PersonalConfigDraft {
  const term = config.agenda?.term;
  const runtime = config.qqRuntime;
  const aggregation = config.informationAggregation;
  const relay = config.briefRelay;
  const effectiveRelay = resolveBriefRelayConfig(config);
  return {
    quickLaunch: {
      items: (config.quickLaunch?.items || DEFAULT_QUICK_LAUNCH_ITEMS)
        .slice(0, 20)
        .map((item) => ({ ...item })),
    },
    agenda: {
      term: term ? {
        id: term.id || '2026-fall',
        label: term.label || '当前学期',
        timezone: term.timezone || 'Asia/Shanghai',
        utcOffset: term.utcOffset || '+08:00',
        weekOneMonday: term.weekOneMonday || '',
        sourcePath: term.sourcePath || '',
        sheetName: term.sheetName || '',
        periods: Object.fromEntries(Object.entries(term.periods || DEFAULT_PERIODS).slice(0, 24).map(([key, period]) => [key, { ...period }])),
      } : null,
    },
    qqRuntime: {
      enabled: runtime?.enabled ?? false,
      rollbackToPersonalOnBotFailure: runtime?.rollbackToPersonalOnBotFailure ?? true,
      astrBot: {
        executable: runtime?.astrBot?.executable || '',
        installRoot: runtime?.astrBot?.installRoot || '',
        healthHost: runtime?.astrBot?.healthHost || '127.0.0.1',
        healthPort: runtime?.astrBot?.healthPort || 6199,
        startupTimeoutMs: runtime?.astrBot?.startupTimeoutMs || 45000,
        keepRunningInPersonalMode: runtime?.astrBot?.keepRunningInPersonalMode ?? true,
      },
      napCat: {
        installRoot: runtime?.napCat?.installRoot || '',
        launcherExecutable: runtime?.napCat?.launcherExecutable || '',
        quickLoginScript: runtime?.napCat?.quickLoginScript || '',
        configDir: runtime?.napCat?.configDir || '',
        startupTimeoutMs: runtime?.napCat?.startupTimeoutMs || 45000,
      },
      personalQQ: {
        executable: runtime?.personalQQ?.executable || '',
        processRoot: runtime?.personalQQ?.processRoot || '',
      },
    },
    informationAggregation: {
      enabled: aggregation?.enabled ?? false,
      pollIntervalMs: aggregation?.pollIntervalMs || 30000,
      historyCountPerGroup: aggregation?.historyCountPerGroup || 80,
      retentionDays: aggregation?.retentionDays || 7,
      topicLookbackHours: aggregation?.topicLookbackHours || 48,
      topicWindowMinutes: aggregation?.topicWindowMinutes || 120,
      maxStoredMessages: aggregation?.maxStoredMessages || 5000,
      maxTopics: aggregation?.maxTopics || 30,
      groups: (aggregation?.groups || []).slice(0, 20).map((group) => ({
        id: String(group.id || ''),
        name: group.name || '',
        enabled: group.enabled !== false,
        priority: Number(group.priority) || 1,
      })),
      interests: {
        positiveKeywords: [...(aggregation?.interests?.positiveKeywords || [])].slice(0, 100),
        negativeKeywords: [...(aggregation?.interests?.negativeKeywords || [])].slice(0, 100),
        announcementKeywords: [...(aggregation?.interests?.announcementKeywords || [])].slice(0, 100),
      },
    },
    briefRelay: {
      enabled: relay?.enabled ?? false,
      endpoint: relay?.endpoint || '',
      writeToken: '',
      writeTokenConfigured: isValidBriefRelayToken(effectiveRelay?.writeToken),
      requestTimeoutMs: relay?.requestTimeoutMs || 10000,
      autoSync: {
        enabled: relay?.autoSync?.enabled === true,
        checkIntervalMs: relay?.autoSync?.checkIntervalMs || 60000,
        pauseOnBattery: relay?.autoSync?.pauseOnBattery !== false,
      },
    },
  };
}

export function normalizePersonalConfigDraft(draft: PersonalConfigDraft, currentConfig?: PersonalConfig): PersonalConfig {
  const term = draft.agenda?.term;
  const runtime = draft.qqRuntime;
  const aggregation = draft.informationAggregation;
  const relay = draft.briefRelay;
  const submittedRelayToken = clean(relay?.writeToken);
  const quickLaunchItems = Array.isArray(draft.quickLaunch?.items)
    ? draft.quickLaunch.items.slice(0, 20).map((item) => {
        const requestedType = clean(item?.type, 'url', 32);
        const type: QuickLaunchItemType = ['codex', 'application', 'url'].includes(requestedType)
          ? requestedType as QuickLaunchItemType
          : 'url';
        return {
          id: clean(item?.id, '', 64),
          label: clean(item?.label, '', 80),
          type,
          target: clean(item?.target),
        };
      })
    : [];
  return {
    quickLaunch: { items: quickLaunchItems },
    agenda: {
      term: term ? {
        id: clean(term.id, 'current-cycle', 64),
        label: clean(term.label, '当前周期', 120),
        timezone: clean(term.timezone, 'Asia/Shanghai', 64),
        utcOffset: clean(term.utcOffset, '+08:00', 16),
        weekOneMonday: clean(term.weekOneMonday, '', 16),
        sourcePath: clean(term.sourcePath),
        sheetName: clean(term.sheetName, '', 100) || undefined,
        periods: Object.fromEntries(Object.entries(term.periods || DEFAULT_PERIODS).slice(0, 24).map(([key, period]) => [clean(key, '', 32), {
          start: clean(period?.start, '', 16),
          end: clean(period?.end, '', 16),
        }]).filter(([key]) => Boolean(key))),
      } : undefined,
    },
    qqRuntime: {
      enabled: Boolean(runtime?.enabled),
      rollbackToPersonalOnBotFailure: runtime?.rollbackToPersonalOnBotFailure !== false,
      astrBot: {
        executable: clean(runtime?.astrBot?.executable),
        installRoot: clean(runtime?.astrBot?.installRoot),
        healthHost: clean(runtime?.astrBot?.healthHost, '127.0.0.1', 255),
        healthPort: numberValue(runtime?.astrBot?.healthPort, 6199, 1, 65535),
        startupTimeoutMs: numberValue(runtime?.astrBot?.startupTimeoutMs, 45000, 5000, 180000),
        keepRunningInPersonalMode: runtime?.astrBot?.keepRunningInPersonalMode !== false,
      },
      napCat: {
        installRoot: clean(runtime?.napCat?.installRoot),
        launcherExecutable: clean(runtime?.napCat?.launcherExecutable),
        quickLoginScript: clean(runtime?.napCat?.quickLoginScript),
        configDir: clean(runtime?.napCat?.configDir),
        startupTimeoutMs: numberValue(runtime?.napCat?.startupTimeoutMs, 45000, 5000, 180000),
      },
      personalQQ: {
        executable: clean(runtime?.personalQQ?.executable),
        processRoot: clean(runtime?.personalQQ?.processRoot),
      },
    },
    informationAggregation: {
      enabled: aggregation?.enabled === true,
      pollIntervalMs: numberValue(aggregation?.pollIntervalMs, 30000, 15000, 600000),
      historyCountPerGroup: numberValue(aggregation?.historyCountPerGroup, 80, 10, 200),
      retentionDays: numberValue(aggregation?.retentionDays, 7, 1, 90),
      topicLookbackHours: numberValue(aggregation?.topicLookbackHours, 48, 1, 720),
      topicWindowMinutes: numberValue(aggregation?.topicWindowMinutes, 120, 10, 1440),
      maxStoredMessages: numberValue(aggregation?.maxStoredMessages, 5000, 100, 50000),
      maxTopics: numberValue(aggregation?.maxTopics, 30, 1, 100),
      groups: (Array.isArray(aggregation?.groups) ? aggregation.groups : [])
        .filter((group) => group && typeof group === 'object' && !Array.isArray(group))
        .slice(0, 20)
        .map((group) => ({
          id: clean(group.id, '', 20),
          name: clean(group.name, '', 120) || `群 ${clean(group.id, '', 20)}`,
          enabled: group.enabled !== false,
          priority: numberValue(group.priority, 1, 0.5, 5),
        })),
      interests: {
        positiveKeywords: cleanTextList(aggregation?.interests?.positiveKeywords),
        negativeKeywords: cleanTextList(aggregation?.interests?.negativeKeywords),
        announcementKeywords: cleanTextList(aggregation?.interests?.announcementKeywords),
      },
    },
    briefRelay: {
      enabled: relay?.enabled === true,
      endpoint: clean(relay?.endpoint, '', 2048),
      writeToken: clean(submittedRelayToken || currentConfig?.briefRelay?.writeToken || '', '', 512),
      requestTimeoutMs: numberValue(relay?.requestTimeoutMs, 10000, 3000, 60000),
      autoSync: {
        enabled: relay?.autoSync?.enabled === true,
        checkIntervalMs: numberValue(relay?.autoSync?.checkIntervalMs, 60000, 30000, 900000),
        pauseOnBattery: relay?.autoSync?.pauseOnBattery !== false,
      },
    },
  };
}

function pathCheck(
  id: string,
  label: string,
  target: string,
  kind: 'file' | 'directory',
  enabled = true,
): DiagnosticCheck {
  if (!enabled) return { id, category: 'qq', label, status: 'skipped', summary: '当前未启用，已跳过' };
  if (!target) {
    return { id, category: 'qq', label, status: 'warning', summary: '尚未配置路径', recommendation: '在“编辑配置”中填写本机绝对路径。' };
  }
  try {
    const stat = fs.statSync(target);
    const matches = kind === 'file' ? stat.isFile() : stat.isDirectory();
    return matches
      ? { id, category: 'qq', label, status: 'pass', summary: kind === 'file' ? '文件存在' : '目录存在', detail: target }
      : { id, category: 'qq', label, status: 'fail', summary: `路径不是${kind === 'file' ? '文件' : '目录'}`, detail: target };
  } catch {
    return { id, category: 'qq', label, status: 'fail', summary: '路径不存在或不可访问', detail: target, recommendation: '确认软件安装位置后更新配置。' };
  }
}

function runtimeCheck(status?: QQRuntimeStatus): DiagnosticCheck {
  if (!status || status.mode === 'unconfigured') {
    return { id: 'qq-runtime-state', category: 'qq', label: '当前 QQ 运行态', status: 'skipped', summary: '未配置运行态管理' };
  }
  if (status.mode === 'mixed') {
    return { id: 'qq-runtime-state', category: 'qq', label: '当前 QQ 运行态', status: 'fail', summary: '个人 QQ 与 Bot 同时运行', recommendation: '使用系统托盘选择一个模式，避免登录冲突。' };
  }
  if (status.mode === 'error') {
    return { id: 'qq-runtime-state', category: 'qq', label: '当前 QQ 运行态', status: 'fail', summary: status.message || '状态检测失败' };
  }
  if (status.mode === 'stopped') {
    return { id: 'qq-runtime-state', category: 'qq', label: '当前 QQ 运行态', status: 'warning', summary: 'QQ 与 Bot 当前均未运行' };
  }
  if (status.mode === 'transitioning') {
    return { id: 'qq-runtime-state', category: 'qq', label: '当前 QQ 运行态', status: 'warning', summary: status.message || '正在切换模式' };
  }
  return {
    id: 'qq-runtime-state',
    category: 'qq',
    label: '当前 QQ 运行态',
    status: 'pass',
    summary: status.mode === 'bot' ? 'Bot 模式运行中' : '个人 QQ 模式运行中',
    detail: `个人 QQ ${status.components.personalQQ.processCount} 个进程；NapCat ${status.components.napCat.processCount} 个进程`,
  };
}

function agendaChecks(context: ConfigurationDiagnosticContext): DiagnosticCheck[] {
  const term = context.loaded.config.agenda?.term;
  if (!term) {
    return [{
      id: 'agenda-config',
      category: 'agenda',
      label: '周期时间表',
      status: 'warning',
      summary: '尚未配置导入时间表',
      recommendation: '人工日程仍可使用；需要固定周期安排时，请填写来源文件与第一周日期。',
    }];
  }
  const checks: DiagnosticCheck[] = [];
  if (!term.sourcePath) {
    checks.push({ id: 'agenda-source', category: 'agenda', label: '时间表文件', status: 'fail', summary: '未填写来源路径' });
  } else if (!fs.existsSync(term.sourcePath)) {
    checks.push({ id: 'agenda-source', category: 'agenda', label: '时间表文件', status: 'fail', summary: '文件不存在', detail: term.sourcePath });
  } else {
    checks.push({ id: 'agenda-source', category: 'agenda', label: '时间表文件', status: 'pass', summary: '文件可访问', detail: term.sourcePath });
  }

  const snapshot = context.agendaSnapshot;
  if (!snapshot) {
    checks.push({ id: 'agenda-parse', category: 'agenda', label: '时间表解析', status: 'skipped', summary: '未执行解析检查' });
  } else {
    const parseFailure = snapshot.warnings.find((warning) => /读取(?:课表|时间表)失败|解析.+失败|ACE|OLEDB/i.test(warning));
    const scheduleWarnings = snapshot.warnings.filter((warning) => !warning.startsWith('informationAggregation') && !warning.startsWith('qqRuntime'));
    checks.push(parseFailure
      ? { id: 'agenda-parse', category: 'agenda', label: '时间表解析', status: 'fail', summary: parseFailure, recommendation: '确认 .xls 文件可读，并检查 Microsoft Access Database Engine。' }
      : {
        id: 'agenda-parse',
        category: 'agenda',
        label: '时间表解析',
        status: scheduleWarnings.length > 0 ? 'warning' : 'pass',
        summary: snapshot.next ? `解析成功；下一项为“${snapshot.next.title}”` : '解析成功；当前没有后续安排',
        detail: scheduleWarnings[0],
      });
  }
  return checks;
}

function privacyCheck(sourcePathValue: string | null, userDataPath: string): DiagnosticCheck {
  if (!sourcePathValue) {
    return { id: 'privacy-config-isolation', category: 'privacy', label: '个人配置隔离', status: 'warning', summary: '尚未创建个人配置文件' };
  }
  const kind = sourceKind(sourcePathValue, userDataPath);
  const isolated = kind === 'user-data' || path.basename(sourcePathValue).toLocaleLowerCase() === 'personal.local.json';
  return isolated
    ? { id: 'privacy-config-isolation', category: 'privacy', label: '个人配置隔离', status: 'pass', summary: '配置位于个人专用位置', detail: sourcePathValue }
    : { id: 'privacy-config-isolation', category: 'privacy', label: '个人配置隔离', status: 'warning', summary: '配置文件名不是默认的本地隔离名称', detail: sourcePathValue, recommendation: '开源前确认该文件未被 Git 跟踪。' };
}

export function buildConfigurationSnapshot(context: ConfigurationDiagnosticContext): ConfigurationSnapshot {
  const config = context.loaded.config;
  const checks: DiagnosticCheck[] = [];
  const sourcePathValue = context.loaded.sourcePath;
  const configReadFailed = context.loaded.warnings.some((warning) => warning.startsWith('读取个人配置失败'));
  checks.push({
    id: 'config-source',
    category: 'configuration',
    label: '个人配置文件',
    status: configReadFailed ? 'fail' : sourcePathValue ? 'pass' : 'warning',
    summary: configReadFailed ? '配置读取失败' : sourcePathValue ? '已加载配置' : '当前使用内置空配置',
    detail: sourcePathValue || undefined,
    recommendation: sourcePathValue ? undefined : '首次保存会在应用数据目录创建 personal-config.json。',
  });
  checks.push({
    id: 'config-validation',
    category: 'configuration',
    label: '配置结构校验',
    status: context.loaded.warnings.length > 0 ? 'warning' : 'pass',
    summary: context.loaded.warnings.length > 0 ? `${context.loaded.warnings.length} 条配置提示` : '结构与关键字段有效',
    detail: context.loaded.warnings[0],
  });
  checks.push(...agendaChecks(context));

  const runtime = config.qqRuntime;
  const runtimeEnabled = Boolean(runtime?.enabled);
  checks.push(pathCheck('qq-personal-executable', '个人 QQ 程序', runtime?.personalQQ?.executable || '', 'file', runtimeEnabled));
  checks.push(pathCheck('qq-napcat-launcher', 'NapCat 启动器', runtime?.napCat?.launcherExecutable || '', 'file', runtimeEnabled));
  checks.push(pathCheck('qq-napcat-config', 'NapCat 配置目录', runtime?.napCat?.configDir || '', 'directory', runtimeEnabled));
  checks.push(pathCheck('qq-astrbot-executable', 'AstrBot 程序', runtime?.astrBot?.executable || '', 'file', runtimeEnabled));
  checks.push(runtimeCheck(context.runtimeStatus));
  checks.push({
    id: 'qq-onebot-config',
    category: 'qq',
    label: 'OneBot HTTP 配置',
    status: !runtimeEnabled ? 'skipped' : context.managedNapCatUrl ? 'pass' : 'warning',
    summary: !runtimeEnabled ? 'QQ 运行时未启用' : context.managedNapCatUrl ? '已发现启用的本机接口' : '未发现启用的 HTTP 服务配置',
    detail: context.managedNapCatUrl || undefined,
    recommendation: context.managedNapCatUrl ? undefined : '真实接入时在 NapCat 中启用 OneBot 11 HTTP 服务。',
  });

  const aggregation = config.informationAggregation;
  const groups = aggregation?.groups || [];
  const validGroups = groups.filter((group) => /^\d{5,15}$/.test(String(group.id)));
  checks.push({
    id: 'aggregation-groups',
    category: 'aggregation',
    label: '关注群列表',
    status: !aggregation?.enabled ? 'skipped' : validGroups.length === groups.length && groups.length > 0 ? 'pass' : groups.length === 0 ? 'warning' : 'fail',
    summary: !aggregation?.enabled ? '信息聚合未启用' : groups.length === 0 ? '尚未填写群号' : `${validGroups.length}/${groups.length} 个群号有效`,
    recommendation: groups.length === 0 ? '真实接入前再填写 3–5 个目标群；当前可先使用仿真实验室。' : undefined,
  });
  const interestCount = (aggregation?.interests?.positiveKeywords?.length || 0)
    + (aggregation?.interests?.negativeKeywords?.length || 0)
    + (aggregation?.interests?.announcementKeywords?.length || 0);
  checks.push({
    id: 'aggregation-interests',
    category: 'aggregation',
    label: '兴趣规则',
    status: !aggregation?.enabled ? 'skipped' : interestCount > 0 ? 'pass' : 'warning',
    summary: !aggregation?.enabled ? '信息聚合未启用' : interestCount > 0 ? `已配置 ${interestCount} 个关键词` : '尚未配置关键词',
    recommendation: interestCount > 0 ? undefined : '可先在仿真实验室中试出合适的关键词。',
  });
  checks.push({
    id: 'aggregation-retention',
    category: 'aggregation',
    label: '本地保留策略',
    status: aggregation?.enabled ? 'pass' : 'skipped',
    summary: aggregation?.enabled ? `消息保留 ${aggregation.retentionDays} 天，最多 ${aggregation.maxStoredMessages} 条` : '信息聚合未启用',
  });

  const relay = resolveBriefRelayConfig(config);
  const normalizedRelayEndpoint = normalizeBriefRelayBaseUrl(relay?.endpoint);
  checks.push({
    id: 'relay-endpoint',
    category: 'relay',
    label: '简报中继地址',
    status: !relay?.enabled ? 'skipped' : normalizedRelayEndpoint ? 'pass' : 'fail',
    summary: !relay?.enabled ? '设备简报中继未启用' : normalizedRelayEndpoint ? '发布地址符合安全策略' : '地址无效或远程连接未使用 HTTPS',
    detail: normalizedRelayEndpoint || undefined,
    recommendation: !relay?.enabled || normalizedRelayEndpoint ? undefined : '填写 HTTPS 地址；本机联调可使用 http://127.0.0.1:8787。',
  });
  checks.push({
    id: 'relay-write-token',
    category: 'relay',
    label: '中继写入凭据',
    status: !relay?.enabled ? 'skipped' : isValidBriefRelayToken(relay.writeToken) ? 'pass' : 'fail',
    summary: !relay?.enabled ? '设备简报中继未启用' : isValidBriefRelayToken(relay.writeToken) ? '写入令牌已配置且不会回显' : '尚未配置有效写入令牌',
    recommendation: relay?.enabled && !isValidBriefRelayToken(relay.writeToken) ? '填写服务端 BRIEF_RELAY_WRITE_TOKEN 对应的令牌，至少 32 个 Bearer Token 安全字符。' : undefined,
  });
  checks.push({
    id: 'relay-publish-mode',
    category: 'relay',
    label: '发布触发方式',
    status: relay?.enabled ? 'pass' : 'skipped',
    summary: !relay?.enabled
      ? '设备简报中继未启用'
      : relay.autoSync.enabled
        ? `有界自动同步已启用；每 ${Math.round(relay.autoSync.checkIntervalMs / 1000)} 秒检查一次${relay.autoSync.pauseOnBattery ? '，电池供电时暂停' : ''}`
        : '仅在今日简报中手动发布；后台自动同步默认关闭',
  });

  checks.push(privacyCheck(sourcePathValue, context.userDataPath));
  checks.push({
    id: 'privacy-token-redaction',
    category: 'privacy',
    label: '接口凭据保护',
    status: 'pass',
    summary: '诊断结果不会返回 OneBot 或设备中继令牌',
  });
  try {
    fs.accessSync(context.userDataPath, fs.constants.R_OK | fs.constants.W_OK);
    checks.push({ id: 'privacy-storage', category: 'privacy', label: '本地数据目录', status: 'pass', summary: '可读写', detail: context.userDataPath });
  } catch {
    checks.push({ id: 'privacy-storage', category: 'privacy', label: '本地数据目录', status: 'fail', summary: '应用数据目录不可读写', detail: context.userDataPath });
  }

  const statuses: DiagnosticCheckStatus[] = ['pass', 'warning', 'fail', 'skipped'];
  const counts = Object.fromEntries(statuses.map((status) => [status, checks.filter((check) => check.status === status).length])) as Record<DiagnosticCheckStatus, number>;
  const overallStatus = counts.fail > 0 ? 'blocked' : counts.warning > 0 ? 'attention' : 'ready';
  return {
    generatedAt: new Date().toISOString(),
    sourcePath: sourcePathValue,
    sourceKind: sourceKind(sourcePathValue, context.userDataPath),
    overallStatus,
    counts,
    checks,
    warnings: [...context.loaded.warnings],
    config: createPersonalConfigDraft(config),
    safety: {
      processMutation: false,
      networkScope: context.probeRuntime ? 'localhost-only' : 'none',
    },
    restartRequired: Boolean(context.restartRequired),
  };
}
