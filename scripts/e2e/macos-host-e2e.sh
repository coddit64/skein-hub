#!/usr/bin/env bash
# macOS host end-to-end test against a local Linux hub.
#
# Prerequisites: SSH key auth to the Mac (default `mac-machine`), the Mac user's
# passwordless SSH access, and a Linux machine with npm/Node.
#
# Usage:
#   MAC_SSH=mac-machine MAC_USER=mac-user bash scripts/e2e/macos-host-e2e.sh
#
# The script backs up user's .zshrc/.zprofile/.claude and restores them on exit.
# It never touches non-Skein files outside those backups.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
PORT=${PORT:-18080}
HUB_URL=${HUB_URL:-http://127.0.0.1:$PORT}
LOCAL="http://127.0.0.1:$PORT"
MAC_SSH=${MAC_SSH:-mac-machine}
MAC_USER=${MAC_USER:-mac-user1}
MAC_HOME=${MAC_HOME:-/Users/$MAC_USER}
NEXT_VERSION=${NEXT_VERSION:-9.9.9}
BACKUP=".skein-e2e-backup"
TMP=$(mktemp -d)
JAR="$TMP/cookies"
HUB_PID=""
SSH_CTL="$TMP/ssh.sock"
CSRF=""
PREPARED=0

say() { printf '\n== %s\n' "$*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

mac() { ssh -o BatchMode=yes -o ControlPath="$SSH_CTL" "$MAC_SSH" "$@"; }
mac_scp() { scp -o BatchMode=yes -o ControlPath="$SSH_CTL" "$@"; }

api() {
  local method=$1 path=$2 body=${3:-}
  if [ -z "$body" ] && [ "$method" != "GET" ]; then body='{}'; fi
  local args=(-s -b "$JAR" -c "$JAR" -X "$method")
  [ -n "$CSRF" ] && args+=(-H "x-csrf-token: $CSRF")
  if [ -n "$body" ]; then args+=(-H "content-type: application/json" -d "$body"); fi
  curl "${args[@]}" "$LOCAL$path"
}

jfield() {
  python3 -c 'import sys,json;d=json.load(sys.stdin);print(d[sys.argv[1]])' "$1"
}

host_id_by_name() {
  python3 -c 'import sys,json;d=json.load(sys.stdin);print(next(h["id"] for h in d if h["name"]==sys.argv[1]))' "$1"
}

host_field() {
  api GET /api/v1/hosts | python3 -c 'import sys,json;d=json.load(sys.stdin);h=next(x for x in d if x["id"]==sys.argv[1]);print(h.get(sys.argv[2],""))' "$HOST_ID" "$1"
}

mac_prepare() {
  mac "MAC_HOME='$MAC_HOME' MAC_USER='$MAC_USER' BACKUP='$BACKUP' ALLOW_DIRTY='${ALLOW_DIRTY:-0}' bash -s" <<'REMOTE'
set -e
[ "$(whoami)" = "$MAC_USER" ] || { echo "wrong user: $(whoami)" >&2; exit 3; }
[ "$HOME" = "$MAC_HOME" ] || { echo "wrong home: $HOME" >&2; exit 4; }

# Recover from a previous failed run before taking fresh backups.
if [ -d "$MAC_HOME/$BACKUP" ]; then
  [ -f "$MAC_HOME/$BACKUP/.zshrc" ] && cp -a "$MAC_HOME/$BACKUP/.zshrc" "$MAC_HOME/.zshrc"
  if [ -f "$MAC_HOME/$BACKUP/.zprofile" ]; then cp -a "$MAC_HOME/$BACKUP/.zprofile" "$MAC_HOME/.zprofile"; else rm -f "$MAC_HOME/.zprofile"; fi
  rm -rf "$MAC_HOME/.claude"
  [ -d "$MAC_HOME/$BACKUP/.claude" ] && cp -a "$MAC_HOME/$BACKUP/.claude" "$MAC_HOME/.claude"
  rm -f "$MAC_HOME/.local/bin/claude"
  [ -f "$MAC_HOME/$BACKUP/.local/bin/claude" ] && { mkdir -p "$MAC_HOME/.local/bin"; cp -a "$MAC_HOME/$BACKUP/.local/bin/claude" "$MAC_HOME/.local/bin/claude"; }
  for f in node npm npx; do
    rm -f "$MAC_HOME/.local/bin/$f"
    if [ -e "$MAC_HOME/$BACKUP/.local/bin/$f" ] || [ -L "$MAC_HOME/$BACKUP/.local/bin/$f" ]; then
      mkdir -p "$MAC_HOME/.local/bin"
      cp -a "$MAC_HOME/$BACKUP/.local/bin/$f" "$MAC_HOME/.local/bin/$f"
    fi
  done
  rm -rf "$MAC_HOME/$BACKUP"
else
  if [ "${ALLOW_DIRTY:-0}" != "1" ] && { [ -e "$MAC_HOME/.config/skein/config.json" ] || [ -e "$MAC_HOME/Library/LaunchAgents/com.skein.daemon.plist" ]; }; then
    echo "refusing: pre-existing Skein install; set ALLOW_DIRTY=1 to let the E2E replace it" >&2
    exit 5
  fi
fi

mkdir -p "$MAC_HOME/$BACKUP"
for f in .zshrc .zprofile .claude .local/bin/claude .local/bin/node .local/bin/npm .local/bin/npx; do
  if [ -e "$MAC_HOME/$f" ] || [ -L "$MAC_HOME/$f" ]; then
    mkdir -p "$MAC_HOME/$BACKUP/$(dirname "$f")"
    cp -a "$MAC_HOME/$f" "$MAC_HOME/$BACKUP/$f"
  fi
done

uid=$(id -u)
launchctl bootout "user/$uid/com.skein.daemon" 2>/dev/null || true
launchctl bootout "gui/$uid/com.skein.daemon" 2>/dev/null || true
rm -rf "$MAC_HOME/.config/skein" "$MAC_HOME/Library/Logs/skein" \
  "$MAC_HOME/Library/LaunchAgents/com.skein.daemon.plist" \
  "$MAC_HOME/.local/lib/skein" "$MAC_HOME/.local/bin/skein" \
  "$MAC_HOME/.local/bin/skein-hub" "$MAC_HOME/.local/bin/node" \
  "$MAC_HOME/.local/bin/npm" "$MAC_HOME/.local/bin/npx" \
  "$MAC_HOME/.local/bin/claude" "$MAC_HOME/.claude" \
  "$MAC_HOME/skein-test" "$MAC_HOME/login.log"
if [ -f "$MAC_HOME/.zshrc" ]; then
  sed '/^# Added by Skein installer$/,/^esac$/d' "$MAC_HOME/.zshrc" > "$MAC_HOME/.zshrc.skein-tmp" \
    && mv "$MAC_HOME/.zshrc.skein-tmp" "$MAC_HOME/.zshrc"
fi
if [ -f "$MAC_HOME/.zprofile" ] && ! grep -qF '# Added by Skein installer' "$MAC_HOME/.zprofile"; then
  echo "warning: keeping pre-existing .zprofile without Skein marker" >&2
fi
REMOTE
}

mac_cleanup() {
  mac "MAC_HOME='$MAC_HOME' BACKUP='$BACKUP' bash -s" <<'REMOTE' || true
set +e
uid=$(id -u)
launchctl bootout "user/$uid/com.skein.daemon" 2>/dev/null
launchctl bootout "gui/$uid/com.skein.daemon" 2>/dev/null
rm -rf "$MAC_HOME/.config/skein" "$MAC_HOME/Library/Logs/skein" \
  "$MAC_HOME/Library/LaunchAgents/com.skein.daemon.plist" \
  "$MAC_HOME/.local/lib/skein" "$MAC_HOME/.local/bin/skein" \
  "$MAC_HOME/.local/bin/skein-hub" "$MAC_HOME/.local/bin/node" \
  "$MAC_HOME/.local/bin/npm" "$MAC_HOME/.local/bin/npx" \
  "$MAC_HOME/skein-test" "$MAC_HOME/login.log"

if [ -f "$MAC_HOME/$BACKUP/.zshrc" ]; then
  cp -a "$MAC_HOME/$BACKUP/.zshrc" "$MAC_HOME/.zshrc"
elif [ -f "$MAC_HOME/.zshrc" ]; then
  sed '/^# Added by Skein installer$/,/^esac$/d' "$MAC_HOME/.zshrc" > "$MAC_HOME/.zshrc.skein-tmp" \
    && mv "$MAC_HOME/.zshrc.skein-tmp" "$MAC_HOME/.zshrc"
fi
if [ -d "$MAC_HOME/$BACKUP" ]; then
  if [ -f "$MAC_HOME/$BACKUP/.zprofile" ]; then
    cp -a "$MAC_HOME/$BACKUP/.zprofile" "$MAC_HOME/.zprofile"
  else
    rm -f "$MAC_HOME/.zprofile"
  fi
  rm -rf "$MAC_HOME/.claude"
  if [ -d "$MAC_HOME/$BACKUP/.claude" ]; then
    cp -a "$MAC_HOME/$BACKUP/.claude" "$MAC_HOME/.claude"
  fi
  rm -f "$MAC_HOME/.local/bin/claude"
  if [ -f "$MAC_HOME/$BACKUP/.local/bin/claude" ]; then
    mkdir -p "$MAC_HOME/.local/bin"
    cp -a "$MAC_HOME/$BACKUP/.local/bin/claude" "$MAC_HOME/.local/bin/claude"
  fi
  for f in node npm npx; do
    rm -f "$MAC_HOME/.local/bin/$f"
    if [ -e "$MAC_HOME/$BACKUP/.local/bin/$f" ] || [ -L "$MAC_HOME/$BACKUP/.local/bin/$f" ]; then
      mkdir -p "$MAC_HOME/.local/bin"
      cp -a "$MAC_HOME/$BACKUP/.local/bin/$f" "$MAC_HOME/.local/bin/$f"
    fi
  done
  rm -rf "$MAC_HOME/$BACKUP"
else
  if [ -f "$MAC_HOME/.zprofile" ] && grep -qF '# Added by Skein installer' "$MAC_HOME/.zprofile"; then
    rm -f "$MAC_HOME/.zprofile"
  fi
fi
REMOTE
}

dump_debug() {
  say "debug: hub log"
  tail -80 "$TMP/hub.log" 2>/dev/null || true
  if [ -S "$SSH_CTL" ] || [ -e "$SSH_CTL" ]; then
    say "debug: launchctl"
    mac 'launchctl print "gui/$(id -u)/com.skein.daemon" 2>&1 | head -50; launchctl print "user/$(id -u)/com.skein.daemon" 2>&1 | head -50' 2>/dev/null || true
    say "debug: plist"
    mac 'cat "$HOME/Library/LaunchAgents/com.skein.daemon.plist" 2>/dev/null' 2>/dev/null || true
    say "debug: launcher"
    mac 'ls -l "$HOME/.local/bin/skein" "$HOME/.local/bin/node" 2>/dev/null; head -3 "$HOME/.local/bin/skein" 2>/dev/null' 2>/dev/null || true
    say "debug: daemon logs"
    mac 'for f in "$HOME/Library/Logs/skein/daemon.log" "$HOME/Library/Logs/skein/daemon.err.log" "$HOME/login.log"; do echo "--- $f"; tail -100 "$f" 2>/dev/null; done' 2>/dev/null || true
  fi
}

cleanup() {
  local rc=$?
  if [ "$rc" -ne 0 ]; then dump_debug; fi
  if [ "$PREPARED" = "1" ]; then
    if [ "$rc" -ne 0 ] && [ "${DEBUG:-0}" = "1" ]; then
      say "DEBUG=1: leaving Mac state for inspection"
    else
      mac_cleanup || true
    fi
  else
    say "Mac state untouched (prepare did not complete)"
  fi
  if [ -n "$HUB_PID" ]; then kill "$HUB_PID" 2>/dev/null || true; fi
  ssh -o ControlPath="$SSH_CTL" -O exit "$MAC_SSH" 2>/dev/null || true
  rm -rf "$TMP"
  exit "$rc"
}
trap cleanup EXIT

say "building"
if [ ! -d "$ROOT/node_modules" ]; then (cd "$ROOT" && npm install --no-audit --no-fund >/dev/null); fi
(cd "$ROOT" && node scripts/build.mjs >/dev/null && npm run build -w @skein/web >/dev/null)

CURRENT_VERSION=$(cd "$ROOT" && node -p "require('./package.json').version")
mkdir -p "$TMP/release"
cp "$ROOT/dist/skein" "$ROOT/dist/skein-hub" "$ROOT/dist/install.sh" "$TMP/release/"
printf '%s\n' "$CURRENT_VERSION" > "$TMP/release/version"

say "starting local hub on :$PORT"
if curl -fsS --max-time 1 "$LOCAL/healthz" >/dev/null 2>&1; then
  fail "port $PORT already serves a hub"
fi
(
  cd "$ROOT"
  exec env HOST=127.0.0.1 PORT="$PORT" PUBLIC_URL="$HUB_URL" \
    SESSION_SECRET="macos-e2e-secret-macos-e2e-secret!" \
    SKEIN_DB_PATH="$TMP/hub.db" SKEIN_RELEASE_DIR="$TMP/release" \
    SKEIN_ARTIFACT_DIR="$TMP/artifacts" \
    ADMIN_EMAIL="admin@example.com" ADMIN_PASSWORD="password123" \
    node dist/skein-hub serve >"$TMP/hub.log" 2>&1
) &
HUB_PID=$!
for _ in $(seq 1 100); do curl -fsS "$LOCAL/healthz" >/dev/null 2>&1 && break; sleep 0.2; done
curl -fsS "$LOCAL/readyz" >/dev/null

say "portal login"
curl -s -c "$JAR" -H 'content-type: application/json' \
  -d '{"email":"admin@example.com","password":"password123"}' \
  "$LOCAL/api/v1/auth/login" >/dev/null
CSRF=$(awk '$6 == "skein_csrf" {print $7}' "$JAR")

say "opening persistent SSH session to $MAC_SSH (with loopback tunnel)"
ssh -MNf -o BatchMode=yes -o ControlMaster=auto -o ControlPath="$SSH_CTL" \
  -o ControlPersist=30m -o ExitOnForwardFailure=yes \
  -R "$PORT:127.0.0.1:$PORT" "$MAC_SSH"
mac_prepare
PREPARED=1

say "reachability from the Mac through the loopback tunnel"
mac "curl -fsS -m 5 '$HUB_URL/healthz'" >/dev/null || {
  fail "Mac cannot reach $HUB_URL through the SSH tunnel; check the SSH remote forward"
}

say "installing from scratch (baked hub URL)"
mac "curl -fsSL '$HUB_URL/install.sh' | bash -s -- --no-service --no-login"

mac 'test ! -e "$HOME/.local/bin/skein-hub"'
VERSION_OUT=$(mac "$MAC_HOME/.local/bin/skein --version")
[ "$VERSION_OUT" = "$CURRENT_VERSION" ] || fail "skein --version: $VERSION_OUT (want $CURRENT_VERSION)"
NODE_OUT=$(mac 'for n in "$HOME"/.local/lib/skein/node/*/bin/node; do "$n" -v; done' | head -1)
case "$NODE_OUT" in v22.*) ;; *) fail "private node version: $NODE_OUT" ;; esac
[ "$(mac 'grep -c "# Added by Skein installer" "$HOME/.zshrc"')" = "1" ] || fail ".zshrc marker count"
[ "$(mac 'grep -c "# Added by Skein installer" "$HOME/.zprofile"')" = "1" ] || fail ".zprofile marker count"
[ "$(mac 'zsh -lic "command -v skein" 2>/dev/null | tail -1')" = "$MAC_HOME/.local/bin/skein" ] || fail "zsh PATH does not resolve skein"
mac_scp "$ROOT/scripts/install.sh" "$MAC_SSH:$MAC_HOME/install-check.sh"
mac '/bin/bash -n "$HOME/install-check.sh"'
mac 'rm -f "$HOME/install-check.sh"'

say "re-running the installer is idempotent"
mac "export PATH='$MAC_HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'; curl -fsSL '$HUB_URL/install.sh' | bash -s -- --no-service --no-login"
[ "$(mac 'grep -c "# Added by Skein installer" "$HOME/.zshrc"')" = "1" ] || fail ".zshrc marker duplicated"
[ "$(mac 'grep -c "# Added by Skein installer" "$HOME/.zprofile"')" = "1" ] || fail ".zprofile marker duplicated"

say "fake Claude + project"
mac_scp "$ROOT/scripts/e2e/fake-claude-mac.sh" "$MAC_SSH:$MAC_HOME/.local/bin/claude"
mac 'chmod 0755 "$HOME/.local/bin/claude" && mkdir -p "$HOME/skein-test"'
api PUT /api/v1/toolchains '{"commands":{"claude":"","opencode":"","pi":""},"archCommands":{}}' >/dev/null

say "device login"
mac "nohup '$MAC_HOME/.local/bin/skein' login > '$MAC_HOME/login.log' 2>&1 &"
CODE=""
for _ in $(seq 1 150); do
  CODE=$(mac "sed -n 's/^  code: //p' '$MAC_HOME/login.log' 2>/dev/null | head -1")
  [ -n "$CODE" ] && break
  sleep 0.2
done
[ -n "$CODE" ] || fail "login did not print a code"
api POST "/api/v1/device/$CODE/approve" >/dev/null
for _ in $(seq 1 150); do
  mac 'test -f "$HOME/.config/skein/config.json"' 2>/dev/null && break
  sleep 0.2
done
mac 'test -f "$HOME/.config/skein/config.json"'
STATUS=$(mac "$MAC_HOME/.local/bin/skein status")
echo "$STATUS"
HOST_ID=$(mac "MAC_HOME='$MAC_HOME' bash -s" <<'REMOTE'
sed -n 's/.*"hostId": "\([^"]*\)".*/\1/p' "$MAC_HOME/.config/skein/config.json" | head -1
REMOTE
)
[ -n "$HOST_ID" ] || fail "no hostId in config"
[ "$(host_field os)" = "darwin" ] || fail "host os is not darwin"
case "$(host_field arch)" in arm64|x64) ;; *) fail "host arch: $(host_field arch)" ;; esac

say "skein setup"
mac "printf 'yes\\n\\n%s\\n' '$MAC_HOME/skein-test' > '$MAC_HOME/setup-answers'"
set +e
mac "$MAC_HOME/.local/bin/skein setup < '$MAC_HOME/setup-answers'"
SETUP_RC=$?
set -e
mac "rm -f '$MAC_HOME/setup-answers'"
[ "$SETUP_RC" = "0" ] || fail "skein setup exited $SETUP_RC"

say "installing the launchd service"
mac "$MAC_HOME/.local/bin/skein install-service"
if mac 'launchctl print "user/$(id -u)/com.skein.daemon" >/dev/null 2>&1'; then DOMAIN=user
elif mac 'launchctl print "gui/$(id -u)/com.skein.daemon" >/dev/null 2>&1'; then DOMAIN=gui
else fail "launchd service did not load"; fi
echo "launchd domain: $DOMAIN"
[ "$(mac 'stat -f "%Lp" "$HOME/Library/LaunchAgents/com.skein.daemon.plist"')" = "644" ] || fail "plist mode"
mac 'test -f "$HOME/Library/Logs/skein/daemon.log"'
for _ in $(seq 1 150); do
  [ "$(host_field status)" = "online" ] && break
  sleep 0.2
done
[ "$(host_field status)" = "online" ] || fail "host did not come online"

say "granting a sealed key"
PUB=$(host_field pubkey)
SEALED=$(cd "$ROOT" && node scripts/e2e/seal.mjs "$PUB" "sk-or-mac-e2e")
SEALED_BLOB=$(printf '%s' "$SEALED" | jfield sealedBlob)
FP=$(printf '%s' "$SEALED" | jfield fingerprint)
api POST /api/v1/provider-keys \
  "{\"provider\":\"openrouter\",\"label\":\"mac-e2e\",\"fingerprint\":\"mac-e2e\",\"grants\":[{\"hostId\":\"$HOST_ID\",\"sealedBlob\":\"$SEALED_BLOB\"}],\"confirmedFingerprints\":{\"$HOST_ID\":\"$FP\"}}" >/dev/null
for _ in $(seq 1 150); do
  mac "grep -q 'sk-or-mac-e2e' '$MAC_HOME/.claude/settings.json' 2>/dev/null" && break
  sleep 0.2
done
mac "grep -q 'sk-or-mac-e2e' '$MAC_HOME/.claude/settings.json'" || fail "key was not applied"

say "running a task on the Mac"
TASK=$(api POST /api/v1/tasks \
  "{\"hostId\":\"$HOST_ID\",\"agent\":\"claude\",\"path\":\"$MAC_HOME/skein-test\",\"prompt\":\"say two\",\"policy\":\"workspace\"}" \
  | jfield taskId)
STATE=""
for _ in $(seq 1 200); do
  STATE=$(api GET "/api/v1/tasks/$TASK" | python3 -c 'import sys,json;print(json.load(sys.stdin)["task"]["state"])')
  case "$STATE" in succeeded|failed|canceled) break ;; esac
  sleep 0.25
done
FINAL=$(api GET "/api/v1/tasks/$TASK" | python3 -c 'import sys,json;d=json.load(sys.stdin);ev=[e for e in d["events"] if e["type"]=="text.final"];print(ev[-1]["data"]["text"] if ev else "")')
[ "$STATE" = "succeeded" ] || fail "task state: $STATE"
[ "$FINAL" = "two" ] || fail "task final text: $FINAL"

say "long task + graceful restart"
LONG_TASK=$(api POST /api/v1/tasks \
  "{\"hostId\":\"$HOST_ID\",\"agent\":\"claude\",\"path\":\"$MAC_HOME/skein-test\",\"prompt\":\"SKEIN_E2E_SLEEP\",\"policy\":\"workspace\"}" \
  | jfield taskId)
LONG_STATE=""
for _ in $(seq 1 200); do
  LONG_STATE=$(api GET "/api/v1/tasks/$LONG_TASK" | python3 -c 'import sys,json;print(json.load(sys.stdin)["task"]["state"])')
  [ "$LONG_STATE" = "running" ] && break
  case "$LONG_STATE" in failed|canceled|succeeded) fail "long task ended early: $LONG_STATE" ;; esac
  sleep 0.25
