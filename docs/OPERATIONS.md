# Skein Operations

The backup, restore and upgrade procedures below apply to whichever hub instance you operate.

## Backups

SQLite is the only stateful store. Take an online backup at any time:

```bash
skein-hub backup --out /var/backups/skein-$(date +%F).db
```

Backups run `VACUUM INTO`-equivalent online copying and verify `integrity_check` before
reporting success. Schedule one with cron, for example hourly:

```
0 * * * *  skein-hub backup --out /var/backups/skein-$(date +%F_%H).db
```

Retain at least 7 daily and 4 weekly copies. Provider keys are sealed ciphertext in the
database; a backup is still sensitive — store it encrypted (LUKS volume or age).

## Account deletion and backups

A confirmed workspace deletion blocks access immediately and purges the tenant after seven days.
The purge removes tenant-scoped rows and unreferenced artifact blobs, and leaves one audit
tombstone with no PII. It does **not** rewrite backups that already exist. If you promise
erasure, keep the backup retention window short (the recommended 7 daily / 4 weekly copies age
out on their own) and document that window. Restoring an old backup can bring deleted data back;
delete or rotate those backups deliberately after a deletion request.

## Restore

```bash
systemctl stop skein-hub
skein-hub restore --from /var/backups/skein-2026-11-21.db
systemctl start skein-hub
curl -fsS https://hub.example.com/readyz
```

`restore` keeps the previous database as `<db>.pre-restore` and removes stale WAL/SHM
sidecars.

## Upgrades

1. Stop the hub (`systemctl stop skein-hub`).
2. Take a backup (step 1 above) — migrations also auto-back up a non-empty database
   before applying pending migrations, to `<db>.bak-<timestamp>`.
3. Replace the `skein-hub` binary (installer or package).
4. Start the hub. Migrations run forward on boot; `/readyz` reports the schema version.
5. Verify the portal loads and hosts reconnect within one heartbeat (25 s).

Migrations are forward-only. To roll back, restore the backup and run the matching
older binary.

## Host upgrades

Updating the hub does **not** update the hosts. Each host updates itself:

```bash
skein update --check          # compare with the hub
skein update --restart        # download, verify, install, restart the user service
```

Or re-run the installer. The portal's **Update host** button queues the same update on the host's
stable/beta ring through the host channel. Hosts report their CLI version on connect; Fleet and the
host page flag **Update available** when the hub has a newer release. `skein update --restart`
uses `systemctl --user restart skein-daemon` on Linux and a graceful launchd
`bootout`/`bootstrap` on macOS (so running tasks cancel and drain). If the daemon runs without a
service unit, restart it
manually after updating. Service files written by an older release point at a versioned bundle; run
`skein install-service` once after upgrading to move them to the stable launcher.

## Skills

Skills are managed from **Skills**. The built-in catalog is paginated and one-click installable; use
it or create a custom SKILL.md pack. Apply writes `SKILL.md` and supporting files into the agent's
native global skills folder and removes managed `skein-*` folders that are disabled, unassigned or
deleted. New tasks pick up skills; running tasks do not. Skill packs are text-only and capped at
50 files / 1 MB, so they stay lightweight alongside code and artifacts. The built-in catalog
contains 36 vendored skills and is paginated/searchable; installing a catalog item uses the same
admin-only, audited apply path as a custom skill.

## MCP

Manage MCP profiles under **MCP**. Apply results are written into the agents' native config files;
new tasks see the tools, running tasks do not. If a host is offline, the apply waits for reconnect.
Profiles can be edited, secrets rotated, targets changed, and servers disabled; **Check** runs each
native `mcp list` command and records connected/failed health. Deleting a profile or removing a
target removes only managed `skein-*` entries. MCP env/headers are sealed per host and, like provider
keys, necessarily become plaintext in the host's agent config. Management is platform/tenant-admin
only.

## Artifacts

Artifacts are stored outside SQLite in `SKEIN_ARTIFACT_DIR` (default `<db-dir>/artifacts`; the
one-line installer uses `/var/lib/skein/artifacts`). The directory contains `blobs/` and `tmp/`.
A database backup alone is **not** a complete artifact backup — back up the artifact directory too:

```bash
tar -C /var/lib/skein -czf /var/backups/skein-artifacts-$(date +%F).tar.gz artifacts
```

Restore both the database and artifact directory together. Expired artifacts are removed every
minute, including their blob when no other artifact references the same SHA-256. Task attachments
are copied into each task workspace under `skein-attachments/<artifactId>/`; they do not replace
the hub copy and remain subject to the artifact TTL. Defaults are
100 MB per artifact, 1 GB hard max, 10 GB per tenant, and a 7-day TTL. The hub does not scan
uploaded files; treat artifacts as untrusted input.

## Key and grant expiry

Provider keys may have an optional `expires_at`. The hub rejects an expiry in the past at creation,
skips expired keys when replaying grants, and every minute revokes grants whose key has expired,
enqueuing `key.revoke` so the host removes the credential. Expiring keys are counted on **Home**
within 30 days and shown with the date on **Keys**; rotate before the expiry.

## Notifications and schedules

Configure notification channels under **Notifications**; the test button confirms delivery. Private
and loopback destinations are intentionally rejected. Schedules under **Schedules** can be paused
or run manually; recurring runs appear as tasks with origin `schedule`. Webhook schedules show their
bearer token once at creation.

## Retention

`GET/PUT /api/v1/settings` controls `retention_days` (transcripts, default 30),
`question_days` (default 30) and `outbox_days` (default 7). Pruning runs every 6 hours
and never removes events for non-terminal tasks. Answered questions and their answers remain
visible on **Questions** until the question retention window expires.
