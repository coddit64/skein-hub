# Features, Explained

## Control room

The portal opens on the **control room** at `/console`, a live overview built from the fleet, task, question, approval, device,
key and audit APIs:

- four clickable summary cards — hosts online, active tasks, open questions, audit events;
- **Fleet** — online meter and host rows with OS/arch and installed agent versions, each linking to
  the host;
- **Task activity** — tasks created per day for the last seven days;
- **Needs attention** — questions, approvals, devices to approve and hosts without a provider key,
  each linking to the page that resolves it;
- **Recent tasks** and **recent audit activity**, with links to their detail pages.

Dark is the default theme; a Dark/Light control on the public page, the login screen and in the sidebar persists the
choice per browser. The public product page lives at `/`, sign-in at `/login`, and the authenticated
app at `/console`.

## Fleet management

The portal lists every joined host as a responsive card with online/offline status (25 s heartbeat;
offline after 60 s), OS/arch, agent tiles with installed/enabled state and versions, labels, and an
open-host action. Each host can carry a friendly display name (for example `Thanos (server1)`) edited on
its host page; clearing it returns to the actual fleet name.

**Filters:** search across names, labels, OS and architecture; filter by **All / Online / Offline**;
select multiple installed agents (a host must have **all** selected agents); and show only hosts
with labels. The panel reports “X of Y shown” and offers **Clear**.

**Use it:** open **Fleet**; click a host or **Open host →** for details. Pending `skein login`
requests appear under **Devices**, where you compare the fingerprint and approve or deny them.

## Host joining

Run the installer on the host (the hub URL is baked in):

```bash
curl -fsSL https://hub.example.com/install.sh | bash -s --
# enter the code it prints under Devices; the service starts automatically
skein setup
```

The installer starts the device authorization automatically: it prints the portal URL, a one-time
code, and the host fingerprint, then waits. Enter the code under **Devices** (or generate a join
code in **Fleet → Add host** and use `skein login --code ABCD-1234` for scripted installs). The
installer verifies checksums, installs into `~/.local`, adds `~/.local/bin` to PATH in the shell
startup files, writes the hub hint, logs in, and installs the service (`--no-login`,
`--no-service` and `--no-path` opt out). `skein setup` detects agents; the service is a systemd
user unit with linger on Linux or a launchd LaunchAgent (`com.skein.daemon`) on macOS.
`skein logout` revokes the host at the hub and clears local state; `--purge` also removes
configuration and workspaces.

## Hosted signup and account lifecycle

When the operator sets `SIGNUP_ENABLED=1`, the login screen offers **Create an account**.
Signup takes a workspace name, email and password, sends a six-digit code through Resend,
and creates the tenant only after the code is verified. Disposable and throwaway email
domains are rejected at signup. Unverified attempts stay in a pending table and never
become users. The code expires in 10 minutes, allows five attempts,
and resends are cooldown-limited.

Every account can be deleted from **Account → Delete account**. A tenant admin deletes the
whole workspace; other users delete only their own login. Deletion requires the password
plus a confirmation link sent to the account email, blocks access immediately, and purges
the workspace after a 7-day grace period. Host tokens are revoked at confirmation time, not
at purge time.

Platform admins can **Suspend** a tenant from **Admin**. A suspended tenant keeps all of its
data but cannot sign in or use the portal, hosts, joins, devices, schedules, webhooks or
tasks. **Reactivate** restores access.

## Agent availability and remote install

The host page lists every agent with its detection state: installed (and version) or not
installed. Missing agents that have an install command configured under **Toolchains**
(`/toolchains`) get an **Install** button. Commands are resolved per host architecture: a
default command applies everywhere, and optional **x64** / **arm64** overrides are used when the
host reports that architecture (useful when vendor installers need different URLs). The hub queues an audited `tool.install` message; the
daemon runs the command from the tenant's toolchain settings, reports success/failure, and
refreshes its detected agents. `skein setup` offers the same commands directly on the host
(`--install-missing` accepts all). Commands are editable in the portal and run only on your hosts.

## Per-task model and budgets

