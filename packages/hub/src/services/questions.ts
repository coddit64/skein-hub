import type Database from 'better-sqlite3';
import { newId } from '@skein/shared';

const DEFAULT_TTL_MS = 30 * 60 * 1000;

export function createQuestion(
  sqlite: Database.Database,
  opts: { taskId: string; prompt: string; ttlMs?: number; id?: string },
): { questionId: string; expiresAt: string } {
  const questionId = opts.id ?? newId();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (opts.ttlMs ?? DEFAULT_TTL_MS)).toISOString();
  sqlite
    .prepare(
      `INSERT INTO questions (id, task_id, prompt, status, asked_at, expires_at)
       VALUES (?, ?, ?, 'pending', ?, ?)`,
    )
    .run(questionId, opts.taskId, opts.prompt, now.toISOString(), expiresAt);
  return { questionId, expiresAt };
}

export function pendingQuestionFor(
  sqlite: Database.Database,
  taskId: string,
): { id: string; prompt: string } | null {
  const row = sqlite
    .prepare(
      `SELECT id, prompt FROM questions
       WHERE task_id = ? AND status = 'pending' AND expires_at > ?
       ORDER BY asked_at DESC LIMIT 1`,
    )
    .get(taskId, new Date().toISOString()) as { id: string; prompt: string } | undefined;
  return row ?? null;
}

export function answerQuestion(
  sqlite: Database.Database,
  id: string,
  answer: string,
  userId: string,
): { taskId: string; hostId: string } | null {
  const row = sqlite
    .prepare(
      `SELECT q.id, q.task_id, t.host_id FROM questions q JOIN tasks t ON t.id = q.task_id
       WHERE q.id = ? AND q.status = 'pending' AND q.expires_at > ?`,
    )
    .get(id, new Date().toISOString()) as
    | { id: string; task_id: string; host_id: string }
    | undefined;
  if (!row) return null;

  const now = new Date().toISOString();
  sqlite
    .prepare(
      "UPDATE questions SET status = 'answered', answer = ?, answered_at = ?, answered_by = ? WHERE id = ?",
    )
    .run(answer, now, userId, id);
  sqlite
    .prepare("UPDATE tasks SET state = 'running' WHERE id = ? AND state = 'question_pending'")
    .run(row.task_id);
  return { taskId: row.task_id, hostId: row.host_id };
}

export function listAnsweredQuestions(sqlite: Database.Database, tenantId: string, limit = 50) {
  return sqlite
    .prepare(
      `SELECT q.id, q.task_id, q.prompt, q.answer, q.asked_at, q.answered_at, q.answered_by,
        t.host_id, t.agent
       FROM questions q JOIN tasks t ON t.id = q.task_id
       WHERE t.tenant_id = ? AND q.status = 'answered'
       ORDER BY q.answered_at DESC LIMIT ?`,
    )
    .all(tenantId, limit);
}

export function listPendingQuestions(sqlite: Database.Database, tenantId: string) {
  return sqlite
    .prepare(
      `SELECT q.id, q.task_id, q.prompt, q.asked_at, t.host_id, t.agent
       FROM questions q JOIN tasks t ON t.id = q.task_id
       WHERE t.tenant_id = ? AND q.status = 'pending' AND q.expires_at > ?
       ORDER BY q.asked_at`,
    )
    .all(tenantId, new Date().toISOString());
}
