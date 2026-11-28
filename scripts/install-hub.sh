#!/usr/bin/env bash
# One-line hub install from a prebuilt, architecture-specific bundle.
#
# curl -fsSL https://example.com/install-hub.sh | sudo bash -s -- \
#   --bundle https://example.com/skein-hub-0.3.3-linux-x64.tar.gz \
#   --public-url https://hub.example.com
set -euo pipefail

PREFIX=/opt/skein
PORT=8080
PUBLIC_URL=""
BUNDLE=""
ADMIN_EMAIL="admin@example.com"
ADMIN_PASSWORD="${SKEIN_ADMIN_PASSWORD:-}"
SERVICE=1

while [ $# -gt 0 ]; do
  case "$1" in
    --bundle) BUNDLE="$2"; shift 2 ;;
    --prefix) PREFIX="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --public-url) PUBLIC_URL="$2"; shift 2 ;;
    --admin-email) ADMIN_EMAIL="$2"; shift 2 ;;
    --no-service) SERVICE=0; shift ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

[ "$(id -u)" = 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
[ -n "$BUNDLE" ] || { echo "--bundle is required" >&2; exit 2; }
[ -n "$PUBLIC_URL" ] || { echo "--public-url is required" >&2; exit 2; }
command -v curl >/dev/null || { echo "curl is required" >&2; exit 1; }
command -v systemctl >/dev/null || { echo "systemd is required" >&2; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

case "$(uname -m)" in
  x86_64|amd64) ARCH=x64 ;;
  aarch64|arm64) ARCH=arm64 ;;
  *) echo "unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac

if [ -f "$BUNDLE" ]; then
  cp "$BUNDLE" "$TMP/bundle.tar.gz"
else
  curl -fsSL "$BUNDLE" -o "$TMP/bundle.tar.gz"
  if curl -fsSL "$BUNDLE.sha256" -o "$TMP/bundle.sha256" 2>/dev/null; then
    ( cd "$TMP" && sed 's/ .*/ bundle.tar.gz/' bundle.sha256 | sha256sum -c - >/dev/null )
  fi
fi

NODE_BIN=""
if command -v node >/dev/null && [ "$(node -v | sed 's/^v//;s/\..*//')" -ge 22 ]; then
  NODE_BIN=$(command -v node)
else
  BASE="https://nodejs.org/dist/latest-v22.x"
  SUMS=$(curl -fsSL "$BASE/SHASUMS256.txt")
  TARBALL=$(printf '%s\n' "$SUMS" | awk -v a="$ARCH" '$2 ~ ("linux-" a "\\.tar\\.gz$") {print $2; exit}')
  HASH=$(printf '%s\n' "$SUMS" | awk -v a="$ARCH" '$2 ~ ("linux-" a "\\.tar\\.gz$") {print $1; exit}')
  [ -n "$TARBALL" ] && [ -n "$HASH" ] || { echo "no Node tarball for $ARCH" >&2; exit 1; }
  curl -fsSL "$BASE/$TARBALL" -o "$TMP/$TARBALL"
  printf '%s  %s\n' "$HASH" "$TMP/$TARBALL" | sha256sum -c - >/dev/null
  tar -xzf "$TMP/$TARBALL" -C "$TMP"
  mv "$TMP/${TARBALL%.tar.gz}" "$PREFIX-node"
  NODE_BIN="$PREFIX-node/bin/node"
fi

rm -rf "$PREFIX"
mkdir -p "$PREFIX"
tar -xzf "$TMP/bundle.tar.gz" -C "$TMP"
BUNDLE_DIR=$(find "$TMP" -maxdepth 1 -type d -name 'skein-hub-*' | head -1)
[ -n "$BUNDLE_DIR" ] || { echo "bundle has no skein-hub directory" >&2; exit 1; }
cp -a "$BUNDLE_DIR/." "$PREFIX/"

if [ -z "$ADMIN_PASSWORD" ]; then
  ADMIN_PASSWORD=$(openssl rand -base64 18 2>/dev/null || head -c 24 /dev/urandom | base64)
  echo "generated admin password: $ADMIN_PASSWORD"
fi

SESSION_SECRET=$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | base64)
mkdir -p /var/lib/skein /etc/skein
chown -R root:root "$PREFIX"
id -u skein >/dev/null 2>&1 || useradd --system --home /var/lib/skein --shell /usr/sbin/nologin skein
chown -R skein:skein /var/lib/skein

cat > /etc/skein/hub.env <<ENV
HOST=127.0.0.1
PORT=$PORT
PUBLIC_URL=$PUBLIC_URL
SESSION_SECRET=$SESSION_SECRET
SKEIN_DB_PATH=/var/lib/skein/skein.db
SKEIN_RELEASE_DIR=$PREFIX
ADMIN_EMAIL=$ADMIN_EMAIL
ADMIN_PASSWORD=$ADMIN_PASSWORD
ENV
chmod 600 /etc/skein/hub.env

if [ "$SERVICE" = 1 ]; then
  cat > /etc/systemd/system/skein-hub.service <<UNIT
[Unit]
Description=Skein hub
After=network.target

[Service]
Type=simple
User=skein
Group=skein
EnvironmentFile=/etc/skein/hub.env
ExecStart=$NODE_BIN $PREFIX/skein-hub serve
WorkingDirectory=/var/lib/skein
StateDirectory=skein
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ReadWritePaths=/var/lib/skein

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --now skein-hub.service
  echo "skein-hub installed and started on 127.0.0.1:$PORT"
else
  echo "skein-hub installed at $PREFIX; env at /etc/skein/hub.env"
fi