The task form can override the host default with any model in the catalog, and set a maximum USD
budget. Claude Code stores both OpenRouter and OpenCode keys and uses a task-scoped settings file so
the selected provider's key/base URL wins for that task.

## Schedules and webhook triggers

**Schedules** creates interval tasks (every N minutes) or webhook-triggered tasks. Webhooks use a
bearer token shown once; the hub scheduler runs due intervals every 30 seconds. Every schedule can
be paused, resumed, run immediately with **Run now**, or deleted. Runs show their origin as
`schedule`, `webhook`, or `human` on the task.

## Notifications

**Notifications** sends question, approval, and task-failure events to a generic webhook, Slack
incoming webhook, and/or Telegram chat. A test button verifies delivery. Destinations are restricted
to HTTP(S) public addresses: localhost, private, link-local, CGNAT, metadata and IPv4-mapped private
addresses are rejected; delivery connects to the validated resolved address with redirects disabled.
Telegram tokens are masked after saving.

## Task templates and projects

**Templates** saves reusable host/agent/path/policy/prompt presets and prefills the Tasks form from
the **Template** selector. Host pages can add and remove registered projects (except the default
project).

## Usage cockpit

Claude Code reports token usage and cost; completed tasks record `usage` events. The **control room** shows
reported cost and tokens with per-agent breakdown, and the task form accepts a budget cap. Pi and
opencode run in headless text mode and do not currently report usage, so those tasks contribute
zero rather than estimated numbers.

## Updates and rings

Hosts choose a **stable** or **beta** update channel on the host page. The hub compares installed
agent versions with the selected npm channel and offers **Update to <version>** through the audited
install path when the discovered version is newer. Vendors without a beta tag fall back to no beta
result.

**Skein host updates:** each host reports its CLI version when it connects, so Fleet and the host
page show **Update available** when the hub has a newer release for that host's ring. **Update host**
on the host page queues an audited update; the host downloads and verifies the new binaries and
restarts its daemon. From a shell, `skein update [--check] [--restart] [--ring stable|beta]` does
the same. A hub can publish a beta ring by placing `skein`, `skein-hub` and `version` files under a
`beta/` directory in its release dir; otherwise beta falls back to stable.

## Host maintenance, key expiry, and recovery codes

- A host can be placed in **maintenance mode**; new tasks and delegation targets are rejected.
- Provider keys accept an optional future expiry date. Past expiries are rejected, expired grants
  are skipped when grants are replayed, and a sweep revokes expired grants and sends `key.revoke`.
  The control room flags keys expiring within 30 days.
- Enabling 2FA returns ten one-time recovery codes, shown once; login accepts each code once.

## Models catalog

**Models** lists the agent catalog by provider — OpenRouter, OpenCode Go, and OpenCode Zen.
**Refresh catalogs** pulls the latest OpenRouter and OpenCode Zen listings, keeps only
tool-capable models, and replaces the OpenCode Go list with the built-in Pi/OpenCode Go catalog
(so free/preview/contributor models that aren't in your Go catalog don't appear). Models that
disappeared upstream are pruned on refresh; the Go list is also reconciled on hub startup.

OpenCode 2.4.2 exposes its free catalog (`opencode/beam-free`,
`opencode/deepseek-v4.1-flash-free`, …) alongside whatever the account has authenticated. The host
adapter passes the selected provider/model through unchanged, so an OpenCode Go selection stays
`opencode-go/…`; availability is enforced by the installed opencode itself. Free models need no
provider key, and the adapter imports granted OpenRouter keys into 2.4.2's credential store so
`openrouter/*` models work. Paid OpenCode Go account login remains interactive/OAuth in 2.4.2.

## Agent versions and updates

Host agents report installed versions. The hub compares them with the latest npm releases for Claude
Code, opencode, and Pi; when an update exists, the host page shows **Update to <version>**, which runs
the tenant's install command through the audited remote-install path.

## Task policies and Pi

