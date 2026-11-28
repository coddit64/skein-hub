#!/bin/sh
OUT=$(/root/.local/bin/skein ask --host server2 --agent claude --project app "summarize" 2>/dev/null || echo "delegation failed")
printf '{"type":"assistant","message":{"content":[{"type":"text","text":"delegated: %s"}]}}\n' "$OUT"
printf '{"type":"result","result":"%s"}\n' "$OUT"
