#!/usr/bin/env bash
set -euo pipefail

HUB="__HUB_URL__"
PREFIX="${HOME}/.local"
CODE=""
NAME=""
SERVICE=1
LOGIN=1
NODE_MODE=auto
PATH_UPDATE=1

SYSTEM=0
while [ $# -gt 0 ]; do
  case "$1" in
    --prefix) PREFIX="$2"; shift 2 ;;
    --hub) HUB="$2"; shift 2 ;;
    --code) CODE="$2"; shift 2 ;;
    --name) NAME="$2"; shift 2 ;;
    --system) SYSTEM=1; shift ;;
    --no-service) SERVICE=0; shift ;;
    --no-login) LOGIN=0; shift ;;
    --node) NODE_MODE=force; shift ;;
    --no-node) NODE_MODE=skip; shift ;;
    --no-path) PATH_UPDATE=0; shift ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

OS=${SKEIN_UNAME_S:-$(uname -s)}
ARCH=${SKEIN_UNAME_M:-$(uname -m)}
case "$OS" in
  Linux|Darwin) ;;
  *) echo "unsupported OS: $OS (Linux and macOS only)" >&2; exit 1 ;;
esac
case "$ARCH" in
  x86_64|amd64) NODE_ARCH=x64 ;;
  aarch64|arm64) NODE_ARCH=arm64 ;;
  *) NODE_ARCH="" ;;
esac
case "$OS" in
  Linux) NODE_OS=linux; FILES="skein skein-hub" ;;
  Darwin) NODE_OS=darwin; FILES="skein" ;;
esac

if [ "$SYSTEM" = 1 ]; then
  [ "$(id -u)" = 0 ] || { echo "--system requires root" >&2; exit 1; }
  PREFIX=/usr/local
  SERVICE=0
  LOGIN=0
fi

case "$HUB" in
  ""|*__HUB_URL*) echo "no hub URL baked into this installer; pass --hub" >&2; exit 2 ;;
esac
pkg_hint() {
  local pkg=$1
  case "$pkg" in
    sha256sum) pkg=coreutils ;;
  esac
  if [ "$OS" = Darwin ]; then
    if command -v brew >/dev/null 2>&1; then
      echo "install it with: brew install $pkg"
    else
      echo "install $pkg (macOS: Xcode Command Line Tools or Homebrew)"
    fi
  elif command -v apt-get >/dev/null 2>&1; then
    echo "install it with: sudo apt-get install -y $pkg"
  elif command -v dnf >/dev/null 2>&1; then
    echo "install it with: sudo dnf install -y $pkg"
  elif command -v yum >/dev/null 2>&1; then
    echo "install it with: sudo yum install -y $pkg"
  elif command -v pacman >/dev/null 2>&1; then
    echo "install it with: sudo pacman -S --needed $pkg"
  elif command -v apk >/dev/null 2>&1; then
    echo "install it with: sudo apk add $pkg"
  else
    echo "install $pkg with your system package manager"
  fi
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "missing $1 ($(pkg_hint "$1"))" >&2
    exit 1
  }
}

sha256_check() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c "$1" >/dev/null
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 -c "$1" >/dev/null
  else
    echo "missing sha256sum or shasum" >&2
    return 1
  fi
}

PATH_MARKER="# Added by Skein installer"

add_path_entry() {
  local file=$1
  [ -f "$file" ] || : > "$file" 2>/dev/null || return 1
  grep -qF "$PATH_MARKER" "$file" 2>/dev/null && return 0
  {
    printf '\n%s\n' "$PATH_MARKER"
    printf 'case ":$PATH:" in\n'
    printf '  *":%s:"*) ;;\n' "$PREFIX/bin"
    printf '  *) export PATH="%s:$PATH" ;;\n' "$PREFIX/bin"
    printf 'esac\n'
  } >> "$file" 2>/dev/null || return 1
  return 0
}

update_path_files() {
  local updated="" file zshrc zprofile
  if [ "$OS" = Darwin ]; then
    case "${SHELL:-}" in
      *zsh)
        zshrc="${ZDOTDIR:-$HOME}/.zshrc"
        zprofile="${ZDOTDIR:-$HOME}/.zprofile"
        if add_path_entry "$zshrc"; then updated="$updated $zshrc"; fi
        if add_path_entry "$zprofile"; then updated="$updated $zprofile"; fi
        ;;
      *)
        for file in "$HOME/.profile" "$HOME/.bashrc"; do
          if add_path_entry "$file"; then updated="$updated $file"; fi
        done
        ;;
    esac
    printf '%s' "$updated"
    return
  fi
  for file in "$HOME/.profile" "$HOME/.bashrc"; do
    if add_path_entry "$file"; then updated="$updated $file"; fi
  done
  if [ -f "$HOME/.bash_profile" ]; then
    if add_path_entry "$HOME/.bash_profile"; then updated="$updated $HOME/.bash_profile"; fi
  fi
  case "${SHELL:-}" in
    *zsh)
      zshrc="${ZDOTDIR:-$HOME}/.zshrc"
      if add_path_entry "$zshrc"; then updated="$updated $zshrc"; fi
      ;;
  esac
  printf '%s' "$updated"
}