A task's requested policy is capped by the host's **Max policy** (host page → Policy). Raising
the host's Max policy to `full` is required for **Pi**, which cannot enforce `read_only` or
`workspace` headlessly. The Tasks form disables Pi tasks whose effective policy isn't `full` and
explains why; the hub also rejects such tasks before queueing them.

## Multi-tenant administration

The first bootstrap user is a platform admin and gets an **Admin** page: tenants, their users and host
counts, tenant creation with an admin account, and adding users to a tenant. Non-platform users get
403 from the admin API. Tenant owners are tenant admins; platform/tenant admins are the only users
who can manage MCP or Skills, because both can execute code on hosts.

## TOTP enrollment

**Account → Two-factor authentication** starts TOTP enrollment: QR code plus secret, then a code
confirmation. Once enabled, login requires the authenticator code. Enrollment returns ten one-time
recovery codes; save them, because each works once and they are not shown again.

## One-line hub install

`scripts/build-hub-bundle.mjs` builds an architecture-specific prebuilt hub tarball (hub, web,
installer, native SQLite/Argon2 deps). The hub bundle and `scripts/install-hub.sh` remain
Linux/systemd-only. `scripts/install-hub.sh` consumes it on a fresh systemd host:
installs Node 22 if needed, creates the `skein` user, writes `/etc/skein/hub.env`, and enables a
systemd unit. Usage:

```bash
curl -fsSL https://your-host/install-hub.sh | sudo bash -s -- \
  --bundle https://your-host/skein-hub-0.5.0-linux-x64.tar.gz \
  --public-url https://hub.example.com
```

## Account and password

**Account** in the sidebar shows the signed-in user's email, user ID, tenant, member-since date,
two-factor state, active session count, and the current session's creation and expiry. The same
page changes the password: current password, a new password of at least 12 characters, and
confirmation. Other sessions are signed out on success; the current session stays signed in.

## Central provider keys

Open **Keys**, choose OpenRouter or OpenCode Go, paste the key, select hosts, confirm each host's
fingerprint once, and save. Sealing happens in the browser; the hub stores ciphertext and a
fingerprint. Existing keys are listed with per-host grant state; **Revoke** removes a grant
immediately. Rotating = add the new key (it becomes active; the old grant is superseded).

On OpenCode 2.4.2+ the host adapter also imports the sealed OpenRouter key into OpenCode's SQLite
credential store, so opencode tasks can use any OpenRouter model. OpenCode Go's paid-account login
is interactive/OAuth in 2.4.2 and is not automated; use the free `opencode/*-free` models or
OpenRouter for unattended tasks.

## Model catalog and defaults

The hub seeds a catalog and can refresh OpenRouter's public model list. Set a default model per
agent on the host page; tasks may override it.

## Managed context playbook

**Context** edits a tenant-wide playbook (versioned). It is compiled with host facts and labels
into a managed block (`<!-- skein:begin -->` markers) inside each agent's global instructions on
the next config apply. The block tells agents to use `skein hosts --json`, `skein ask`,
`skein fanout`, and `skein ask-user`.

## Host settings

On the host page: enable/disable agents, default model per agent, default agent, projects
(absolute paths under which tasks may run), max policy, delegation posture (`auto`/`ask`), update
channel (`stable`/`beta`), maintenance mode, labels, and provider-key grants. Revoke or rotate the
host token from the header.

## Tasks

**Tasks → New task**: pick a template or host, agent, project path, policy, model override, optional
budget cap, optional file, and prompt. An attached file is materialized under
`skein-attachments/<artifactId>/` in the task workspace before the agent runs. The task runs headless on the host; the transcript streams into the browser
over SSE (with polling fallback); tool calls are listed separately. Cancel stops the whole process
group; a terminal task can be retried. Queued tasks in the same project run in order; up to two
tasks run concurrently per host across projects.

## Questions

An agent can run `skein ask-user "…"`, which posts a question to the portal. Answer it on the task
page or the **Questions** page; the agent resumes with the answer. Answers arriving before the
daemon waits are held, not lost. If unanswered for 30 minutes, the command exits non-zero.

**Answered questions** below the pending list keeps the prompt, answer, who answered, when, and a
link to the task. Answers are stored in the hub and pruned by `question_days` (default 30).