done
[ "$LONG_STATE" = "running" ] || fail "long task did not start: $LONG_STATE"
mac 'pgrep -f "[c]laude.*SKEIN_E2E_SLEEP" >/dev/null' || fail "long task process not found"

say "update apply + launchd restart"
CURRENT_RE=$(printf '%s' "$CURRENT_VERSION" | sed 's/\./\\./g')
sed "s/$CURRENT_RE/$NEXT_VERSION/g" "$ROOT/dist/skein" > "$TMP/release/skein"
printf '%s\n' "$NEXT_VERSION" > "$TMP/release/version"
mac "$MAC_HOME/.local/bin/skein update --restart"
for _ in $(seq 1 200); do
  [ "$(host_field skeinVersion)" = "$NEXT_VERSION" ] && break
  sleep 0.25
done
[ "$(host_field skeinVersion)" = "$NEXT_VERSION" ] || fail "daemon did not report $NEXT_VERSION"
[ "$(mac "$MAC_HOME/.local/bin/skein --version")" = "$NEXT_VERSION" ] || fail "launcher version"
for _ in $(seq 1 200); do
  LONG_STATE=$(api GET "/api/v1/tasks/$LONG_TASK" | python3 -c 'import sys,json;print(json.load(sys.stdin)["task"]["state"])')
  case "$LONG_STATE" in canceled|failed|succeeded) break ;; esac
  sleep 0.25
done
[ "$LONG_STATE" = "canceled" ] || fail "long task was not canceled by restart: $LONG_STATE"
mac '! pgrep -f "[c]laude.*SKEIN_E2E_SLEEP" >/dev/null 2>&1' || fail "agent process survived restart"

say "uninstall + logout"
mac "$MAC_HOME/.local/bin/skein uninstall"
mac 'test ! -e "$HOME/Library/LaunchAgents/com.skein.daemon.plist"'
! mac 'launchctl print "user/$(id -u)/com.skein.daemon" >/dev/null 2>&1'
mac "$MAC_HOME/.local/bin/skein logout --purge"
mac 'test ! -e "$HOME/.config/skein"'
mac_cleanup

say "reinstall from scratch"
cp "$ROOT/dist/skein" "$TMP/release/skein"
printf '%s\n' "$CURRENT_VERSION" > "$TMP/release/version"
mac "curl -fsSL '$HUB_URL/install.sh' | bash -s -- --no-service --no-login"
[ "$(mac "$MAC_HOME/.local/bin/skein --version")" = "$CURRENT_VERSION" ] || fail "reinstall version"
mac_cleanup

say "PASS: macOS host install → login → setup → launchd → key → task → update → uninstall → reinstall"
