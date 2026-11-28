import type { FastifyInstance, FastifyRequest } from 'fastify';
import { requireUser } from './auth.js';
import { licenseStatus } from '../services/license.js';

function tenantOf(app: FastifyInstance, req: FastifyRequest): string {
  const row = app.sqlite.prepare('SELECT tenant_id FROM users WHERE id = ?').get(req.user!.id) as {
    tenant_id: string;
  };
  return row.tenant_id;
}

export async function registerLicenseRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/license', { preHandler: requireUser(app) }, async (req) => ({
    license: licenseStatus(app.sqlite, tenantOf(app, req)),
  }));
}