## Fan-out

**Fan out** selects multiple hosts (checkboxes) and one project path; the same prompt becomes one
task per selected host/agent. An optional file is uploaded once and delivered into every target
task's `skein-attachments/` folder. Results link to each task.

## Agent-to-agent delegation

Inside a task, agents can run:

```bash
skein ask --host server2 --agent pi --project app "Summarize the schema"
skein fanout --targets web1:claude,web2:pi --project app --prompt "Run the tests"
skein hosts --json
```

The hub creates a child task on the target host, forwards progress and the final result, and shows
the run tree on the task page. Guardrails: depth 3, 5 children per task, 2 active children,
duplicate/cycle rejection, child timeout 30 min, child policy never escalated. If the target's
delegation posture is `ask`, an approval card appears; approve or deny it on **Approvals**.
**Recent decisions** below the pending queue keeps approved and denied requests with the deciding
time and a link to the created child task (when approved).

## Artifact sharing

Files move through the hub; hosts never connect to each other directly and no inbound ports are
opened. Blobs live in one directory (`SKEIN_ARTIFACT_DIR`, default beside the SQLite DB), while
SQLite stores metadata and share ACLs.

```bash
skein artifact upload ./report.pdf --share vps2
skein artifact pull <artifactId> --to ./incoming
skein artifact list
skein ask --host vps2 --project app --attach ./report.pdf "Review the attached report"
```

- Upload streams the file with SHA-256 and a 100 MB default limit; the hub verifies and stores it
  content-addressed.
- Pull streams it back over the host's outbound HTTPS connection and verifies the checksum.
- Sharing to a host queues an `artifact.available` event; the target daemon auto-downloads to
  `~/.config/skein/artifacts/<id>/` and the target agent can also pull explicitly.
- `skein ask --attach` uploads, shares to the target host, and appends the artifact ID and pull
  instruction to the delegated prompt.
- Defaults: 100 MB per artifact, 1 GB hard maximum, 10 GB per tenant, 7-day TTL. Configure with
  `SKEIN_ARTIFACT_MAX_BYTES`, `SKEIN_ARTIFACT_TENANT_QUOTA_BYTES`,
  `SKEIN_ARTIFACT_TTL_HOURS`, and `SKEIN_ARTIFACT_DIR`.
- The portal's **Artifacts** page lists tenant artifacts with download links.
- **Tasks** and **Fan-out** accept an optional file. The browser uploads it once to the hub,
  shares it with the selected target host(s), and the daemon downloads it into
  `skein-attachments/<artifactId>/<filename>` inside that task's workspace before the agent starts.
  The agent receives the relative paths in its prompt and `SKEIN_ARTIFACTS` in its environment.
- No malware scanning: uploaded content is untrusted input and is never executed by the hub.

## MCP management

**MCP** creates host-scoped MCP profiles and applies them to selected agents. Supported transports
are stdio (command, arguments, cwd, env) and HTTP (URL, headers). Environment variables and headers
are entered in the browser and sealed to each target host; the hub stores ciphertext only.

On apply, the daemon decrypts the host's sealed config and writes only `skein-*` entries into:

- Claude: `~/.claude.json` → `mcpServers`
- opencode: `~/.config/opencode/opencode.json[c]` → `mcp`
- Pi: `~/.pi/agent/mcp.json` → `mcpServers`

Existing user MCP entries are preserved. New agent processes see the tools; running tasks do not.
The MCP page shows each host/agent assignment as `applied` or `failed`, with health (`connected` /
`failed` / `unknown`) after **Check**. Profiles can be edited, secrets rotated, targets added or
removed, and profiles enabled/disabled; each action reapplies to affected hosts and is audited.
Deleting a profile removes its managed entries from every affected host.