need_cmd curl
if ! command -v sha256sum >/dev/null 2>&1 && ! command -v shasum >/dev/null 2>&1; then
  echo "missing sha256sum or shasum" >&2
  exit 1
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$PREFIX/bin"
PREFIX=$(cd "$PREFIX" && pwd)

node_major() {
  if ! command -v node >/dev/null 2>&1; then
    echo 0
    return
  fi
  node -v 2>/dev/null | sed 's/^v//; s/\..*//' || echo 0
}

NODE_HOME=""
install_node() {
  local base=$1 tarball hash name sums
  if [ -z "$NODE_ARCH" ]; then
    case "$ARCH" in
      armv7l|armv6l|arm)
        echo "32-bit ARM ($ARCH) is not supported; use a 64-bit OS or --no-node." >&2 ;;
      *)
        echo "unsupported architecture: $ARCH" >&2 ;;
    esac
    return 1
  fi
  if [ "$OS" = Linux ] && command -v ldd >/dev/null 2>&1 && ldd --version 2>&1 | grep -qi musl; then
    echo "musl-based systems (e.g. Alpine) are not supported by the official Node" >&2
    echo "tarball; install Node 22 manually and rerun with --no-node." >&2
    return 1
  fi
  sums="$TMP/SHASUMS256.txt"
  curl --proto '=https' --tlsv1.2 -fsSL "$base/SHASUMS256.txt" -o "$sums" || return 1
  tarball=$(awk -v a="$NODE_ARCH" -v os="$NODE_OS" '$2 ~ (os "-" a "\\.tar\\.gz$") {print $2; exit}' "$sums")
  hash=$(awk -v a="$NODE_ARCH" -v os="$NODE_OS" '$2 ~ (os "-" a "\\.tar\\.gz$") {print $1; exit}' "$sums")
  if [ -z "$tarball" ] || [ -z "$hash" ]; then
    echo "no Node tarball for $NODE_OS-$NODE_ARCH at $base" >&2
    return 1
  fi
  if ! printf '%s' "$tarball" | grep -Eq "^node-v[0-9]+\\.[0-9]+\\.[0-9]+-${NODE_OS}-(x64|arm64)\\.tar\\.gz$"; then
    echo "unexpected Node tarball name: $tarball" >&2
    return 1
  fi
  if ! printf '%s' "$hash" | grep -Eq '^[0-9a-f]{64}$'; then
    echo "invalid Node checksum" >&2
    return 1
  fi
  curl --proto '=https' --tlsv1.2 -fsSL "$base/$tarball" -o "$TMP/$tarball" || return 1
  printf '%s  %s\n' "$hash" "$TMP/$tarball" | sha256_check - || return 1
  if tar -tzf "$TMP/$tarball" | grep -Eq '(^/|(^|/)\.\.(/|$))'; then
    echo "refusing unsafe archive paths in $tarball" >&2
    return 1
  fi
  if [ "$OS" = Linux ]; then
    tar --no-same-owner -xzf "$TMP/$tarball" -C "$TMP"
  else
    tar -xzf "$TMP/$tarball" -C "$TMP"
  fi
  name="${tarball%.tar.gz}"
  mkdir -p "$PREFIX/lib/skein/node"
  rm -rf "$PREFIX/lib/skein/node/$name"
  mv "$TMP/$name" "$PREFIX/lib/skein/node/$name"
  NODE_HOME="$PREFIX/lib/skein/node/$name"
  ln -sfn "$NODE_HOME/bin/node" "$PREFIX/bin/node"
  ln -sfn "$NODE_HOME/bin/npm" "$PREFIX/bin/npm"
  ln -sfn "$NODE_HOME/bin/npx" "$PREFIX/bin/npx"
}

if [ "$NODE_MODE" = force ] || { [ "$NODE_MODE" != skip ] && [ "$(node_major)" -lt 22 ]; }; then
  need_cmd tar
  need_cmd gzip
  NODE_BASE="${SKEIN_NODE_BASE:-https://nodejs.org/dist/latest-v22.x}"
  case "$NODE_BASE" in
    https://*) ;;
    *) echo "SKEIN_NODE_BASE must be an https URL" >&2; exit 1 ;;
  esac
  echo "Node 22 not found; installing a private copy from $NODE_BASE"
  if ! install_node "$NODE_BASE"; then
    echo "could not install Node; rerun with --no-node to install the CLI anyway (needs node on PATH)" >&2
    exit 1
  fi
  export PATH="$NODE_HOME/bin:$PATH"
  echo "installed Node $("$NODE_HOME/bin/node" -v) into $NODE_HOME"
