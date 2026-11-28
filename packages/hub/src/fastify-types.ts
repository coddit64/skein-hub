import type Database from 'better-sqlite3';
import type { Db } from './db/client.js';
import type { HubConfig } from './config.js';
import type { HostRow } from './ws/handler.js';
import type { Mailer } from './services/mailer.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Db;
    sqlite: Database.Database;
    cfg: HubConfig;
    mailer: Mailer;
  }

  interface FastifyRequest {
    user?: { id: string; email: string };
    hostRow?: HostRow;
  }
}

export {};
