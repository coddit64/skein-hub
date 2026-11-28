import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { newId } from '@skein/shared';
import { requireUser } from './auth.js';
import { createJoinCode, hashToken, newToken } from '../services/tokens.js';
import { recordAudit } from '../services/audit.js';
import { sendHostsList } from '../ws/handler.js';

const JoinBody = z.object({
  code: z.string().min(4),
  name: z.string().min(1).max(64),
  hostname: z.string().min(1).max(255),
  os: z.string().min(1).max(64),
  arch: z.string().min(1).max(64),
  pubkey: z.string(),
});

export async function registerJoinRoutes(app: FastifyInstance): Promise<void> {
  const attempts = new Map<string, number[]>();
  function rateLimited(ip: string): boolean {
    const now = Date.now();
    const recent = (attempts.get(ip) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= 10) return true;
    recent.push(now);
    attempts.set(ip, recent);
    while (attempts.size > 10_000) {
      const oldest = attempts.keys().next().value;
      if (oldest === undefined) break;
      attempts.delete(oldest);
    }
    return false;
  }

  app.post('/api/v1/admin/join-codes', { preHandler: requireUser(app) }, async (req) => {
    const user = req.user!;
    const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(user.id) as {
      tenant_id: string;
    };
    const { code, expiresAt } = createJoinCode(app.sqlite, {
      tenantId: row.tenant_id,
      createdBy: user.id,
    });
    recordAudit(app.sqlite, { tenantId: row.tenant_id, actor: user.id, action: 'join_code.create' });
    return { code, expiresAt };
  });

  app.post('/api/v1/join', async (req, reply) => {
    if (rateLimited(req.ip)) return reply.code(429).send({ error: 'too many join attempts' });

    const parsed = JoinBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const { code, name, hostname, os, arch, pubkey } = parsed.data;

    if (Buffer.from(pubkey, 'base64').length !== 32) {
      return reply.code(400).send({ error: 'invalid pubkey' });
    }

    const codeHash = hashToken(code);
    const now = new Date().toISOString();
    const codeRow = app.sqlite
      .prepare('SELECT tenant_id, expires_at, used_at FROM join_codes WHERE code_hash = ?')
      .get(codeHash) as { tenant_id: string; expires_at: string; used_at: string | null } | undefined;

    if (!codeRow || codeRow.used_at || codeRow.expires_at <= now) {
      return reply.code(410).send({ error: 'join code expired or used' });
    }

    const tenant = app.sqlite
      .prepare('SELECT status FROM tenants WHERE id = ?')
      .get(codeRow.tenant_id) as { status: string } | undefined;
    if (!tenant || tenant.status !== 'active') {
      return reply.code(410).send({ error: 'join code expired or used' });
    }

    const hostId = newId();
    const token = newToken();
    const tokenHash = hashToken(token);

    try {
      app.sqlite.transaction(() => {
        const consumed = app.sqlite
          .prepare(
            'UPDATE join_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?',
          )
          .run(now, codeHash, now);
        if (consumed.changes !== 1) throw new Error('code-consumed');
        app.sqlite
          .prepare(
            `INSERT INTO hosts (id, tenant_id, name, hostname, os, arch, pubkey, token_hash, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'offline', ?)`,
          )
          .run(hostId, codeRow.tenant_id, name, hostname, os, arch, pubkey, tokenHash, now);
      })();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('code-consumed')) {
        return reply.code(410).send({ error: 'join code expired or used' });
      }
      if (message.includes('UNIQUE')) {
        return reply.code(409).send({ error: 'host name already exists' });
      }
      throw err;
    }

    recordAudit(app.sqlite, {
      tenantId: codeRow.tenant_id,
      actor: 'host',
      action: 'host.join',
      target: hostId,
      detail: { name },
    });
    sendHostsList(app.sqlite, codeRow.tenant_id);

    return { hostId, token };
  });
}
