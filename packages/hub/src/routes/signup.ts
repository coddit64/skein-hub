import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hashPassword } from '../auth/password.js';
import { recordAudit } from '../services/audit.js';
import { isDisposableEmail } from '../services/email-domains.js';
import { createRateLimiter } from '../services/rate-limit.js';
import {
  cleanupPendingSignups,
  createPendingSignup,
  verifyPendingSignup,
} from '../services/signup.js';
import {
  generateOtp,
  normalizeEmail,
  OTP_RESEND_COOLDOWN_MS,
} from '../services/verification.js';
import { issueSession } from './auth.js';

const SignupBody = z.object({
  name: z.string().min(1).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(200),
});

const ResendBody = z.object({
  email: z.string().trim().email().max(254),
});

const VerifyBody = z.object({
  email: z.string().trim().email().max(254),
  code: z.string().regex(/^\d{6}$/),
});

function verificationEmail(code: string): { subject: string; text: string; html: string } {
  return {
    subject: 'Your Skein verification code',
    text: `Your Skein verification code is ${code}.\n\nIt expires in 10 minutes. If you did not request this, you can ignore this email.`,
    html: `<p>Your Skein verification code is <strong>${code}</strong>.</p><p>It expires in 10 minutes. If you did not request this, you can ignore this email.</p>`,
  };
}

export async function registerSignupRoutes(app: FastifyInstance): Promise<void> {
  const signupLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5 });
  const resendLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 3 });
  const verifyLimiter = createRateLimiter({ windowMs: 10 * 60 * 1000, max: 10 });

  app.get('/api/v1/auth/config', async () => ({
    signupEnabled: app.cfg.signupEnabled === true,
  }));

  app.post('/api/v1/auth/signup', async (req, reply) => {
    if (!app.cfg.signupEnabled) return reply.code(404).send({ error: 'not found' });
    if (signupLimiter(req.ip)) return reply.code(429).send({ error: 'too many signup attempts' });

    const parsed = SignupBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

    const email = normalizeEmail(parsed.data.email);
    if (isDisposableEmail(email)) {
      return reply.code(422).send({ error: 'disposable email addresses are not allowed' });
    }

    const existing = app.sqlite.prepare('SELECT 1 FROM users WHERE lower(email) = ?').get(email);
    if (existing) return reply.code(409).send({ error: 'email already registered' });

    const pending = app.sqlite
      .prepare('SELECT last_sent_at FROM pending_signups WHERE email = ?')
      .get(email) as { last_sent_at: string } | undefined;
    if (
      pending &&
      new Date(pending.last_sent_at).getTime() + OTP_RESEND_COOLDOWN_MS > Date.now()
    ) {
      return reply.code(429).send({ error: 'please wait before requesting another code' });
    }

    const code = generateOtp();
    const passwordHash = await hashPassword(parsed.data.password);
    createPendingSignup(app.sqlite, {
      email,
      passwordHash,
      tenantName: parsed.data.name,
      code,
      secret: app.cfg.sessionSecret,
    });

    try {
      await app.mailer.send({ to: email, ...verificationEmail(code) });
    } catch {
      return reply.code(502).send({ error: 'could not send verification email' });
    }
    cleanupPendingSignups(app.sqlite);
    return { ok: true };
  });

  app.post('/api/v1/auth/signup/resend', async (req, reply) => {
    if (!app.cfg.signupEnabled) return reply.code(404).send({ error: 'not found' });
    const parsed = ResendBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

    const email = normalizeEmail(parsed.data.email);
    if (resendLimiter(email)) return reply.code(429).send({ error: 'too many resend attempts' });

    const pending = app.sqlite
      .prepare('SELECT password_hash, tenant_name, last_sent_at FROM pending_signups WHERE email = ?')
      .get(email) as
      | { password_hash: string; tenant_name: string; last_sent_at: string }
      | undefined;
    if (!pending) return { ok: true };

    if (
      new Date(pending.last_sent_at).getTime() + OTP_RESEND_COOLDOWN_MS > Date.now()
    ) {
      return reply.code(429).send({ error: 'please wait before requesting another code' });
    }

    const code = generateOtp();
    createPendingSignup(app.sqlite, {
      email,
      passwordHash: pending.password_hash,
      tenantName: pending.tenant_name,
      code,
      secret: app.cfg.sessionSecret,
    });
    try {
      await app.mailer.send({ to: email, ...verificationEmail(code) });
    } catch {
      return reply.code(502).send({ error: 'could not send verification email' });
    }
    return { ok: true };
  });

  app.post('/api/v1/auth/signup/verify', async (req, reply) => {
    if (!app.cfg.signupEnabled) return reply.code(404).send({ error: 'not found' });
    if (verifyLimiter(req.ip)) return reply.code(429).send({ error: 'too many verification attempts' });

    const parsed = VerifyBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid body' });

    const email = normalizeEmail(parsed.data.email);
    const result = verifyPendingSignup(app.sqlite, {
      email,
      code: parsed.data.code,
      secret: app.cfg.sessionSecret,
    });

    if ('error' in result) {
      if (result.error === 'attempts') return reply.code(429).send({ error: 'too many attempts' });
      if (result.error === 'duplicate') return reply.code(409).send({ error: 'email already registered' });
      return reply.code(400).send({ error: 'invalid or expired code' });
    }

    issueSession(app, reply, result.userId);
    recordAudit(app.sqlite, {
      tenantId: result.tenantId,
      actor: result.userId,
      action: 'tenant.signup',
      target: result.tenantId,
      detail: { email },
    });
    return { user: { id: result.userId, email, tenantId: result.tenantId } };
  });
}
