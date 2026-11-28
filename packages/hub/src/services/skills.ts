import type Database from 'better-sqlite3';
import { newId, type SkillFile, type SkillPack } from '@skein/shared';
import { enqueueOutbox } from './outbox.js';
import { recordAudit } from './audit.js';

type AgentId = 'claude' | 'opencode' | 'pi';
type SkillRow = {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  body: string;
  enabled: number;
  created_at: string;
  updated_at: string;
};
type AssignmentRow = {
  skill_id: string;
  host_id: string;
  agent: AgentId;
  state: string;
  last_error: string | null;
  updated_at: string;
};

export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_FILES = 50;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024;

export function validateSkillFiles(files: SkillFile[]): SkillFile[] {
  if (files.length > MAX_FILES) throw new Error('too many skill files');
  let total = 0;
  const seen = new Set<string>();
  return files.map((file) => {
    const path = file.path.trim();
    if (!path || path.length > 200 || path.startsWith('/') || path.includes('\\') || path.includes('\0')) {
      throw new Error('invalid skill file path');
    }
    if (path.toLowerCase() === 'skill.md') throw new Error('SKILL.md is generated from the skill body');
    if (path.split('/').some((part) => part === '..' || part === '.' || part === '')) {
      throw new Error('invalid skill file path');
    }
    if (seen.has(path)) throw new Error('duplicate skill file path');
    seen.add(path);
    total += Buffer.byteLength(file.content);
    if (Buffer.byteLength(file.content) > MAX_FILE_BYTES || total > MAX_TOTAL_BYTES) {
      throw new Error('skill files exceed the size limit');
    }
    return { path, content: file.content };
  });
}

export function enqueueSkillApply(sqlite: Database.Database, hostId: string): void {
  const rows = sqlite
    .prepare(
      `SELECT s.* FROM skills s
       JOIN skill_assignments a ON a.skill_id = s.id AND a.host_id = ?
       WHERE s.enabled = 1 GROUP BY s.id`,
    )
    .all(hostId) as SkillRow[];
  const skills: SkillPack[] = rows.map((skill) => ({
    id: skill.id,
    name: skill.name,
    description: skill.description,
    body: skill.body,
    files: (
      sqlite.prepare('SELECT path, content FROM skill_files WHERE skill_id = ? ORDER BY path').all(skill.id) as SkillFile[]
    ),
    agents: (
      sqlite
        .prepare('SELECT agent FROM skill_assignments WHERE skill_id = ? AND host_id = ? ORDER BY agent')
        .all(skill.id, hostId) as { agent: AgentId }[]
    ).map((row) => row.agent),
  }));
  enqueueOutbox(sqlite, hostId, 'skill.apply', {
    revision: new Date().toISOString(),
    skills,
  });
}

