import { describe, it, expect } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OPENCODE_GO_CATALOG } from '@skein/shared';
import { buildApp } from '../src/app.js';
import {
  refreshFromGoCatalog,
  refreshFromModelsDev,
  refreshFromOpenRouter,
} from '../src/catalog/service.js';

async function app() {
  return buildApp({
    port: 0,
    publicUrl: 'http://localhost',
    dbPath: join(mkdtempSync(join(tmpdir(), 'skein-')), 't.db'),
    sessionSecret: 'x'.repeat(32),
    adminEmail: 'a@e.com',
    adminPassword: 'password123',
  });
}

describe('model catalog', () => {
  it('seeds idempotently and serves models to an authenticated user', async () => {
    const a = await app();
    const count = (a.sqlite.prepare('SELECT COUNT(*) c FROM model_catalog').get() as { c: number }).c;
    expect(count).toBeGreaterThanOrEqual(4);
    const goCount = (
      a.sqlite.prepare("SELECT COUNT(*) c FROM model_catalog WHERE provider = 'opencode-go'").get() as {
        c: number;
      }
    ).c;
    expect(goCount).toBe(OPENCODE_GO_CATALOG.models.length);
    const freeCount = (
      a.sqlite
        .prepare(
          "SELECT COUNT(*) c FROM model_catalog WHERE provider = 'opencode' AND source = 'seed'",
        )
        .get() as { c: number }
    ).c;
    expect(freeCount).toBeGreaterThanOrEqual(11);
    expect(
      a.sqlite
        .prepare(
          "SELECT display_name FROM model_catalog WHERE provider = 'opencode' AND model_id = 'deepseek-v4.1-flash-free'",
        )
        .get(),
    ).toBeTruthy();

    const login = await a.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'a@e.com', password: 'password123' },
    });
    const cookie = login.headers['set-cookie'] as string;
    const res = await a.inject({ method: 'GET', url: '/api/v1/models', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json().models.some((m: { provider: string }) => m.provider === 'openrouter')).toBe(true);
    expect(
      res
        .json()
        .models.some(
          (m: { provider: string; modelId: string }) =>
            m.provider === 'opencode' && m.modelId === 'deepseek-v4.1-flash-free',
        ),
    ).toBe(true);
    await a.close();
  });

  it('refreshes OpenRouter models, prunes stale rows, and keeps other providers', async () => {
    const a = await app();
    a.sqlite
      .prepare(
        `INSERT INTO model_catalog (provider, model_id, display_name, context, pricing, agent_ids, source, updated_at)
         VALUES ('openrouter', 'stale/model', 'Stale', NULL, NULL, '{}', 'openrouter', '2020-01-01T00:00:00.000Z')`,
      )
      .run();
    const fetchImpl = async () =>
      Response.json({
        data: [{ id: 'anthropic/claude-opus-5-5', name: 'Claude Opus 5.5', context_length: 1000 }],
      });
    const result = await refreshFromOpenRouter(a.sqlite, fetchImpl as unknown as typeof fetch);
    expect(result.refreshed).toBe(1);
    const row = a.sqlite
      .prepare('SELECT display_name FROM model_catalog WHERE provider = ? AND model_id = ?')
      .get('openrouter', 'anthropic/claude-opus-5-5') as { display_name: string };
    expect(row.display_name).toBe('Claude Opus 5.5');
    const opencodeCount = (
      a.sqlite.prepare("SELECT COUNT(*) c FROM model_catalog WHERE provider = 'opencode-go'").get() as {
        c: number;
      }
    ).c;
    expect(opencodeCount).toBeGreaterThan(0);
    expect(
      a.sqlite
        .prepare(
          "SELECT 1 FROM model_catalog WHERE provider = 'openrouter' AND model_id = 'stale/model'",
        )
        .get(),
    ).toBeUndefined();
    await a.close();
  });

  it('does not prune OpenRouter when the upstream list is empty', async () => {
    const a = await app();
    a.sqlite
      .prepare(
        `INSERT INTO model_catalog (provider, model_id, display_name, context, pricing, agent_ids, source, updated_at)
         VALUES ('openrouter', 'keep-me', 'Keep Me', NULL, NULL, '{}', 'openrouter', '2020-01-01T00:00:00.000Z')`,
      )
      .run();
    const result = await refreshFromOpenRouter(
      a.sqlite,
      (async () => Response.json({ data: [] })) as unknown as typeof fetch,
    );
    expect(result.refreshed).toBe(0);
    expect(
      a.sqlite.prepare("SELECT 1 FROM model_catalog WHERE model_id = 'keep-me'").get(),
    ).toBeTruthy();
    await a.close();
  });

  it('skips the OpenRouter prune when the upstream set collapses', async () => {
    const a = await app();
    for (let index = 0; index < 10; index += 1) {
      a.sqlite
        .prepare(
          `INSERT INTO model_catalog (provider, model_id, display_name, context, pricing, agent_ids, source, updated_at)
           VALUES ('openrouter', ?, 'Owned', NULL, NULL, '{}', 'openrouter', '2020-01-01T00:00:00.000Z')`,
        )
        .run(`owned-${index}`);
    }
    const result = await refreshFromOpenRouter(
      a.sqlite,
      (async () => Response.json({ data: [{ id: 'one', name: 'One' }] })) as unknown as typeof fetch,
    );
    expect(result.refreshed).toBe(1);
    expect(
      a.sqlite.prepare("SELECT 1 FROM model_catalog WHERE model_id = 'owned-0'").get(),
    ).toBeTruthy();
    await a.close();
  });

  it('leaves the catalog intact when a refresh fails', async () => {
    const a = await app();
    const before = (
      a.sqlite.prepare('SELECT COUNT(*) c FROM model_catalog').get() as { c: number }
    ).c;
    const fetchImpl = async () => new Response('nope', { status: 500 });
    const result = await refreshFromOpenRouter(a.sqlite, fetchImpl as unknown as typeof fetch);
    expect(result.refreshed).toBe(0);
    const after = (
      a.sqlite.prepare('SELECT COUNT(*) c FROM model_catalog').get() as { c: number }
    ).c;
    expect(after).toBe(before);
    await a.close();
  });
});


