export type AgentId = 'claude' | 'opencode' | 'pi';
export type ProviderId = 'openrouter' | 'opencode-go' | 'opencode';
export type Policy = 'read_only' | 'workspace' | 'full';
export type DelegationPolicy = 'auto' | 'ask';

export type ModelRef = { provider: ProviderId; modelId: string };

export type ApplyResult = {
  agent: AgentId;
  status: 'applied' | 'failed' | 'rejected';
  error?: string;
};

export type DetectedAgent = {
  id: AgentId;
  installed: boolean;
  path?: string;
  version?: string;
};

export type DesiredState = {
  agents: { id: AgentId; enabled: boolean; defaultModel: ModelRef | null }[];
  defaultAgent: AgentId | null;
  defaultProject: string | null;
  projects: { name: string; path: string }[];
  labels: Record<string, string>;
  maxPolicy: Policy;
  delegationPolicy: DelegationPolicy;
  playbook?: string;
};

export type ConfigReport = {
  observed: {
    os: string;
    arch: string;
    agents: { id: AgentId; installed: boolean; version?: string; path?: string }[];
    projects: { name: string; path: string; exists: boolean }[];
  };
  results: { field: string; status: 'applied' | 'failed' | 'rejected'; error?: string }[];
};
