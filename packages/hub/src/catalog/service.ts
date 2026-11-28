import type Database from 'better-sqlite3';
import { OPENCODE_GO_CATALOG } from '@skein/shared';
import { SEED_MODELS } from './seed.js';

/**
 * Marks rows for deletion during a refresh. A sentinel is used instead of
 * comparing timestamps because a seed and a refresh can run in the same
 * millisecond, which would make `updated_at <> now` skip real stale rows.
 */
const STALE_REFRESH = '1970-01-01T00:00:00.000Z';

function countOwned(
  sqlite: Database.Database,
  provider: string,
  source: string,
): number {
  return (
    sqlite
      .prepare('SELECT COUNT(*) c FROM model_catalog WHERE provider = ? AND source = ?')
      .get(provider, source) as { c: number }
  ).c;
}

type ModelRow = {
  provider: string;
  model_id: string;
  display_name: string;
  context: number | null;
  agent_ids: string | null;
};

export function seedCatalog(sqlite: Database.Database): number {
  const now = new Date().toISOString();
  const upsert = sqlite.prepare(
    `INSERT INTO model_catalog (provider, model_id, display_name, context, pricing, agent_ids, source, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'seed', ?)
     ON CONFLICT (provider, model_id) DO UPDATE SET
       display_name = excluded.display_name,
       agent_ids = excluded.agent_ids,
       source = excluded.source,
       updated_at = excluded.updated_at`,
  );

  let count = 0;
  sqlite.transaction(() => {
    for (const model of SEED_MODELS) {
      upsert.run(
        model.provider,
        model.modelId,
        model.displayName,
        null,
        null,
        JSON.stringify(model.agentIds),
        now,
      );
      count += 1;
    }
  })();
  return count;
}

export function listModels(sqlite: Database.Database) {
  const rows = sqlite
    .prepare(
      `SELECT provider, model_id, display_name, context, agent_ids
       FROM model_catalog ORDER BY provider, display_name`,
    )
    .all() as ModelRow[];

  return rows.map((row) => ({
    provider: row.provider,
    modelId: row.model_id,
    displayName: row.display_name,
    context: row.context,
    agentIds: row.agent_ids ? (JSON.parse(row.agent_ids) as Record<string, string>) : {},
  }));
}

