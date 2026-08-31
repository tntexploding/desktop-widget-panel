import * as fs from 'fs';
import * as path from 'path';
import type {
  AssistantAction,
  AssistantActionMutationResult,
  AssistantActionTarget,
  AssistantReminderAction,
  AssistantReminderItem,
  AssistantSourceNavigation,
} from '../shared/types';
import { isSafeIdentifier, normalizeHttpUrl, resolveSafeLocalFilePath } from './security-policy';

const ALLOWED_LOCAL_FILE_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.pdf', '.rtf',
  '.doc', '.docx', '.odt', '.xls', '.xlsx', '.ods', '.csv', '.tsv',
  '.ppt', '.pptx', '.odp', '.epub', '.ics',
  '.json', '.jsonl', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.log',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.avif', '.ico',
  '.mp3', '.wav', '.flac', '.m4a', '.ogg', '.aac',
  '.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v',
  '.zip', '.7z', '.rar',
]);

function hasUnambiguousWindowsPath(value: string): boolean {
  const pathWithoutDrive = value.slice(2);
  if (pathWithoutDrive.includes(':')) return false;
  return !pathWithoutDrive.split(/[\\/]/).some((segment) => segment && /[. ]$/.test(segment));
}

export interface AssistantExecutionOutcome {
  success: boolean;
  error?: string;
  failureCode?: string;
  navigation?: AssistantSourceNavigation;
}

interface AssistantExecutionDependencies {
  getActionById: (actionId: string) => AssistantAction | null;
  updateAction: (request: { id: string; status: 'done' }) => AssistantActionMutationResult;
  openPath: (target: string) => Promise<string>;
  openExternal: (target: string) => Promise<void>;
  platform?: NodeJS.Platform;
}

export function isAssistantExecutionTargetAllowed(
  target: AssistantActionTarget | undefined,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!target) return false;
  if (target.type === 'url') {
    return Boolean(normalizeHttpUrl(target.value, { httpsOnlyForRemote: true, maximumLength: 2048 }));
  }
  const value = resolveSafeLocalFilePath(target.value, platform);
  if (!value || (platform === 'win32' && !hasUnambiguousWindowsPath(value))) return false;
  return ALLOWED_LOCAL_FILE_EXTENSIONS.has(path.extname(value).toLowerCase());
}

export function resolveAssistantExecutionTarget(
  target: AssistantActionTarget | undefined,
  platform: NodeJS.Platform = process.platform,
): AssistantActionTarget | null {
  if (!target || !isAssistantExecutionTargetAllowed(target, platform)) return null;
  if (target.type === 'url') {
    const value = normalizeHttpUrl(target.value, { httpsOnlyForRemote: true, maximumLength: 2048 });
    return value ? { type: 'url', value } : null;
  }
  const value = resolveSafeLocalFilePath(target.value, platform);
  if (!value) return null;
  try {
    const stat = fs.lstatSync(value);
    if (stat.isSymbolicLink() || !stat.isFile()) return null;
  } catch {
    return null;
  }
  return { type: 'file', value };
}

export class AssistantExecutionService {
  private readonly platform: NodeJS.Platform;

  constructor(private readonly dependencies: AssistantExecutionDependencies) {
    this.platform = dependencies.platform || process.platform;
  }

  private action(actionId: string): AssistantAction | null {
    if (!isSafeIdentifier(actionId, 128)) return null;
    return this.dependencies.getActionById(actionId);
  }

  async openActionTarget(actionId: string): Promise<AssistantExecutionOutcome> {
    const action = this.action(actionId);
    if (!action || action.status === 'dismissed') {
      return { success: false, error: '行动不存在或已被清理', failureCode: 'action-not-found' };
    }
    const target = resolveAssistantExecutionTarget(action.target, this.platform);
    if (!target) {
      return {
        success: false,
        error: '该行动没有可安全打开的目标；远程链接需使用 HTTPS，本地目标需为普通文件且不能是脚本',
        failureCode: 'target-not-allowed',
      };
    }
    try {
      if (target.type === 'url') await this.dependencies.openExternal(target.value);
      else {
        const openError = await this.dependencies.openPath(target.value);
        if (openError) return { success: false, error: '系统未能打开该行动目标', failureCode: 'open-failed' };
      }
      return { success: true };
    } catch {
      return { success: false, error: '系统未能打开该行动目标', failureCode: 'open-failed' };
    }
  }

  async executeReminder(item: AssistantReminderItem, action: AssistantReminderAction): Promise<AssistantExecutionOutcome> {
    if (action === 'show-source') {
      return {
        success: true,
        navigation: {
          widgetType: item.source === 'agenda' ? 'agenda' : 'assistantActions',
          sourceId: item.sourceId,
        },
      };
    }
    if (item.source !== 'action') {
      return { success: false, error: '日程提醒只支持定位来源或稍后处理', failureCode: 'operation-not-allowed' };
    }
    if (item.status !== 'due' && item.status !== 'delivered') {
      return { success: false, error: '该提醒尚未进入可执行状态', failureCode: 'operation-not-allowed' };
    }
    if ((action === 'open-target' && !item.canOpenTarget) || (action === 'complete' && !item.canComplete)) {
      return { success: false, error: '该提醒当前不允许执行此操作', failureCode: 'operation-not-allowed' };
    }
    if (action === 'open-target') return this.openActionTarget(item.sourceId);
    if (action !== 'complete') {
      return { success: false, error: '未知的提醒操作', failureCode: 'operation-not-allowed' };
    }
    const sourceAction = this.action(item.sourceId);
    if (!sourceAction || sourceAction.status !== 'open') {
      return { success: false, error: '行动已完成、已归档或不存在', failureCode: 'action-not-open' };
    }
    try {
      this.dependencies.updateAction({ id: sourceAction.id, status: 'done' });
      return { success: true };
    } catch {
      return { success: false, error: '行动状态更新失败', failureCode: 'update-failed' };
    }
  }
}
