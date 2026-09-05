import * as path from 'path';

export type DesktopRuntimeCommand = 'show' | 'shutdown';

export function desktopRuntimeCommandFromArguments(
  argumentsList: readonly string[],
): DesktopRuntimeCommand {
  return argumentsList.includes('--shutdown') ? 'shutdown' : 'show';
}

export function resolveDesktopRuntimeCommand(
  argumentsList: readonly string[],
  additionalData: unknown,
): DesktopRuntimeCommand {
  if (
    additionalData
    && typeof additionalData === 'object'
    && !Array.isArray(additionalData)
    && (additionalData as Record<string, unknown>).command === 'shutdown'
  ) {
    return 'shutdown';
  }
  return desktopRuntimeCommandFromArguments(argumentsList);
}

export function desktopUserDataPathFromArguments(argumentsList: readonly string[]): string | undefined {
  const paths: string[] = [];
  for (let index = 0; index < argumentsList.length; index += 1) {
    const argument = argumentsList[index];
    if (argument === '--user-data-dir') paths.push(argumentsList[++index] || '');
    else if (argument.startsWith('--user-data-dir=')) paths.push(argument.slice('--user-data-dir='.length));
  }
  if (!paths.length) return undefined;
  if (paths.length !== 1 || !paths[0] || !path.isAbsolute(paths[0]) || paths[0].includes('\0')) {
    throw new Error('--user-data-dir 必须是唯一的本地绝对目录');
  }
  const resolved = path.resolve(paths[0]);
  if (resolved === path.parse(resolved).root || resolved.startsWith('\\\\')) {
    throw new Error('隔离数据目录不能是磁盘根目录或网络共享');
  }
  return resolved;
}
