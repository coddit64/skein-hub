import type { FastifyInstance } from 'fastify';
import { requireUser } from './auth.js';
import { requirePlatformAdmin } from './admin.js';
import {
  listModels,
  refreshFromGoCatalog,
  refreshFromModelsDev,
  refreshFromOpenRouter,
} from '../catalog/service.js';
import { latestAgentVersions, type UpdateChannel } from '../catalog/versions.js';

export async function registerModelRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/models', { preHandler: requireUser(app) }, async () => ({
    models: listModels(app.sqlite),
  }));

  app.get('/api/v1/agents/versions', { preHandler: requireUser(app) }, async (req) => {
    const channel = ((req.query as { channel?: string }).channel === 'beta'
      ? 'beta'
      : 'stable') as UpdateChannel;
    return { latest: await latestAgentVersions(fetch, Date.now(), channel), channel };
  });

  app.post(
    '/api/v1/admin/models/refresh',
    { preHandler: requirePlatformAdmin(app) },
    async () => {
      const [openrouter, opencode] = await Promise.all([
        refreshFromOpenRouter(app.sqlite),
        refreshFromModelsDev(app.sqlite),
      ]);
      const go = refreshFromGoCatalog(app.sqlite);
      return {
        openrouter: openrouter.refreshed,
        opencode: opencode.refreshed,
        'opencode-go': go.refreshed,
      };
    },
  );
}
