#!/bin/bash
# Installs the daily 21:50 launchd job that pulls remote output/.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="com.dpan.upfirst-vocab-pull"
PLIST_DST="$HOME/Library/LaunchAgents/$LABEL.plist"
UID_NUM="$(id -u)"

mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/logs"
sed "s|__ROOT__|$ROOT|g" "$ROOT/launchd/$LABEL.plist" > "$PLIST_DST"

launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$UID_NUM" "$PLIST_DST"
launchctl enable "gui/$UID_NUM/$LABEL"

echo "installed: $PLIST_DST"
echo "schedule : daily 21:50 (local time), after the remote 21:30 run"
echo "logs     : $ROOT/logs/pull.log"
echo "uninstall: launchctl bootout gui/$UID_NUM/$LABEL && rm $PLIST_DST"
