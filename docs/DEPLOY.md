# Deploying Skein

Skein is self-hosted: one hub on a VPS (or any always-on machine) and one daemon per agent host.
Hosts only make outbound HTTPS connections; no inbound ports or SSH are required.

This guide covers running your own hub. The hub serves its own portal and installer at the domain
you configure in `PUBLIC_URL`, so every deployment is independent. See
[Getting started](../README.md#getting-started) for the short version.

## Hub prerequisites

- Linux with systemd, Node 22 until prebuilt bundles are the release path.
- A domain (for example `hub.example.com`).
- Ports 80/443 if using the direct profile; no inbound ports with Cloudflare Tunnel.
- SQLite is built in; no database server is needed.

## Native hub install

```bash
sudo useradd --system --home /var/lib/skein --shell /usr/sbin/nologin skein
sudo mkdir -p /etc/skein /var/lib/skein
sudo tee /etc/skein/hub.env >/dev/null <<'EOF'
PUBLIC_URL=https://hub.example.com
SESSION_SECRET=<32+ random characters>
SKEIN_DB_PATH=/var/lib/skein/skein.db
# ADMIN_EMAIL / ADMIN_PASSWORD are only used on first boot
EOF
sudo chmod 600 /etc/skein/hub.env
sudo install -m 0755 dist/skein-hub /usr/local/bin/skein-hub
sudo cp deploy/systemd/skein-hub.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now skein-hub
curl -fsS https://hub.example.com/readyz
```

Create the first admin on a fresh database:

```bash
read -rsp 'Admin password: ' PW && echo
printf '%s' "$PW" | sudo -u skein env $(sudo grep -v '^#' /etc/skein/hub.env | xargs) \
  /usr/local/bin/skein-hub create-admin --email you@example.com --password-stdin
unset PW
```

The same `--password-stdin` (or `SKEIN_PASSWORD`) applies to `create-tenant` and `add-user`;
passwords are never accepted on the command line.

## Edge: direct subdomain (nginx)

Point an A/AAAA record at the VPS and install the rendered config:

```bash
skein-hub print-config --profile nginx --public-url https://hub.example.com \
  | sudo tee /etc/nginx/sites-available/skein.conf
sudo ln -s /etc/nginx/sites-available/skein.conf /etc/nginx/sites-enabled/
sudo certbot --nginx -d hub.example.com
sudo nginx -t && sudo systemctl reload nginx
```

## One-line hub install (prebuilt bundle)

Build a bundle on the target architecture with `npm run build:hub-bundle`, host
`dist-hub-bundle/skein-hub-<version>-linux-<arch>.tar.gz` plus `scripts/install-hub.sh`, then:

```bash
curl -fsSL https://your-host/install-hub.sh | sudo bash -s -- \
  --bundle https://your-host/skein-hub-0.5.0-linux-x64.tar.gz \
  --public-url https://hub.example.com
```

It installs a private Node 22 if needed, creates the `skein` system user, writes
`/etc/skein/hub.env`, and enables `skein-hub.service` on `127.0.0.1:8080`.

Artifacts default to `/var/lib/skein/artifacts`; it is covered by the unit's writable state
directory. Tune with `SKEIN_ARTIFACT_DIR`, `SKEIN_ARTIFACT_MAX_BYTES`,
`SKEIN_ARTIFACT_TENANT_QUOTA_BYTES`, and `SKEIN_ARTIFACT_TTL_HOURS`. Back up the artifact
directory alongside the SQLite database.

## Edge: Cloudflare Tunnel

```bash
skein-hub print-config --profile tunnel --public-url https://hub.example.com
# put the output at /etc/cloudflared/config.yml and set the tunnel token
sudo cloudflared service install <TOKEN>
```

The hub binds `127.0.0.1:8080`; no inbound ports are opened. Heartbeats every 25 s stay under
Cloudflare's ~100 s idle timeout.

## Public signup and email

Public signup is off unless the hub is configured for it. To run an instance with
email verification:

```bash
sudo install -m 0600 -o root -g root deploy/hub.env.example /etc/skein/hub.env
sudo nano /etc/skein/hub.env     # set RESEND_API_KEY, MAIL_FROM, SIGNUP_ENABLED=1
sudo systemctl restart skein-hub
```

Required values:

```bash
RESEND_API_KEY=re_...
MAIL_FROM=no-reply@example.com
SIGNUP_ENABLED=1
# optional
MAIL_REPLY_TO=support@example.com
```

Resend only needs a verified sending domain; you do **not** create an inbox for
`no-reply@`. Resend's free tier allows about 100 emails/day, and signup rate limits
apply. Add the DNS records Resend provides for your sending domain (DKIM and SPF), and a
DMARC TXT record such as `_dmarc.example.com`
(`v=DMARC1; p=none; rua=mailto:dmarc@example.com`) to improve inbox placement. Leave
`SIGNUP_ENABLED=0` on self-hosted installs and keep using `create-tenant` / `add-user`.

## Adding a host

```bash
curl -fsSL https://hub.example.com/install.sh | bash -s --
# enter the code it prints under Devices (admin required); the service is installed automatically
skein setup        # offers to install any missing agent CLIs
```

The installer starts the device login automatically and, after approval, installs the daemon
service. Use `--no-login` or `--no-service` for scripted installs; `--code ABCD-1234` joins with a
join code instead of the device flow. `skein setup` is still interactive because it chooses agents,
models and project paths.

The installer adds `$PREFIX/bin` to PATH idempotently: `~/.profile`, `~/.bashrc` and
`~/.bash_profile` on Linux; `~/.zshrc` and `~/.zprofile` on macOS. It writes the entry even when
the install shell already has `$PREFIX/bin` on PATH. It prints absolute-path next steps. Use
`--no-path` to skip the shell-file change. A child script cannot reload the parent shell, so the
current shell still needs `exec bash -l` on Linux or `exec zsh -l` on macOS (or a reconnect); the
absolute path works immediately.

The installer checks for Node 22; if it is missing it downloads the official Node 22 tarball,
verifies it against `SHASUMS256.txt`, installs it privately under `~/.local/lib/skein/node`, and
wraps `skein` to use it (`--no-node` skips this, `--node` forces it). On macOS it uses the
`darwin-arm64`/`darwin-x64` archive and verifies with `shasum -a 256`; Homebrew is not required.
Agent CLIs are offered by `skein setup`, using the install commands configured in the portal under
**Toolchains**.

Architecture: the host installer supports **x86_64 and arm64** on glibc Linux (Debian/Ubuntu,
Fedora/RHEL, Raspberry Pi OS 64-bit) and **arm64/x64** on macOS. It needs `bash`, `curl`, `tar`,
`gzip`, and either `sha256sum` (Linux) or `shasum` (macOS). 32-bit ARM (`armv7l`) and musl/Alpine
have no official Node 22 tarball in this path: install Node 22 manually and rerun with `--no-node`.
The hub itself stays Linux/systemd on x86_64 (or arm64 with a source install); its native
SQLite/Argon2 modules must be built for the hub's architecture.

**macOS hosts.** `skein install-service` writes
`~/Library/LaunchAgents/com.skein.daemon.plist`, loads it in the user domain first (GUI domain as a
fallback), and logs to `~/Library/Logs/skein/daemon.log` and `daemon.err.log`.
`launchctl print user/$(id -u)/com.skein.daemon` shows the state; `skein update --restart` uses a
graceful launchd `bootout`/`bootstrap` so running tasks cancel and drain. macOS may deny access to `~/Desktop`, `~/Documents`, and `~/Downloads`
until you grant Full Disk Access to the Node/daemon executable; use a normal project path or grant
it manually in System Settings → Privacy & Security. Only `skein` is installed on macOS, not
`skein-hub`.

A per-user LaunchAgent needs a logged-in user session; a truly headless Mac would need a
LaunchDaemon (not shipped). macOS may also block a launchd-managed process from reaching hosts on
the local network (`EHOSTUNREACH`) until Local Network permission is granted: the supported
production hub is on a public network, and the macOS E2E reaches a LAN hub through an SSH loopback
forward.

`skein login` starts a device authorization: it prints the portal URL, a one-time code, and the
host fingerprint. Approve it in the portal (**Devices**, or **Fleet → Add host** for a join code);
the CLI stores the host token as soon as you do. The installer bakes the hub URL — `--hub` is only
needed when running a saved or mirrored copy of the script, and `skein login --code` remains for
scripted installs. `skein logout` revokes the host at the hub and clears local state.

## Upgrades and backups

See [OPERATIONS.md](OPERATIONS.md).
