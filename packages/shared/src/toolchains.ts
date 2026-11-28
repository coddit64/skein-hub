import type { AgentId } from './types.js';

export type ToolchainArch = 'x64' | 'arm64';

export type Toolchains = {
  commands: Record<AgentId, string>;
  archCommands: Partial<Record<ToolchainArch, Partial<Record<AgentId, string>>>>;
};

export function resolveInstallCommand(
  toolchains: Toolchains | null | undefined,
  agent: AgentId,
  arch: string,
): string {
  const key = arch === 'x64' || arch === 'arm64' ? arch : null;
  const archCommand = key ? toolchains?.archCommands?.[key]?.[agent] : undefined;
  return archCommand?.trim() || toolchains?.commands?.[agent] || '';
}