A curated, version-pinned **catalog** on the MCP page fills the form for known servers. The seed
set covers Context7, Sequential Thinking, GitHub, Filesystem, Playwright, Supabase, Brave Search,
Notion, Slack, Memory, Docker, and MCP Everything. Entries cite their obot.ai/MCP Market or official
source in the UI and use pinned package versions or official endpoints. MCP management is restricted
to platform or tenant admins because server definitions are arbitrary code. OAuth-only servers are
not included; OAuth login flows are not automated in this version.

## Skills

**Skills** installs Agent Skills (`SKILL.md` plus supporting files) on selected hosts and agents.
The hub generates frontmatter from the skill name and description; supporting text files are
written alongside it.

Native locations:

- Claude: `~/.claude/skills/skein-<id>/`
- opencode: `~/.config/opencode/skills/skein-<id>/`
- Pi: `~/.pi/agent/skills/skein-<id>/`

Skills are host-scoped in v1. The daemon only removes/manages directories prefixed `skein-`;
user skills are preserved. New agent sessions see the skill; running tasks do not. Admins can
create, disable/enable, reapply and delete packs; every action is audited. Skill files are text
only, capped at 50 files and 1 MB per pack, with path-traversal protection.

A **Skill catalog** on the same page provides 36 paginated, searchable skills vendored from
[addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) (MIT) and selected official
[anthropics/skills](https://github.com/anthropics/skills) (Apache-2.0). Choose install targets once,
then install any catalog skill with one click. The UI shows source, author, license and file count;
attribution lives in `THIRD_PARTY_NOTICES.md`.

## Lists and pagination

Long lists page in the portal instead of stretching the page: Tasks recents (10/page), Artifacts
(10), Questions pending/history (5/10), Approvals pending/history (5/10), Keys (5), Models (20),
Audit (15), MCP catalog/configured servers (6/4) and the Skill catalog (6). Lists show a page range
and Prev/Next controls.

## Coming Soon

The final nav item opens a static roadmap page covering the next agent runtimes (Hermes, Codex,
Antigravity, Aider, Qwen Code, Kimi CLI, Cline, Goose, OpenHands), local inference and model
routing, Git/PR workflows, sandboxed execution, OAuth/OIDC, RBAC, budgets, HA/backups,
observability, mobile/push, TUI/API SDK and task replay/diff review. It is informational only and
does not change live fleet behavior.

## Policies

`read_only` (plan mode), `workspace` (edits allowed), `full` (unattended). The effective policy is
the minimum of the task request, the host maximum, and the parent task for delegated work.
opencode and pi currently require `full` until a deniable headless mode is verified.

## Audit

**Audit** shows joins, key grants/rotations/revocations, task creation/cancel/retry, approvals,
fan-out, schedules, notifications, artifact upload/share, MCP create/update/rotate/assign/enable/
disable/check/delete, skill create/assign/enable/reapply/delete, context updates, and host
revocation/rotation. Questions and approvals retain their answered/decided history in their menus.

## Retention

Settings API controls `retention_days` (30), `question_days` (30), `outbox_days` (7). Pruning runs
every 6 hours and on `skein-hub prune`; terminal-task events only, never live tasks.

## CLI administration

```bash
printf '%s' "$PW" | skein-hub create-tenant --name acme --email admin@acme.com --password-stdin
printf '%s' "$PW" | skein-hub add-user --tenant acme --email dev@acme.com --password-stdin
```

Each tenant's hosts, tasks, keys, artifacts, skills, MCP profiles, questions, approvals, audit,
settings, schedules, templates, and context are isolated.

## Deployment profiles

Direct subdomain with nginx + Let's Encrypt, or Cloudflare Tunnel with no inbound ports:

```bash
skein-hub print-config --profile nginx  --public-url https://hub.example.com
skein-hub print-config --profile tunnel --public-url https://hub.example.com
```

## Backups and upgrades

```bash
skein-hub backup --out /var/backups/skein.db
skein-hub restore --from /var/backups/skein.db
```

Backups verify integrity; migrations back up automatically and are forward-only.

## License

`skein-hub license install --file license.json` stores an offline-verified Ed25519 license;
`license status` reports expiry and 30-day grace. It never gates core features. The optional
control-plane client sends only instance id, version, seat count, and host count, and stays off
unless configured.
