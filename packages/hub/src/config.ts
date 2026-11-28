import { dirname, join } from 'node:path';

export type HubConfig = {
  port: number;
  publicUrl: string;
  dbPath: string;
  sessionSecret: string;
  adminEmail?: string;
  adminPassword?: string;
  releaseDir?: string;
  csrf?: boolean;
  host?: string;
  artifactDir?: string;
  artifactMaxBytes?: number;
  artifactTtlHours?: number;
  artifactTenantQuotaBytes?: number;
  resendApiKey?: string;
  mailFrom?: string;
  mailReplyTo?: string;
  signupEnabled?: boolean;
};

export function loadHubConfig(env: NodeJS.ProcessEnv = process.env): HubConfig {
  const port = Number(env.PORT ?? 8080);
  const publicUrl = env.PUBLIC_URL ?? `http://localhost:${port}`;

  let parsed: URL;
  try {
    parsed = new URL(publicUrl);
  } catch {
    throw new Error('PUBLIC_URL must be a valid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('PUBLIC_URL must use http or https');
  }

  const sessionSecret = env.SESSION_SECRET;
  if (!sessionSecret) {
    throw new Error('SESSION_SECRET is required');
  }
  if (sessionSecret.length < 32) {
    throw new Error('SESSION_SECRET must be at least 32 characters');
  }

  const dbPath = env.SKEIN_DB_PATH ?? './skein.db';
  if (!dbPath) throw new Error('SKEIN_DB_PATH must not be empty');

  const signupEnabled = env.SIGNUP_ENABLED === '1';
  const resendApiKey = env.RESEND_API_KEY;
  const mailFrom = env.MAIL_FROM;
  const mailReplyTo = env.MAIL_REPLY_TO;
  if (signupEnabled && (!resendApiKey || !mailFrom)) {
    throw new Error('SIGNUP_ENABLED requires RESEND_API_KEY and MAIL_FROM');
  }

  return {
    port,
    publicUrl,
    dbPath,
    sessionSecret,
    adminEmail: env.ADMIN_EMAIL,
    adminPassword: env.ADMIN_PASSWORD,
    releaseDir: env.SKEIN_RELEASE_DIR ?? 'dist',
    csrf: env.SKEIN_CSRF !== '0',
    host: env.HOST ?? '127.0.0.1',
    resendApiKey,
    mailFrom,
    mailReplyTo,
    signupEnabled,
    artifactDir: env.SKEIN_ARTIFACT_DIR ?? join(dirname(dbPath), 'artifacts'),
    artifactMaxBytes: Math.min(
      Number(env.SKEIN_ARTIFACT_MAX_BYTES ?? 100 * 1024 * 1024),
      1024 * 1024 * 1024,
    ),
    artifactTtlHours: Number(env.SKEIN_ARTIFACT_TTL_HOURS ?? 7 * 24),
    artifactTenantQuotaBytes: Number(
      env.SKEIN_ARTIFACT_TENANT_QUOTA_BYTES ?? 10 * 1024 * 1024 * 1024,
    ),
  };
}
