#!/usr/bin/env bash
# End-to-end test: hub on the host, two fresh container "servers", real installer,
# daemons inside the containers, key injection, a task, and cross-host delegation.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
PORT=${PORT:-18080}
HUB_URL="http://host.docker.internal:${PORT}"
LOCAL="http://127.0.0.1:${PORT}"
TMP=$(mktemp -d)
JAR="$TMP/cookies"
C1="skein-e2e-1-$$"
C2="skein-e2e-2-$$"
HUB_PID=""

cleanup() {
  [ -n "$HUB_PID" ] && kill "$HUB_PID" 2>/dev/null || true
  docker rm -f "$C1" "$C2" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT

say() { printf '\n== %s\n' "$*"; }

api() { # method path [json]
  local method=$1 path=$2 body=${3:-}
  if [ -z "$body" ] && [ "$method" != "GET" ]; then body='{}'; fi
  local args=(-s -b "$JAR" -c "$JAR" -X "$method")
  [ -n "$CSRF" ] && args+=(-H "x-csrf-token: $CSRF")
  if [ -n "$body" ]; then args+=(-H "content-type: application/json" -d "$body"); fi
  curl "${args[@]}" "$LOCAL$path"
}

jfield() { python3 -c 'import sys,json;d=json.load(sys.stdin);print(d[sys.argv[1]])' "$1"; }
host_id_by_name() { python3 -c 'import sys,json;d=json.load(sys.stdin);print(next(h["id"] for h in d if h["name"]==sys.argv[1]))' "$1"; }
host_pub() { python3 -c 'import sys,json;d=json.load(sys.stdin);print(next(h["pubkey"] for h in d if h["id"]==sys.argv[1]))' "$1"; }

say "building"
(cd "$ROOT" && node scripts/build.mjs >/dev/null && npm run build -w @skein/web >/dev/null)

if curl -fsS --max-time 1 "$LOCAL/healthz" >/dev/null 2>&1; then
  echo "port $PORT already serving a hub; stop it or set PORT" >&2
  exit 1
fi

say "starting hub on :$PORT"
(
  cd "$ROOT"
  exec env HOST=0.0.0.0 PORT="$PORT" PUBLIC_URL="$HUB_URL" \
  SESSION_SECRET="e2e-secret-e2e-secret-e2e-secret!" \
  SKEIN_DB_PATH="$TMP/hub.db" SKEIN_RELEASE_DIR="$ROOT/dist" \
  ADMIN_EMAIL="admin@example.com" ADMIN_PASSWORD="password123" \
  node dist/skein-hub serve >"$TMP/hub.log" 2>&1
) &
HUB_PID=$!
for _ in $(seq 1 50); do curl -fsS "$LOCAL/healthz" >/dev/null 2>&1 && break; sleep 0.2; done
curl -fsS "$LOCAL/readyz" >/dev/null

say "login to the portal"
curl -s -c "$JAR" -H 'content-type: application/json' \
  -d '{"email":"admin@example.com","password":"password123"}' \
  "$LOCAL/api/v1/auth/login" >/dev/null
CSRF=$(awk '$6 == "skein_csrf" {print $7}' "$JAR")

say "starting containers"
docker run -d --rm --name "$C1" --add-host=host.docker.internal:host-gateway \
  debian:bookworm-slim sleep infinity >/dev/null
docker run -d --rm --name "$C2" --add-host=host.docker.internal:host-gateway \
  debian:bookworm-slim sleep infinity >/dev/null
for c in "$C1" "$C2"; do
  docker exec "$c" bash -c 'apt-get update -qq >/dev/null && apt-get install -y -qq curl ca-certificates >/dev/null'
done

say "installing on server1 and server2 (baked hub URL, no flags)"
docker exec "$C1" bash -c "curl -fsSL $HUB_URL/install.sh | bash -s -- --no-service --no-login"
docker exec "$C2" bash -c "curl -fsSL $HUB_URL/install.sh | bash -s -- --no-service --no-login"

say "device login on both hosts"
docker exec -d "$C1" bash -c '/root/.local/bin/skein login --name server1 >/root/login.log 2>&1'
docker exec -d "$C2" bash -c '/root/.local/bin/skein login --name server2 >/root/login.log 2>&1'
CODE1=""
CODE2=""
for _ in $(seq 1 100); do
  CODE1=$(docker exec "$C1" sed -n 's/^  code: //p' /root/login.log 2>/dev/null | head -1)
  CODE2=$(docker exec "$C2" sed -n 's/^  code: //p' /root/login.log 2>/dev/null | head -1)
  [ -n "$CODE1" ] && [ -n "$CODE2" ] && break
  sleep 0.2
done
[ -n "$CODE1" ] && [ -n "$CODE2" ] || { echo "login did not print codes" >&2; exit 1; }
api POST "/api/v1/device/$CODE1/approve" >/dev/null
api POST "/api/v1/device/$CODE2/approve" >/dev/null
for _ in $(seq 1 100); do
  docker exec "$C1" test -f /root/.config/skein/config.json 2>/dev/null &&
    docker exec "$C2" test -f /root/.config/skein/config.json 2>/dev/null && break
  sleep 0.2
done
docker exec "$C1" test -f /root/.config/skein/config.json
docker exec "$C2" test -f /root/.config/skein/config.json

say "fake agent CLIs and projects"
docker cp "$ROOT/scripts/e2e/fake-claude-delegate.sh" "$C1:/root/.local/bin/claude"
docker cp "$ROOT/scripts/e2e/fake-claude-echo.sh" "$C2:/root/.local/bin/claude"
for c in "$C1" "$C2"; do
  docker exec "$c" bash -c 'chmod 0755 /root/.local/bin/claude && mkdir -p /root/app'
done

say "host settings"
HOSTS=$(api GET /api/v1/hosts)
H1=$(printf '%s' "$HOSTS" | host_id_by_name server1)
H2=$(printf '%s' "$HOSTS" | host_id_by_name server2)
api PATCH "/api/v1/hosts/$H1" \
  '{"agents":[{"id":"claude","enabled":true,"defaultModel":null}],"delegationPolicy":"auto"}' >/dev/null
api PATCH "/api/v1/hosts/$H2" \
  '{"agents":[{"id":"claude","enabled":true,"defaultModel":null}],"defaultAgent":"claude","delegationPolicy":"auto"}' >/dev/null
api POST "/api/v1/hosts/$H1/projects" '{"name":"app","path":"/root/app"}' >/dev/null
api POST "/api/v1/hosts/$H2/projects" '{"name":"app","path":"/root/app"}' >/dev/null

say "granting a sealed provider key to server1"
PUB1=$(printf '%s' "$HOSTS" | host_pub "$H1")
SEALED=$(node "$ROOT/scripts/e2e/seal.mjs" "$PUB1" "sk-or-e2e-secret")
SEALED_BLOB=$(printf '%s' "$SEALED" | jfield sealedBlob)
FP=$(printf '%s' "$SEALED" | jfield fingerprint)
api POST /api/v1/provider-keys \
  "{\"provider\":\"openrouter\",\"label\":\"e2e\",\"fingerprint\":\"e2e\",\"grants\":[{\"hostId\":\"$H1\",\"sealedBlob\":\"$SEALED_BLOB\"}],\"confirmedFingerprints\":{\"$H1\":\"$FP\"}}" >/dev/null

say "starting daemons"
docker exec -d "$C1" bash -c '/root/.local/bin/skein daemon >/root/daemon.log 2>&1'
docker exec -d "$C2" bash -c '/root/.local/bin/skein daemon >/root/daemon.log 2>&1'
for _ in $(seq 1 100); do
  ONLINE=$(api GET /api/v1/hosts | python3 -c "import sys,json;d=json.load(sys.stdin);print(all(h['status']=='online' for h in d))")
  [ "$ONLINE" = "True" ] && break
  sleep 0.2
done

say "remote-installing pi on server1 from the portal"
docker exec "$C1" bash -c "printf '#!/bin/sh\\necho 1.0.0\\n' > /root/fake-pi"
api PUT /api/v1/toolchains \
  "{\"commands\":{\"pi\":\"false\"},\"archCommands\":{\"x64\":{\"pi\":\"cp /root/fake-pi /root/.local/bin/pi && chmod 0755 /root/.local/bin/pi\"}}}" >/dev/null
api POST "/api/v1/hosts/$H1/agents/pi/install" >/dev/null
for _ in $(seq 1 100); do
  PI=$(api GET "/api/v1/hosts/$H1/config" | python3 -c 'import sys,json;d=json.load(sys.stdin);print(next((a.get("installed",False) for a in d["observed"]["agents"] if a["id"]=="pi"),False))')
  [ "$PI" = "True" ] && break
  sleep 0.2
done
[ "$PI" = "True" ]

say "waiting for key injection"
for _ in $(seq 1 100); do
  if docker exec "$C1" grep -q "sk-or-e2e-secret" /root/.claude/settings.json 2>/dev/null; then break; fi
  sleep 0.2
done
docker exec "$C1" grep -q "sk-or-e2e-secret" /root/.claude/settings.json

say "running a task on server1 that delegates to server2"
TASK=$(api POST /api/v1/tasks \
  "{\"hostId\":\"$H1\",\"agent\":\"claude\",\"path\":\"/root/app\",\"prompt\":\"delegate\",\"policy\":\"full\"}" \
  | jfield taskId)

STATE=""
for _ in $(seq 1 200); do
  STATE=$(api GET "/api/v1/tasks/$TASK" | python3 -c "import sys,json;d=json.load(sys.stdin);print(d['task']['state'])")
  case "$STATE" in succeeded|failed|canceled) break ;; esac
  sleep 0.25
