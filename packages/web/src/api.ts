import type { DesiredState } from '@skein/shared';

export type TaskEvent = { seq: number; type: string; at: string; data: Record<string, unknown> };

export type TaskRow = {
  id: string;
  hostId: string;
  agent: string;
  projectId: string | null;
  promptPreview: string;
  state: string;
  origin: string;
  parentTaskId: string | null;
  depth: number;
  createdAt: string;
  finishedAt: string | null;
};

export type PendingQuestion = { id: string; prompt: string };

export type SkillFile = { path: string; content: string };
export type SkillRow = {
  id: string;
  name: string;
  description: string;
  body: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  files: SkillFile[];
  assignments: {
    hostId: string;
    agent: 'claude' | 'opencode' | 'pi';
    state: string;
    lastError: string | null;
    updatedAt: string;
  }[];
};

export type SkillCatalogMeta = {
  id: string;
  name: string;
  title: string;
  description: string;
  category: string;
  source: string;
  license: string;
  author: string;
  fileCount: number;
};

export const getSkillCatalog = () =>
  api<{ entries: SkillCatalogMeta[] }>('/skills/catalog');
export const installCatalogSkill = (id: string, targets: unknown[]) =>
  api<{ id: string }>(`/skills/catalog/${id}/install`, {
    method: 'POST',
    body: JSON.stringify({ targets }),
  });

export const getSkills = () => api<{ skills: SkillRow[] }>('/skills');
export const createSkill = (body: unknown) =>
  api<{ id: string }>('/skills', { method: 'POST', body: JSON.stringify(body) });
