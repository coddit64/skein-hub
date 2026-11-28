import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createHash, randomBytes } from 'node:crypto';
import { verifyPasswordOrDummy } from '../auth/password.js';
import {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  createSession,
  deleteSession,
  findSessionUser,
  parseSession,
  signSession,
} from '../auth/session.js';
import { CSRF_COOKIE, newCsrfToken } from '../auth/csrf.js';
import { generateTotpSecret, totpUri, verifyTotp } from '../auth/totp.js';

export function requireUser(app: FastifyInstance) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const raw = req.cookies?.[SESSION_COOKIE];
    const token = parseSession(app.cfg.sessionSecret, raw);
    if (!token) return reply.code(401).send({ error: 'unauthorized' });
    const user = findSessionUser(app.sqlite, token);
    if (!user) return reply.code(401).send({ error: 'unauthorized' });
    if (user.tenantStatus !== 'active' && !user.platformAdmin) {
      return reply.code(403).send({ error: 'account is not active' });
    }
    if (!user.emailVerifiedAt) {
      return reply.code(403).send({ error: 'email verification required' });
    }
    req.user = { id: user.id, email: user.email };
  };
}

export function requireTenantAdmin(app: FastifyInstance) {
  const userGuard = requireUser(app);
  return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await userGuard(req, reply);
    if (reply.sent) return;
    const row = app.sqlite
      .prepare('SELECT platform_admin, tenant_admin FROM users WHERE id = ?')
      .get(req.user!.id) as { platform_admin: number; tenant_admin: number } | undefined;
    if (!row || (row.platform_admin !== 1 && row.tenant_admin !== 1)) {
      await reply.code(403).send({ error: 'tenant admin required' });
    }
  };
}

const LoginBody = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1),
  code: z.string().min(6).max(20).optional(),
});

function cookieSecure(publicUrl: string): boolean {
  try {
    return new URL(publicUrl).protocol === 'https:';
  } catch {
    return true;
  }
}

function capMap(map: Map<string, unknown>, max = 10_000): void {
  while (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) return;
    map.delete(oldest);
  }
}

export function issueSession(
  app: FastifyInstance,
  reply: FastifyReply,
  userId: string,
): string {
  const { token } = createSession(app.sqlite, userId);
  const secure = cookieSecure(app.cfg.publicUrl);
  reply.setCookie(SESSION_COOKIE, signSession(app.cfg.sessionSecret, token), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure,
    maxAge: SESSION_TTL_MS / 1000,
  });
  if (app.cfg.csrf) {
    reply.setCookie(CSRF_COOKIE, newCsrfToken(), {
      httpOnly: false,
      sameSite: 'lax',
      path: '/',
      secure,
    });
  }
  return token;
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  const failedLogins = new Map<string, number[]>();
  const loginKey = (req: { ip: string }, email: string) => `${req.ip}|${email.toLowerCase()}`;
  const throttled = (key: string): boolean => {
    const now = Date.now();
    const recent = (failedLogins.get(key) ?? []).filter((t) => now - t < 60_000);
    failedLogins.set(key, recent);
    capMap(failedLogins);
    return recent.length >= 10;
  };

  app.post('/api/v1/auth/login', async (req, reply) => {
    const parsed = LoginBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

    const key = loginKey(req, parsed.data.email);
    if (throttled(key)) return reply.code(429).send({ error: 'too many attempts' });

    const row = app.sqlite
      .prepare(
        `SELECT u.id, u.email, u.password_hash, u.totp_secret, u.totp_enabled,
                u.email_verified_at, u.platform_admin, t.status AS tenant_status
         FROM users u JOIN tenants t ON t.id = u.tenant_id
         WHERE lower(u.email) = ?`,
      )
      .get(parsed.data.email) as
      | {
          id: string;
          email: string;
          password_hash: string;
          totp_secret: string | null;
          totp_enabled: number;
          email_verified_at: string | null;
          platform_admin: number;
          tenant_status: string;
        }
      | undefined;

    const ok = await verifyPasswordOrDummy(row?.password_hash ?? null, parsed.data.password);
    if (!ok || !row) {
      failedLogins.set(key, [...(failedLogins.get(key) ?? []), Date.now()]);
      return reply.code(401).send({ error: 'invalid credentials' });
    }
    if (row.totp_enabled === 1) {
      const code = parsed.data.code ?? '';
      const totpOk = !!row.totp_secret && !!code && (await verifyTotp(code, row.totp_secret));
      const recoveryOk =
        !totpOk && !!code && (() => {
          const hash = createHash('sha256').update(code.trim().toLowerCase()).digest('hex');
          const hit = app.sqlite
            .prepare('SELECT 1 FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL')
            .get(row.id, hash);
          if (!hit) return false;
          app.sqlite
            .prepare('UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ?')
            .run(new Date().toISOString(), row.id, hash);
          return true;
        })();
      if (!totpOk && !recoveryOk) {
        failedLogins.set(key, [...(failedLogins.get(key) ?? []), Date.now()]);
        return reply.code(401).send({ error: 'totp code required' });
      }
    }

    if (row.tenant_status !== 'active' && row.platform_admin !== 1) {
      return reply.code(403).send({ error: 'account is not active' });
    }
    if (!row.email_verified_at) {
      return reply.code(403).send({ error: 'email verification required' });
    }

    failedLogins.delete(key);
    issueSession(app, reply, row.id);
    return { user: { id: row.id, email: row.email } };
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    const token = parseSession(app.cfg.sessionSecret, req.cookies?.[SESSION_COOKIE]);
    if (token) deleteSession(app.sqlite, token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    reply.clearCookie(CSRF_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/v1/auth/me', { preHandler: requireUser(app) }, async (req) => {
    const row = app.sqlite
      .prepare('SELECT platform_admin, tenant_admin FROM users WHERE id = ?')
      .get(req.user!.id) as { platform_admin: number; tenant_admin: number };
    return {
      user: {
        ...req.user,
        platformAdmin: row.platform_admin === 1,
        tenantAdmin: row.tenant_admin === 1,
      },
    };
  });

  app.post('/api/v1/auth/totp/setup', { preHandler: requireUser(app) }, async (req) => {
    const secret = generateTotpSecret();
    app.sqlite
      .prepare('UPDATE users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?')
      .run(secret, req.user!.id);
    return { secret, otpauth: totpUri(req.user!.email, secret) };
  });

  app.post('/api/v1/auth/totp/enable', { preHandler: requireUser(app) }, async (req, reply) => {
    const parsed = z.object({ code: z.string().min(6).max(8) }).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });
    const row = app.sqlite
      .prepare('SELECT totp_secret FROM users WHERE id = ?')
      .get(req.user!.id) as { totp_secret: string | null };
    if (!row.totp_secret || !(await verifyTotp(parsed.data.code, row.totp_secret))) {
      return reply.code(400).send({ error: 'invalid code' });
    }
    const recoveryCodes = Array.from({ length: 10 }, () =>
      randomBytes(5).toString('hex'),
    );
    app.sqlite.transaction(() => {
      app.sqlite.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(req.user!.id);
      app.sqlite.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(req.user!.id);
      const insert = app.sqlite.prepare(
        'INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)',
      );
      for (const code of recoveryCodes) {
        insert.run(req.user!.id, createHash('sha256').update(code).digest('hex'));
      }
    })();
    return { ok: true, recoveryCodes };
  });
}
