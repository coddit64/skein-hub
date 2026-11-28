#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { buildApp } from '../app.js';
import { loadHubConfig } from '../config.js';
import { openDb } from '../db/client.js';
import { addUser, createAdmin, createTenantWithAdmin } from '../services/bootstrap.js';
import { backupDb, migrateWithBackup, restoreDb } from '../ops/backup.js';
import { prune } from '../ops/retention.js';
import { installLicense, licenseStatus } from '../services/license.js';
import { renderCloudflared, renderNginx } from '../ops/edge.js';
import { getVersion } from '../version.js';

const program = new Command().name('skein-hub').version(getVersion());

async function resolvePassword(opts: { passwordStdin?: boolean }): Promise<string> {
  if (opts.passwordStdin) {
    let data = '';
    for await (const chunk of process.stdin) data += String(chunk);
    const password = data.trim();
    if (!password) throw new Error('no password received on stdin');
    return password;
  }
  if (process.env.SKEIN_PASSWORD) return process.env.SKEIN_PASSWORD;
  throw new Error('provide the password with --password-stdin or SKEIN_PASSWORD');
}

program
  .command('serve')
  .option('-p, --port <port>', 'port to listen on')
  .action(async (opts: { port?: string }) => {
    const cfg = loadHubConfig();
    if (opts.port) cfg.port = Number(opts.port);
    const app = await buildApp(cfg, { logger: true });
    await app.listen({ port: cfg.port, host: cfg.host ?? '127.0.0.1' });
    app.log.info(`skein hub listening on ${cfg.publicUrl}`);
  });

program
  .command('create-tenant')
  .requiredOption('--name <name>')
  .requiredOption('--email <email>')
  .option('--password-stdin', 'read the password from stdin')
  .action(async (opts: { name: string; email: string; passwordStdin?: boolean }) => {
    const password = await resolvePassword(opts);
    const cfg = loadHubConfig();
    const { sqlite } = openDb(cfg.dbPath);
    try {
      const result = await createTenantWithAdmin(sqlite, opts.name, opts.email, password);
      console.log(`created tenant ${result.tenantId}`);
    } finally {
      sqlite.close();
    }
  });

program
  .command('add-user')
  .requiredOption('--tenant <name>')
  .requiredOption('--email <email>')
  .option('--password-stdin', 'read the password from stdin')
  .action(async (opts: { tenant: string; email: string; passwordStdin?: boolean }) => {
    const password = await resolvePassword(opts);
    const cfg = loadHubConfig();
    const { sqlite } = openDb(cfg.dbPath);
    try {
      const result = await addUser(sqlite, opts.tenant, opts.email, password);
      console.log(`added user to tenant ${result.tenantId}`);
    } finally {
      sqlite.close();
    }
  });

const licenseCmd = program.command('license');
licenseCmd
  .command('install')
  .requiredOption('--file <path>')
  .option('--tenant <name>', 'tenant name or id (defaults to the first tenant)')
  .action((opts: { file: string; tenant?: string }) => {
    const cfg = loadHubConfig();
    const { sqlite } = openDb(cfg.dbPath);
    try {
      const tenant = sqlite
        .prepare(
          opts.tenant
            ? 'SELECT id FROM tenants WHERE name = ? OR id = ?'
            : 'SELECT id FROM tenants ORDER BY created_at LIMIT 1',
        )
        .get(...(opts.tenant ? [opts.tenant, opts.tenant] : [])) as { id: string } | undefined;
      if (!tenant) throw new Error('tenant not found');
      const result = installLicense(sqlite, tenant.id, readFileSync(opts.file, 'utf8'));
      console.log(result.ok ? 'license installed' : `license installed but invalid: ${result.reason}`);
    } finally {
      sqlite.close();
    }
  });

licenseCmd
  .command('status')
  .option('--tenant <name>', 'tenant name or id (defaults to the first tenant)')
  .action((opts: { tenant?: string }) => {
    const cfg = loadHubConfig();
    const { sqlite } = openDb(cfg.dbPath);
    try {
      const tenant = sqlite
        .prepare(
          opts.tenant
            ? 'SELECT id FROM tenants WHERE name = ? OR id = ?'
            : 'SELECT id FROM tenants ORDER BY created_at LIMIT 1',
        )
        .get(...(opts.tenant ? [opts.tenant, opts.tenant] : [])) as { id: string } | undefined;
      if (!tenant) throw new Error('tenant not found');
      console.log(JSON.stringify(licenseStatus(sqlite, tenant.id)));
    } finally {
      sqlite.close();
    }
  });

program.command('version').action(() => {
  console.log(getVersion());
});

program
  .command('print-config')
  .requiredOption('--profile <profile>', 'nginx or tunnel')
  .option('--public-url <url>', 'public URL', 'http://localhost:8080')
  .action((opts: { profile: string; publicUrl: string }) => {
    if (opts.profile === 'nginx') {
      console.log(renderNginx({ publicUrl: opts.publicUrl }));
      return;
    }
    if (opts.profile === 'tunnel') {
      console.log(renderCloudflared({ publicUrl: opts.publicUrl }));
      return;
    }
    throw new Error('profile must be nginx or tunnel');
  });

program
  .command('backup')
  .requiredOption('--out <file>', 'destination file')
  .action(async (opts: { out: string }) => {
    const cfg = loadHubConfig();
    await backupDb(cfg.dbPath, opts.out);
    console.log(`backed up ${cfg.dbPath} to ${opts.out}`);
  });

program
  .command('restore')
  .requiredOption('--from <file>', 'backup file')
  .option('--db <path>', 'destination database (defaults to config)')
  .action((opts: { from: string; db?: string }) => {
    const cfg = loadHubConfig();
    restoreDb(opts.from, opts.db ?? cfg.dbPath);
    console.log(`restored ${opts.from} to ${opts.db ?? cfg.dbPath}`);
  });

program.command('prune').action(() => {
  const cfg = loadHubConfig();
  const { sqlite } = openDb(cfg.dbPath);
  const result = prune(sqlite);
  sqlite.close();
  console.log(`pruned ${result.events} events, ${result.questions} questions, ${result.outbox} outbox rows`);
});

program.command('migrate').action(async () => {
  const cfg = loadHubConfig();
  const { backedUp } = await migrateWithBackup(cfg.dbPath);
  const { sqlite } = openDb(cfg.dbPath);
  const version = sqlite.pragma('user_version', { simple: true }) as number;
  sqlite.close();
  console.log(
    `migrated ${cfg.dbPath} to version ${version}${backedUp ? ` (backup ${backedUp})` : ''}`,
  );
});

program
  .command('create-admin')
  .requiredOption('--email <email>')
  .option('--password-stdin', 'read the password from stdin')
  .action(async (opts: { email: string; passwordStdin?: boolean }) => {
    const password = await resolvePassword(opts);
    const cfg = loadHubConfig();
    const { sqlite } = openDb(cfg.dbPath);
    try {
      const { tenantId } = await createAdmin(sqlite, opts.email, password);
      console.log(`created admin ${opts.email} in tenant ${tenantId}`);
    } finally {
      sqlite.close();
    }
  });

program.parseAsync().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