elif [ "$NODE_MODE" = skip ] && [ "$(node_major)" -lt 22 ]; then
  echo "warning: Node 22+ not found and --no-node was given; skein will not run until node is on PATH" >&2
fi

VERSION=$(curl -fsSL "$HUB/dl/version")
[ -n "$VERSION" ] || { echo "could not read the release version" >&2; exit 1; }

LIB="$PREFIX/lib/skein/$VERSION"
mkdir -p "$LIB"

for f in $FILES; do
  curl -fsSL "$HUB/dl/$f" -o "$TMP/$f"
  curl -fsSL "$HUB/dl/$f.sha256" -o "$TMP/$f.sha256"
  ( cd "$TMP" && sha256_check "$TMP/$f.sha256" ) || {
    echo "checksum verification failed for $f" >&2
    exit 1
  }
  chmod 0755 "$TMP/$f"
done

for f in $FILES; do
  mv -f "$TMP/$f" "$LIB/$f"
done

NODE_BIN=""
if [ -n "$NODE_HOME" ]; then
  NODE_BIN="$NODE_HOME/bin/node"
elif [ -x "$PREFIX/bin/node" ]; then
  NODE_BIN="$PREFIX/bin/node"
fi

if [ -n "$NODE_BIN" ]; then
  for f in $FILES; do
    rm -f "$PREFIX/bin/$f"
    printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$NODE_BIN" "$LIB/$f" > "$PREFIX/bin/$f"
    chmod 0755 "$PREFIX/bin/$f"
  done
else
  ln -sfn "$LIB/skein" "$PREFIX/bin/skein"
  if [ -f "$LIB/skein-hub" ]; then
    ln -sfn "$LIB/skein-hub" "$PREFIX/bin/skein-hub"
  fi
fi

CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/skein"
mkdir -p "$CONFIG_DIR"
printf '%s\n' "$HUB" > "$CONFIG_DIR/hub"
chmod 600 "$CONFIG_DIR/hub"

echo "installed skein $VERSION into $PREFIX/bin"

ON_PATH=0
case ":$PATH:" in
  *":$PREFIX/bin:"*) ON_PATH=1 ;;
esac

UPDATED_FILES=""
if [ "$SYSTEM" = 0 ] && [ "$PATH_UPDATE" = 1 ]; then
  UPDATED_FILES=$(update_path_files)
fi

if [ -n "$CODE" ]; then
  if [ -n "$NAME" ]; then
    "$PREFIX/bin/skein" join --hub "$HUB" --code "$CODE" --name "$NAME"
  else
    "$PREFIX/bin/skein" join --hub "$HUB" --code "$CODE"
  fi
elif [ "$LOGIN" = 1 ] && [ ! -f "$CONFIG_DIR/config.json" ]; then
  echo "Starting device login; approve the code in the Skein portal."
  if ! "$PREFIX/bin/skein" login; then
    echo "login did not complete; run '$PREFIX/bin/skein login' when ready." >&2
  fi
fi

if [ "$SERVICE" = 1 ] && [ -f "$CONFIG_DIR/config.json" ]; then
  "$PREFIX/bin/skein" install-service
fi

if [ "$ON_PATH" = 1 ]; then
  SKEIN_CMD="skein"
else
  SKEIN_CMD="$PREFIX/bin/skein"
fi
if [ -f "$CONFIG_DIR/config.json" ]; then
  if [ "$SERVICE" = 1 ]; then
    echo "next: $SKEIN_CMD setup"
  else
    echo "next: $SKEIN_CMD setup && $SKEIN_CMD install-service"
  fi
else
  echo "next: $SKEIN_CMD login && $SKEIN_CMD setup && $SKEIN_CMD install-service"
fi

case "${SHELL:-}" in
  *zsh) SHELL_HINT="exec zsh -l" ;;
  *) SHELL_HINT="exec bash -l" ;;
esac

if [ -n "$UPDATED_FILES" ]; then
  echo "note: added $PREFIX/bin to PATH in$UPDATED_FILES"
  echo "note: run '$SHELL_HINT' (or reconnect) to use 'skein' in this shell"
elif [ "$ON_PATH" = 0 ]; then
  echo "note: add $PREFIX/bin to PATH for this shell, e.g.:"
  echo "  export PATH=\"$PREFIX/bin:\$PATH\""
fi