done

TREE=$(api GET "/api/v1/tasks/$TASK/tree")
FINAL=$(api GET "/api/v1/tasks/$TASK" | python3 -c "import sys,json;d=json.load(sys.stdin);ev=[e for e in d['events'] if e['type']=='text.final'];print(ev[-1]['data']['text'] if ev else '')")
CHILD=$(printf '%s' "$TREE" | python3 -c "import sys,json;d=json.load(sys.stdin);print(len([t for t in d['tasks'] if t['parentTaskId']]))")

say "results"
printf 'host1=%s host2=%s\n' "$H1" "$H2"
printf 'key injected: %s\n' "$(docker exec "$C1" grep -c sk-or-e2e-secret /root/.claude/settings.json)"
printf 'task state: %s\n' "$STATE"
printf 'final text: %s\n' "$FINAL"
printf 'delegated children: %s\n' "$CHILD"

if [ "$STATE" != "succeeded" ] || [ "$FINAL" != "two" ] || [ "$CHILD" != "1" ]; then
  say "debug: server1 daemon log"
  docker exec "$C1" tail -40 /root/daemon.log 2>/dev/null || true
  say "debug: server2 daemon log"
  docker exec "$C2" tail -20 /root/daemon.log 2>/dev/null || true
  say "debug: task"
  api GET "/api/v1/tasks/$TASK"
  echo
  say "debug: hosts"
  api GET /api/v1/hosts
  echo
  exit 1
fi

say "logging out server2"
docker exec "$C2" /root/.local/bin/skein logout --purge
docker exec "$C2" test ! -f /root/.config/skein/config.json
api GET /api/v1/hosts | python3 -c 'import sys,json;d=json.load(sys.stdin);assert not any(h["name"]=="server2" for h in d)'

say "PASS: install+node → device login → remote agent install → key → task → delegation → logout"
