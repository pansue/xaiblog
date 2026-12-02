#!/bin/bash
# Installs the daily 21:30 launchd job for upfirst-vocab.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="com.dpan.upfirst-vocab"
PLIST_DST="$HOME/Library/LaunchAgents/$LABEL.plist"
UID_NUM="$(id -u)"

mkdir -p "$HOME/Library/LaunchAgents"
sed "s|__ROOT__|$ROOT|g" "$ROOT/launchd/$LABEL.plist" > "$PLIST_DST"
mkdir -p "$ROOT/logs"

launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$UID_NUM" "$PLIST_DST"
launchctl enable "gui/$UID_NUM/$LABEL"

echo "installed: $PLIST_DST"
echo "schedule : daily 21:30 (local time)"
echo "logs     : $ROOT/logs/run.log"
echo "uninstall: launchctl bootout gui/$UID_NUM/$LABEL && rm $PLIST_DST"
