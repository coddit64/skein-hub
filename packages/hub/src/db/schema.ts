import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const tenants = sqliteTable('tenants', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: text('created_at').notNull(),
  status: text('status').notNull().default('active'),
  suspendedAt: text('suspended_at'),
  suspendedBy: text('suspended_by'),
  suspendedReason: text('suspended_reason'),
  deletionRequestedAt: text('deletion_requested_at'),
  purgeAfter: text('purge_after'),
});

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  createdAt: text('created_at').notNull(),
  emailVerifiedAt: text('email_verified_at'),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: text('expires_at').notNull(),
  createdAt: text('created_at').notNull(),
});

export const joinCodes = sqliteTable('join_codes', {
  codeHash: text('code_hash').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  createdBy: text('created_by').notNull(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
});

export const hosts = sqliteTable('hosts', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  hostname: text('hostname').notNull(),
  os: text('os').notNull(),
  arch: text('arch').notNull(),
  pubkey: text('pubkey').notNull(),
  pubkeyVerifiedAt: text('pubkey_verified_at'),
  tokenHash: text('token_hash').notNull().unique(),
  status: text('status').notNull().default('offline'),
  lastSeen: text('last_seen'),
  labels: text('labels').notNull().default('{}'),
  maxPolicy: text('max_policy').notNull().default('workspace'),
  delegationPolicy: text('delegation_policy').notNull().default('auto'),
  defaultAgent: text('default_agent'),
  defaultProject: text('default_project'),
  activeKeyIds: text('active_key_ids').notNull().default('{}'),
  outboxCursor: text('outbox_cursor'),
  skeinVersion: text('skein_version'),
  createdAt: text('created_at').notNull(),
});

export const outbox = sqliteTable(
  'outbox',
  {
    id: text('id').primaryKey(),
    hostId: text('host_id').notNull(),
    type: text('type').notNull(),
    payload: text('payload').notNull(),
    state: text('state').notNull().default('pending'),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
  },
  (t) => ({ hostState: index('outbox_host_state').on(t.hostId, t.state, t.id) }),
);

export const providerKeys = sqliteTable('provider_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  provider: text('provider').notNull(),
  label: text('label').notNull(),
  fingerprint: text('fingerprint').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
});

export const keyGrants = sqliteTable('key_grants', {
  keyId: text('key_id').notNull(),
  hostId: text('host_id').notNull(),
  sealedBlob: text('sealed_blob').notNull(),
  state: text('state').notNull().default('pending'),
  lastError: text('last_error'),
  updatedAt: text('updated_at').notNull(),
});

export const hostAgents = sqliteTable('host_agents', {
  hostId: text('host_id').notNull(),
  agent: text('agent').notNull(),
  version: text('version'),
  path: text('path'),
  enabled: text('enabled').notNull().default('0'),
  defaultModel: text('default_model'),
});

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  hostId: text('host_id').notNull(),
  name: text('name').notNull(),
  path: text('path').notNull(),
  createdAt: text('created_at').notNull(),
});

export const modelCatalog = sqliteTable('model_catalog', {
  provider: text('provider').notNull(),
  modelId: text('model_id').notNull(),
  displayName: text('display_name').notNull(),
  context: text('context'),
  pricing: text('pricing'),
  agentIds: text('agent_ids'),
  source: text('source'),
  updatedAt: text('updated_at').notNull(),
});

export const tasks = sqliteTable('tasks', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  hostId: text('host_id').notNull(),
  agent: text('agent').notNull(),
  projectId: text('project_id'),
  cwd: text('cwd'),
  prompt: text('prompt').notNull(),
  model: text('model'),
  policy: text('policy').notNull(),
  origin: text('origin').notNull(),
  parentTaskId: text('parent_task_id'),
  depth: text('depth').notNull().default('0'),
  delegateId: text('delegate_id'),
  requestedByHost: text('requested_by_host'),
  lockKey: text('lock_key'),
  state: text('state').notNull(),
  timeoutS: text('timeout_s').notNull(),
  maxBudgetUsd: text('max_budget_usd'),
  createdBy: text('created_by').notNull(),
  createdAt: text('created_at').notNull(),
  dispatchedAt: text('dispatched_at'),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
  exitCode: text('exit_code'),
  resultSummary: text('result_summary'),
});

export const taskEvents = sqliteTable('task_events', {
  taskId: text('task_id').notNull(),
  seq: text('seq').notNull(),
  type: text('type').notNull(),
  payload: text('payload').notNull(),
  at: text('at').notNull(),
});

export const questions = sqliteTable('questions', {
  id: text('id').primaryKey(),
  taskId: text('task_id').notNull(),
  prompt: text('prompt').notNull(),
  status: text('status').notNull(),
  answer: text('answer'),
  askedAt: text('asked_at').notNull(),
  answeredAt: text('answered_at'),
  answeredBy: text('answered_by'),
  expiresAt: text('expires_at').notNull(),
});

export const approvals = sqliteTable('approvals', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  parentTaskId: text('parent_task_id').notNull(),
  hostId: text('host_id').notNull(),
  agent: text('agent'),
  projectId: text('project_id'),
  prompt: text('prompt').notNull(),
  delegateId: text('delegate_id').notNull(),
  status: text('status').notNull(),
  createdAt: text('created_at').notNull(),
  decidedAt: text('decided_at'),
  decidedBy: text('decided_by'),
  childTaskId: text('child_task_id'),
});

export const auditLog = sqliteTable('audit_log', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  target: text('target'),
  detail: text('detail').notNull().default('{}'),
  at: text('at').notNull(),
});

export const pendingSignups = sqliteTable(
  'pending_signups',
  {
    email: text('email').primaryKey(),
    passwordHash: text('password_hash').notNull(),
    tenantName: text('tenant_name').notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    createdAt: text('created_at').notNull(),
    expiresAt: text('expires_at').notNull(),
    lastSentAt: text('last_sent_at').notNull(),
  },
  (t) => ({ expiry: index('pending_signups_expiry').on(t.expiresAt) }),
);

export const accountDeletions = sqliteTable(
  'account_deletions',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    userId: text('user_id').notNull(),
    scope: text('scope').notNull(),
    confirmHash: text('confirm_hash').notNull().unique(),
    cancelHash: text('cancel_hash').unique(),
    status: text('status').notNull(),
    createdAt: text('created_at').notNull(),
    confirmedAt: text('confirmed_at'),
    purgeAfter: text('purge_after'),
  },
  (t) => ({ tenantStatus: index('account_deletions_tenant').on(t.tenantId, t.status) }),
);
