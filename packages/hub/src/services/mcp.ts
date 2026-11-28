import type Database from 'better-sqlite3';
import { newId } from '@skein/shared';
import type { McpServerSpec, McpTransport } from '@skein/shared';
import { enqueueOutbox } from './outbox.js';
import { recordAudit } from './audit.js';

type AgentId = 'claude' | 'opencode' | 'pi';

type ServerRow = {
  id: string;
  tenant_id: string;
  name: string;
  transport: McpTransport;
  command: string | null;
  args: string;
  cwd: string | null;
  url: string | null;
  description: string | null;
  enabled: number;
  created_at: string;
  updated_at: string;
};

type AssignmentRow = {
  server_id: string;
  host_id: string;
  agent: AgentId;
  state: string;
  last_error: string | null;
  health: string | null;
  health_error: string | null;
  checked_at: string | null;
  updated_at: string;
};

export type McpTarget = { hostId: string; agent: AgentId };

export function enqueueMcpApply(sqlite: Database.Database, hostId: string): void {
  const servers = sqlite
    .prepare(
      `SELECT s.*, g.sealed_blob
       FROM mcp_servers s
       JOIN mcp_assignments a ON a.server_id = s.id AND a.host_id = ?
       LEFT JOIN mcp_grants g ON g.server_id = s.id AND g.host_id = ?
       WHERE s.enabled = 1
       GROUP BY s.id`,
    )
    .all(hostId, hostId) as (ServerRow & { sealed_blob: string | null })[];
  const specs: McpServerSpec[] = servers.map((server) => ({
    id: server.id,
    name: server.name,
    transport: server.transport,
    command: server.command,
    args: JSON.parse(server.args) as string[],
    cwd: server.cwd,
    url: server.url,
    description: server.description,
    sealedConfig: server.sealed_blob,
    agents: (
      sqlite
        .prepare('SELECT agent FROM mcp_assignments WHERE server_id = ? AND host_id = ? ORDER BY agent')
        .all(server.id, hostId) as { agent: AgentId }[]
    ).map((row) => row.agent),
  }));
  enqueueOutbox(sqlite, hostId, 'mcp.apply', {
    revision: new Date().toISOString(),
    servers: specs,
  });
}

