import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export const CSRF_COOKIE = 'skein_csrf';

export function newCsrfToken(): string {
  return randomBytes(24).toString('base64url');
}

const EXEMPT = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/signup',
  '/api/v1/auth/signup/verify',
  '/api/v1/auth/signup/resend',
  '/api/v1/join',
  '/api/v1/device/start',
  '/api/v1/device/poll',
  '/api/v1/account/deletion/confirm',
  '/api/v1/account/deletion/cancel',
]);

export function csrfGuard(app: FastifyInstance) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    if (!app.cfg.csrf) return;
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return;

    const route = (req as { routeOptions?: { url?: string } }).routeOptions?.url ?? req.raw.url ?? '';
    const pathname = route.split('?')[0];
    if (
      !pathname.startsWith('/api/v1/') ||
      EXEMPT.has(pathname) ||
      pathname.startsWith('/api/v1/host/') ||
      pathname.startsWith('/api/v1/hooks/')
    ) {
      return;
    }

    const cookie = req.cookies?.[CSRF_COOKIE];
    const header = req.headers['x-csrf-token'];
    if (
      !cookie ||
      typeof header !== 'string' ||
      Buffer.byteLength(cookie) !== Buffer.byteLength(header) ||
      !timingSafeEqual(Buffer.from(cookie), Buffer.from(header))
    ) {
      return reply.code(403).send({ error: 'csrf token missing or invalid' });
    }

    const origin = req.headers.origin;
    if (origin) {
      try {
        if (new URL(origin).origin !== new URL(app.cfg.publicUrl).origin) {
          return reply.code(403).send({ error: 'origin not allowed' });
        }
      } catch {
        return reply.code(403).send({ error: 'origin not allowed' });
      }
    }
  };
}