export function createSkill(
  sqlite: Database.Database,
  input: {
    tenantId: string;
    name: string;
    description: string;
    body: string;
    files: SkillFile[];
    targets: { hostId: string; agent: AgentId }[];
    createdBy: string;
  },
): { id: string } {
  if (!SKILL_NAME.test(input.name)) throw new Error('skill name must be lowercase letters, numbers and hyphens');
  if (!input.description.trim()) throw new Error('description is required');
  if (input.description.length > 1024) throw new Error('description is too long');
  if (input.body.length > 200_000) throw new Error('skill body is too long');
  const files = validateSkillFiles(input.files);
  const hostIds = new Set(input.targets.map((target) => target.hostId));
  for (const hostId of hostIds) {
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
        `INSERT INTO skills (id, tenant_id, name, description, body, enabled, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      )
      .run(id, input.tenantId, input.name, input.description, input.body, input.createdBy, now, now);
    const insertFile = sqlite.prepare(
      'INSERT INTO skill_files (skill_id, path, content) VALUES (?, ?, ?)',
    );
    for (const file of files) insertFile.run(id, file.path, file.content);
    const insertAssignment = sqlite.prepare(
      `INSERT INTO skill_assignments (skill_id, host_id, agent, state, updated_at)
       VALUES (?, ?, ?, 'pending', ?)`,
    );
    for (const target of input.targets) {
      insertAssignment.run(id, target.hostId, target.agent, now);
    }
  })();
  recordAudit(sqlite, {
    tenantId: input.tenantId,
    actor: input.createdBy,
    action: 'skill.create',
    target: id,
    detail: { name: input.name, targets: input.targets.length },
  });
  for (const hostId of hostIds) enqueueSkillApply(sqlite, hostId);
  return { id };
}

export function listSkills(sqlite: Database.Database, tenantId: string) {
  const skills = sqlite
    .prepare('SELECT * FROM skills WHERE tenant_id = ? ORDER BY created_at DESC')
    .all(tenantId) as SkillRow[];
  const assignments = sqlite
    .prepare(
      `SELECT a.* FROM skill_assignments a JOIN skills s ON s.id = a.skill_id
       WHERE s.tenant_id = ? ORDER BY a.host_id, a.agent`,
    )
    .all(tenantId) as AssignmentRow[];
  return skills.map((skill) => ({
    id: skill.id,
    name: skill.name,
    description: skill.description,
    body: skill.body,
    enabled: skill.enabled === 1,
    createdAt: skill.created_at,
    updatedAt: skill.updated_at,
    files: sqlite
      .prepare('SELECT path, content FROM skill_files WHERE skill_id = ? ORDER BY path')
      .all(skill.id) as SkillFile[],
    assignments: assignments
      .filter((row) => row.skill_id === skill.id)
      .map((row) => ({
        hostId: row.host_id,
        agent: row.agent,
        state: row.state,
        lastError: row.last_error,
        updatedAt: row.updated_at,
      })),
  }));
}

export function setSkillEnabled(
  sqlite: Database.Database,
  tenantId: string,
  skillId: string,
  enabled: boolean,
  actor: string,
): boolean {
  const result = sqlite
    .prepare('UPDATE skills SET enabled = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
    .run(enabled ? 1 : 0, new Date().toISOString(), skillId, tenantId);
  if (result.changes === 0) return false;
  recordAudit(sqlite, {
    tenantId,
    actor,
    action: enabled ? 'skill.enable' : 'skill.disable',
    target: skillId,
  });
  for (const row of sqlite
    .prepare('SELECT DISTINCT host_id FROM skill_assignments WHERE skill_id = ?')
    .all(skillId) as { host_id: string }[]) {
    enqueueSkillApply(sqlite, row.host_id);
  }
  return true;
}

export function setSkillAssignments(
  sqlite: Database.Database,
  tenantId: string,
  skillId: string,
  targets: { hostId: string; agent: AgentId }[],
  actor: string,
): boolean {
  const skill = sqlite
    .prepare('SELECT id FROM skills WHERE id = ? AND tenant_id = ?')
    .get(skillId, tenantId);
  if (!skill) return false;
  const oldHosts = (
    sqlite.prepare('SELECT DISTINCT host_id FROM skill_assignments WHERE skill_id = ?').all(skillId) as {
      host_id: string;
    }[]
  ).map((row) => row.host_id);
  const hostIds = new Set(targets.map((target) => target.hostId));
  for (const hostId of hostIds) {
    const host = sqlite
      .prepare('SELECT 1 FROM hosts WHERE id = ? AND tenant_id = ? AND revoked_at IS NULL')
      .get(hostId, tenantId);
    if (!host) throw new Error('unknown host');
  }
  const now = new Date().toISOString();
  sqlite.transaction(() => {
    sqlite.prepare('DELETE FROM skill_assignments WHERE skill_id = ?').run(skillId);
    const insert = sqlite.prepare(
      `INSERT INTO skill_assignments (skill_id, host_id, agent, state, updated_at)
       VALUES (?, ?, ?, 'pending', ?)`,
    );
    for (const target of targets) insert.run(skillId, target.hostId, target.agent, now);
  })();
  recordAudit(sqlite, {
    tenantId,
    actor,
    action: 'skill.assign',
    target: skillId,
    detail: { hosts: [...hostIds] },
  });
  for (const hostId of new Set([...oldHosts, ...hostIds])) enqueueSkillApply(sqlite, hostId);
  return true;
}

export function reapplySkill(sqlite: Database.Database, tenantId: string, skillId: string): boolean {
  const exists = sqlite.prepare('SELECT 1 FROM skills WHERE id = ? AND tenant_id = ?').get(skillId, tenantId);
  if (!exists) return false;
  for (const row of sqlite
    .prepare('SELECT DISTINCT host_id FROM skill_assignments WHERE skill_id = ?')
    .all(skillId) as { host_id: string }[]) {
    enqueueSkillApply(sqlite, row.host_id);
  }
  return true;
}

export function deleteSkill(
  sqlite: Database.Database,
  tenantId: string,
  skillId: string,
  actor: string,
): boolean {
  const skill = sqlite
    .prepare('SELECT name FROM skills WHERE id = ? AND tenant_id = ?')
    .get(skillId, tenantId) as { name: string } | undefined;
  if (!skill) return false;
  const hosts = (
    sqlite.prepare('SELECT DISTINCT host_id FROM skill_assignments WHERE skill_id = ?').all(skillId) as {
      host_id: string;
    }[]
  ).map((row) => row.host_id);
  sqlite.transaction(() => {
    sqlite.prepare('DELETE FROM skill_assignments WHERE skill_id = ?').run(skillId);
    sqlite.prepare('DELETE FROM skill_files WHERE skill_id = ?').run(skillId);
    sqlite.prepare('DELETE FROM skills WHERE id = ?').run(skillId);
  })();
  recordAudit(sqlite, {
    tenantId,
    actor,
    action: 'skill.delete',
    target: skillId,
    detail: { name: skill.name },
  });
  for (const hostId of hosts) enqueueSkillApply(sqlite, hostId);
  return true;
}

export function reportSkillResults(
  sqlite: Database.Database,
  hostId: string,
  results: { skillId: string; agent: AgentId; status: 'applied' | 'failed'; error?: string }[],
): void {
  const now = new Date().toISOString();
  for (const result of results) {
    sqlite
      .prepare(
        `UPDATE skill_assignments SET state = ?, last_error = ?, updated_at = ?
         WHERE skill_id = ? AND host_id = ? AND agent = ?`,
      )
      .run(result.status, result.error ?? null, now, result.skillId, hostId, result.agent);
  }
}
