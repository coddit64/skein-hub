import './fastify-types.js';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openDb } from './db/client.js';
import type { HubConfig } from './config.js';
import { bootstrapAdmin } from './services/bootstrap.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerSignupRoutes } from './routes/signup.js';
import { registerJoinRoutes } from './routes/join.js';
import { registerHostChannelRoutes } from './routes/hostChannel.js';
import { registerHostRoutes } from './routes/hosts.js';
import { registerHostConfigRoutes } from './routes/hostsConfig.js';
import { registerKeyRoutes } from './routes/keys.js';
import { registerModelRoutes } from './routes/models.js';
import { registerTaskRoutes } from './routes/tasks.js';
import { registerApprovalRoutes } from './routes/approvals.js';
import { registerFanoutRoutes } from './routes/fanout.js';
import { registerAuditRoutes } from './routes/audit.js';
import { registerInstallRoutes } from './routes/install.js';
import { csrfGuard } from './auth/csrf.js';
import { registerSettingsRoutes } from './routes/settings.js';
import { registerContextRoutes } from './routes/context.js';
import { registerLicenseRoutes } from './routes/license.js';
import { registerDeviceRoutes } from './routes/device.js';
import { cleanupDeviceSessions } from './services/device.js';
import { registerToolchainRoutes } from './routes/toolchains.js';
import { registerAccountRoutes } from './routes/account.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerScheduleRoutes } from './routes/schedules.js';
import { registerNotificationRoutes } from './routes/notifications.js';
import { registerTemplateRoutes } from './routes/templates.js';
import { registerUsageRoutes } from './routes/usage.js';
import { registerArtifactRoutes } from './routes/artifacts.js';
import { registerMcpRoutes } from './routes/mcp.js';
import { registerSkillRoutes } from './routes/skills.js';
import { expireKeys } from './services/keys.js';
import { expireArtifacts } from './services/artifacts.js';
import { purgeDeletedTenants } from './services/deletion.js';
import { prune } from './ops/retention.js';
import { migrateWithBackup } from './ops/backup.js';
import { refreshFromGoCatalog, seedCatalog } from './catalog/service.js';
import { attachHostSocket, bearerToken, hostFromToken } from './ws/handler.js';
import { createMailer, type Mailer } from './services/mailer.js';

export const SPA_ROUTES = [
  '/',
  '/console',
  '/app',
  '/home',
  '/login',
  '/signup',
  '/verify',
  '/fleet',
  '/tasks',
  '/keys',
  '/fanout',
  '/approvals',
  '/questions',
  '/audit',
  '/context',
  '/license',
  '/toolchains',
  '/device',
  '/account',
  '/models',
  '/admin',
  '/schedules',
  '/templates',
  '/notifications',
  '/artifacts',
  '/mcp',
  '/skills',
  '/coming-soon',
];

export function isSpaPath(path: string): boolean {
  return (
    SPA_ROUTES.some(
      (route) => route !== '/' && (path === route || path.startsWith(`${route}/`)),
    ) ||
    path.startsWith('/hosts/') ||
    path.startsWith('/tasks/')
  );
}

export async function buildApp(
  cfg: HubConfig,
  opts: { logger?: boolean; mailer?: Mailer } = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger
      ? { level: 'info', redact: ['req.headers.authorization', 'req.headers.cookie'] }
      : false,
    bodyLimit: 1024 * 1024,
    trustProxy: 'loopback',
  });

  await migrateWithBackup(cfg.dbPath);
  const { db, sqlite } = openDb(cfg.dbPath);
  app.decorate('db', db);
  app.decorate('sqlite', sqlite);
  app.decorate('cfg', cfg);
  if (cfg.signupEnabled && !opts.mailer && (!cfg.resendApiKey || !cfg.mailFrom)) {
    throw new Error('signup requires RESEND_API_KEY and MAIL_FROM');
  }
  app.decorate('mailer', opts.mailer ?? createMailer(cfg));

  app.setErrorHandler((err: FastifyError, _req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    reply.code(status).send({ error: status === 500 ? 'internal error' : err.message });
  });

  await app.register(cookie);
  await app.register(websocket, { options: { maxPayload: 256 * 1024 } });

  app.addHook('preHandler', csrfGuard(app));
  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
    );
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    if (cfg.publicUrl.startsWith('https://')) {
      reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    return payload;
  });
  await bootstrapAdmin(cfg, sqlite);
  seedCatalog(sqlite);
  refreshFromGoCatalog(sqlite);
  await registerAuthRoutes(app);
  await registerSignupRoutes(app);
  await registerJoinRoutes(app);
  await registerHostRoutes(app);
  await registerHostConfigRoutes(app);
  await registerKeyRoutes(app);
  await registerModelRoutes(app);
  await registerTaskRoutes(app);
  await registerApprovalRoutes(app);
  await registerFanoutRoutes(app);
  await registerAuditRoutes(app);
  await registerInstallRoutes(app);
  await registerSettingsRoutes(app);
  await registerContextRoutes(app);
  await registerLicenseRoutes(app);
  await registerDeviceRoutes(app);
  await registerToolchainRoutes(app);
  await registerAccountRoutes(app);
  await registerAdminRoutes(app);
  await registerScheduleRoutes(app);
  await registerNotificationRoutes(app);
  await registerTemplateRoutes(app);
  await registerUsageRoutes(app);
  await registerArtifactRoutes(app);
  await registerMcpRoutes(app);
  await registerSkillRoutes(app);
  await registerHostChannelRoutes(app);

  app.get('/api/v1/host/ws', { websocket: true }, (socket, req) => {
    const host = hostFromToken(app, bearerToken(req));
    if (!host) {
      socket.close(1008, 'unauthorized');
      return;
    }
    attachHostSocket(app, host, socket);
  });

  const candidates = [
    process.env.SKEIN_WEB_DIST,
    join(dirname(process.argv[1] ?? process.cwd()), 'web'),
    join(process.cwd(), 'packages/web/dist'),
  ].filter((value): value is string => !!value);
  const webDist = candidates.find((dir) => existsSync(join(dir, 'index.html')));
  if (webDist) {
    await app.register(fastifyStatic, { root: webDist, index: ['index.html'] });
    app.setNotFoundHandler((req, reply) => {
      const path = (req.raw.url ?? '/').split('?')[0];
      if (!isSpaPath(path)) return reply.code(404).send({ error: 'not found' });
      return reply.sendFile('index.html');
    });
  }

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/readyz', async () => {
    sqlite.prepare('SELECT 1').get();
    return { ready: true, migrations: sqlite.pragma('user_version', { simple: true }) };
  });

  const retention = setInterval(() => prune(sqlite), 6 * 60 * 60 * 1000);
  retention.unref();

  const sweep = setInterval(() => {
    sqlite
      .prepare("UPDATE hosts SET status = 'offline' WHERE status = 'online' AND (last_seen IS NULL OR last_seen < ?)")
      .run(new Date(Date.now() - 60_000).toISOString());
  }, 15_000);
  sweep.unref();

  const expiry = setInterval(() => {
    try {
      expireKeys(sqlite);
      expireArtifacts(sqlite, cfg);
      purgeDeletedTenants(sqlite, cfg);
      cleanupDeviceSessions(sqlite);
    } catch {
      // retry on the next tick
    }
  }, 60_000);
  expiry.unref();

  app.addHook('onClose', async () => {
    clearInterval(retention);
    clearInterval(sweep);
    clearInterval(expiry);
    sqlite.close();
  });

  return app;
}
