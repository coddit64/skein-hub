<p align="center">
  <img src="docs/images/01-the-skein.png" alt="Skein — one hub, threads to every host, one live green signal" width="100%">
</p>

<h1 align="center">Skein</h1>

<p align="center">
  <a href="docs/DEPLOY.md"><strong>Self-host it → read the deploy guide</strong></a>
</p>

<p align="center">
  <strong>One control plane for every AI coding agent you run.</strong><br>
  Claude Code · opencode · pi — across machines, networks, and time zones.
</p>

<p align="center">
  <a href="docs/DEPLOY.md"><img alt="self-hosted" src="https://img.shields.io/badge/self--hosted-yes-43c07a?labelColor=171a21"></a>
  <a href="docs/DEVELOPER_GUIDE.md"><img alt="tests" src="https://img.shields.io/badge/tests-vitest-43c07a?labelColor=171a21"></a>
  <img alt="node" src="https://img.shields.io/badge/node-22-7c9cff?labelColor=171a21">
  <img alt="linux and macOS" src="https://img.shields.io/badge/linux%20%2B%20macOS-supported-7c9cff?labelColor=171a21">
  <img alt="auth" src="https://img.shields.io/badge/keys-sealed%20per%20host-e8ebf0?labelColor=171a21">
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-Apache--2.0-43c07a?labelColor=171a21"></a>
</p>

<p align="center">
  <a href="#getting-started">Getting started</a> ·
  <a href="docs/FEATURES.md">Features</a> ·
  <a href="docs/DEPLOY.md">Deploy</a> ·
  <a href="docs/SECURITY.md">Security</a> ·
  <a href="docs/DEVELOPER_GUIDE.md">Build it</a>
</p>

---

## Your agents are scattered. Your control plane shouldn't be.

You run Claude Code on one server, opencode on another, pi somewhere else. Each has its own copy of an
API key. None of them knows the others exist. When a task on `server1` needs data from `server2`, you
open a second terminal and copy-paste like it's 2009.

**Skein changes that.** One hub. One portal. Every host dials out to it — no SSH, no VPN, no inbound
ports. Provider keys are entered once and sealed to each machine, so the hub never holds them in the
clear. Tasks run from the browser, stream back live, ask you questions mid-flight, and agents can hand
work to each other across hosts.

<p align="center">
  <img src="docs/images/02-the-fleet.png" alt="The Skein portal: hosts, agent chips, a live task stream, and a delegation toast" width="100%">
  <br><sub><em>The portal is the product: fleet, agents, live tasks, delegation — one screen.</em></sub>
</p>

## What you get

