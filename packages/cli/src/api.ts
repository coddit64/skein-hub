import type { DaemonConfig } from './config.js';

export async function hubFetch(
  cfg: Pick<DaemonConfig, 'hubUrl' | 'hostToken'>,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const body =
    init.body ?? (method === 'GET' || method === 'HEAD' ? undefined : '{}');
  const headers = new Headers(init.headers);
  if (body !== undefined) headers.set('content-type', 'application/json');
  headers.set('authorization', `Bearer ${cfg.hostToken}`);
  return fetch(new URL(path, cfg.hubUrl), { ...init, body, headers });
}
