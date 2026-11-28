# Contributing to Skein

Thanks for helping improve Skein. This guide covers the local loop and what a good pull request
looks like.

## Prerequisites

- Linux or macOS, Node 22+, npm, and git.
- Optionally, the agent CLIs you want to exercise (`claude`, `opencode`, `pi`).

## Local development

```bash
npm install
npm test               # vitest, all packages
npm run typecheck      # tsc per package
npm run build          # dist/skein, dist/skein-hub, dist/install.sh, dist/web
```

Run a throwaway hub:

```bash
PUBLIC_URL=http://localhost:8080 \
SESSION_SECRET=dev-secret-dev-secret-dev-secret \
SKEIN_DB_PATH=/tmp/skein-dev.db \
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=password123 \
npx tsx packages/hub/src/bin/skein-hub.ts serve
```

Build the portal and let the hub serve it with `npm run build -w @skein/web`. In development, Vite
proxies `/api` to `localhost:8080` (`npm run dev -w @skein/web`).

`SESSION_SECRET` is required and must be at least 32 characters. Never commit a real secret, a
`.env` file, a database, or a backup.

## Repo layout

- `packages/shared` — Zod envelopes, task and event types, sealed-box crypto.
- `packages/hub` — Fastify hub, SQLite, auth, relay, services, portal API.
- `packages/cli` — `skein` binary, daemon, agent adapters, installer/updater.
- `packages/web` — React/Vite portal.
- `docs/` — deployment, operations, features, security and developer documentation.

## Pull requests

- Keep changes focused; one concern per pull request.
- Add or update tests for behavior changes. Run `npm test` and `npm run typecheck` before pushing.
- Update the relevant docs (`README.md`, `docs/`, `deploy/`) when behavior or configuration changes.
- If you vendor third-party content, preserve its license and attribution and update
  `THIRD_PARTY_NOTICES.md` and `licenses/`.
- Do not include generated output (`dist/`, `node_modules/`) or local tooling directories.

## Security

Do not report vulnerabilities in a public issue. Follow [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the Apache License 2.0, as
described in [LICENSE](LICENSE).