| | |
|---|---|
| 🏠 **Control room** | Fleet health, active tasks, open questions, audit activity, a weekly task chart and a "needs attention" queue — every widget links into the relevant page. |
| 🛰 **Fleet view** | Host cards with online/offline, OS/arch, agent tiles and versions, labels and an open-host action; search plus status, multi-agent and labels filters. Friendly names appear everywhere as `Thanos (server1)`. |
| 🔐 **Central key custody** | OpenRouter, OpenCode Go and OpenCode Zen keys sealed in your browser to each host's public key. TOFU fingerprint confirmation, rotation, revocation and optional expiry. The hub stores ciphertext only. |
| 📥 **Task inbox** | Pick a host and agent, override the model, set a budget, attach a file, watch the live transcript, retry, answer questions, and cancel the whole process group. |
| 🧵 **Fan-out** | One prompt to many host/agent pairs. Per-target results. |
| 🤝 **Agent-to-agent delegation** | `skein ask` / `skein fanout` from inside a task. Depth, budget, cycle, and policy caps; optional portal approvals with a decision history. |
| ⏱ **Schedules & webhooks** | Recurring tasks plus token-authenticated webhook triggers. |
| 🔔 **Notifications** | Questions, approvals, and failures to a webhook, Slack, or Telegram. |
| 💵 **Usage cockpit** | Reported tokens and cost per task, host, and agent, with per-task budgets. |
| 🗺 **Coming soon** | A visual roadmap for Hermes, Codex, Antigravity, Aider, Qwen, Kimi, Cline, Goose, OpenHands, local inference, Git workflows, sandboxing and enterprise controls. |
| ✅ **Approvals & history** | Pending cross-host requests up front, plus recent approved/denied decisions with the child task link. |
| 📚 **Skills** | Admin-managed Agent Skills for Claude, opencode and Pi plus a paginated 36-skill catalog with one-click install, generated `SKILL.md`, supporting files, targeting and cleanup. |
| 🧷 **MCP management** | Admin-managed stdio/HTTP MCP profiles on selected hosts/agents; sealed env/headers, edit/rotate/reassign, health checks, and a curated 12-entry pinned catalog sourced from top-MCP lists. |
| 📦 **Artifacts** | Upload from the portal, Tasks or Fan-out and deliver into each target's task workspace; also host→host and agent→agent over outbound HTTPS. Checksummed, quota-limited, TTL-cleaned, one hub directory. |
| 💬 **Questions & history** | Answer blocking `skein ask-user` questions from the menu; answered questions keep the answer, time, and task link. |
| 🗂 **Templates** | Save reusable host/agent/path/policy/prompt presets and prefill the task form. |
| 🎛 **Ops controls** | Per-host stable/beta update rings, maintenance mode, key-expiry warnings and auto-revoke, TOTP recovery codes. |
| 🧩 **Agent installs** | Detect what's present per host, and install missing CLIs from the portal using tenant-configured, audited commands. |
| 🧠 **Managed context** | A portal-editable playbook compiled into each agent's instructions — including how to discover and call its peers. |
| 🛡 **Hardened by default** | HMAC-signed sessions, CSRF + origin checks, CSP/HSTS, optional TOTP, per-host token rotation, tenant isolation, audit log. |
| 👤 **Account** | Signed-in user details, active sessions, and a password change that signs out every other session. |
| 🪪 **Hosted accounts** | Email-verified public signup, self-service workspace deletion with a 7-day grace period, and platform-admin tenant suspension. |
| 📄 **Pagination** | Long task, artifact, question, approval, key, model, audit, MCP and skill-catalog lists page instead of stretching the screen. |
| 🧰 **Operable** | One-line host install and one-line prebuilt hub install, systemd units, nginx or Cloudflare Tunnel profiles, SQLite backups, retention pruning, offline license stub. |

## The portal

<p align="center">
  <img src="docs/images/dashboard.png" alt="Skein control room: fleet health, active tasks, task activity chart, needs-attention queue, recent tasks and audit activity" width="100%">
  <br><sub><em>Control room: the daily answers in one screen — click any card, host, queue item or task to jump to it.</em></sub>
</p>

The portal opens on the **control room**, not a settings page: who is online, what is running, what is blocked, and
what needs a decision. It opens in dark by default and switches to light from the sidebar or login screen.
The public product page lives at `/`, sign-in is at `/login`, and the authenticated app lives at `/console`.
Every screen uses the same icon language for hosts, operating systems, architectures, agents and
statuses, so the same shape means the same thing everywhere.

## How it works

```text
        you (browser)
             │ HTTPS
             ▼
    ┌──────────────────────────────┐
    │  Skein hub (your VPS)        │   portal · API · relay · SQLite
    │  sealed key blobs · tasks    │   WSS  ⇄  HTTPS long-poll
    └───────▲────────▲────────▲────┘
            │        │        │        outbound 443 only
      server1     server2   server3
      opencode     claude     pi
         │           │        │
         └───────────┴────────┘
        agents delegate to each other
        through the hub — never host-to-host
```

No SSH between hosts. No inbound ports. Hosts reconnect automatically, replay missed work by cursor,
and keep running the same agents you already use.

## Getting started

Skein is self-hosted: run one hub on a Linux box with a domain, then join each machine that runs
your agents. The examples below use `hub.example.com`; replace it with your own hostname.

**Hub** — on any Linux box with a domain, either from source:

```bash
git clone https://github.com/coddit64/skein-hub.git && cd skein-hub
npm install && npm run build
# full systemd + nginx/Cloudflare walkthrough: docs/DEPLOY.md
```

or from a prebuilt, architecture-specific bundle (see `docs/DEPLOY.md`):

```bash
curl -fsSL https://your-host/install-hub.sh | sudo bash -s -- \
  --bundle https://your-host/skein-hub-0.5.0-linux-x64.tar.gz \
  --public-url https://hub.example.com
```

**Host** — on every Linux or macOS machine joined to your hub:

```bash
curl -fsSL https://hub.example.com/install.sh | bash -s --
# enter the code it prints under Devices (admin required); the service is installed automatically

skein setup        # detect Claude Code / opencode / pi, choose defaults
```

