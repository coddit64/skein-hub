import type Database from 'better-sqlite3';
import type { AgentId, ToolchainArch, Toolchains } from '@skein/shared';

export const DEFAULT_TOOLCHAINS: Toolchains = {
  commands: {
    claude: 'curl -fsSL https://claude.ai/install.sh | bash',
    opencode: 'curl -fsSL https://opencode.ai/install | bash',
    pi: 'curl -fsSL https://pi.dev/install.sh | sh',
  },
  archCommands: {},
};

function read(sqlite: Database.Database, tenantId: string, key: string): string | null {
  const row = sqlite
    .prepare('SELECT value FROM settings WHERE tenant_id = ? AND key = ?')
    .get(tenantId, key) as { value: string } | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as unknown;
    return typeof parsed === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function write(sqlite: Database.Database, tenantId: string, key: string, value: string): void {
  sqlite
    .prepare(
      `INSERT INTO settings (tenant_id, key, value) VALUES (?, ?, ?)
       ON CONFLICT (tenant_id, key) DO UPDATE SET value = excluded.value`,
    )
    .run(tenantId, key, JSON.stringify(value));
}

const AGENTS: AgentId[] = ['claude', 'opencode', 'pi'];
const ARCHES: ToolchainArch[] = ['x64', 'arm64'];

export function getToolchains(sqlite: Database.Database, tenantId: string): Toolchains {
  const archCommands: Toolchains['archCommands'] = {};
  for (const arch of ARCHES) {
    const perAgent: Partial<Record<AgentId, string>> = {};
    for (const id of AGENTS) {
      const value = read(sqlite, tenantId, `toolchain.${id}.${arch}`);
      if (value !== null) perAgent[id] = value;
    }
    if (Object.keys(perAgent).length > 0) archCommands[arch] = perAgent;
  }
  return {
    commands: {
      claude: read(sqlite, tenantId, 'toolchain.claude') ?? DEFAULT_TOOLCHAINS.commands.claude,
      opencode: read(sqlite, tenantId, 'toolchain.opencode') ?? DEFAULT_TOOLCHAINS.commands.opencode,
      pi: read(sqlite, tenantId, 'toolchain.pi') ?? DEFAULT_TOOLCHAINS.commands.pi,
    },
    archCommands,
  };
}

export function setToolchains(
  sqlite: Database.Database,
  tenantId: string,
  input: {
    commands?: Partial<Record<AgentId, string>>;
    archCommands?: Partial<Record<ToolchainArch, Partial<Record<AgentId, string>>>>;
  },
): Toolchains {
  for (const id of AGENTS) {
    const command = input.commands?.[id];
    if (command !== undefined) write(sqlite, tenantId, `toolchain.${id}`, command);
  }
  for (const arch of ARCHES) {
    for (const id of AGENTS) {
      const command = input.archCommands?.[arch]?.[id];
      if (command !== undefined) {
        write(sqlite, tenantId, `toolchain.${id}.${arch}`, command);
      }
    }
  }
  return getToolchains(sqlite, tenantId);
}
