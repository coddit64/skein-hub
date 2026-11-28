export type McpTransport = 'stdio' | 'http';

export type McpServerSpec = {
  id: string;
  name: string;
  transport: McpTransport;
  command: string | null;
  args: string[];
  cwd: string | null;
  url: string | null;
  description: string | null;
  /** Sealed JSON { env, headers }; only the target host can open it. */
  sealedConfig: string | null;
  agents: ('claude' | 'opencode' | 'pi')[];
};

export type McpApplyPayload = {
  revision: string;
  servers: McpServerSpec[];
};

export type McpAgentResult = {
  serverId: string;
  agent: 'claude' | 'opencode' | 'pi';
  status: 'applied' | 'failed';
  error?: string;
};

export type McpReportPayload = { results: McpAgentResult[] };
export type McpCheckPayload = { servers: { id: string; name: string }[] };
export type McpHealthResult = {
  serverId: string;
  agent: 'claude' | 'opencode' | 'pi';
  health: 'connected' | 'failed' | 'unknown';
  error?: string;
};
export type McpStatusPayload = { results: McpHealthResult[] };

export type McpResolvedServer = {
  id: string;
  name: string;
  transport: McpTransport;
  command: string | null;
  args: string[];
  cwd: string | null;
  url: string | null;
  description: string | null;
  env: Record<string, string>;
  headers: Record<string, string>;
};