The installer served by the hub already points at that hub, so no flags are needed. It starts the
device login automatically (a platform or tenant admin enters the code under **Devices**), then
installs the daemon service once login succeeds. Use `--no-login` or `--no-service` for scripted installs, or
`--code ABCD-1234` / `skein login --code` for a join code.

On Linux it adds `~/.local/bin` to PATH in `~/.profile` and `~/.bashrc`; on macOS it uses
`~/.zshrc` and `~/.zprofile`, installs a private Node 22 (no Homebrew required), and runs the
daemon as a launchd LaunchAgent. The PATH entry is written even when `~/.local/bin` is already on
the installing shell's PATH. The installer cannot reload the parent shell, so it prints the
command to run (`exec bash -l` / `exec zsh -l`, or reconnect). Then open the portal at
`https://hub.example.com`, add your provider key, and run your first task.

To update a host later, run `skein update --check`, then `skein update --restart` (or use
**Update host** on the portal's host page). Updating the hub does not update the hosts.

Full walkthrough: [docs/DEPLOY.md](docs/DEPLOY.md).

<p align="center">
  <img src="docs/images/03-the-loom.png" alt="Skein editorial brand: one periwinkle thread, one live green strand" width="100%">
</p>

## Security, on purpose

- **Keys never land on the hub in plaintext.** The browser seals each key to a host's X25519 key;
  the hub relays ciphertext and a fingerprint. First grant requires a fingerprint you can verify with
  `skein status`.
- **Portal access is code execution** — within host policy (`read_only` / `workspace` / `full`) and
  registered project paths. Sessions are signed, CSRF-checked, rate-limited, optional TOTP.
- **Hosts are revocable.** Revoking a token closes the socket immediately and cancels its tasks;
  rotation invalidates the old token.
- **Device joins are admin-approved and code-based.** The host prints a one-time code; a platform
  or tenant admin enters it under **Devices**. There is no cross-tenant pending list, and host
  tokens are stored hashed.
- **Everything is audited.** Joins, key grants, tasks, approvals, fan-out, policy changes.
- **No telemetry by default.** The optional control-plane client is disabled unless
  `SKEIN_CONTROL_PLANE_URL` is set, and then sends only instance id, version, seat count and host
  count.

Read the full model: [docs/SECURITY.md](docs/SECURITY.md).

## Documentation

| Document | What's inside |
|---|---|
| [Deployment](docs/DEPLOY.md) | VPS setup, nginx and Cloudflare Tunnel, first host, install |
| [Operations](docs/OPERATIONS.md) | Backups, restore, upgrades, retention |
| [Security](docs/SECURITY.md) | Threat model, key custody, hardening, audit |
| [Features](docs/FEATURES.md) | Every feature and how to use it |
| [Developer guide](docs/DEVELOPER_GUIDE.md) | Repo layout, local dev, adding an adapter, env vars |
| [Release](docs/RELEASE.md) | Build, checksums, signing, publishing |
| [Third-party notices](THIRD_PARTY_NOTICES.md) | Vendored skill catalog sources and licenses |

## Development

```bash
npm install
npm test            # vitest, all packages
npm run typecheck
npm run build       # dist/skein, dist/skein-hub, dist/install.sh, dist/web
bash scripts/e2e/docker-e2e.sh   # real hub + two fresh containers
```

The Docker E2E installs two containers through the served installer, starts their daemons, injects a
sealed key, runs a task, and delegates across hosts.

## Status

M0–M5 plus the operations layer are implemented and tested: join, sealed keys, adapters, tasks,
questions, fan-out, delegation, installer, macOS host support (private Node + launchd),
systemd/nginx/Cloudflare profiles, backups, auth
hardening, retention, playbook, tenancy, license stub, artifacts, schedules, notifications, usage,
templates, update rings, maintenance, key expiry, recovery codes, approvals/questions history,
admin-managed MCP, skills with a 36-skill catalog, Fleet filters, pagination and the Coming Soon
roadmap. Real-provider smoke tests and hardware verification remain manual where noted in the
documentation.

## License

Skein is licensed under [Apache-2.0](LICENSE), copyright 2026 CODDIT64 (see [NOTICE](NOTICE)).
Vendored skill catalog content retains its own licenses — see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `licenses/`.

License verification is an offline, advisory stub: `packages/hub/src/services/license.ts` ships a
placeholder vendor public key, so license status reports “not configured” until a vendor key is
installed. It never blocks core features.