export function createMcpServer(
  sqlite: Database.Database,
  input: {
    tenantId: string;
    name: string;
    transport: McpTransport;
    command: string | null;
    args: string[];
    cwd: string | null;
    url: string | null;
    description: string | null;
    targets: McpTarget[];
    sealedConfigs: { hostId: string; sealedBlob: string }[];
    createdBy: string;
  },
): { id: string } {
  if (input.transport === 'stdio' && !input.command) throw new Error('command is required');
  if (input.transport === 'http' && !input.url) throw new Error('url is required');
  const hosts = new Set(input.targets.map((target) => target.hostId));
  for (const hostId of hosts) {
    const host = sqlite
      .prepare('SELECT 1 FROM hosts WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL')
      .get(hostId, input.tenantId);
    if (!host) throw new Error('unknown host');
  }
  const id = newId();
  const now = new Date().toISOString();
  sqlite.transaction(() => {
    sqlite
      .prepare(
        `INSERT INTO mcp_servers (id, tenant_id, name, transport, command, args, cwd, url, description, enabled, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      )
      .run(
        id,
        input.tenantId,
        input.name,
        input.transport,
        input.command,
        JSON.stringify(input.args),
        input.cwd,
        input.url,
        input.description,
        input.createdBy,
        now,
        now,
      );
    for (const target of input.targets) {
      sqlite
        .prepare(
          `INSERT INTO mcp_assignments (server_id, host_id, agent, state, updated_at)
           VALUES (?, ?, ?, 'pending', ?)`,
        )
        .run(id, target.hostId, target.agent, now);
    }
    for (const grant of input.sealedConfigs) {
      sqlite
        .prepare(
          `INSERT INTO mcp_grants (server_id, host_id, sealed_blob, updated_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(id, grant.hostId, grant.sealedBlob, now);
    }
  })();
  recordAudit(sqlite, {
    tenantId: input.tenantId,
    actor: input.createdBy,
    action: 'mcp.create',
    target: id,
    detail: { name: input.name, transport: input.transport, targets: input.targets.length },
  });
  for (const hostId of hosts) enqueueMcpApply(sqlite, hostId);
  return { id };
}

export function listMcpServers(sqlite: Database.Database, tenantId: string) {
  const servers = sqlite
    .prepare('SELECT * FROM mcp_servers WHERE tenant_id = ? ORDER BY created_at DESC')
    .all(tenantId) as ServerRow[];
  const assignments = sqlite
    .prepare(
      `SELECT a.* FROM mcp_assignments a JOIN mcp_servers s ON s.id = a.server_id
       WHERE s.tenant_id = ? ORDER BY a.host_id, a.agent`,
    )
    .all(tenantId) as AssignmentRow[];
  const grants = sqlite
    .prepare(
      `SELECT g.server_id, g.host_id FROM mcp_grants g JOIN mcp_servers s ON s.id = g.server_id
       WHERE s.tenant_id = ?`,
    )
    .all(tenantId) as { server_id: string; host_id: string }[];
  return servers.map((server) => ({
    id: server.id,
    name: server.name,
    transport: server.transport,
    command: server.command,
    args: JSON.parse(server.args) as string[],
    cwd: server.cwd,
    url: server.url,
    description: server.description,
    enabled: server.enabled === 1,
    createdAt: server.created_at,
    updatedAt: server.updated_at,
    assignments: assignments
      .filter((row) => row.server_id === server.id)
      .map((row) => ({
        hostId: row.host_id,
        agent: row.agent,
        state: row.state,
        lastError: row.last_error,
        health: row.health,
        healthError: row.health_error,
        checkedAt: row.checked_at,
        updatedAt: row.updated_at,
      })),
    hostsWithConfig: grants
      .filter((row) => row.server_id === server.id)
      .map((row) => row.host_id),
  }));
}

export function deleteMcpServer(
  sqlite: Database.Database,
  tenantId: string,
  serverId: string,
  actor: string,
): boolean {
  const server = sqlite
    .prepare('SELECT id, name FROM mcp_servers WHERE id = ? AND tenant_id = ?')
    .get(serverId, tenantId) as { id: string; name: string } | undefined;
  if (!server) return false;
  const hostIds = (
    sqlite
      .prepare('SELECT DISTINCT host_id FROM mcp_assignments WHERE server_id = ?')
      .all(serverId) as { host_id: string }[]
  ).map((row) => row.host_id);
  sqlite.transaction(() => {
    sqlite.prepare('DELETE FROM mcp_assignments WHERE server_id = ?').run(serverId);
    sqlite.prepare('DELETE FROM mcp_grants WHERE server_id = ?').run(serverId);
    sqlite.prepare('DELETE FROM mcp_servers WHERE id = ?').run(serverId);
  })();
  recordAudit(sqlite, {
    tenantId,
    actor,
    action: 'mcp.delete',
    target: serverId,
    detail: { name: server.name },
  });
  for (const hostId of hostIds) enqueueMcpApply(sqlite, hostId);
  return true;
}

export function reapplyMcp(
  sqlite: Database.Database,
  tenantId: string,
  serverId: string,
): boolean {
  const exists = sqlite
    .prepare('SELECT 1 FROM mcp_servers WHERE id = ? AND tenant_id = ?')
    .get(serverId, tenantId);
  if (!exists) return false;
  const hostIds = (
    sqlite
      .prepare('SELECT DISTINCT host_id FROM mcp_assignments WHERE server_id = ?')
      .all(serverId) as { host_id: string }[]
  ).map((row) => row.host_id);
  for (const hostId of hostIds) enqueueMcpApply(sqlite, hostId);
  return true;
}


export function updateMcpServer(
  sqlite: Database.Database,
  tenantId: string,
  serverId: string,
  input: {
    name?: string;
    transport?: McpTransport;
    command?: string | null;
    args?: string[];
    cwd?: string | null;
    url?: string | null;
    description?: string | null;
  },
  actor: string,
): boolean {
  const server = sqlite
    .prepare('SELECT * FROM mcp_servers WHERE id = ? AND tenant_id = ?')
    .get(serverId, tenantId) as ServerRow | undefined;
  if (!server) return false;
  const transport = input.transport ?? server.transport;
  const command = input.command !== undefined ? input.command : server.command;
  const url = input.url !== undefined ? input.url : server.url;
  if (transport === 'stdio' && !command) throw new Error('command is required');
  if (transport === 'http' && !url) throw new Error('url is required');
  sqlite
    .prepare(
      `UPDATE mcp_servers SET name = ?, transport = ?, command = ?, args = ?, cwd = ?, url = ?,
        description = ?, updated_at = ? WHERE id = ?`,
    )
    .run(
      input.name ?? server.name,
      transport,
      command,
      JSON.stringify(input.args ?? (JSON.parse(server.args) as string[])),
      input.cwd !== undefined ? input.cwd : server.cwd,
      url,
      input.description !== undefined ? input.description : server.description,
      new Date().toISOString(),
      serverId,
    );
  recordAudit(sqlite, {
    tenantId,
    actor,
    action: 'mcp.update',
    target: serverId,
    detail: { name: input.name ?? server.name },
  });
  for (const row of sqlite
    .prepare('SELECT DISTINCT host_id FROM mcp_assignments WHERE server_id = ?')
    .all(serverId) as { host_id: string }[]) {
    enqueueMcpApply(sqlite, row.host_id);
  }
  return true;
}

export function rotateMcpConfigs(
  sqlite: Database.Database,
  tenantId: string,
  serverId: string,
  sealedConfigs: { hostId: string; sealedBlob: string }[],
  actor: string,
): boolean {
  const server = sqlite
    .prepare('SELECT id FROM mcp_servers WHERE id = ? AND tenant_id = ?')
    .get(serverId, tenantId);
  if (!server) return false;
  const assigned = new Set(
    (
      sqlite
        .prepare(
          `SELECT DISTINCT a.host_id FROM mcp_assignments a JOIN hosts h ON h.id = a.host_id
           WHERE a.server_id = ? AND h.tenant_id = ?`,
        )
        .all(serverId, tenantId) as { host_id: string }[]
    ).map((row) => row.host_id),
  );
  const now = new Date().toISOString();
  const hosts = new Set<string>();
  for (const config of sealedConfigs) {
    if (!assigned.has(config.hostId)) throw new Error('host is not assigned to this server');
    sqlite
      .prepare(
        `INSERT INTO mcp_grants (server_id, host_id, sealed_blob, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (server_id, host_id) DO UPDATE SET
           sealed_blob = excluded.sealed_blob, updated_at = excluded.updated_at`,
      )
      .run(serverId, config.hostId, config.sealedBlob, now);
    hosts.add(config.hostId);
  }
  recordAudit(sqlite, {
    tenantId,
    actor,
    action: 'mcp.rotate',
    target: serverId,
    detail: { hosts: [...hosts] },
  });
  for (const hostId of hosts) enqueueMcpApply(sqlite, hostId);
  return true;
}

export function setMcpAssignments(
  sqlite: Database.Database,
  tenantId: string,
  serverId: string,
  targets: McpTarget[],
  sealedConfigs: { hostId: string; sealedBlob: string }[],
  actor: string,
): boolean {
  const server = sqlite
    .prepare('SELECT id, name FROM mcp_servers WHERE id = ? AND tenant_id = ?')
    .get(serverId, tenantId) as { id: string; name: string } | undefined;
  if (!server) return false;
  const oldHosts = (
    sqlite
      .prepare('SELECT DISTINCT host_id FROM mcp_assignments WHERE server_id = ?')
      .all(serverId) as { host_id: string }[]
  ).map((row) => row.host_id);
  const now = new Date().toISOString();
  const hostIds = new Set(targets.map((target) => target.hostId));
  for (const hostId of hostIds) {
    const host = sqlite
      .prepare('SELECT 1 FROM hosts WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL')
      .get(hostId, tenantId);
    if (!host) throw new Error('unknown host');
  }
  for (const config of sealedConfigs) {
    if (!hostIds.has(config.hostId)) continue;
    sqlite
      .prepare(
        `INSERT INTO mcp_grants (server_id, host_id, sealed_blob, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (server_id, host_id) DO UPDATE SET
           sealed_blob = excluded.sealed_blob, updated_at = excluded.updated_at`,
      )
      .run(serverId, config.hostId, config.sealedBlob, now);
  }
  sqlite.transaction(() => {
    sqlite.prepare('DELETE FROM mcp_assignments WHERE server_id = ?').run(serverId);
    const insert = sqlite.prepare(
      `INSERT INTO mcp_assignments (server_id, host_id, agent, state, updated_at)
       VALUES (?, ?, ?, 'pending', ?)`,
    );
    for (const target of targets) insert.run(serverId, target.hostId, target.agent, now);
  })();
  recordAudit(sqlite, {
    tenantId,
    actor,
    action: 'mcp.assign',
    target: serverId,
    detail: { hosts: [...hostIds] },
  });
  for (const hostId of new Set([...oldHosts, ...hostIds])) enqueueMcpApply(sqlite, hostId);
  return true;
}

export function setMcpEnabled(
  sqlite: Database.Database,
  tenantId: string,
  serverId: string,
  enabled: boolean,
  actor: string,
): boolean {
  const result = sqlite
    .prepare('UPDATE mcp_servers SET enabled = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
    .run(enabled ? 1 : 0, new Date().toISOString(), serverId, tenantId);
  if (result.changes === 0) return false;
  recordAudit(sqlite, {
    tenantId,
    actor,
    action: enabled ? 'mcp.enable' : 'mcp.disable',
    target: serverId,
  });
  for (const row of sqlite
    .prepare('SELECT DISTINCT host_id FROM mcp_assignments WHERE server_id = ?')
    .all(serverId) as { host_id: string }[]) {
    enqueueMcpApply(sqlite, row.host_id);
  }
  return true;
}

export function enqueueMcpCheck(sqlite: Database.Database, tenantId: string, serverId: string): boolean {
  const server = sqlite
    .prepare('SELECT id, name FROM mcp_servers WHERE id = ? AND tenant_id = ?')
    .get(serverId, tenantId) as { id: string; name: string } | undefined;
  if (!server) return false;
  const hosts = sqlite
    .prepare('SELECT DISTINCT host_id FROM mcp_assignments WHERE server_id = ?')
    .all(serverId) as { host_id: string }[];
  for (const host of hosts) {
    enqueueOutbox(sqlite, host.host_id, 'mcp.check', {
      servers: [{ id: server.id, name: server.name }],
    });
  }
  return true;
}

export function reportMcpHealth(
  sqlite: Database.Database,
  hostId: string,
  results: { serverId: string; agent: AgentId; health: 'connected' | 'failed' | 'unknown'; error?: string }[],
): void {
  const now = new Date().toISOString();
  for (const result of results) {
    sqlite
      .prepare(
        `UPDATE mcp_assignments SET health = ?, health_error = ?, checked_at = ?
         WHERE server_id = ? AND host_id = ? AND agent = ?`,
      )
      .run(result.health, result.error ?? null, now, result.serverId, hostId, result.agent);
  }
}

export function reportMcpResults(
  sqlite: Database.Database,
  hostId: string,
  results: { serverId: string; agent: AgentId; status: 'applied' | 'failed'; error?: string }[],
): void {
  const now = new Date().toISOString();
  for (const result of results) {
    sqlite
      .prepare(
        `UPDATE mcp_assignments SET state = ?, last_error = ?, updated_at = ?
         WHERE server_id = ? AND host_id = ? AND agent = ?`,
      )
      .run(result.status, result.error ?? null, now, result.serverId, hostId, result.agent);
  }
}
