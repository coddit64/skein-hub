export const MIGRATIONS: string[] = [
  `
  CREATE TABLE tenants (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE join_codes (
    code_hash TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    created_by TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT
  );
  CREATE TABLE hosts (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    hostname TEXT NOT NULL,
    os TEXT NOT NULL,
    arch TEXT NOT NULL,
    pubkey TEXT NOT NULL,
    pubkey_verified_at TEXT,
    token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'offline',
    last_seen TEXT,
    labels TEXT NOT NULL DEFAULT '{}',
    max_policy TEXT NOT NULL DEFAULT 'workspace',
    delegation_policy TEXT NOT NULL DEFAULT 'auto',
    default_agent TEXT,
    default_project TEXT,
    active_key_ids TEXT NOT NULL DEFAULT '{}',
    outbox_cursor TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (tenant_id, name)
  );
  CREATE TABLE outbox (
    id TEXT PRIMARY KEY,
    host_id TEXT NOT NULL,
    type TEXT NOT NULL,
    payload TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX outbox_host_state ON outbox (host_id, state, id);
  CREATE TABLE audit_log (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT NOT NULL DEFAULT '{}',
    at TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE provider_keys (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    label TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE key_grants (
    key_id TEXT NOT NULL,
    host_id TEXT NOT NULL,
    sealed_blob BLOB NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    last_error TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (key_id, host_id)
  );
  CREATE TABLE host_agents (
    host_id TEXT NOT NULL,
    agent TEXT NOT NULL,
    version TEXT,
    path TEXT,
    enabled INTEGER NOT NULL DEFAULT 0,
    default_model TEXT,
    PRIMARY KEY (host_id, agent)
  );
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    host_id TEXT NOT NULL,
    name TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (host_id, name)
  );
  CREATE TABLE model_catalog (
    provider TEXT NOT NULL,
    model_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    context INTEGER,
    pricing TEXT,
    agent_ids TEXT,
    source TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (provider, model_id)
  );
  `,
  `ALTER TABLE hosts ADD COLUMN setup_completed_at TEXT;`,
  `
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, host_id TEXT NOT NULL,
    agent TEXT NOT NULL, project_id TEXT, cwd TEXT, prompt TEXT NOT NULL,
    model TEXT, policy TEXT NOT NULL, origin TEXT NOT NULL,
    parent_task_id TEXT, depth INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL, timeout_s INTEGER NOT NULL,
    max_budget_usd REAL, created_by TEXT NOT NULL, created_at TEXT NOT NULL,
    dispatched_at TEXT, started_at TEXT, finished_at TEXT,
    exit_code INTEGER, result_summary TEXT
  );
  CREATE INDEX tasks_host_state ON tasks (host_id, state);
  CREATE INDEX tasks_parent ON tasks (parent_task_id);
  CREATE TABLE task_events (
    task_id TEXT NOT NULL, seq INTEGER NOT NULL, type TEXT NOT NULL,
    payload TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (task_id, seq)
  );
  CREATE TABLE questions (
    id TEXT PRIMARY KEY, task_id TEXT NOT NULL, prompt TEXT NOT NULL,
    status TEXT NOT NULL, answer TEXT, asked_at TEXT NOT NULL,
    answered_at TEXT, answered_by TEXT, expires_at TEXT NOT NULL
  );
  CREATE INDEX questions_task ON questions (task_id, status);
  `,
  `
  ALTER TABLE tasks ADD COLUMN delegate_id TEXT;
  ALTER TABLE tasks ADD COLUMN requested_by_host TEXT;
  CREATE TABLE approvals (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, parent_task_id TEXT NOT NULL,
    host_id TEXT NOT NULL, agent TEXT, project_id TEXT, prompt TEXT NOT NULL,
    delegate_id TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
    decided_at TEXT, decided_by TEXT, child_task_id TEXT
  );
  CREATE INDEX approvals_status ON approvals (tenant_id, status);
  `,
  `
  ALTER TABLE tasks ADD COLUMN lock_key TEXT;
  CREATE INDEX tasks_lock ON tasks (host_id, lock_key, state);
  CREATE UNIQUE INDEX tasks_delegate_unique ON tasks (delegate_id) WHERE delegate_id IS NOT NULL;
  CREATE UNIQUE INDEX approvals_delegate_unique ON approvals (delegate_id);
  `,
  `
  ALTER TABLE users ADD COLUMN totp_secret TEXT;
  ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;
  `,
  `ALTER TABLE hosts ADD COLUMN revoked_at TEXT;`,
  `
  CREATE TABLE settings (
    tenant_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL,
    PRIMARY KEY (tenant_id, key)
  );
  `,
  `
  CREATE TABLE context_versions (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, playbook TEXT NOT NULL,
    created_by TEXT NOT NULL, created_at TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE device_sessions (
    device_code_hash TEXT PRIMARY KEY,
    user_code TEXT NOT NULL,
    name TEXT NOT NULL, hostname TEXT NOT NULL, os TEXT NOT NULL, arch TEXT NOT NULL,
    pubkey TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    tenant_id TEXT, host_id TEXT, token TEXT, approved_by TEXT,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
    interval_s INTEGER NOT NULL DEFAULT 2
  );
  CREATE INDEX device_user_code ON device_sessions (user_code, status);
  `,
  `ALTER TABLE hosts ADD COLUMN friendly_name TEXT;`,
  `
  ALTER TABLE users ADD COLUMN platform_admin INTEGER NOT NULL DEFAULT 0;
  UPDATE users SET platform_admin = 1 WHERE id = (SELECT id FROM users ORDER BY created_at LIMIT 1);
  `,
  `
  CREATE TABLE task_templates (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, host_id TEXT,
    agent TEXT NOT NULL, path TEXT, prompt TEXT NOT NULL, model TEXT, policy TEXT NOT NULL,
    created_by TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE schedules (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, host_id TEXT NOT NULL, agent TEXT NOT NULL,
    name TEXT NOT NULL, path TEXT, prompt TEXT NOT NULL, model TEXT, policy TEXT NOT NULL,
    kind TEXT NOT NULL, interval_seconds INTEGER, token_hash TEXT, enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT, next_run_at TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE INDEX schedules_due ON schedules (enabled, next_run_at);
  `,
  `ALTER TABLE hosts ADD COLUMN update_ring TEXT NOT NULL DEFAULT 'stable';`,
  `ALTER TABLE provider_keys ADD COLUMN expires_at TEXT;`,
  `ALTER TABLE hosts ADD COLUMN maintenance INTEGER NOT NULL DEFAULT 0;`,
  `
  CREATE TABLE recovery_codes (
    user_id TEXT NOT NULL, code_hash TEXT NOT NULL, used_at TEXT,
    PRIMARY KEY (user_id, code_hash)
  );
  `,
  `
  CREATE TABLE artifacts (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, host_id TEXT NOT NULL, task_id TEXT,
    name TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, mime TEXT NOT NULL,
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL
  );
  CREATE INDEX artifacts_tenant ON artifacts (tenant_id, created_at);
  CREATE INDEX artifacts_expiry ON artifacts (expires_at);
  CREATE TABLE artifact_shares (
    id TEXT PRIMARY KEY, artifact_id TEXT NOT NULL, target_host_id TEXT NOT NULL,
    created_by_host_id TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'available',
    created_at TEXT NOT NULL, expires_at TEXT NOT NULL
  );
  CREATE INDEX artifact_shares_target ON artifact_shares (target_host_id, state);
  `,
  `ALTER TABLE artifacts ADD COLUMN origin TEXT NOT NULL DEFAULT 'host';`,
  `
  CREATE TABLE task_artifacts (
    task_id TEXT NOT NULL, artifact_id TEXT NOT NULL, name TEXT NOT NULL,
    size INTEGER NOT NULL, sha256 TEXT NOT NULL,
    PRIMARY KEY (task_id, artifact_id)
  );
  `,
  `
  CREATE TABLE mcp_servers (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
    transport TEXT NOT NULL, command TEXT, args TEXT NOT NULL DEFAULT '[]',
    cwd TEXT, url TEXT, description TEXT, enabled INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE (tenant_id, name)
  );
  CREATE TABLE mcp_assignments (
    server_id TEXT NOT NULL, host_id TEXT NOT NULL, agent TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending', last_error TEXT, updated_at TEXT NOT NULL,
    PRIMARY KEY (server_id, host_id, agent)
  );
  CREATE TABLE mcp_grants (
    server_id TEXT NOT NULL, host_id TEXT NOT NULL, sealed_blob TEXT NOT NULL,
    updated_at TEXT NOT NULL, PRIMARY KEY (server_id, host_id)
  );
  `,
  `
  ALTER TABLE users ADD COLUMN tenant_admin INTEGER NOT NULL DEFAULT 0;
  UPDATE users SET tenant_admin = 1 WHERE platform_admin = 1 OR id IN (
    SELECT u.id FROM users u
    WHERE u.created_at = (SELECT MIN(x.created_at) FROM users x WHERE x.tenant_id = u.tenant_id)
  );
  ALTER TABLE mcp_assignments ADD COLUMN health TEXT;
  ALTER TABLE mcp_assignments ADD COLUMN health_error TEXT;
  ALTER TABLE mcp_assignments ADD COLUMN checked_at TEXT;
  `,
  `
  CREATE TABLE skills (
    id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
    description TEXT NOT NULL, body TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE (tenant_id, name)
  );
  CREATE TABLE skill_files (
    skill_id TEXT NOT NULL, path TEXT NOT NULL, content TEXT NOT NULL,
    PRIMARY KEY (skill_id, path)
  );
  CREATE TABLE skill_assignments (
    skill_id TEXT NOT NULL, host_id TEXT NOT NULL, agent TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending', last_error TEXT, updated_at TEXT NOT NULL,
    PRIMARY KEY (skill_id, host_id, agent)
  );
  `,
  `
  ALTER TABLE users ADD COLUMN email_verified_at TEXT;
  UPDATE users SET email_verified_at = created_at;
  ALTER TABLE tenants ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
  ALTER TABLE tenants ADD COLUMN suspended_at TEXT;
  ALTER TABLE tenants ADD COLUMN suspended_by TEXT;
  ALTER TABLE tenants ADD COLUMN suspended_reason TEXT;
  ALTER TABLE tenants ADD COLUMN deletion_requested_at TEXT;
  ALTER TABLE tenants ADD COLUMN purge_after TEXT;
  CREATE TABLE pending_signups (
    email TEXT PRIMARY KEY,
    password_hash TEXT NOT NULL,
    tenant_name TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_sent_at TEXT NOT NULL
  );
  CREATE INDEX pending_signups_expiry ON pending_signups (expires_at);
  CREATE TABLE account_deletions (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    confirm_hash TEXT NOT NULL UNIQUE,
    cancel_hash TEXT UNIQUE,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    confirmed_at TEXT,
    purge_after TEXT
  );
  CREATE INDEX account_deletions_tenant ON account_deletions (tenant_id, status);
  `,
  `
  ALTER TABLE hosts ADD COLUMN skein_version TEXT;
  `,
  `
  DELETE FROM device_sessions;
  ALTER TABLE device_sessions ADD COLUMN token_issued INTEGER NOT NULL DEFAULT 0;
  CREATE UNIQUE INDEX device_pending_user_code ON device_sessions (user_code) WHERE status = 'pending';
  CREATE INDEX device_sessions_expiry ON device_sessions (expires_at);
  `,
];
