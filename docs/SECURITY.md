# Security Model

## Assets

- Provider API keys (OpenRouter, OpenCode Go).
- Host tokens, device-login codes (15 min TTL, single use), and join codes.
- Agent installs run admin-configured shell commands on hosts. They are confirmed in the portal,
  scoped to the tenant's **Toolchains** settings, and recorded in the audit log.
- Task transcripts, which contain source code and may contain secrets.
- The ability to run code on every joined host.

## Key custody

Keys are entered in the browser and **sealed to each host's X25519 public key** before the
request is sent. The hub stores ciphertext and fingerprints only; it cannot decrypt provider
keys. The daemon decrypts a grant locally and writes it into the agent's own config files
(mode 0600).

Trust on first use: every host's public-key fingerprint is shown by `skein status` and in the
portal; the first grant requires the user to confirm the fingerprint. After confirmation, a
compromised hub cannot substitute keys for future grants.

Known limitation inherent to push-key mode: a compromised host exposes the provider key. Rotate
keys in the portal if that happens.

Provider keys may carry an expiry. Past expiries are rejected at creation; grant replay skips expired
keys; a periodic sweep revokes expired grants and emits `key.revoke` so the daemon removes them.

## Hosted accounts

- Public signup is disabled unless `SIGNUP_ENABLED=1` and Resend is configured. An account is
  created only after the email code is verified; the code is stored as an HMAC hash, expires in
  10 minutes, allows five attempts, and is single-use.
- Signup, resend and verification endpoints are rate-limited per IP/email. Resend delivery uses
  the configured `MAIL_FROM`; no inbox is required.
- Signup rejects disposable/throwaway email domains, matching both the domain and its subdomains.
  The list combines an in-repo override list with the `disposable-email-domains-js` dataset.
- Sessions are rejected when the tenant is suspended or pending deletion, or when the user's
  email is not verified. Platform admins bypass the tenant-status check so they can reactivate
  a tenant.
- Host tokens are checked against tenant status on every request and websocket attach.
- Account deletion requires the current password plus a confirmation link sent to the account
  email. Tenant-admin deletion revokes every host token and closes live sockets immediately;
  the data purge follows after a 7-day grace period. Cancelling with the emailed token returns
  the tenant to active.
- Suspension closes live host sockets, marks hosts offline, cancels active tasks and expires
  pending questions. Data is retained for reactivation.

## Hosts and channels

- Hosts authenticate with a bearer token stored hashed server-side.
- Revoking a host invalidates its token, closes its live socket, and cancels its active tasks.
- Rotating a token invalidates the old token immediately.
- Only outbound TLS is required; no inbound ports.

## Device login

- `skein login` starts a device authorization; the daemon prints a one-time user code and a
  verification URL. The hub stores only the SHA-256 hash of the code.
- Approval requires a platform or tenant admin. There is no global pending list: the admin enters
  the code from the host terminal on **Devices**, so one tenant cannot discover another tenant's
  pending devices.
- The user code is a bearer capability during its 15-minute window; treat it as a secret.
- Codes are single-use and rate-limited. Expired sessions and abandoned approvals are swept,
  including the placeholder host row.
- The host token is generated on the first poll after approval and stored only as a hash. An
  approved-but-never-polled session therefore contains no usable plaintext token.

## Portal

- Passwords are hashed with Argon2id; login attempts are rate-limited (bounded maps).
- Session cookies are HMAC-signed with `SESSION_SECRET`; HttpOnly, SameSite=Lax, Secure on HTTPS.
- CSRF: double-submit token plus Origin check on state-changing API calls (enabled by
  `loadHubConfig`, disabled only when tests opt out).
- Optional TOTP enrollment (`/auth/totp/setup`, `/auth/totp/enable`); login requires a code once
  enabled. Enrollment returns ten single-use recovery codes, stored as SHA-256 hashes; a used code
  cannot be reused.
- Security headers: CSP `default-src 'self'`, `frame-ancestors 'none'`, nosniff, no-referrer,
  HSTS on HTTPS.
- The portal is effectively a remote-code-execution console within host policy limits — treat
  admin access accordingly.

## Tasks and delegation

