# Developer Guide

## Prerequisites

- Linux or macOS (development is tested on Linux), Node 22+, npm, git.
- The agent CLIs you want to exercise installed on the dev machine (`claude`, `opencode`, `pi`).

## Getting started

```bash
npm install
npm test               # vitest, all packages
npm run typecheck      # tsc per package
npm run build          # dist/skein, dist/skein-hub, dist/install.sh
node dist/skein --version
```

Run the hub on a throwaway database:

```bash
PUBLIC_URL=http://localhost:8080 \
SESSION_SECRET=dev-secret-dev-secret-dev-secret \
SKEIN_DB_PATH=/tmp/skein-dev.db \
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=password123 \
npx tsx packages/hub/src/bin/skein-hub.ts serve
```

Build the portal and let the hub serve it:

```bash
npm run build -w @skein/web
```

In development, `vite` proxies `/api` to `localhost:8080` (`npm run dev -w @skein/web`).

Join a host against the dev hub:

```bash
npx tsx packages/cli/src/bin.ts login --hub http://localhost:8080 --code <code>
npx tsx packages/cli/src/bin.ts setup
npx tsx packages/cli/src/bin.ts daemon
```

## How it fits together

- **shared**: Zod envelope + task/event types, sealed-box crypto (tweetnacl + noble),
  `renderContextBlock`.
- **hub**: Fastify + better-sqlite3 (WAL) with hand-written forward migrations; repositories are
  raw parameterized SQL. WSS host channel with an outbox and long-poll fallback; task
  serialization per project root; delegation/approvals; sealed key grants; retention; auth
  hardening.
- **cli**: `skein` binary and daemon. The daemon holds a transport (WS with poll fallback), an
  executor (process runner, concurrency, project locks, cancellation), a Unix-socket IPC for
  `ask-user`/`hosts`/`ask`/`fanout`, per-agent adapters, and the apply pipeline.
- **web**: React/Vite portal (login, fleet, host, keys, tasks, fan-out, approvals, questions,
  audit, context, license).

## Adding an agent adapter

Implement `AgentAdapter` in `packages/cli/src/adapters`:

- `detect(ctx)` — find the binary (`findBinary`) and parse `--version`.
- `applyKey/applyModel/removeKey/writeContext(ctx, …)` — idempotent config edits with
  `safeWriteFile` (0600, no symlink following).
- `buildRunCommand(ctx, req)` — headless invocation; throw if the CLI cannot enforce the
  requested policy.
- `parseRunLine(line)` — map its JSON stream to `RunEvent[]` (`text`, `thinking`, `tool_call`,
  `tool_result`, `error`; mark the final text with `final: true`).
- Register it in `packages/cli/src/commands/daemon.ts` and the settings UI lists.

Add contract tests against recorded fixtures, then a manual smoke against a real binary.

## Environment variables

| Variable | Used by | Purpose |
|---|---|---|
| `PUBLIC_URL` | hub | public origin; required for CSRF origin checks/cookies |
| `SESSION_SECRET` | hub | cookie signing; ≥ 32 chars |
| `SKEIN_DB_PATH` | hub | SQLite file path |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | hub | first-boot admin bootstrap |
| `SKEIN_RELEASE_DIR` | hub | directory served by `/dl` and `/install.sh` |
| `SKEIN_HUB` | cli | hub URL when no config or baked `~/.config/skein/hub` exists |
| `SKEIN_CSRF=0` | hub | disable CSRF (tests/dev only) |
| `SKEIN_CONTROL_PLANE_URL` / `_TOKEN` | hub | opt-in license/usage client |
| `SKEIN_CONFIG` | daemon | config file path |
| `SKEIN_SOCKET` / `SKEIN_TASK_TOKEN` | agent processes | IPC question/delegation channel |
| `SKEIN_NOTIFY_*` | — | notification destinations live in tenant settings, not env |
| `SKEIN_ARTIFACT_DIR` | hub | artifact blob directory (default beside the DB) |
| `SKEIN_ARTIFACT_MAX_BYTES` | hub | per-artifact limit, default 100 MB; hard cap 1 GB |
| `SKEIN_ARTIFACT_TENANT_QUOTA_BYTES` | hub | per-tenant stored bytes, default 10 GB |
| `SKEIN_ARTIFACT_TTL_HOURS` | hub | artifact TTL, default 168 hours |

## MCP adapters

MCP profiles are delivered as `mcp.apply`; the daemon decrypts the host's sealed `{env,headers}`
and calls each adapter's optional `applyMcp`. The adapters merge managed `skein-*` entries into the
native configs. Add new agent adapters with `applyMcp` and keep the managed-name cleanup behavior.

## Skill catalog

`packages/hub/src/catalog/skill-catalog.ts` is generated from the upstream repositories and keeps
`source`, `author` and `license` per entry. It contains 26 MIT skills from addyosmani/agent-skills
and 10 Apache-2.0 entries from anthropics/skills. The catalog API returns metadata only; the install
endpoint sends the full vendored body/files to the normal skill creation path. Update
`THIRD_PARTY_NOTICES.md`, `licenses/`, and the UI description when refreshing upstream content.

## Skill adapters

`skill.apply` carries generated `SKILL.md` packs to the host daemon. Each adapter implements
`applySkills`, which writes managed `skein-*` directories under its native global skills path and
removes stale managed directories. Keep user skills untouched and reject traversal paths.

## Testing conventions

- Tests live beside packages in `packages/*/test`.
- Hub tests use `app.inject` with a temp SQLite file; daemon tests use temp `HOME`/config dirs.
- End-to-end tests spin up a real hub on an ephemeral port and use the poll transport or built
  binaries. Avoid `execFileSync` against an in-process hub (it blocks the event loop — use async
  spawn).
- Run `npx vitest run <file>` while iterating, the full suite before committing.

## Protocol notes

- Envelopes are ULIDs; the hub is the single allocator of task event `seq`.
- At-least-once delivery: daemon acks after successful handling; task runs are deduped by
  envelope id in the apply handler.
- Task events are capped at 5 MB with one truncation marker; retention never prunes non-terminal
  tasks.

## Release

See `docs/RELEASE.md`.
Docker E2E: a real hub + two fresh containers (installer, daemons, key grant, task, cross-host delegation) caught two real bugs: the WS channel never pushed messages enqueued after hello, and the bundled hub used import.meta.url (undefined in CJS) to locate the portal. Both fixed with regression tests; scripts/e2e/docker-e2e.sh runs the full flow.