describe('OpenCode catalogs', () => {
  it('imports OpenCode Zen and uses the built-in Go catalog, pruning stale rows', async () => {
    const a = await app();
    a.sqlite
      .prepare(
        `INSERT INTO model_catalog (provider, model_id, display_name, context, pricing, agent_ids, source, updated_at)
         VALUES ('opencode', 'stale-zen', 'Stale Zen', NULL, NULL, '{}', 'models.dev', '2020-01-01T00:00:00.000Z'),
                ('opencode-go', 'not-in-go-catalog', 'Stale Go', NULL, NULL, '{}', 'models.dev', '2020-01-01T00:00:00.000Z')`,
      )
      .run();
    const fetchMock = (async () =>
      Response.json({
        opencode: {
          models: {
            'zen-chat': {
              id: 'zen-chat',
              name: 'Zen Chat',
              tool_call: true,
              limit: { context: 128000 },
            },
            'no-tools': { id: 'no-tools', name: 'No Tools', tool_call: false },
          },
        },
      })) as typeof fetch;

    const zen = await refreshFromModelsDev(a.sqlite, fetchMock);
    expect(zen).toEqual({ refreshed: 1 });
    const zenRows = a.sqlite
      .prepare(
        "SELECT provider, model_id FROM model_catalog WHERE source = 'models.dev' AND provider = 'opencode' ORDER BY provider",
      )
      .all();
    expect(zenRows).toEqual([{ provider: 'opencode', model_id: 'zen-chat' }]);
    expect(
      a.sqlite.prepare("SELECT 1 FROM model_catalog WHERE model_id = 'stale-zen'").get(),
    ).toBeUndefined();

    const go = refreshFromGoCatalog(a.sqlite);
    expect(go.refreshed).toBe(OPENCODE_GO_CATALOG.models.length);
    const goRows = a.sqlite
      .prepare("SELECT model_id, source FROM model_catalog WHERE provider = 'opencode-go'")
      .all() as { model_id: string; source: string }[];
    expect(goRows).toHaveLength(OPENCODE_GO_CATALOG.models.length);
    expect(goRows.every((row) => row.source === 'opencode-go')).toBe(true);
    expect(goRows.some((row) => row.model_id === 'deepseek-v4.1-flash')).toBe(true);
    expect(
      a.sqlite.prepare("SELECT 1 FROM model_catalog WHERE model_id = 'not-in-go-catalog'").get(),
    ).toBeUndefined();
    await a.close();
  });

  it('does not prune OpenCode Zen when models.dev omits the catalog', async () => {
    const a = await app();
    a.sqlite
      .prepare(
        `INSERT INTO model_catalog (provider, model_id, display_name, context, pricing, agent_ids, source, updated_at)
         VALUES ('opencode', 'keep-zen', 'Keep Zen', NULL, NULL, '{}', 'models.dev', '2020-01-01T00:00:00.000Z')`,
      )
      .run();
    const result = await refreshFromModelsDev(
      a.sqlite,
      (async () => Response.json({ opencode: { models: {} } })) as unknown as typeof fetch,
    );
    expect(result.refreshed).toBe(0);
    expect(
      a.sqlite.prepare("SELECT 1 FROM model_catalog WHERE model_id = 'keep-zen'").get(),
    ).toBeTruthy();
    await a.close();
  });

  it('leaves OpenCode Go intact when the models.dev refresh fails', async () => {
    const a = await app();
    const before = (
      a.sqlite.prepare("SELECT COUNT(*) c FROM model_catalog WHERE provider = 'opencode-go'").get() as {
        c: number;
      }
    ).c;
    const result = await refreshFromModelsDev(
      a.sqlite,
      (async () => new Response('nope', { status: 500 })) as typeof fetch,
    );
    expect(result.refreshed).toBe(0);
    const after = (
      a.sqlite.prepare("SELECT COUNT(*) c FROM model_catalog WHERE provider = 'opencode-go'").get() as {
        c: number;
      }
    ).c;
    expect(after).toBe(before);
    await a.close();
  });
});
