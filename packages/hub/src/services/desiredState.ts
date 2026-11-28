import type Database from 'better-sqlite3';
import type { AgentId, DelegationPolicy, DesiredState, ModelRef, Policy } from '@skein/shared';
import { getPlaybook } from './context.js';

function hostTenant(sqlite: Database.Database, hostId: string): string {
  const row = sqlite.prepare('SELECT tenant_id FROM hosts WHERE id = ?').get(hostId) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

export function buildDesiredState(sqlite: Database.Database, hostId: string): DesiredState {
  const host = sqlite
    .prepare(
      'SELECT labels, max_policy, delegation_policy, default_agent, default_project FROM hosts WHERE id = ?',
    )
    .get(hostId) as
    | {
        labels: string;
        max_policy: string;
        delegation_policy: string;
        default_agent: string | null;
        default_project: string | null;
      }
    | undefined;
  if (!host) throw new Error('host not found');

  const agents = sqlite
    .prepare('SELECT agent, enabled, default_model FROM host_agents WHERE host_id = ? ORDER BY agent')
    .all(hostId) as { agent: AgentId; enabled: number; default_model: string | null }[];

  const projects = sqlite
    .prepare('SELECT name, path FROM projects WHERE host_id = ? ORDER BY name')
    .all(hostId) as { name: string; path: string }[];

  return {
    agents: agents.map((row) => ({
      id: row.agent,
      enabled: row.enabled === 1,
      defaultModel: row.default_model ? (JSON.parse(row.default_model) as ModelRef) : null,
    })),
    defaultAgent: host.default_agent as AgentId | null,
    defaultProject: host.default_project,
    projects,
    labels: JSON.parse(host.labels) as Record<string, string>,
    maxPolicy: host.max_policy as Policy,
    delegationPolicy: host.delegation_policy as DelegationPolicy,
    playbook: getPlaybook(sqlite, hostTenant(sqlite, hostId)),
  };
}