export const setSkillEnabled = (id: string, enabled: boolean) =>
  api(`/skills/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
export const reapplySkill = (id: string) =>
  api(`/skills/${id}/reapply`, { method: 'POST' });
export const setSkillAssignments = (id: string, targets: unknown[]) =>
  api(`/skills/${id}/assignments`, { method: 'PUT', body: JSON.stringify({ targets }) });
export const deleteSkill = (id: string) =>
  api(`/skills/${id}`, { method: 'DELETE' });

export type McpServerRow = {
  id: string;
  name: string;
  transport: 'stdio' | 'http';
  command: string | null;
  args: string[];
  cwd: string | null;
  url: string | null;
  description: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  assignments: {
    hostId: string;
    agent: 'claude' | 'opencode' | 'pi';
    state: string;
    lastError: string | null;
    health: string | null;
    healthError: string | null;
    checkedAt: string | null;
    updatedAt: string;
  }[];
  hostsWithConfig: string[];
};

export type McpCatalogEntry = {
  id: string;
  name: string;
  description: string;
  category: string;
  source: string;
  transport: 'stdio' | 'http';
  command: string | null;
  args: string[];
  cwd: string | null;
  url: string | null;
  env: Record<string, string>;
  headers: Record<string, string>;
  note: string;
};

export const getMcpCatalog = () =>
  api<{ entries: McpCatalogEntry[] }>('/mcp-catalog');

export const getMcpServers = () => api<{ servers: McpServerRow[] }>('/mcp-servers');
export const createMcpServer = (body: unknown) =>
  api<{ id: string }>('/mcp-servers', { method: 'POST', body: JSON.stringify(body) });
export const updateMcpServer = (id: string, body: unknown) =>
  api(`/mcp-servers/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
export const rotateMcpSecrets = (id: string, sealedConfigs: unknown[]) =>
  api(`/mcp-servers/${id}/secrets`, {
    method: 'PUT',
    body: JSON.stringify({ sealedConfigs }),
  });
export const setMcpAssignments = (id: string, body: unknown) =>
  api(`/mcp-servers/${id}/assignments`, { method: 'PUT', body: JSON.stringify(body) });
export const checkMcpServer = (id: string) =>
  api(`/mcp-servers/${id}/check`, { method: 'POST' });
export const deleteMcpServer = (id: string) =>
  api(`/mcp-servers/${id}`, { method: 'DELETE' });
export const reapplyMcpServer = (id: string) =>
  api(`/mcp-servers/${id}/reapply`, { method: 'POST' });

export type ArtifactRow = {
  id: string;
  hostId: string;
  taskId: string | null;
  name: string;
  size: number;
  sha256: string;
  mime: string;
  createdAt: string;
  expiresAt: string;
  origin: string;
};

export const getArtifacts = () => api<{ artifacts: ArtifactRow[] }>('/artifacts');

export async function uploadPortalArtifact(
  file: File,
  targetHostIds: string[],
): Promise<{ artifact: ArtifactRow; sharedWith: string[] }> {
  const res = await fetch('/api/v1/artifacts', {
    method: 'POST',
    credentials: 'include',
    body: file,
    headers: {
      'content-type': 'application/octet-stream',
      'x-skein-name': encodeURIComponent(file.name),
      'x-skein-mime': file.type || 'application/octet-stream',
      'x-skein-targets': targetHostIds.join(','),
      ...csrfHeader(),
    },
  });
  if (!res.ok) throw new ApiError(res.status, `upload failed: ${res.status}`);
  return (await res.json()) as { artifact: ArtifactRow; sharedWith: string[] };
}

export type UsageSummary = {
  totals: { costUsd: number; inputTokens: number; outputTokens: number };
  byAgent: Record<string, { costUsd: number; inputTokens: number; outputTokens: number }>;
  byHost: Record<string, { costUsd: number; inputTokens: number; outputTokens: number }>;
  days: { date: string; costUsd: number }[];
  reported: number;
};

export const getUsageSummary = () => api<UsageSummary>('/usage/summary');

export type TaskTemplate = {
  id: string;
  name: string;
  hostId: string | null;
  agent: string;
  path: string | null;
  prompt: string;
  model: { provider: string; modelId: string } | null;
  policy: string;
};

export const getTemplates = () => api<{ templates: TaskTemplate[] }>('/templates');
export const createTemplate = (body: unknown) =>
  api<{ id: string }>('/templates', { method: 'POST', body: JSON.stringify(body) });
export const deleteTemplate = (id: string) =>
  api(`/templates/${id}`, { method: 'DELETE' });
export const deleteProject = (hostId: string, projectId: string) =>
  api(`/hosts/${hostId}/projects/${projectId}`, { method: 'DELETE' });

export type ScheduleRow = {
  id: string;
  hostId: string;
  agent: string;
  name: string;
  path: string | null;
  prompt: string;
  model: { provider: string; modelId: string } | null;
  policy: string;
  kind: 'interval' | 'webhook';
  intervalSeconds: number | null;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  createdAt: string;
};

export const getSchedules = () => api<{ schedules: ScheduleRow[] }>('/schedules');
export const createSchedule = (body: unknown) =>
  api<{ id: string; token: string | null }>('/schedules', {
    method: 'POST',
    body: JSON.stringify(body),
  });
export const setScheduleEnabled = (id: string, enabled: boolean) =>
  api(`/schedules/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) });
export const runSchedule = (id: string) =>
  api<{ taskId: string }>(`/schedules/${id}/run`, { method: 'POST' });
export const deleteSchedule = (id: string) =>
  api(`/schedules/${id}`, { method: 'DELETE' });

export const getAgentVersions = (channel: 'stable' | 'beta' = 'stable') =>
  api<{ latest: Record<'claude' | 'opencode' | 'pi', string | null>; channel: string }>(
    `/agents/versions?channel=${channel}`,
  );

export async function getHubVersion(ring: 'stable' | 'beta' = 'stable'): Promise<string> {
  const res = await fetch(ring === 'beta' ? '/dl/version?ring=beta' : '/dl/version');
  if (!res.ok) throw new ApiError(res.status, `request failed: ${res.status}`);
  return (await res.text()).trim();
}

export const refreshModels = () =>
  api<Record<string, number>>('/admin/models/refresh', { method: 'POST' });

export type ModelRow = {
  provider: string;
  modelId: string;
  displayName: string;
  context?: number | null;
  agentIds?: Record<string, string>;
};

export type KeyGrant = {
  hostId: string;
  state: string;
  lastError: string | null;
  updatedAt: string;
};

export type ProviderKey = {
  id: string;
  provider: string;
  label: string;
  fingerprint: string;
  expiresAt?: string | null;
  grants: KeyGrant[];
};

export type HostConfigResponse = {
  host: {
    id: string;
    name: string;
    friendlyName?: string | null;
    maintenance?: boolean;
    updateRing?: 'stable' | 'beta';
    skeinVersion?: string | null;
    status: string;
    os?: string;
    arch?: string;
    lastSeen?: string | null;
    pubkeyVerifiedAt: string | null;
  };
  desired: DesiredState;
  observed: {
    agents: { id: string; installed: boolean; version?: string; path?: string }[];
    projects?: { id: string; name: string; path: string }[];
  };
};

export type HostSummary = {
  id: string;
  name: string;
  pubkey: string;
  friendlyName?: string | null;
  maintenance?: boolean;
  updateRing?: 'stable' | 'beta';
  skeinVersion?: string | null;
  maxPolicy?: 'read_only' | 'workspace' | 'full';
  status: 'online' | 'offline';
  os?: string;
  arch?: string;
  lastSeen: string | null;
  labels: Record<string, string>;
  agents: {
    id: string;
    installed?: boolean;
    version?: string | null;
    enabled: boolean;
    defaultModel: { provider: string; modelId: string } | null;
  }[];
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function csrfHeader(): Record<string, string> {
  const match = document.cookie.match(/(?:^|; )skein_csrf=([^;]+)/);
  return match ? { 'x-csrf-token': decodeURIComponent(match[1]) } : {};
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const body =
    init.body ?? (method === 'GET' || method === 'HEAD' ? undefined : '{}');
  const res = await fetch(`/api/v1${path}`, {
    credentials: 'include',
    ...init,
    body,
    headers: {
      'content-type': 'application/json',
      ...(method === 'GET' || method === 'HEAD' ? {} : csrfHeader()),
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    },
  });
  if (!res.ok) {
    let message = `request failed: ${res.status}`;
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body.error === 'string') message = body.error;
    } catch {
      // non-JSON error body
    }
    throw new ApiError(res.status, message);
  }
  return (await res.json()) as T;
}

export const login = (email: string, password: string) =>
  api<{ user: { id: string; email: string } }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });

export const getMe = () =>
  api<{ user: { id: string; email: string; platformAdmin?: boolean; tenantAdmin?: boolean } }>('/auth/me');

export const logout = () => api<{ ok: true }>('/auth/logout', { method: 'POST' });

export const getAuthConfig = () => api<{ signupEnabled: boolean }>('/auth/config');

export const signup = (name: string, email: string, password: string) =>
  api<{ ok: true }>('/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ name, email, password }),
  });

export const verifySignup = (email: string, code: string) =>
  api<{ user: { id: string; email: string; tenantId: string } }>('/auth/signup/verify', {
    method: 'POST',
    body: JSON.stringify({ email, code }),
  });

export const resendSignup = (email: string) =>
  api<{ ok: true }>('/auth/signup/resend', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });

export const getHosts = () => api<HostSummary[]>('/hosts');

export const createJoinCode = () =>
  api<{ code: string; expiresAt: string }>('/admin/join-codes', { method: 'POST' });

export const getHostConfig = (id: string) => api<HostConfigResponse>(`/hosts/${id}/config`);

export const getModels = () => api<{ models: ModelRow[] }>('/models');

export const getProviderKeys = () => api<{ keys: ProviderKey[] }>('/provider-keys');

export const revokeHost = (id: string) => api(`/hosts/${id}`, { method: 'DELETE' });

export const rotateHost = (id: string) =>
  api<{ token: string }>(`/hosts/${id}/token`, { method: 'POST' });

export const patchHost = (id: string, body: unknown) =>
  api(`/hosts/${id}`, { method: 'PATCH', body: JSON.stringify(body) });

export const createTask = (body: unknown) =>
  api<{ taskId: string }>('/tasks', { method: 'POST', body: JSON.stringify(body) });

export const getTasks = () => api<{ tasks: TaskRow[] }>('/tasks');

export const getTask = (id: string) =>
  api<{
    task: TaskRow & { prompt: string };
    events: TaskEvent[];
    pendingQuestion: PendingQuestion | null;
  }>(`/tasks/${id}`);

export const getTaskEvents = (id: string, after: number) =>
  api<{ events: TaskEvent[]; state: string }>(`/tasks/${id}/events?after=${after}`);

export const retryTask = (id: string) =>
  api<{ taskId: string }>(`/tasks/${id}/retry`, { method: 'POST' });

export const cancelTask = (id: string) => api(`/tasks/${id}/cancel`, { method: 'POST' });

export const answerQuestion = (id: string, answer: string) =>
  api(`/questions/${id}/answer`, {
    method: 'POST',
    body: JSON.stringify({ answer }),
  });

export const getTaskTree = (id: string) => api<{ tasks: TaskRow[] }>(`/tasks/${id}/tree`);

export type ApprovalHistory = {
  id: string;
  parent_task_id: string;
  host_id: string;
  agent: string | null;
  prompt: string;
  status: 'approved' | 'denied';
  created_at: string;
  decided_at: string;
  decided_by: string;
  child_task_id: string | null;
};

export type Approval = {
  id: string;
  parent_task_id: string;
  host_id: string;
  agent: string | null;
  project_id: string | null;
  prompt: string;
  status: string;
  created_at: string;
};

export const createFanout = (body: unknown) =>
  api<{ taskIds: string[]; errors: { hostId: string; error: string }[] }>('/fanout', {
    method: 'POST',
    body: JSON.stringify(body),
  });

export const getApprovals = () =>
  api<{ approvals: Approval[]; history: ApprovalHistory[] }>('/approvals');

export const decideApproval = (id: string, decision: 'approve' | 'deny') =>
  api(`/approvals/${id}`, { method: 'POST', body: JSON.stringify({ decision }) });

export type AnsweredQuestion = {
  id: string;
  task_id: string;
  prompt: string;
  answer: string;
  asked_at: string;
  answered_at: string;
  answered_by: string;
  host_id: string;
  agent: string;
};

export type OpenQuestion = {
  id: string;
  task_id: string;
  prompt: string;
  asked_at: string;
  host_id: string;
  agent: string;
};

export const getQuestions = () =>
  api<{ questions: OpenQuestion[]; history: AnsweredQuestion[] }>('/questions');

export const getContext = () => api<{ playbook: string }>('/context');

export const saveContext = (playbook: string) =>
  api<{ playbook: string }>('/context', {
    method: 'PUT',
    body: JSON.stringify({ playbook }),
  });

export type Toolchains = {
  commands: { claude: string; opencode: string; pi: string };
  archCommands: {
    x64?: Partial<Record<'claude' | 'opencode' | 'pi', string>>;
    arm64?: Partial<Record<'claude' | 'opencode' | 'pi', string>>;
  };
};

export const getToolchains = () => api<Toolchains>('/toolchains');

export const installAgent = (hostId: string, agent: string) =>
  api(`/hosts/${hostId}/agents/${agent}/install`, { method: 'POST' });

export const updateHost = (hostId: string) =>
  api<{ ok: true; ring: 'stable' | 'beta' }>(`/hosts/${hostId}/update`, { method: 'POST' });

export const saveToolchains = (input: Toolchains) =>
  api<Toolchains>('/toolchains', { method: 'PUT', body: JSON.stringify(input) });

export type NotificationConfig = {
  webhook: string;
  slack: string;
  telegramToken: string;
  telegramChat: string;
};

export const getNotifications = () => api<NotificationConfig>('/notifications');
export const saveNotifications = (config: Partial<NotificationConfig>) =>
  api<NotificationConfig>('/notifications', {
    method: 'PUT',
    body: JSON.stringify(config),
  });
export const testNotifications = () =>
  api<{ ok: true }>('/notifications/test', { method: 'POST' });

export type AdminTenant = {
  id: string;
  name: string;
  createdAt: string;
  status: string;
  suspendedAt: string | null;
  suspendedReason: string | null;
  hostCount: number;
  users: { id: string; email: string; platformAdmin: boolean; createdAt: string }[];
};

export const getTenants = () => api<{ tenants: AdminTenant[] }>('/admin/tenants');

export const createTenant = (name: string, email: string, password: string) =>
  api('/admin/tenants', {
    method: 'POST',
    body: JSON.stringify({ name, email, password }),
  });

export const addTenantUser = (tenantId: string, email: string, password: string) =>
  api('/admin/users', {
    method: 'POST',
    body: JSON.stringify({ tenantId, email, password }),
  });

export const suspendTenant = (id: string, reason?: string) =>
  api(`/admin/tenants/${id}/suspend`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });

export const reactivateTenant = (id: string) =>
  api(`/admin/tenants/${id}/reactivate`, { method: 'POST' });

export type AccountInfo = {
  id: string;
  email: string;
  tenantId: string;
  tenantName: string;
  createdAt: string;
  totpEnabled: boolean;
  tenantAdmin: boolean;
  activeSessions: number;
  currentSession: { createdAt: string; expiresAt: string } | null;
};

export const getAccount = () => api<{ account: AccountInfo }>('/account');

export const setupTotp = () =>
  api<{ secret: string; otpauth: string }>('/auth/totp/setup', { method: 'POST' });

export const enableTotp = (code: string) =>
  api<{ ok: true; recoveryCodes: string[] }>('/auth/totp/enable', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });

export const changePassword = (currentPassword: string, newPassword: string) =>
  api<{ ok: true; otherSessionsSignedOut: number }>('/account/password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });

export const requestAccountDeletion = (password: string) =>
  api<{ ok: true; scope: 'user' | 'tenant' }>('/account/deletion/request', {
    method: 'POST',
    body: JSON.stringify({ password }),
  });

export const confirmAccountDeletion = (token: string) =>
  api<{ ok: true; status: string }>('/account/deletion/confirm', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });

export const cancelAccountDeletion = (token: string) =>
  api<{ ok: true }>('/account/deletion/cancel', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });

export type PendingDevice = {
  user_code: string;
  name: string;
  hostname: string;
  os: string;
  arch: string;
  created_at: string;
  expires_at: string;
  fingerprint: string;
};

export const getDevices = () => api<{ devices: PendingDevice[] }>('/device/pending');

export const approveDevice = (userCode: string) =>
  api(`/device/${encodeURIComponent(userCode)}/approve`, { method: 'POST' });

export const denyDevice = (userCode: string) =>
  api(`/device/${encodeURIComponent(userCode)}/deny`, { method: 'POST' });

export type LicenseStatus = {
  present: boolean;
  valid: boolean;
  grace: boolean;
  claims?: { tenantId: string; seats: number; expiresAt: string };
  reason?: string;
};

export const getLicense = () => api<{ license: LicenseStatus }>('/license');

export const getAudit = () =>
  api<{
    entries: { id: string; actor: string; action: string; target: string | null; at: string }[];
  }>('/audit?limit=500');
