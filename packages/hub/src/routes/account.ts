import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { hashToken, parseSession, SESSION_COOKIE } from '../auth/session.js';
import { recordAudit } from '../services/audit.js';
import {
  cancelAccountDeletion,
  confirmAccountDeletion,
  requestAccountDeletion,
} from '../services/deletion.js';
import { createRateLimiter } from '../services/rate-limit.js';
import { requireUser } from './auth.js';

const ChangeBody = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(12).max(200),
});

const DeletionRequestBody = z.object({
  password: z.string().min(1),
});

const DeletionTokenBody = z.object({
  token: z.string().min(10).max(200),
});

const attempts = new Map<string, number[]>();

function tooMany(userId: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(userId) ?? []).filter((t) => now - t < 5 * 60_000);
  attempts.set(userId, recent);
  return recent.length >= 5;
}

export async function registerAccountRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/account', { preHandler: requireUser(app) }, async (req) => {
    const row = app.sqlite
      .prepare(
        `SELECT u.id, u.email, u.created_at, u.totp_enabled, u.tenant_id, u.tenant_admin,
                t.name AS tenant_name
         FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE u.id = ?`,
      )
      .get(req.user!.id) as {
      id: string;
      email: string;
      created_at: string;
      totp_enabled: number;
      tenant_id: string;
      tenant_admin: number;
      tenant_name: string;
    };
    const token = parseSession(app.cfg.sessionSecret, req.cookies?.[SESSION_COOKIE]);
    const current = token
      ? (app.sqlite
          .prepare('SELECT created_at, expires_at FROM sessions WHERE token_hash = ?')
          .get(hashToken(token)) as { created_at: string; expires_at: string } | undefined)
      : undefined;
    const active = app.sqlite
      .prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ? AND expires_at > ?')
      .get(req.user!.id, new Date().toISOString()) as { count: number };

    return {
      account: {
        id: row.id,
        email: row.email,
        tenantId: row.tenant_id,
        tenantName: row.tenant_name,
        createdAt: row.created_at,
        totpEnabled: row.totp_enabled === 1,
        tenantAdmin: row.tenant_admin === 1,
        activeSessions: active.count,
        currentSession: current
          ? { createdAt: current.created_at, expiresAt: current.expires_at }
          : null,
      },
    };
  });

  app.post('/api/v1/account/password', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = ChangeBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'new password must be at least 12 characters' });
    }
    if (parsed.data.currentPassword === parsed.data.newPassword) {
      return reply.code(400).send({ error: 'new password must differ from the current one' });
    }
    if (tooMany(req.user!.id)) {
      return reply.code(429).send({ error: 'too many attempts' });
    }

    const row = app.sqlite.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as {
      password_hash: string;
    };
    if (!(await verifyPassword(row.password_hash, parsed.data.currentPassword))) {
      attempts.set(req.user!.id, [...(attempts.get(req.user!.id) ?? []), Date.now()]);
      return reply.code(400).send({ error: 'current password is incorrect' });
    }

    const hash = await hashPassword(parsed.data.newPassword);
    const token = parseSession(app.cfg.sessionSecret, req.cookies?.[SESSION_COOKIE]);
    const removed = app.sqlite.transaction(() => {
      app.sqlite.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, req.user!.id);
      if (!token) {
        return app.sqlite.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user!.id).changes;
      }
      return app.sqlite
        .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?')
        .run(req.user!.id, hashToken(token)).changes;
    })();
    attempts.delete(req.user!.id);
    recordAudit(app.sqlite, {
      tenantId: (app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
        tenant_id: string;
      }).tenant_id,
      actor: req.user!.id,
      action: 'user.password.change',
      target: req.user!.id,
    });
    return { ok: true, otherSessionsSignedOut: removed };
  });

  const deletionLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 10 });

  app.post(
    '/api/v1/account/deletion/request',
    { preHandler: requireUser(app) },
    async (req, reply) => {
      const parsed = DeletionRequestBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
      const row = app.sqlite
        .prepare('SELECT tenant_id, tenant_admin, email, password_hash FROM users WHERE id = ?')
        .get(req.user!.id) as
        | { tenant_id: string; tenant_admin: number; email: string; password_hash: string }
        | undefined;
      if (!row) return reply.code(401).send({ error: 'unauthorized' });
      if (tooMany(req.user!.id)) return reply.code(429).send({ error: 'too many attempts' });
      if (!(await verifyPassword(row.password_hash, parsed.data.password))) {
        attempts.set(req.user!.id, [...(attempts.get(req.user!.id) ?? []), Date.now()]);
        return reply.code(400).send({ error: 'current password is incorrect' });
      }
      attempts.delete(req.user!.id);
      app.sqlite
        .prepare(
          `UPDATE account_deletions SET status = 'canceled'
           WHERE tenant_id = ? AND status = 'pending_confirmation' AND created_at < ?`,
        )
        .run(row.tenant_id, new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
      const existing =
        row.tenant_admin === 1
          ? app.sqlite
              .prepare(
                `SELECT 1 FROM account_deletions
                 WHERE tenant_id = ? AND status IN ('pending_confirmation', 'scheduled')
                 AND (user_id = ? OR status = 'scheduled')`,
              )
              .get(row.tenant_id, req.user!.id)
          : app.sqlite
              .prepare(
                `SELECT 1 FROM account_deletions
                 WHERE user_id = ? AND status IN ('pending_confirmation', 'scheduled')`,
              )
              .get(req.user!.id);
      if (existing) return reply.code(409).send({ error: 'a deletion is already pending' });

      const { token, scope } = requestAccountDeletion(app.sqlite, {
        id: req.user!.id,
        tenantId: row.tenant_id,
        tenantAdmin: row.tenant_admin === 1,
        email: row.email,
      });
      const base = app.cfg.publicUrl.replace(/\/$/, '');
      const url = `${base}/account/delete#token=${encodeURIComponent(token)}`;
      try {
        await app.mailer.send({
          to: row.email,
          subject: 'Confirm your Skein account deletion',
          text: `Confirm the deletion of your Skein account by opening this link:\n\n${url}\n\nThis link expires in 24 hours. If you did not request this, ignore this email.`,
          html: `<p>Confirm the deletion of your Skein account:</p><p><a href="${url}">${url}</a></p><p>This link expires in 24 hours. If you did not request this, ignore this email.</p>`,
        });
      } catch {
        app.sqlite
          .prepare("UPDATE account_deletions SET status = 'canceled' WHERE confirm_hash = ?")
          .run(hashToken(token));
        return reply.code(502).send({ error: 'could not send confirmation email' });
      }
      recordAudit(app.sqlite, {
        tenantId: row.tenant_id,
        actor: req.user!.id,
        action: 'account.deletion.request',
        target: row.tenant_id,
        detail: { scope },
      });
      return { ok: true, scope };
    },
  );

  app.post('/api/v1/account/deletion/confirm', async (req, reply) => {
    if (deletionLimiter(req.ip)) return reply.code(429).send({ error: 'too many attempts' });
    const parsed = DeletionTokenBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const pending = app.sqlite
      .prepare('SELECT tenant_id, user_id FROM account_deletions WHERE confirm_hash = ?')
      .get(hashToken(parsed.data.token)) as
      | { tenant_id: string; user_id: string }
      | undefined;
    const result = confirmAccountDeletion(app.sqlite, parsed.data.token);
    if (result.status === 'invalid') {
      return reply.code(400).send({ error: 'invalid or expired token' });
    }
    if (result.status === 'scheduled' && pending) {
      const user = app.sqlite
        .prepare('SELECT email FROM users WHERE id = ?')
        .get(pending.user_id) as { email: string } | undefined;
      if (user) {
        const base = app.cfg.publicUrl.replace(/\/$/, '');
        const url = `${base}/account/delete#cancel=${encodeURIComponent(result.cancelToken)}`;
        await app.mailer
          .send({
            to: user.email,
            subject: 'Your Skein workspace is scheduled for deletion',
            text: `Your Skein workspace will be deleted in 7 days. Cancel here:\n\n${url}\n`,
            html: `<p>Your Skein workspace will be deleted in 7 days.</p><p><a href="${url}">Cancel deletion</a></p>`,
          })
          .catch(() => undefined);
      }
    }
    recordAudit(app.sqlite, {
      tenantId: pending?.tenant_id ?? 'unknown',
      actor: 'system',
      action: 'account.deletion.confirm',
      target: pending?.tenant_id,
      detail: { scope: result.scope },
    });
    return { ok: true, status: result.status };
  });

  app.post('/api/v1/account/deletion/cancel', async (req, reply) => {
    if (deletionLimiter(req.ip)) return reply.code(429).send({ error: 'too many attempts' });
    const parsed = DeletionTokenBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const pending = app.sqlite
      .prepare('SELECT tenant_id FROM account_deletions WHERE cancel_hash = ?')
      .get(hashToken(parsed.data.token)) as { tenant_id: string } | undefined;
    const result = cancelAccountDeletion(app.sqlite, parsed.data.token);
    if (result.status === 'invalid') {
      return reply.code(400).send({ error: 'invalid or expired token' });
    }
    recordAudit(app.sqlite, {
      tenantId: pending?.tenant_id ?? 'unknown',
      actor: 'system',
      action: 'account.deletion.cancel',
      target: pending?.tenant_id,
    });
    return { ok: true };
  });
}
