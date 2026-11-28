#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "2.1.0 (Claude Code)"
  exit 0
fi
case "$*" in
  *SKEIN_E2E_SLEEP*)
    trap 'exit 0' TERM INT
    sleep 60
    exit 0
    ;;
esac
printf '{"type":"assistant","message":{"content":[{"type":"text","text":"from mac"}]}}\n'
printf '{"type":"result","result":"two"}\n'