export async function refreshFromOpenRouter(
  sqlite: Database.Database,
  fetchImpl: typeof fetch = fetch,
): Promise<{ refreshed: number }> {
  try {
    const res = await fetchImpl('https://openrouter.ai/api/v1/models', {
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { refreshed: 0 };
    const body = (await res.json()) as {
      data?: {
        id?: string;
        name?: string;
        context_length?: number;
        supported_parameters?: string[];
      }[];
    };
    if (!Array.isArray(body.data)) return { refreshed: 0 };

    const candidates = body.data.filter((model) => {
      if (!model.id) return false;
      const params = model.supported_parameters ?? [];
      return !(params.length > 0 && !params.includes('tools'));
    });
    if (candidates.length === 0) return { refreshed: 0 };

    const existing = countOwned(sqlite, 'openrouter', 'openrouter');
    const shouldPrune = existing === 0 || candidates.length >= existing * 0.5;
    if (!shouldPrune) {
      console.warn(
        `[catalog] skipping OpenRouter prune: ${candidates.length} upstream vs ${existing} stored`,
      );
    }

    const now = new Date().toISOString();
    const upsert = sqlite.prepare(
      `INSERT INTO model_catalog (provider, model_id, display_name, context, pricing, agent_ids, source, updated_at)
       VALUES ('openrouter', ?, ?, ?, NULL, ?, 'openrouter', ?)
       ON CONFLICT (provider, model_id) DO UPDATE SET
         display_name = excluded.display_name,
         context = excluded.context,
         agent_ids = excluded.agent_ids,
         source = excluded.source,
         updated_at = excluded.updated_at`,
    );

    let refreshed = 0;
    sqlite.transaction(() => {
      if (shouldPrune) {
        sqlite
          .prepare(
            "UPDATE model_catalog SET updated_at = ? WHERE provider = 'openrouter' AND source = 'openrouter'",
          )
          .run(STALE_REFRESH);
      }
      for (const model of candidates) {
        const agentIds = {
          claude: model.id!,
          opencode: `openrouter/${model.id}`,
          pi: `openrouter/${model.id}`,
        };
        upsert.run(
          model.id!,
          model.name ?? model.id!,
          model.context_length ?? null,
          JSON.stringify(agentIds),
          now,
        );
        refreshed += 1;
      }
      if (shouldPrune) {
        sqlite
          .prepare(
            "DELETE FROM model_catalog WHERE provider = 'openrouter' AND source = 'openrouter' AND updated_at = ?",
          )
          .run(STALE_REFRESH);
      }
    })();
    return { refreshed };
  } catch {
    return { refreshed: 0 };
  }
}

export async function refreshFromModelsDev(
  sqlite: Database.Database,
  fetchImpl: typeof fetch = fetch,
): Promise<{ refreshed: number }> {
  try {
    const res = await fetchImpl('https://models.dev/api.json', {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { refreshed: 0 };
    const body = (await res.json()) as {
      opencode?: {
        models?: Record<
          string,
          {
            id?: string;
            name?: string;
            tool_call?: boolean;
            limit?: { context?: number };
          }
        >;
      };
    };
    const models = body.opencode?.models;
    if (!models || typeof models !== 'object') return { refreshed: 0 };
    const entries = Object.entries(models).filter(
      ([, model]) => model.tool_call !== false,
    );
    if (entries.length === 0) return { refreshed: 0 };

    const existing = countOwned(sqlite, 'opencode', 'models.dev');
    const shouldPrune = existing === 0 || entries.length >= existing * 0.5;
    if (!shouldPrune) {
      console.warn(
        `[catalog] skipping OpenCode Zen prune: ${entries.length} upstream vs ${existing} stored`,
      );
    }

    const now = new Date().toISOString();
    const upsert = sqlite.prepare(
      `INSERT INTO model_catalog (provider, model_id, display_name, context, pricing, agent_ids, source, updated_at)
       VALUES ('opencode', ?, ?, ?, NULL, ?, 'models.dev', ?)
       ON CONFLICT (provider, model_id) DO UPDATE SET
         display_name = excluded.display_name,
         context = excluded.context,
         agent_ids = excluded.agent_ids,
         source = excluded.source,
         updated_at = excluded.updated_at`,
    );
    let refreshed = 0;
    sqlite.transaction(() => {
      if (shouldPrune) {
        sqlite
          .prepare(
            "UPDATE model_catalog SET updated_at = ? WHERE provider = 'opencode' AND source = 'models.dev'",
          )
          .run(STALE_REFRESH);
      }
      for (const [id, model] of entries) {
        const modelId = model.id ?? id;
        const agentIds = { claude: modelId, opencode: modelId, pi: modelId };
        upsert.run(
          modelId,
          model.name ?? modelId,
          model.limit?.context ?? null,
          JSON.stringify(agentIds),
          now,
        );
        refreshed += 1;
      }
      if (shouldPrune) {
        sqlite
          .prepare(
            "DELETE FROM model_catalog WHERE provider = 'opencode' AND source = 'models.dev' AND updated_at = ?",
          )
          .run(STALE_REFRESH);
      }
    })();
    return { refreshed };
  } catch {
    return { refreshed: 0 };
  }
}

/**
 * OpenCode Go is served from the catalog that ships with Pi/OpenCode Go, not
 * from models.dev (which lists free/preview/contributor models that are not
 * part of the account's Go catalog).
 */
export function refreshFromGoCatalog(sqlite: Database.Database): { refreshed: number } {
  const goModels: readonly { id: string; name: string; contextWindow?: number }[] =
    OPENCODE_GO_CATALOG.models;
  if (goModels.length === 0) return { refreshed: 0 };
  const now = new Date().toISOString();
  const upsert = sqlite.prepare(
    `INSERT INTO model_catalog (provider, model_id, display_name, context, pricing, agent_ids, source, updated_at)
     VALUES ('opencode-go', ?, ?, ?, NULL, ?, 'opencode-go', ?)
     ON CONFLICT (provider, model_id) DO UPDATE SET
       display_name = excluded.display_name,
       context = excluded.context,
       agent_ids = excluded.agent_ids,
       source = excluded.source,
       updated_at = excluded.updated_at`,
  );
  let refreshed = 0;
  sqlite.transaction(() => {
    sqlite
      .prepare("UPDATE model_catalog SET updated_at = ? WHERE provider = 'opencode-go'")
      .run(STALE_REFRESH);
    for (const model of goModels) {
      const agentIds = { claude: model.id, opencode: model.id, pi: model.id };
      upsert.run(
        model.id,
        model.name,
        model.contextWindow ?? null,
        JSON.stringify(agentIds),
        now,
      );
      refreshed += 1;
    }
    sqlite
      .prepare("DELETE FROM model_catalog WHERE provider = 'opencode-go' AND updated_at = ?")
      .run(STALE_REFRESH);
  })();
  return { refreshed };
}