- Tasks are scoped to registered project roots; paths escaping a root are rejected at the hub
  and re-validated by the daemon.
- Policies (`read_only`, `workspace`, `full`) are clamped by host maximum and parent policy.
- opencode and pi fail closed for policies they cannot enforce headlessly (only `full` runs
  unattended until verified).
- Delegation: depth ≤ 3, ≤ 5 children per task, ≤ 2 active children, duplicate delegate IDs
  rejected, cycles rejected, target must be an online, unrevoked host in the same tenant.
- Agents run in their own process group and are killed as a group on cancel/timeout.
- Secret material is redacted from adapter error reports.
- Approvals retain decided status, decider, timestamp, and child task for the history view; the API
  scopes both pending and history rows to the caller's tenant.

## Skills

- Skill management is restricted to platform/tenant admins.
- Skill packs are instructions and optional scripts; agents may follow or execute them. Treat
  third-party skills as trusted code.
- Skill writes are confined to `skein-*` directories in each agent's native global skills path;
  user-owned skills are preserved.
- File paths are validated against traversal/absolute paths; files are written `0600` and
  directories `0700`. Supporting files are text-only with a 1 MB per-pack cap.
- Do not put secrets in skill packs; use MCP/provider credential grants instead.
- Catalog content is vendored from addyosmani/agent-skills (MIT) and anthropics/skills
  (Apache-2.0) with source/license metadata. Review third-party skills before installation;
  catalog inclusion is not a security endorsement.

## MCP servers

- MCP env/headers are sealed in the browser to each target host; the hub stores ciphertext only.
- The daemon writes native agent configs with mode 0600 and only mutates managed `skein-*` entries.
- MCP commands run with the host agent's user privileges and are not sandboxed. Treat MCP profiles
  as trusted code; MCP APIs are restricted to platform/tenant admins.
- Catalog entries are curated from the obot.ai top-15 list, the MCP Market leaderboard, and official
  sources; package versions/endpoints are pinned. Do not treat the catalog as a malware scanner;
  review a server and its package supply chain before assigning it.
- Secrets do not appear in task events, MCP reports, or audit details. Native MCP config files
  necessarily contain the resolved values.
- OAuth MCP login is not automated; static tokens/headers can be sealed, browser OAuth remains a
  host-side flow.

## Artifacts

- Uploads and downloads require a host bearer token; a host can read only its own artifacts or
  artifacts shared to it, scoped to the same tenant.
- The portal can list and download only artifacts in the signed-in user's tenant.
- Names are reduced to a safe basename; clients verify the SHA-256 supplied by the hub.
- The hub stores artifact bytes as-is and does not execute or scan them. Recipients must treat
  artifact content as untrusted input.
- Artifacts expire (default 7 days); expired rows and unreferenced blobs are swept every minute.
- Sharing is explicit and audited; it is not gated by delegation approval in this version.
- Portal uploads are session-authenticated and CSRF-checked; task/fanout attachment IDs are
  verified against the target host before the task is created.

## Notifications

- Notification destinations accept only `http`/`https`.
- Hostnames are resolved and every address checked; localhost, loopback, private, link-local, CGNAT,
  multicast/reserved, metadata ranges, and IPv4-mapped/compatible IPv6 forms are rejected.
- Delivery uses the already-validated address (DNS-pinned) and does not follow redirects.
- Telegram bot tokens are masked in GET and PUT responses and are never returned in clear.
- Notification payloads contain task prompts and titles; treat the destination as sensitive.

## Audit

Joins, key grants/rotations/revocations, task creation/cancel/retry, approvals, fan-out, schedules,
notifications, artifact upload/sharing, MCP lifecycle/health, skill lifecycle, context updates and
host revocation/rotation are recorded in `audit_log` and shown on the Audit page. Approval and
question decisions retain their decided/answered history, scoped to the tenant.

## License and control plane

The license is verified offline (Ed25519) and is advisory: it never blocks core features, with
a 30-day grace after expiry. The optional control-plane client sends only instance id, version,
seat count, and host count; it is disabled unless `SKEIN_CONTROL_PLANE_URL` is set.

## Reporting

Report vulnerabilities privately to the maintainer before public disclosure.
